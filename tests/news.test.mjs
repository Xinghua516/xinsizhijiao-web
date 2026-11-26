import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectNews, extractArticleContent, isOfficialNewsUrl, parseChinaNewsHtml, parseCctvJsonp, parseEducationDailyHigherHtml,
  parseUniversityOnlineJson, parseXinhuaPoliticsHtml, parseYouthEducationHtml, parseYouthLeagueHtml,
} from '../scripts/news/fetch.mjs';

const now = new Date('2026-11-25T18:00:00+08:00');

test('央视网 JSONP 解析标题、摘要、来源与北京时间', () => {
  const input = `china(${JSON.stringify({ data: { list: [
    { title: '新闻标题', brief: '简短公开摘要', focus_date: '2026-11-25 15:14:27', url: 'https://news.cctv.com/2026/11/25/example.shtml' },
  ] } })});`;
  const [item] = parseCctvJsonp(input, now);
  assert.equal(item.title, '新闻标题');
  assert.equal(item.point, '简短公开摘要');
  assert.equal(item.source, '央视网');
  assert.equal(item.publishedAt, '2026-11-25T07:14:27.000Z');
  assert.equal(item.publishedPrecision, 'minute');
});

test('中国新闻网仅解析国内新闻列表并处理实体和站内相对链接', () => {
  const html = `<ul><li><div><a href="/gn/2026/11-25/10737551.shtml">中巴合作 &amp; 新进展</a></div><div class="dd_time">11-25 15:24</div></li><li><div><a href="/cj/2026/11-25/10737542.shtml">不纳入的财经新闻</a></div><div class="dd_time">11-25 15:12</div></li></ul>`;
  const [item] = parseChinaNewsHtml(html, now);
  assert.equal(item.title, '中巴合作 & 新进展');
  assert.equal(item.source, '中国新闻网');
  assert.equal(item.url, 'https://www.chinanews.com.cn/gn/2026/11-25/10737551.shtml');
  assert.equal(item.publishedAt, '2026-11-25T07:24:00.000Z');
});

test('新华网仅解析最近 72 小时的时政文章', () => {
  const html = `<a href="https://www.news.cn/politics/20261125/010fcadf4aab4e708b1035c3bddad89c/c.html" target="_blank">时政标题</a>
  <a href="https://www.news.cn/politics/20200101/010fcadf4aab4e708b1035c3bddad89c/c.html">旧文章</a>`;
  const items = parseXinhuaPoliticsHtml(html, now);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, '时政标题');
  assert.equal(items[0].publishedAt, '2026-11-24T16:00:00.000Z');
  assert.equal(items[0].publishedPrecision, 'date');
});

test('采集器容忍单站失败、过滤过期报道并去重重复标题', async () => {
  const responses = new Map([
    ['https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/china_1.jsonp', `china(${JSON.stringify({ data: { list: [
      { title: '重复新闻', brief: '摘要', focus_date: '2026-11-25 15:14:27', url: 'https://news.cctv.com/2026/11/25/a.shtml' },
      { title: '过期新闻', focus_date: '2026-10-01 10:00:00', url: 'https://news.cctv.com/2026/10/01/old.shtml' },
    ] } })});`],
    ['https://www.chinanews.com.cn/scroll-news/news1.html', `<li><a href="/gn/2026/11-25/12345678.shtml">重复新闻</a><div class="dd_time">11-25 15:12</div></li>`],
  ]);
  const { items, sources } = await collectNews({ now, fetcher: async (url) => {
    if (!responses.has(url)) return new Response('unavailable', { status: 503 });
    return new Response(responses.get(url), { headers: { 'content-type': 'text/html; charset=utf-8' } });
  } });
  assert.equal(items.length, 1);
  assert.equal(items[0].source, '央视网');
  assert.equal(sources.filter((source) => !source.error).length, 2);
  assert.ok(sources.some((source) => source.error));
});

