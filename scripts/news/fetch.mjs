import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { all, db, newId, run, transaction } from '../../server/db.mjs';
import { projectRoot } from '../../server/config.mjs';

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_AGE_HOURS = 72;
export const DAILY_NEWS_CATEGORIES = Object.freeze(['politics', 'youth', 'campus']);

// Every parser is bound to an official authority and a specific section. Article URLs
// are validated again by makeArticle, so a changed listing cannot introduce other sources.
const SOURCES = Object.freeze([
  {
    name: '央视网', category: 'politics', home: 'https://news.cctv.com/',
    url: 'https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/china_1.jsonp',
    paths: ['/2019/07/gaiban/cmsdatainterface/', '/'], parser: parseCctvJsonp,
  },
  {
    name: '中国新闻网', category: 'politics', home: 'https://www.chinanews.com.cn/',
    url: 'https://www.chinanews.com.cn/scroll-news/news1.html', paths: ['/gn/'], parser: parseChinaNewsHtml,
  },
  {
    name: '新华网', category: 'politics', home: 'https://www.news.cn/',
    url: 'https://www.news.cn/politics/', paths: ['/politics/'], parser: parseXinhuaPoliticsHtml,
  },
  {
    name: '中国青年报', category: 'youth', home: 'https://qnzz.youth.cn/',
    url: 'https://qnzz.youth.cn/qckc/', paths: ['/qckc/'], parser: parseYouthLeagueHtml,
  },
  {
    name: '中国青年网', category: 'youth', home: 'https://edu.youth.cn/',
    url: 'https://edu.youth.cn/wzlb/', paths: ['/wzlb/'], parser: parseYouthEducationHtml,
  },
  {
    name: '中国大学生在线', category: 'campus', home: 'https://dxs.moe.gov.cn/zx/',
    url: 'https://dxs.moe.gov.cn/zx/json/lhxy/index.json',
    paths: ['/zx/a/lhxy/', '/zx/a/sy_lhxy/'], parser: parseUniversityOnlineJson,
  },
  {
    // This official higher-education listing and its article pages are currently
    // available over HTTP only; no other non-HTTPS news authority is accepted.
    name: '中国教育新闻网', category: 'campus', home: 'http://www.jyb.cn/',
    url: 'http://www.jyb.cn/rmtlistgdjy/',
    paths: ['/rmtzgjyb/', '/rmtzcg/xwy/wzxw/'], parser: parseEducationDailyHigherHtml,
  },
]);

const SOURCE_BY_NAME = new Map(SOURCES.map((source) => [source.name, source]));
const AUTHORITIES = new Map([
  ['news.cctv.com', ['央视网']],
  ['www.chinanews.com.cn', ['中国新闻网']],
  ['www.news.cn', ['新华网']],
  ['news.cn', ['新华网']],
  ['qnzz.youth.cn', ['中国青年报']],
  ['edu.youth.cn', ['中国青年网']],
  ['dxs.moe.gov.cn', ['中国大学生在线']],
  ['www.jyb.cn', ['中国教育新闻网']],
]);
const HTTP_AUTHORITIES = new Set(['www.jyb.cn']);

function decodeEntities(value = '') {
  return String(value)
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+)/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function cleanText(value = '') {
  return decodeEntities(String(value).replace(/<[^>]*>/g, ' '))
    .replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
}

function shanghaiDateParts(now = new Date()) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(({ type, value }) => [type, value]));
}

