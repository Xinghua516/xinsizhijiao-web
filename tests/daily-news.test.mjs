import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { config } from '../server/config.mjs';

let collectNews, normalizeDailyArticles, parseChinaNewsHtml, parseEducationDailyHigherHtml,
  parseUniversityOnlineJson, parseYouthEducationHtml, parseYouthLeagueHtml, storeNews;

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xszj-daily-test-'));
const schema = 'xszj_daily_test_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query('CREATE SCHEMA ' + schema);
config.dbSchema = schema;
config.nodeEnv = 'test';
config.uploadDir = path.join(tempDir, 'uploads');
config.aiProvider = 'demo';
process.env.UPLOAD_DIR = config.uploadDir;
process.env.AI_PROVIDER = 'demo';
process.env.SESSION_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

// Import modules that construct the pg Pool only after its isolated search_path is set.
({
  collectNews, normalizeDailyArticles, parseChinaNewsHtml, parseEducationDailyHigherHtml,
  parseUniversityOnlineJson, parseYouthEducationHtml, parseYouthLeagueHtml, storeNews,
} = await import('../scripts/news/fetch.mjs'));
const { closeDb, all, get, migrate, run } = await import('../server/db.mjs');
const { demoUser, hashPassword, loginUser } = await import('../server/auth.mjs');
const { bootstrap, news, newsItem } = await import('../server/services/platform.mjs');
const { createRow } = await import('../server/services/crud.mjs');