test('中国青年报团情快报按栏目和显示时间解析青年学习报道', () => {
  const html = `<ul>
    <li><font>2026-11-25 15:24:00</font><a href="./202611/t20261125_16983243.htm">青年理论 &amp; 实践学习</a></li>
    <li><font>2026-11-20 15:24:00</font><a href="./202611/t20261120_16970000.htm">过期青年报道</a></li>
    <li><font>2026-11-25 15:24:00</font><a href="/gn/202611/t20261125_16983243.htm">非团情栏目</a></li>
    <li><font>2026-11-25 15:24:00</font><a href="https://qnzz.youth.cn.example.test/qckc/202611/t20261125_16983243.htm">仿冒青年网站</a></li>
  </ul>`;
  const [item] = parseYouthLeagueHtml(html, now);
  assert.equal(item.title, '青年理论 & 实践学习');
  assert.equal(item.category, 'youth');
  assert.equal(item.source, '中国青年报');
  assert.equal(item.sourceUrl, 'https://qnzz.youth.cn/qckc/');
  assert.equal(item.url, 'https://qnzz.youth.cn/qckc/202611/t20261125_16983243.htm');
  assert.equal(item.publishedAt, '2026-11-25T07:24:00.000Z');
  assert.equal(item.publishedPrecision, 'minute');
});

test('中国青年网教育要闻保留官方日期并过滤其他栏目', () => {
  const html = `<ul>
    <li><p class="title"><a href="//edu.youth.cn/wzlb/202611/t20261125_16983143.htm">青年学习知识</a></p><span class="date fr">2026-11-25</span></li>
    <li><p class="title"><a href="//edu.youth.cn/wzlb/202611/t20261120_16970000.htm">过期学习资讯</a></p><span class="date fr">2026-11-20</span></li>
    <li><p class="title"><a href="//edu.youth.cn/rd/202611/t20261125_16983143.htm">其他教育栏目</a></p><span class="date fr">2026-11-25</span></li>
  </ul>`;
  const [item] = parseYouthEducationHtml(html, now);
  assert.equal(item.title, '青年学习知识');
  assert.equal(item.category, 'youth');
  assert.equal(item.source, '中国青年网');
  assert.equal(item.publishedAt, '2026-11-24T16:00:00.000Z');
  assert.equal(item.publishedPrecision, 'date');
});

test('原文正文可从栏目正文容器和央视脚本中提取到本地', () => {
  const cctv = extractArticleContent(`<script>var contentdate = '<p>央视正文第一段，用于本地要闻和 AI 检索。</p><p>央视正文第二段，补充政策背景。</p>';</script>`, '央视网');
  assert.match(cctv, /央视正文第一段/);
  assert.match(cctv, /本地要闻和 AI 检索/);
  const youth = extractArticleContent('<div class="TRS_Editor"><p>青年网正文第一段，保存在平台数据库。</p></div>', '中国青年网');
  assert.match(youth, /保存在平台数据库/);
  assert.equal(extractArticleContent('<div class="TRS_Editor"><p>发稿时间：2026-11-25 10:08:00</p></div>', '中国青年网'), '');
});

test('青年网列表仅给日期时从原文页补全真实发布时间', async () => {
  const articleUrl = 'https://edu.youth.cn/wzlb/202611/t20261125_16983143.htm';
  const responses = new Map([
    ['https://edu.youth.cn/wzlb/', `<ul><li><p class="title"><a href="//edu.youth.cn/wzlb/202611/t20261125_16983143.htm">青年学习知识</a></p><span class="date fr">2026-11-25</span></li></ul>`],
    [articleUrl, `<script type="application/ld+json">{"datePublished":"2026-11-25T10:08:00+08:00","dateModified":"2026-11-25T10:10:00+08:00"}</script><div class="TRS_Editor"><p>这是青年学习正文第一段，用于验证本地正文抓取是否成功。</p><p>第二段继续说明课程时事素材的本地保存方式。</p></div>`],
  ]);
  const { items } = await collectNews({ now, fetcher: async (url) => responses.has(url)
    ? new Response(responses.get(url), { headers: { 'content-type': 'text/html; charset=utf-8' } })
    : new Response('unavailable', { status: 503 }) });
  const item = items.find((entry) => entry.url === articleUrl);
  assert.ok(item);
  assert.equal(item.publishedAt, '2026-11-25T02:08:00.000Z');
  assert.equal(item.publishedPrecision, 'minute');
  assert.match(item.content, /本地正文抓取是否成功/);
});