function shanghaiIso(year, month, day, hour = 0, minute = 0, second = 0) {
  const local = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}+08:00`;
  const parsed = new Date(local);
  if (Number.isNaN(parsed.valueOf())) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(parsed).map(({ type, value }) => [type, value]));
  const expected = { year: String(year), month: String(month).padStart(2, '0'), day: String(day).padStart(2, '0'),
    hour: String(hour).padStart(2, '0'), minute: String(minute).padStart(2, '0'), second: String(second).padStart(2, '0') };
  return Object.entries(expected).every(([key, value]) => parts[key] === value) ? parsed.toISOString() : '';
}

function sourceDateTime(value) {
  if (value instanceof Date) return Number.isNaN(value.valueOf()) ? '' : value.toISOString();
  const text = String(value || '').trim();
  const dateOnly = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) return shanghaiIso(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]));
  // Source timestamps without an offset are Beijing time, never the server's local time.
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(text)
    ? `${text.replace(' ', 'T')}${text.length === 16 ? ':00' : ''}+08:00` : text;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.valueOf()) ? '' : parsed.toISOString();
}

function articleYear(month, now = new Date()) {
  const current = shanghaiDateParts(now);
  const currentMonth = Number(current.month);
  let year = Number(current.year);
  if (month - currentMonth > 6) year -= 1;
  else if (currentMonth - month > 6) year += 1;
  return year;
}

export function withinWindow(publishedAt, now = new Date()) {
  const time = Date.parse(publishedAt);
  if (!Number.isFinite(time)) return false;
  const age = (now.valueOf() - time) / 3_600_000;
  return age >= -3 && age <= MAX_AGE_HOURS;
}

function officialSourceFor(name) {
  return SOURCE_BY_NAME.get(name);
}

export function isOfficialNewsUrl(value, sourceName, category = '', requireSection = true) {
  try {
    const url = new URL(String(value || ''));
    if (url.username || url.password || (url.port && url.port !== (url.protocol === 'https:' ? '443' : '80'))) return false;
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    const host = url.hostname.toLowerCase();
    if (!AUTHORITIES.has(host)) return false;
    if (url.protocol === 'http:' && !HTTP_AUTHORITIES.has(host)) return false;
    if (!AUTHORITIES.get(host).includes(sourceName)) return false;
    const source = officialSourceFor(sourceName);
    if (!source || (category && source.category !== category)) return false;
    return !requireSection || source.paths.some((prefix) => url.pathname.startsWith(prefix));
  } catch {
    return false;
  }
}

function normalizedUrl(value) {
  const url = new URL(value);
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  return url.toString().replace(/\/$/, '');
}

function titleKey(value) {
  return String(value || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
}

function deduplicationKey(article) {
  const url = new URL(article.url);
  url.search = '';
  url.hash = '';
  return `url:${normalizedUrl(url.toString())}`;
}

function resolveUrl(value, base) {
  try { return new URL(value || '', base).toString(); } catch { return ''; }
}

function makeArticle({ title, point = '', content = '', source, sourceUrl, url, publishedAt, category = 'politics', publishedPrecision = 'minute' }) {
  const safeTitle = cleanText(title);
  const safeUrl = String(url || '').trim();
  const time = sourceDateTime(publishedAt);
  const authority = officialSourceFor(source);
  if (!safeTitle || !DAILY_NEWS_CATEGORIES.includes(category) || !authority) return null;
  if (!isOfficialNewsUrl(safeUrl, source, category)) return null;
  if (!time) return null;
  const home = resolveUrl(sourceUrl || authority.home);
  if (!isOfficialNewsUrl(home, source, '', false)) return null;
  const dateOnlyInput = typeof publishedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(publishedAt.trim());
  const safeContent = String(content || '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 12000);
  return {
    title: safeTitle.slice(0, 300), point: cleanText(point).slice(0, 700),
    content: safeContent, category,
    source, sourceUrl: home, url: normalizedUrl(safeUrl), publishedAt: time,
    publishedPrecision: publishedPrecision === 'date' || dateOnlyInput ? 'date' : 'minute',
  };
}

export function normalizeDailyArticles(input, { now = new Date(), enforceAge = true } = {}) {
  const candidates = (Array.isArray(input) ? input : []).map((item) => {
    const authority = officialSourceFor(item?.source);
    return makeArticle({ ...item, category: item?.category || authority?.category || 'politics' });
  }).filter(Boolean);
  const unique = new Map();
  for (const article of candidates.filter((item) => !enforceAge || withinWindow(item.publishedAt, now))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || a.title.localeCompare(b.title, 'zh-CN'))) {
    const keys = [deduplicationKey(article), `title:${titleKey(article.title)}`];
    if (keys.some((key) => key === 'title:' || unique.has(key))) continue;
    for (const key of keys) unique.set(key, article);
  }
  return [...new Set(unique.values())].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

export function parseCctvJsonp(input, now = new Date()) {
  const text = Buffer.isBuffer(input) ? new TextDecoder('utf-8').decode(input) : String(input);
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close <= open) throw new Error('央视网栏目返回的 JSONP 格式无效');
  const payload = JSON.parse(text.slice(open + 1, close));
  const items = payload?.data?.list;
  if (!Array.isArray(items)) throw new Error('央视网栏目未返回新闻列表');
  return items.map((item) => makeArticle({
    title: item.title, point: item.brief, category: 'politics', source: '央视网', sourceUrl: 'https://news.cctv.com/',
    url: resolveUrl(item.url, 'https://news.cctv.com/'), publishedAt: item.focus_date,
  })).filter((item) => item && withinWindow(item.publishedAt, now));
}

export function parseChinaNewsHtml(html, now = new Date()) {
  const prefix = 'gn';
  const articles = [];
  const blocks = String(html).match(/<li\b[\s\S]*?<\/li>/gi) || [];
  for (const block of blocks) {
    const link = block.match(new RegExp(`<a\\b[^>]*href=["']([^"']*\\/${prefix}\\/\\d{4}\\/\\d{1,2}-\\d{1,2}\\/[^"']+\\.shtml)["'][^>]*>([\\s\\S]*?)<\\/a>`, 'i'));
    if (!link) continue;
    const date = block.match(/class=["'][^"']*dd_time[^"']*["'][^>]*>\s*(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})/i);
    const pathDate = link[1].match(/\/(\d{4})\/(\d{1,2})-(\d{1,2})\//);
    let publishedAt = '';
    if (date) {
      const month = Number(date[1]);
      publishedAt = shanghaiIso(articleYear(month, now), month, Number(date[2]), Number(date[3]), Number(date[4]));
    } else if (pathDate) {
      publishedAt = shanghaiIso(Number(pathDate[1]), Number(pathDate[2]), Number(pathDate[3]));
    }
    const article = makeArticle({
      title: link[2], category: 'politics', source: '中国新闻网', sourceUrl: 'https://www.chinanews.com.cn/',
      url: new URL(link[1], 'https://www.chinanews.com.cn/').toString(), publishedAt,
      publishedPrecision: date ? 'minute' : 'date',
    });
    if (article && withinWindow(article.publishedAt, now)) articles.push(article);
  }
  return articles;
}

function parseXinhuaSectionHtml(html, now, category) {
  const articles = [];
  const section = category === 'youth' ? 'youth' : 'politics';
  const links = String(html).match(new RegExp(`<a\\b[^>]*href=["'][^"']*news\\.cn\\/${section}\\/\\d{8}\\/[\\da-f]{24,40}\\/c\\.html[^"']*["'][^>]*>[\\s\\S]*?<\\/a>`, 'gi')) || [];
  for (const anchor of links) {
    const href = anchor.match(/href=["']([^"']+)["']/i)?.[1];
    const match = href?.match(new RegExp(`news\\.cn\\/${section}\\/(\\d{4})(\\d{2})(\\d{2})\\/[\\da-f]{24,40}\\/c\\.html`, 'i'));
    if (!match) continue;
    const article = makeArticle({
      title: anchor.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, ''), category,
      source: '新华网', sourceUrl: 'https://www.news.cn/', url: new URL(href, 'https://www.news.cn/').toString(),
      publishedAt: shanghaiIso(Number(match[1]), Number(match[2]), Number(match[3])),
      publishedPrecision: 'date',
    });
    if (article && withinWindow(article.publishedAt, now)) articles.push(article);
  }
  return articles;
}

export function parseXinhuaPoliticsHtml(html, now = new Date()) {
  return parseXinhuaSectionHtml(html, now, 'politics');
}

export function parseYouthLeagueHtml(html, now = new Date()) {
  const articles = [];
  const blocks = String(html).match(/<li\b[\s\S]*?<\/li>/gi) || [];
  for (const block of blocks) {
    const link = block.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const url = resolveUrl(link[1], 'https://qnzz.youth.cn/qckc/');
    const pathDate = url.match(/\/qckc\/\d{6}\/t(\d{4})(\d{2})(\d{2})_\d+\.htm$/i);
    if (!pathDate) continue;
    const displayed = block.match(/<font\b[^>]*>\s*(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?)\s*<\/font>/i)?.[1];
    const article = makeArticle({
      title: link[2], category: 'youth', source: '中国青年报', sourceUrl: 'https://qnzz.youth.cn/qckc/',
      url, publishedAt: displayed || shanghaiIso(Number(pathDate[1]), Number(pathDate[2]), Number(pathDate[3])),
      publishedPrecision: displayed && /\d{2}:\d{2}/.test(displayed) ? 'minute' : 'date',
    });
    if (article && withinWindow(article.publishedAt, now)) articles.push(article);
  }
  return articles;
}

export function parseYouthEducationHtml(html, now = new Date()) {
  const articles = [];
  const blocks = String(html).match(/<li\b[\s\S]*?<\/li>/gi) || [];
  for (const block of blocks) {
    const link = block.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const url = resolveUrl(link[1], 'https://edu.youth.cn/wzlb/');
    const pathDate = url.match(/\/wzlb\/\d{6}\/t(\d{4})(\d{2})(\d{2})_\d+\.htm$/i);
    if (!pathDate) continue;
    const displayed = block.match(/class=["'][^"']*\bdate\b[^"']*["'][^>]*>\s*(\d{4}-\d{2}-\d{2})\s*</i)?.[1];
    const article = makeArticle({
      title: link[2], category: 'youth', source: '中国青年网', sourceUrl: 'https://edu.youth.cn/wzlb/',
      url, publishedAt: displayed || shanghaiIso(Number(pathDate[1]), Number(pathDate[2]), Number(pathDate[3])),
      publishedPrecision: 'date',
    });
    if (article && withinWindow(article.publishedAt, now)) articles.push(article);
  }
  return articles;
}

export function parseUniversityOnlineJson(input, now = new Date()) {
  const text = Buffer.isBuffer(input) ? new TextDecoder('utf-8').decode(input) : String(input);
  const payload = JSON.parse(text);
  const list = Array.isArray(payload) ? payload.find((entry) => entry?.code === 'list') : null;
  if (!Array.isArray(list?.data)) throw new Error('中国大学生在线栏目未返回新闻列表');
  return list.data.filter((item) => item?.contentType === 'Article').map((item) => makeArticle({
    title: item.title, point: item._abstract, category: 'campus', source: '中国大学生在线',
    sourceUrl: 'https://dxs.moe.gov.cn/zx/lhxy/', url: item.artUrl, publishedAt: item.time || item.publishDate,
  })).filter((item) => item && withinWindow(item.publishedAt, now));
}

export function parseEducationDailyHigherHtml(html, now = new Date()) {
  const articles = [];
  const blocks = String(html).match(/<li\b[\s\S]*?<\/li>/gi) || [];
  for (const block of blocks) {
    const link = block.match(/<a\b(?=[^>]*class=["'][^"']*\btitle\b)(?=[^>]*href=["']([^"']+)["'])[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const url = resolveUrl(link[1], 'http://www.jyb.cn/rmtlistgdjy/');
    const pathDate = url.match(/\/(?:\d{6}\/t)(\d{4})(\d{2})(\d{2})_\d+\.html$/i);
    if (!pathDate) continue;
    const displayed = block.match(/发布时间[：:]\s*(\d{4}-\d{2}-\d{2})/i)?.[1];
    const point = block.match(/<p\b[^>]*class=["'][^"']*\babs\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1] || '';
    const article = makeArticle({
      title: link[2], point, category: 'campus', source: '中国教育新闻网', sourceUrl: 'http://www.jyb.cn/rmtlistgdjy/',
      url, publishedAt: displayed || shanghaiIso(Number(pathDate[1]), Number(pathDate[2]), Number(pathDate[3])),
      publishedPrecision: 'date',
    });
    if (article && withinWindow(article.publishedAt, now)) articles.push(article);
  }
  return articles;
}

function decodeHtmlBuffer(buffer, contentType = '') {
  const probe = buffer.subarray(0, 2048).toString('latin1');
  const charset = `${contentType} ${probe}`.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]?.toLowerCase();
  const encoding = ['gb2312', 'gbk', 'gb18030'].includes(charset) ? 'gb18030' : 'utf-8';
  return new TextDecoder(encoding).decode(buffer);
}

const DETAIL_TIME_SOURCES = new Set(['中国青年网', '新华网']);
const CONTENT_START_RULES = {
  '新华网': { start: /id=["']detailContent["']/i, end: /id=["']articleEdit["']/i },
  '中国新闻网': { start: /class=["'][^"']*\bleft_zw\b/i },
  '中国青年报': { start: /class=["'][^"']*\bTRS_Editor\b/i },
  '中国青年网': { start: /class=["'][^"']*\bTRS_Editor\b/i },
  '中国大学生在线': { start: /class=["'][^"']*\bdetail-content\b/i, end: /class=["'][^"']*\bdetail-bq\b/i },
  '中国教育新闻网': { start: /id=["']js_content["']/i, end: /最新发布/ },
};
const DROP_CONTENT_LINE = /^(发稿时间|发布时间|来源|作者|编辑|责任编辑|通讯员|指导教师|审核|监制|分享|扫一扫|广告|版权|原标题|原文链接|相关阅读|最新发布|更多精彩|上一篇|下一篇|返回顶部|【编辑|【责编|【纠错|阅读原文)/;
const DROP_CONTENT_META = /(版权所有|违法和不良信息|互联网新闻信息服务许可证|京ICP|举报电话|扫一扫|关注我们|客户端下载|分享到)/;
const STOP_CONTENT_LINE = /^(【编辑|【责编|【纠错|更多精彩|国内新闻精选|最新发布|相关新闻|相关阅读|上一篇|下一篇|返回顶部)/;

export function decodeHtmlText(value) {
  return String(value || '')
    .replace(/&(nbsp|emsp|ensp|#160|#32);/gi, ' ')
    .replace(/&(mdash|ndash);/gi, '—')
    .replace(/&hellip;/gi, '…')
    .replace(/&(ldquo|rdquo);/gi, '“')
    .replace(/&(lsquo|rsquo);/gi, '‘')
    .replace(/&(middot|bull);/gi, '·')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; }
    })
    .replace(/&#(\d+);/g, (_, code) => {
      try { return String.fromCodePoint(Number(code)); } catch { return ''; }
    })
    .replace(/&amp;/gi, '&');
}

export function htmlToArticleText(fragment) {
  const lines = decodeHtmlText(String(fragment || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(?:br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|section|article|li|h[1-6]|blockquote|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')).split(/\r?\n/);
  const seen = new Set();
  const kept = [];
  for (const raw of lines) {
    const line = raw.replace(/[ \t\u00a0]+/g, ' ').trim();
    if (!line || line.length < 10) continue;
    if (DROP_CONTENT_LINE.test(line) || DROP_CONTENT_META.test(line)) continue;
    if (STOP_CONTENT_LINE.test(line)) break;
    if (seen.has(line)) continue;
    seen.add(line);
    kept.push(line.length > 800 ? `${line.slice(0, 800)}…` : line);
    if (kept.join('\n').length >= 8000) break;
  }
  return kept.join('\n').slice(0, 8000).trim();
}

export function extractArticleContent(html, source) {
  const text = String(html || '');
  if (source === '央视网') {
    const embedded = text.match(/var\s+contentdate\s*=\s*'([\s\S]*?)'\s*;/i)?.[1];
    if (embedded) {
      const unescaped = embedded.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\//g, '/').replace(/\\n/g, '\n').replace(/\\r/g, '');
      const content = htmlToArticleText(unescaped);
      if (content) return content;
    }
  }
  const rule = CONTENT_START_RULES[source];
  let fragment = text;
  if (rule) {
    const start = text.search(rule.start);
    if (start >= 0) {
      const tagEnd = text.indexOf('>', start);
      const tail = text.slice(tagEnd >= 0 ? tagEnd + 1 : start);
      const end = rule.end ? tail.search(rule.end) : -1;
      fragment = end > 0 ? tail.slice(0, end) : tail.slice(0, 80000);
    }
  }
  return htmlToArticleText(fragment);
}

function hasClockTime(value) {
  return /\d{2}:\d{2}(?::\d{2})?/.test(String(value || ''));
}

async function mapWithConcurrency(items, limit, task) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await task(items[index]);
    }
  });
  await Promise.all(workers);
}

async function enrichArticleDetails(articles, fetcher) {
  await mapWithConcurrency(articles, 4, async (article) => {
    try {
      const response = await fetcher(article.url, {
        headers: {
          'user-agent': 'XinsizhijiaoNewsCollector/2.0 (+daily authoritative course news)',
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'accept-language': 'zh-CN,zh;q=0.9',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) return;
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > 5 * 1024 * 1024) return;
      const html = decodeHtmlBuffer(buffer, response.headers.get('content-type') || '');
      const content = extractArticleContent(html, article.source);
      if (content.length >= 40) article.content = content;
      if (article.publishedPrecision !== 'date') return;
      let publishedAt = '';
      const jsonLd = html.match(/"datePublished"\s*:\s*"([^"]+)"/i)?.[1];
      if (jsonLd && hasClockTime(jsonLd)) publishedAt = sourceDateTime(jsonLd);
      if (!publishedAt && article.source === '中国青年网') {
        const visible = html.match(/发稿时间[：:]\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?)/i)?.[1];
        if (visible) publishedAt = sourceDateTime(visible);
      }
      if (!publishedAt && article.source === '新华网') {
        const header = html.match(/class=["'][^"']*\bheader-time\b[^"']*["'][\s\S]{0,320}?<span class=["']year["']>\s*<em>(\d{4})<\/em>\s*<\/span>[\s\S]{0,120}?<span class=["']day["']>\s*<em>(\d{1,2})<\/em>\s*\/\s*<em>(\d{1,2})<\/em>\s*<\/span>[\s\S]{0,80}?<span class=["']time["']>\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/i);
        if (header) publishedAt = shanghaiIso(Number(header[1]), Number(header[2]), Number(header[3]), Number(header[4]), Number(header[5]), Number(header[6]) || 0);
        if (!publishedAt) {
          const visible = html.match(/20\d{2}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?/)?.[0];
          if (visible) publishedAt = sourceDateTime(visible);
        }
      }
      if (publishedAt) {
        article.publishedAt = publishedAt;
        article.publishedPrecision = 'minute';
      }
    } catch {
      // Detail pages are best-effort; list metadata remains usable when they fail.
    }
  });
  return articles;
}

export async function collectNews({ now = new Date(), fetcher = fetch } = {}) {
  const results = await Promise.all(SOURCES.map(async (source) => {
    try {
      const response = await fetcher(source.url, {
        headers: {
          'user-agent': 'XinsizhijiaoNewsCollector/2.0 (+daily authoritative course news)',
          accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.8',
          'accept-language': 'zh-CN,zh;q=0.9',
        }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > 5 * 1024 * 1024) throw new Error('栏目响应超过 5 MB 上限');
      const articles = source.parser(decodeHtmlBuffer(buffer, response.headers.get('content-type') || ''), now);
      return { source: source.name, category: source.category, url: source.url, articles };
    } catch (error) {
      return { source: source.name, category: source.category, url: source.url, error: error.message };
    }
  }));
  const successful = results.filter((result) => !result.error);
  if (!successful.length) throw new Error(`全部新闻源采集失败：${results.map((item) => `${item.source}: ${item.error}`).join('；')}`);
  const enriched = await enrichArticleDetails(successful.flatMap((result) => result.articles), fetcher);
  const items = normalizeDailyArticles(enriched, { now });
  return { items, sources: results.map(({ source, category, url, error, articles }) => ({ source, category, url, error, count: articles?.length || 0 })) };
}

export async function storeNews(items) {
  // Validate again at the persistence boundary; callers cannot smuggle in another
  // authority or an invalid category. Freshness is enforced during collection.
  const unique = normalizeDailyArticles(items, { enforceAge: false });
  if (!unique.length) return 0;
  const tenants = await all('SELECT id FROM tenants ORDER BY id');
  if (!tenants.length) throw new Error('数据库尚无租户，请先运行数据库迁移和种子初始化');
  await transaction(async () => {
    for (const tenant of tenants) {
      for (const item of unique) {
        await run(`INSERT INTO news_items(id, tenant_id, title, point, content, source, source_url, url, published_at, published_precision, category, chapter, origin)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'crawler')
          ON CONFLICT (tenant_id, url) DO UPDATE SET
            title = EXCLUDED.title,
            point = CASE WHEN EXCLUDED.point <> '' THEN EXCLUDED.point ELSE news_items.point END,
            content = CASE WHEN EXCLUDED.content <> '' THEN EXCLUDED.content ELSE news_items.content END,
            source = EXCLUDED.source, source_url = EXCLUDED.source_url,
            published_at = EXCLUDED.published_at, published_precision = EXCLUDED.published_precision,
            category = EXCLUDED.category, updated_at = EXCLUDED.updated_at, origin = 'crawler'`,
        newId(), tenant.id, item.title, item.point, item.content || '', item.source, item.sourceUrl, item.url, item.publishedAt, item.publishedPrecision || 'minute', item.category);
      }
      await run(`DELETE FROM news_items WHERE tenant_id = ? AND origin = 'crawler' AND id NOT IN
        (SELECT id FROM news_items WHERE tenant_id = ? AND origin = 'crawler' ORDER BY published_at DESC, created_at DESC, id DESC LIMIT 250)`, tenant.id, tenant.id);
    }
  });
  return unique.length * tenants.length;
}

async function log(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  console.log(line.trimEnd());
  const logDir = path.join(projectRoot, 'data', 'logs');
  await fs.mkdir(logDir, { recursive: true });
  await fs.appendFile(path.join(logDir, 'news-fetch.log'), line, 'utf8');
}

export async function runNewsFetch() {
  const { items, sources } = await collectNews();
  for (const source of sources) {
    await log(source.error ? `来源 ${source.source} 失败：${source.error}` : `来源 ${source.source}：${source.count} 条`);
  }
  if (!items.length) throw new Error('新闻源均未返回 72 小时内的有效条目，未修改数据库');
  const upserted = await storeNews(items);
  await log(`采集结束：${items.length} 条独立新闻，覆盖租户写入 ${upserted} 条（同链接幂等更新）。`);
  return { count: items.length, upserted };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    await runNewsFetch();
  } catch (error) {
    console.error('每日要闻采集失败：', error.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}