test.after(async () => {
  await closeDb();
  await setup.query('DROP SCHEMA ' + schema + ' CASCADE');
  await setup.end();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const now = new Date('2026-11-25T18:00:00+08:00');

function officialItem(overrides = {}) {
  return {
    title: '权威网站测试要闻', point: '来自官方网站的公开摘要', category: 'politics',
    source: '央视网', sourceUrl: 'https://news.cctv.com/',
    url: 'https://news.cctv.com/2026/11/25/test.shtml',
    publishedAt: '2026-11-25T09:00:00.000Z', ...overrides,
  };
}

test('青年学习与大学生活分类绑定官方栏目，并保留发布时间', () => {
  const league = parseYouthLeagueHtml(`<li><font>2026-11-25 15:24:00</font><a href="./202611/t20261125_16983243.htm">青年学习资讯 &amp; 实践</a></li>`, now);
  assert.equal(league.length, 1);
  assert.equal(league[0].category, 'youth');
  assert.equal(league[0].source, '中国青年报');
  assert.equal(league[0].publishedAt, '2026-11-25T07:24:00.000Z');
  assert.equal(league[0].publishedPrecision, 'minute');

  const youth = parseYouthEducationHtml(`<li><a href="//edu.youth.cn/wzlb/202611/t20261125_16983143.htm">青年学习知识</a><span class="date">2026-11-25</span></li>`, now);
  assert.equal(youth.length, 1);
  assert.equal(youth[0].category, 'youth');
  assert.equal(youth[0].source, '中国青年网');
  assert.equal(youth[0].publishedPrecision, 'date');

  const campus = parseUniversityOnlineJson(JSON.stringify([{ code: 'list', data: [{
    contentType: 'Article', title: '校园生活知识', _abstract: '大学生生活指南', time: '2026-11-25 09:00:00',
    artUrl: 'https://dxs.moe.gov.cn/zx/a/lhxy/261125/2060001.shtml',
  }] }]), now);
  assert.equal(campus.length, 1);
  assert.equal(campus[0].category, 'campus');
  assert.equal(campus[0].source, '中国大学生在线');
  assert.equal(campus[0].publishedAt, '2026-11-25T01:00:00.000Z');
  assert.equal(campus[0].publishedPrecision, 'minute');

  const higher = parseEducationDailyHigherHtml(`<li><a class="title" href="http://www.jyb.cn/rmtzgjyb/202611/t20261125_2111546761.html">高校学习新举措</a><p class="abs">高教公开摘要</p><span>发布时间：2026-11-25</span></li>`, now);
  assert.equal(higher.length, 1);
  assert.equal(higher[0].category, 'campus');
  assert.equal(higher[0].source, '中国教育新闻网');
  assert.equal(higher[0].publishedAt, '2026-11-24T16:00:00.000Z');
  assert.equal(higher[0].publishedPrecision, 'date');
});

test('采集结果按实际发布时间倒序，跨源重复标题和链接去重', async () => {
  const responses = new Map([
    ['https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/china_1.jsonp', `china(${JSON.stringify({ data: { list: [
      { title: '较早时政', brief: '早间发布', focus_date: '2026-11-25 10:00:00', url: 'https://news.cctv.com/2026/11/25/early.shtml' },
      { title: '跨源重复报道', brief: '首次采集摘要', focus_date: '2026-11-25 11:00:00', url: 'https://news.cctv.com/2026/11/25/shared.shtml' },
    ] } })});`],
    ['https://www.chinanews.com.cn/scroll-news/news1.html', `<li><a href="/gn/2026/11-25/12345678.shtml">最新时政</a><div class="dd_time">11-25 15:00</div></li><li><a href="/gn/2026/11-25/87654321.shtml">跨源 重复报道！</a><div class="dd_time">11-25 12:00</div></li>`],
  ]);
  const { items } = await collectNews({ now, fetcher: async (url) => responses.has(url)
    ? new Response(responses.get(url), { headers: { 'content-type': 'text/html; charset=utf-8' } })
    : new Response('unavailable', { status: 503 }) });
  assert.deepEqual(items.map((item) => item.title), ['最新时政', '跨源 重复报道！', '较早时政']);
  assert.equal(items[1].source, '中国新闻网');
  assert.equal(items[0].publishedAt, '2026-11-25T07:00:00.000Z');
  assert.ok(items.every((item) => ['politics', 'youth', 'campus'].includes(item.category)));
});

test('过滤过期、未来、非法协议与仿冒官方域名，并拒绝错误分类', () => {
  const items = normalizeDailyArticles([
    officialItem(),
    officialItem({ title: '过期报道', url: 'https://news.cctv.com/2026/11/22/old.shtml', publishedAt: '2026-11-22T09:00:00.000Z' }),
    officialItem({ title: '未来报道', url: 'https://news.cctv.com/2026/11/25/future.shtml', publishedAt: '2026-11-25T14:00:00.000Z' }),
    officialItem({ title: '仿冒域名', url: 'https://www.news.cn.example.test/politics/20261125/a/c.html' }),
    officialItem({ title: '仿冒子域', url: 'https://news.cctv.com.example.test/2026/11/25/a.shtml' }),
    officialItem({ title: '非法协议', url: 'javascript:alert(1)' }),
    officialItem({ title: '不安全传输', url: 'http://news.cctv.com/2026/11/25/a.shtml' }),
    officialItem({ title: '错误栏目', category: 'campus' }),
    officialItem({ title: '未知分类', category: 'rumor' }),
    officialItem({ title: '无效时间', url: 'https://news.cctv.com/2026/11/25/b.shtml', publishedAt: 'not-a-date' }),
    officialItem({ title: '无效日历', url: 'https://news.cctv.com/2026/11/25/c.shtml', publishedAt: '2026-02-30T09:00:00+08:00' }),
    officialItem({ title: '非官方端口', url: 'https://news.cctv.com:444/2026/11/25/d.shtml' }),
    officialItem({ title: '非法来源地址', url: 'https://news.cctv.com/2026/11/25/e.shtml', sourceUrl: 'javascript:alert(1)' }),
  ], { now });
  assert.deepEqual(items.map((item) => item.title), ['权威网站测试要闻']);
});

test('同链接查询参数或片段差异以及同标题标点差异不会重复入库', () => {
  const items = normalizeDailyArticles([
    officialItem({ title: '同一报道', url: 'https://news.cctv.com/2026/11/25/a.shtml?utm_source=x#top' }),
    officialItem({ title: '同一报道', url: 'https://news.cctv.com/2026/11/25/a.shtml?from=timeline' }),
    officialItem({ title: '同一 报道！', url: 'https://news.cctv.com/2026/11/25/b.shtml' }),
    officialItem({ title: '另一条报道', url: 'https://news.cctv.com/2026/11/25/c.shtml' }),
  ], { now });
  assert.equal(items.length, 2);
});

const dailySource = fs.readFileSync(new URL('../public/assets/app.daily.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const seed = JSON.parse(fs.readFileSync(new URL('../data/seed/news.json', import.meta.url), 'utf8'));

function browserContext({ role = 'teacher', items = [], apiImpl, addMaterialImpl } = {}) {
  const root = { innerHTML: '' };
  const writes = [];
  const context = {
    console, Date, Intl, URL, Map, Set, Object, Array, String, Number,
    state: { role, user: { accountType: role }, data: { courses: [{ id: 'course-1' }], materials: [], news_reads: [] } },
    PAGES_T: {}, PAGES_S: {}, AFTER: {},
    document: { querySelector: () => null, addEventListener: () => {} },
    $: (selector) => selector === '#dailyNewsResults' ? root : null,
    head: (title) => `<h1>${title}</h1>`,
    esc: (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
    toast: () => {},
    api: apiImpl || (async () => ({ items })),
    addMaterialRow: addMaterialImpl || (async (payload) => { writes.push(['materials', payload]); return { id: 'material-1', ...payload }; }),
    DB: { add: async (table, payload) => { writes.push([table, payload]); return { id: 'event-1' }; } },
  };
  vm.createContext(context);
  vm.runInContext(dailySource, context, { filename: 'app.daily.js' });
  vm.runInContext(`dailyNewsState.items = dailyNewsSanitizeItems(${JSON.stringify(items)});dailyNewsState.status='ready';dailyNewsState.role=${JSON.stringify(role)};`, context);
  return { context, root, writes };
}

const frontendItems = [
  { id: 'old', title: '较早要闻', summary: '较早摘要', category: 'politics', sourceName: '央视网', publishedAt: '2026-11-24T02:00:00.000Z', url: 'https://news.cctv.com/2026/11/24/old.shtml', chapter: '第六章' },
  { id: 'new', title: '最新要闻', summary: '最新摘要', category: 'campus', sourceName: '教育部', publishedAt: '2026-11-25T03:00:00.000Z', url: 'http://www.moe.gov.cn/jyb_xwfb/gzdt_gzdt/s5987/202611/t20261125_1.html', chapter: '第七章' },
  { id: 'middle', title: '青年学习要闻', summary: '青年摘要', category: 'youth', sourceName: '新华网', publishedAt: '2026-11-25T01:00:00.000Z', url: 'https://www.news.cn/youth/20261125/a/c.html', chapter: '' },
];

test('前端注册师生共用入口，数据仅来自 /api/news 且无演示文章', () => {
  const { context } = browserContext();
  assert.equal(typeof context.PAGES_T['t-daily'], 'function');
  assert.equal(typeof context.PAGES_S['s-daily'], 'function');
  assert.equal(context.PAGES_T['t-daily'], context.PAGES_S['s-daily']);
  assert.equal(typeof context.AFTER['t-daily'], 'function');
  assert.equal(typeof context.AFTER['s-daily'], 'function');
  assert.ok(html.includes('<script defer src="assets/app.daily.js"></script>'));
  assert.ok(html.indexOf('assets/app.daily.js') > html.indexOf('assets/app.js'));
  assert.match(dailySource, /api\('\/api\/news\?limit=300'\)/);
  assert.doesNotMatch(dailySource, /https?:\/\/[^\s'"]+\.shtml|title:\s*['"][^'"]+['"]\s*,\s*point:/);
  assert.deepEqual(seed, []);
});

test('前端分类、关键词和上海日期分组可用，文章按发布时间倒序', () => {
  const { context, root } = browserContext({ items: frontendItems });
  const page = context.PAGES_T['t-daily']();
  assert.match(page, /data-daily-category="politics"/);
  assert.match(page, /data-daily-category="youth"/);
  assert.match(page, /data-daily-category="campus"/);
  assert.match(page, /id="dailyNewsKeyword"/);
  context.dailyNewsRenderResults();
  assert.ok(root.innerHTML.indexOf('最新要闻') < root.innerHTML.indexOf('青年学习要闻'));
  assert.ok(root.innerHTML.indexOf('青年学习要闻') < root.innerHTML.indexOf('较早要闻'));
  assert.match(root.innerHTML, /2026年11月25日/);
  assert.match(root.innerHTML, /target="_blank" rel="noopener noreferrer"/);
  context.dailyNewsSetCategory('youth');
  assert.match(root.innerHTML, /青年学习要闻/);
  assert.doesNotMatch(root.innerHTML, /最新要闻|较早要闻/);
  context.dailyNewsSearch('第七章');
  assert.doesNotMatch(root.innerHTML, /青年学习要闻/);
  context.dailyNewsClearFilters();
  assert.match(root.innerHTML, /最新要闻/);
});

test('仅有日期的采集项显示日期而不是 00:00', () => {
  const { context, root } = browserContext({ items: [{
    id: 'date-only', title: '青年学习日期精度', summary: '来源只给日期', category: 'youth',
    sourceName: '中国青年网', publishedAt: '2026-11-27T16:00:00.000Z', publishedPrecision: 'date',
    url: 'https://edu.youth.cn/wzlb/202611/t20261127_16986676.htm', chapter: '',
  }] });
  context.dailyNewsRenderResults();
  assert.match(root.innerHTML, /2026-11-28/);
  assert.match(root.innerHTML, /来源仅提供发布日期/);
  assert.doesNotMatch(root.innerHTML, />00:00</);
});

test('每日要闻提供本地正文入口，不依赖跳转外站', () => {
  const { context, root } = browserContext({ items: [{
    id: 'local-content', title: '本地正文要闻', summary: '本地摘要', category: 'campus', sourceName: '中国教育新闻网',
    publishedAt: '2026-11-28T02:00:00.000Z', hasContent: true,
    url: 'http://www.jyb.cn/rmtzgjyb/202611/t20261128_1.html', chapter: '',
  }] });
  context.dailyNewsRenderResults();
  assert.match(root.innerHTML, /查看全文/);
  assert.match(root.innerHTML, /原文 ↗/);
  assert.ok(dailySource.includes('async function dailyNewsOpenArticle(id)'));
  assert.ok(dailySource.includes("api(`/api/news/${encodeURIComponent(id)}`)"));
});

test('前端明确区分加载、空态、失败与无权限状态', async () => {
  const loading = browserContext({ apiImpl: () => new Promise(() => {}) });
  const pending = loading.context.dailyNewsLoad(true);
  assert.match(loading.root.innerHTML, /正在加载每日要闻/);
  void pending;

  const empty = browserContext({ items: [] });
  empty.context.dailyNewsRenderResults();
  assert.match(empty.root.innerHTML, /暂无每日要闻/);

  const failed = browserContext({ apiImpl: async () => { throw new Error('网络不可用'); } });
  await failed.context.dailyNewsLoad(true);
  assert.match(failed.root.innerHTML, /每日要闻加载失败/);
  assert.match(failed.root.innerHTML, /重新加载/);

  const denied = browserContext({ role: 'admin' });
  assert.match(denied.context.PAGES_T['t-daily'](), /无权限查看每日要闻/);
  await denied.context.dailyNewsLoad(true);
  assert.match(denied.root.innerHTML, /无权限查看每日要闻/);
});

test('教师收藏写入备课素材，学生阅读记录写入 learning_events', async () => {
  const teacher = browserContext({ role: 'teacher', items: [frontendItems[1]] });
  await teacher.context.dailyNewsSaveMaterial('new');
  assert.equal(teacher.writes.length, 1);
  assert.equal(teacher.writes[0][0], 'materials');
  assert.equal(teacher.writes[0][1].title, '最新要闻');
  assert.equal(teacher.writes[0][1].content, '最新摘要');
  teacher.context.dailyNewsRenderResults();
  assert.match(teacher.root.innerHTML, /已收藏/);

  const readCalls = [];
  const student = browserContext({ role: 'student', items: [frontendItems[1]], apiImpl: async (path, options) => {
    readCalls.push({ path, options });
    return { id: 'read-1' };
  } });
  await student.context.dailyNewsRecordRead('new');
  assert.equal(readCalls[0].path, '/api/news/new/read');
  assert.equal(readCalls[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(readCalls[0].options.body), { courseId: 'course-1' });
  assert.equal(student.writes.length, 0);
  student.context.dailyNewsRenderResults();
  assert.match(student.root.innerHTML, /已记录阅读/);

  const forbidden = browserContext({ role: 'student', items: [frontendItems[1]] });
  await forbidden.context.dailyNewsSaveMaterial('new');
  assert.equal(forbidden.writes.length, 0);
});

/* All database assertions run in a disposable schema on the configured test server. */
async function seedDailyFixture() {
  const applied = await migrate();
  await run(`INSERT INTO tenants(id, name, slug, is_demo) VALUES
    ('default', '默认学校', 'default', 0), ('demo', '演示学校', 'demo', 1)
    ON CONFLICT(id) DO NOTHING`);
  const passwordHash = hashPassword('123456');
  await run(`INSERT INTO users(id, tenant_id, email, name, dept, password_hash, account_type) VALUES
    ('demo-teacher', 'demo', 'teacher@xszj.edu.cn', '测试教师', '马克思主义学院', ?, 'teacher'),
    ('demo-student', 'demo', 'student@xszj.edu.cn', '测试学生', '马克思主义学院', ?, 'student')`, passwordHash, passwordHash);
  await run(`INSERT INTO user_roles(tenant_id, user_id, role) VALUES
    ('demo', 'demo-teacher', 'teacher'), ('demo', 'demo-student', 'student')`);
  await run(`INSERT INTO courses(id, tenant_id, owner_id, name, code, term) VALUES
    ('course-101', 'demo', 'demo-teacher', '习近平新时代中国特色社会主义思想概论', 'MXS0001', '2026-2027学年第一学期'),
    ('course-foreign', 'demo', 'demo-teacher', '未加入课程', 'MXS9999', '2026-2027学年第一学期')`);
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES
    ('demo', 'course-101', 'demo-teacher', 'teacher'), ('demo', 'course-foreign', 'demo-teacher', 'teacher'),
    ('demo', 'course-101', 'demo-student', 'student')`);
  return applied;
}

describe('隔离 PostgreSQL schema 中的每日要闻', { concurrency: 1 }, () => {
  let applied;
  before(async () => {
    assert.equal((await get('SELECT current_schema() AS name')).name, schema, '数据库池必须进入隔离 schema');
    applied = await seedDailyFixture();
  });

test('024 迁移保留 news_items，仅扩展分类并建立时效索引', async () => {
  assert.ok(applied.includes('024_daily_news.sql'));
  const columns = await all(`SELECT column_name FROM information_schema.columns
    WHERE table_schema = ? AND table_name = 'news_items'`, schema);
  assert.ok(columns.some((row) => row.column_name === 'category'));
  assert.ok(await get(`SELECT indexname FROM pg_indexes WHERE schemaname = ? AND indexname = 'idx_news_tenant_latest'`, schema));
  await assert.rejects(() => run(`INSERT INTO news_items(id, tenant_id, title, source, url, published_at, category, origin)
    VALUES ('invalid-category', 'demo', '非法分类', '央视网', 'https://news.cctv.com/invalid', '2026-11-25', 'rumor', 'crawler')`),
  (error) => error.code === '23514');
  assert.equal(Number((await get("SELECT COUNT(*) AS count FROM news_items WHERE tenant_id = 'demo'")).count), 0);
});

test('news() 按 published_at、created_at、id 倒序并支持分类筛选和 72 小时窗口', async () => {
  const teacher = await demoUser();
  const now = Date.now();
  const ago = (hours) => new Date(now - hours * 3600000).toISOString();
  const rows = [
    ['daily-a', 'politics', ago(30), ago(31), '时政摘要'],
    ['daily-c', 'campus', ago(20), ago(20), '校园摘要'],
    ['daily-z', 'campus', ago(20), ago(20), '校园摘要二'],
    ['daily-b', 'youth', ago(19), ago(18), '青年摘要'],
    ['daily-duplicate', 'politics', ago(1), ago(11), '重复标题'],
    ['daily-expired', 'politics', ago(80), ago(80), '过期摘要'],
  ];
  for (const [id, category, publishedAt, createdAt, point] of rows) {
    await run(`INSERT INTO news_items(id, tenant_id, title, point, source, source_url, url, published_at, category, chapter, origin, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'crawler', ?)`, id, teacher.tenantId,
    id === 'daily-duplicate' ? '标题-daily-a' : `标题-${id}`, point, category === 'campus' ? '教育部' : '央视网',
    category === 'campus' ? 'http://www.moe.gov.cn/' : 'https://news.cctv.com/',
    `https://news.cctv.com/2026/11/25/${id}.shtml`, publishedAt, category, '第六章', createdAt);
  }
  await run(`INSERT INTO news_items(id, tenant_id, title, source, url, published_at, category, origin)
    VALUES ('daily-manual', ?, '手工旧数据', '旧来源', 'https://example.test/manual', '2026-11-25', 'politics', 'manual')`, teacher.tenantId);
  await run(`INSERT INTO news_items(id, tenant_id, title, source, url, published_at, category, origin)
    VALUES ('daily-other-tenant', 'default', '其他租户', '央视网', 'https://news.cctv.com/other', '2026-11-25', 'politics', 'crawler')`);

  const items = await news(teacher, 20);
  assert.deepEqual(items.map((item) => item.id), ['daily-duplicate', 'daily-b', 'daily-z', 'daily-c']);
  const youth = items.find((item) => item.id === 'daily-b');
  assert.equal(youth.publishedAt, ago(19));
  for (const key of ['category', 'publishedAt', 'summary', 'sourceName', 'url', 'chapter']) {
    assert.ok(Object.hasOwn(youth, key), `news() 缺少 ${key}`);
  }
  assert.equal(youth.summary, '青年摘要');
  assert.equal(youth.sourceName, '央视网');
  assert.deepEqual((await news(teacher, 20, 'youth')).map((item) => item.id), ['daily-b']);
  assert.deepEqual(await news(teacher, 20, 'invalid'), []);
  assert.deepEqual((await news(teacher, 1)).map((item) => item.id), ['daily-duplicate']);

  await run(`INSERT INTO news_items(id, tenant_id, title, point, source, source_url, url, published_at, published_precision, category, chapter, origin)
    VALUES ('daily-date-only', ?, '仅日期青年资讯', '日期精度摘要', '中国青年网', 'https://edu.youth.cn/wzlb/', 'https://edu.youth.cn/wzlb/202611/t20261127_16986676.htm', ?, 'date', 'youth', '', 'crawler')`,
  teacher.tenantId, ago(2));
  const dated = (await news(teacher, 20)).find((item) => item.id === 'daily-date-only');
  assert.equal(dated.publishedPrecision, 'date');
  assert.match(dated.date, /^\d{4}-\d{2}-\d{2}$/);
  await run("DELETE FROM news_items WHERE id = 'daily-date-only' AND tenant_id = ?", teacher.tenantId);
});

test('存储边界再次校验来源和分类，同链接更新而非重复', async () => {
  const teacher = await demoUser();
  const youth = officialItem({
    title: '存储测试青年资讯', category: 'youth', source: '中国青年网', sourceUrl: 'https://edu.youth.cn/wzlb/',
    url: 'https://edu.youth.cn/wzlb/202611/t20261125_16983143.htm', publishedAt: new Date().toISOString(),
  });
  const count = await storeNews([
    youth,
    officialItem({ title: '非法来源不存储', source: '未知网站', sourceUrl: 'https://example.test/', url: 'https://example.test/news.shtml' }),
    officialItem({ title: '重复青年资讯', ...youth }),
  ]);
  assert.equal(count, 2);
  await storeNews([{ ...youth, title: '存储测试青年资讯（更新）', point: '更新后的摘要', content: '本地保存的正文内容，供页面和 AI 使用。' }]);
  const row = await get('SELECT id, title, category, point, content FROM news_items WHERE url = ? AND tenant_id = ?', youth.url, 'demo');
  assert.equal(row.title, '存储测试青年资讯（更新）');
  assert.equal(row.category, 'youth');
  assert.equal(row.point, '更新后的摘要');
  assert.equal(row.content, '本地保存的正文内容，供页面和 AI 使用。');
  const full = await newsItem(teacher, row.id);
  assert.equal(full.hasContent, true);
  assert.equal(full.content, '本地保存的正文内容，供页面和 AI 使用。');
  const listed = (await news(teacher, 20, 'youth')).find((item) => item.id === row.id);
  assert.equal(listed.hasContent, true);
  assert.equal(listed.content, undefined);
  assert.equal(listed.summary, '更新后的摘要');
  assert.equal(Number((await get('SELECT COUNT(*) AS count FROM news_items WHERE url = ? AND tenant_id = ?', youth.url, 'demo')).count), 1);
  assert.equal(Number((await get("SELECT COUNT(*) AS count FROM news_items WHERE source = '未知网站'")).count), 0);
});

test('学生阅读记录持久化并随 bootstrap 返回，不能写入未加入课程', async () => {
  const student = await loginUser('student@xszj.edu.cn', '123456', 'demo');
  const teacher = await demoUser();
  const payload = {
    kind: 'daily_news_read', action: 'read', newsId: 'daily-b', title: '标题-daily-b',
    category: 'youth', sourceName: '央视网', url: 'https://news.cctv.com/2026/11/25/daily-b.shtml',
    publishedAt: '2026-11-25T09:00:00.000Z', chapter: '第六章',
  };
  const course = await get(`SELECT c.id FROM courses c JOIN course_members cm ON cm.course_id = c.id
    WHERE c.tenant_id = 'demo' AND cm.user_id = ? AND cm.role = 'student' LIMIT 1`, student.id);
  assert.ok(course);
  await createRow('learning_events', student, { type: 'review', chapter: '第六章', course_id: course.id, payload });
  const studentData = await bootstrap(student);
  assert.equal(studentData.news_reads.length, 1);
  assert.equal(studentData.news_reads[0].newsId, 'daily-b');
  assert.equal(studentData.news_reads[0].kind, 'daily_news_read');
  const foreignCourse = await get(`SELECT c.id FROM courses c
    WHERE c.tenant_id = 'demo' AND c.owner_id <> ?
      AND NOT EXISTS (SELECT 1 FROM course_members cm WHERE cm.course_id = c.id AND cm.user_id = ?)
    LIMIT 1`, student.id, student.id);
  assert.ok(foreignCourse);
  await assert.rejects(() => createRow('learning_events', student, {
    type: 'review', payload: { ...payload, newsId: 'daily-b' }, course_id: foreignCourse.id,
  }), (error) => error.status === 403);
  const teacherData = await bootstrap(teacher);
  assert.deepEqual(teacherData.news_reads, []);
});
});