test('中国大学生在线乐活校园 JSON 解析摘要、时间和官方文章链接', () => {
  const payload = [{ code: 'list', data: [
    { contentType: 'Article', title: '校园生活知识', _abstract: '权威校园生活建议', time: '2026-11-25 09:30:00', artUrl: 'https://dxs.moe.gov.cn/zx/a/lhxy/261125/2060001.shtml' },
    { contentType: 'Article', title: '过期校园报道', time: '2026-11-20 09:30:00', artUrl: 'https://dxs.moe.gov.cn/zx/a/lhxy/261120/2059000.shtml' },
    { contentType: 'Article', title: '非乐活校园栏目', time: '2026-11-25 09:30:00', artUrl: 'https://dxs.moe.gov.cn/zx/a/gxdt/261125/2060002.shtml' },
    { contentType: 'Link', title: '活动链接', time: '2026-11-25 09:30:00', artUrl: 'https://dxs.moe.gov.cn/zx/a/lhxy/261125/2060003.shtml' },
  ] }];
  const [item] = parseUniversityOnlineJson(JSON.stringify(payload), now);
  assert.equal(item.title, '校园生活知识');
  assert.equal(item.point, '权威校园生活建议');
  assert.equal(item.category, 'campus');
  assert.equal(item.source, '中国大学生在线');
  assert.equal(item.publishedAt, '2026-11-25T01:30:00.000Z');
  assert.equal(item.publishedPrecision, 'minute');
});

test('中国教育新闻网高教列表解析公开摘要并拒绝非高教文章路径', () => {
  const html = `<ul class="yxj_list"><li>
    <a class="title" href="http://www.jyb.cn/rmtzcg/xwy/wzxw/202611/t20261125_2111546683.html">大学生劳动技能学习</a>
    <p class="abs">学生在真实场景中学习实用本领。</p><span>发布时间：2026-11-25</span>
  </li><li>
    <a class="title" href="http://www.jyb.cn/rmtzgjyb/202611/t20261120_2111540000.html">过期高教报道</a>
    <p class="abs">旧摘要</p><span>发布时间：2026-11-20</span>
  </li><li>
    <a class="title" href="http://www.jyb.cn/rmtlistjcjy/202611/t20261125_2111546683.html">非高教栏目</a>
    <span>发布时间：2026-11-25</span>
  </li></ul>`;
  const [item] = parseEducationDailyHigherHtml(html, now);
  assert.equal(item.title, '大学生劳动技能学习');
  assert.equal(item.point, '学生在真实场景中学习实用本领。');
  assert.equal(item.category, 'campus');
  assert.equal(item.source, '中国教育新闻网');
  assert.equal(item.sourceUrl, 'http://www.jyb.cn/rmtlistgdjy/');
  assert.equal(item.publishedAt, '2026-11-24T16:00:00.000Z');
  assert.equal(item.publishedPrecision, 'date');
});

