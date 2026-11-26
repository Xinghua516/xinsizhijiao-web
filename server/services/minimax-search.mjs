import { config } from '../config.mjs';

const WEB_SEARCH_INTENT = /(?:联网|搜索|搜一下|查一下|查询|查一查|最新|今日|今天|最近|近日|实时|202[5-9]\s*年|新闻|要闻|时政|热点|热搜|发布|通知|公告|数据|统计|排名|官网|网址|价格|天气|赛程|比分|进展)/;
const RECENCY_INTENT = /(?:今天|今日|最新|最近|近日|实时|当前|目前|今年|202[5-9]\s*年|新闻|要闻|热点|进展)/;

export function shouldSearchWeb(query) {
  const text = String(query || '').trim();
  return text.length >= 2 && WEB_SEARCH_INTENT.test(text);
}

export function searchQueryFor(query, now = new Date()) {
  const text = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  if (!text) return '';
  if (!RECENCY_INTENT.test(text)) return text;
  const date = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric',
  }).format(now);
  return `${text} ${date}`.slice(0, 160);
}

function cleanText(value, limit) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function siteName(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export async function searchTokenPlanWeb(query, { fetcher = globalThis.fetch, timeoutMs = 25000 } = {}) {
  const apiKey = String(config.minimaxApiKey || '').trim();
  const actualQuery = searchQueryFor(query);
  if (!apiKey) throw new Error('联网检索密钥未配置');
  if (!actualQuery) return { query: actualQuery, results: [] };
  let response;
  try {
    response = await fetcher(config.minimaxSearchUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ q: actualQuery }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error('联网检索连接失败，请稍后重试');
  }
  if (!response.ok) throw new Error(`联网检索失败（${response.status}）`);
  const data = await response.json().catch(() => null);
  if (!data) throw new Error('联网检索返回了无效响应');
  if (data.base_resp && Number(data.base_resp.status_code) !== 0) {
    throw new Error(`联网检索失败：${cleanText(data.base_resp.status_msg || data.base_resp.status_code, 160)}`);
  }
  const seenUrls = new Set();
  const seenTitles = new Set();
  const results = [];
  for (const item of Array.isArray(data.organic) ? data.organic : []) {
    let parsed;
    try {
      parsed = new URL(String(item.link || '').trim());
    } catch {
      continue;
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) continue;
    const url = parsed.href;
    const title = cleanText(item.title, 180) || siteName(url) || '网络结果';
    const titleKey = `${parsed.hostname.toLowerCase()}|${title.toLowerCase()}`;
    if (seenUrls.has(url) || seenTitles.has(titleKey)) continue;
    seenUrls.add(url);
    seenTitles.add(titleKey);
    results.push({
      title,
      url,
      snippet: cleanText(item.snippet, 700),
      date: cleanText(item.date, 32),
      site: siteName(url),
      kind: 'web',
    });
    if (results.length >= 6) break;
  }
  return { query: actualQuery, results };
}