test('青年和校园来源严格绑定官方域名、分类与栏目路径', () => {
  assert.equal(isOfficialNewsUrl('https://qnzz.youth.cn/qckc/202611/t20261125_1.htm', '中国青年报', 'youth'), true);
  assert.equal(isOfficialNewsUrl('https://qnzz.youth.cn/gn/202611/t20261125_1.htm', '中国青年报', 'youth'), false);
  assert.equal(isOfficialNewsUrl('https://qnzz.youth.cn/qckc/202611/t20261125_1.htm', '中国青年网', 'youth'), false);
  assert.equal(isOfficialNewsUrl('https://edu.youth.cn/wzlb/202611/t20261125_1.htm', '中国青年网', 'campus'), false);
  assert.equal(isOfficialNewsUrl('https://dxs.moe.gov.cn/zx/a/lhxy/261125/1.shtml', '中国大学生在线', 'campus'), true);
  assert.equal(isOfficialNewsUrl('https://dxs.moe.gov.cn/zx/a/gxdt/261125/1.shtml', '中国大学生在线', 'campus'), false);
  assert.equal(isOfficialNewsUrl('http://www.jyb.cn/rmtzgjyb/202611/t20261125_1.html', '中国教育新闻网', 'campus'), true);
  assert.equal(isOfficialNewsUrl('https://www.jyb.cn/rmtzgjyb/202611/t20261125_1.html', '中国教育新闻网', 'campus'), true);
  assert.equal(isOfficialNewsUrl('http://edu.youth.cn/wzlb/202611/t20261125_1.htm', '中国青年网', 'youth'), false);
});

test('采集结果覆盖青年学习和大学生活，并按实际时间倒序', async () => {
  const responses = new Map([
    ['https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/china_1.jsonp', `china(${JSON.stringify({ data: { list: [
      { title: '时政要闻', brief: '时政摘要', focus_date: '2026-11-25 15:14:27', url: 'https://news.cctv.com/2026/11/25/politics.shtml' },
    ] } })});`],
    ['https://qnzz.youth.cn/qckc/', '<li><font>2026-11-25 15:24:00</font><a href="./202611/t20261125_16983243.htm">青年理论学习</a></li>'],
    ['https://edu.youth.cn/wzlb/', '<li><a href="//edu.youth.cn/wzlb/202611/t20261125_16983143.htm">青年学习知识</a><span class="date">2026-11-25</span></li>'],
    ['https://dxs.moe.gov.cn/zx/json/lhxy/index.json', JSON.stringify([{ code: 'list', data: [
      { contentType: 'Article', title: '校园生活新服务', _abstract: '校园服务摘要', time: '2026-11-25 17:00:00', artUrl: 'https://dxs.moe.gov.cn/zx/a/lhxy/261125/2060001.shtml' },
    ] }])],
    ['http://www.jyb.cn/rmtlistgdjy/', '<li><a class="title" href="http://www.jyb.cn/rmtzgjyb/202611/t20261125_2111546761.html">高校学习新举措</a><p class="abs">高教摘要</p><span>发布时间：2026-11-25</span></li>'],
  ]);
  const { items, sources } = await collectNews({ now, fetcher: async (url) => responses.has(url)
    ? new Response(responses.get(url), { headers: { 'content-type': url.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8' } })
    : new Response('unavailable', { status: 503 }) });
  assert.deepEqual([...new Set(items.map((item) => item.category))].sort(), ['campus', 'politics', 'youth']);
  assert.deepEqual(items.slice(0, 3).map((item) => item.title), ['校园生活新服务', '青年理论学习', '时政要闻']);
  assert.deepEqual(items.slice(3).map((item) => item.title).sort(), ['青年学习知识', '高校学习新举措'].sort());
  assert.ok(items.every((item, index) => index === 0 || Date.parse(items[index - 1].publishedAt) >= Date.parse(item.publishedAt)));
  assert.equal(sources.filter((source) => !source.error).length, 5);
  assert.ok(sources.every((source) => source.url.startsWith('http')));
});

test('所有官方源近 72 小时无内容时返回空态而不放宽时效', async () => {
  const emptyResponses = new Map([
    ['https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/china_1.jsonp', 'china({"data":{"list":[]}});'],
    ['https://dxs.moe.gov.cn/zx/json/lhxy/index.json', '[{"code":"list","data":[]}]'],
  ]);
  const { items, sources } = await collectNews({ now, fetcher: async (url) => new Response(
    emptyResponses.get(url) || '', { headers: { 'content-type': 'text/html; charset=utf-8' } },
  ) });
  assert.deepEqual(items, []);
  assert.equal(sources.length, 7);
  assert.ok(sources.every((source) => !source.error && source.count === 0));
});