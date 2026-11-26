import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { config } from '../server/config.mjs';

// Migrations and fixtures run only in a disposable PostgreSQL schema.
const schema = 'xszj_news_read_test_' + randomUUID().replaceAll('-', '');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xszj-news-read-'));
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA "${schema}"`);
config.dbSchema = schema;
config.nodeEnv = 'test';
config.aiProvider = 'demo';
config.sessionSecret = 'news-read-test-secret';
config.uploadDir = path.join(tempDir, 'uploads');
process.env.NODE_ENV = 'test';
process.env.AI_PROVIDER = 'demo';
process.env.SESSION_SECRET = 'news-read-test-secret';

const { closeDb, get, migrate, run } = await import('../server/db.mjs');
const { publicUser } = await import('../server/auth.mjs');
const { recordNewsRead } = await import('../server/services/news-reads.mjs');

const tenantId = 'news-read-tenant-a';
const otherTenantId = 'news-read-tenant-b';
const joinedCourseId = 'news-read-joined-course';
const otherCourseId = 'news-read-other-course';
const validNewsId = 'news-read-valid';
let student;
let teacher;
let admin;
let unenrolledStudent;
let applied;
let validPublishedAt;

async function account(id, email, name, accountType, ownerTenantId = tenantId) {
  const row = await get('SELECT * FROM users WHERE id = ? AND tenant_id = ?', id, ownerTenantId);
  return publicUser(row);
}

async function insertNews(id, ownerTenantId, publishedAt, origin = 'crawler') {
  await run(`INSERT INTO news_items(id, tenant_id, title, point, source, source_url, url, published_at, category, chapter, origin)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, ownerTenantId, `权威要闻-${id}`, `权威摘要-${id}`,
  id === validNewsId ? '中国青年网' : '央视网', 'https://www.news.cn/', `https://www.news.cn/202611/${id}.htm`,
  publishedAt, id === validNewsId ? 'youth' : 'politics', id === validNewsId ? '第六章' : '', origin);
}

before(async () => {
  assert.equal((await get('SELECT current_schema() AS name')).name, schema, '数据库池必须进入隔离 schema');
  applied = await migrate();
  await run(`INSERT INTO tenants(id, name, slug) VALUES
    (?, '阅读回归租户甲', 'news-read-a'), (?, '阅读回归租户乙', 'news-read-b')`, tenantId, otherTenantId);
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type) VALUES
    ('news-read-student', ?, 'student@news-read.test', '测试学生', 'student'),
    ('news-read-unenrolled', ?, 'unenrolled@news-read.test', '未加入课程学生', 'student'),
    ('news-read-teacher', ?, 'teacher@news-read.test', '测试教师', 'teacher'),
    ('news-read-admin', ?, 'admin@news-read.test', '测试管理员', 'admin')`,
  tenantId, tenantId, tenantId, tenantId);
  await run(`INSERT INTO user_roles(tenant_id, user_id, role) VALUES
    (?, 'news-read-student', 'student'), (?, 'news-read-unenrolled', 'student'),
    (?, 'news-read-teacher', 'teacher'), (?, 'news-read-admin', 'admin')`,
  tenantId, tenantId, tenantId, tenantId);
  await run(`INSERT INTO courses(id, tenant_id, owner_id, name, code) VALUES
    (?, ?, 'news-read-teacher', '已加入课程', 'NR-001'),
    (?, ?, 'news-read-teacher', '未加入课程', 'NR-002')`,
  joinedCourseId, tenantId, otherCourseId, tenantId);
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES
    (?, ?, 'news-read-teacher', 'teacher'), (?, ?, 'news-read-student', 'student')`,
  tenantId, joinedCourseId, tenantId, joinedCourseId);

  student = await account('news-read-student', 'student@news-read.test', '测试学生', 'student');
  unenrolledStudent = await account('news-read-unenrolled', 'unenrolled@news-read.test', '未加入课程学生', 'student');
  teacher = await account('news-read-teacher', 'teacher@news-read.test', '测试教师', 'teacher');
  admin = await account('news-read-admin', 'admin@news-read.test', '测试管理员', 'admin');

  validPublishedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  await insertNews(validNewsId, tenantId, validPublishedAt);
  await insertNews('news-read-other-tenant', otherTenantId, validPublishedAt);
  await insertNews('news-read-expired', tenantId, new Date(Date.now() - 73 * 60 * 60 * 1000).toISOString());
  await insertNews('news-read-too-future', tenantId, new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString());
  await insertNews('news-read-manual', tenantId, validPublishedAt, 'manual');
});

test.after(async () => {
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await setup.end();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('隔离 PostgreSQL 每日要闻阅读', { concurrency: 1 }, () => {
  test('030 迁移建立 tenant + user + newsId 唯一表达式索引', async () => {
    assert.ok(applied.includes('030_news_read_unique.sql'));
    const index = await get(`SELECT indexdef FROM pg_indexes
      WHERE schemaname = current_schema() AND indexname = 'idx_learning_daily_news_read_unique'`);
    assert.ok(index);
    assert.match(index.indexdef, /UNIQUE INDEX/);
    assert.match(index.indexdef, /tenant_id, user_id/);
    assert.match(index.indexdef, /\(payload_json\)::jsonb ->> 'newsId'::text/);
    assert.match(index.indexdef, /daily_news_read/);
  });

  test('不存在、跨租户、过期、超未来窗口、手工新闻、非学生和未加入课程均拒绝', async () => {
    const cases = [
      ['不存在要闻', student, 'news-read-missing', joinedCourseId, 404],
      ['跨租户要闻', student, 'news-read-other-tenant', joinedCourseId, 404],
      ['过期要闻', student, 'news-read-expired', joinedCourseId, 404],
      ['超出未来窗口', student, 'news-read-too-future', joinedCourseId, 404],
      ['手工新闻', student, 'news-read-manual', joinedCourseId, 404],
      ['教师', teacher, validNewsId, joinedCourseId, 403],
      ['管理员', admin, validNewsId, joinedCourseId, 403],
      ['未加入课程', student, validNewsId, otherCourseId, 403],
      ['无课程学生', unenrolledStudent, validNewsId, joinedCourseId, 403],
      ['缺少显式课程', student, validNewsId, undefined, 422],
    ];
    for (const [label, user, id, courseId, status] of cases) {
      await assert.rejects(() => recordNewsRead(user, id, { courseId }),
        (error) => error.status === status, label);
    }
    assert.equal(Number((await get('SELECT COUNT(*) AS count FROM learning_events')).count), 0);
  });

  test('真实采集新闻成功，payload 完全来自服务端新闻而非客户端', async () => {
    const result = await recordNewsRead(student, validNewsId, {
      courseId: ` ${joinedCourseId} `,
      title: '伪造标题', url: 'https://forged.test/', category: 'campus',
      sourceName: '伪造来源', publishedAt: '2000-01-01T00:00:00.000Z', chapter: '伪造章节',
      type: 'progress', user_id: teacher.id, tenant_id: otherTenantId,
      payload: { kind: 'forged', newsId: 'news-read-manual' },
    });
    const row = await get('SELECT * FROM learning_events WHERE id = ?', result.id);
    const expected = {
      kind: 'daily_news_read', action: 'read', newsId: validNewsId,
      title: `权威要闻-${validNewsId}`, category: 'youth', sourceName: '中国青年网',
      url: `https://www.news.cn/202611/${validNewsId}.htm`, publishedAt: validPublishedAt, chapter: '第六章',
    };
    assert.equal(row.tenant_id, tenantId);
    assert.equal(row.user_id, student.id);
    assert.equal(row.course_id, joinedCourseId);
    assert.equal(row.type, 'review');
    assert.equal(row.chapter, '第六章');
    assert.deepEqual(JSON.parse(row.payload_json), expected);
    assert.deepEqual(result, { id: row.id, chapter: '第六章', ...expected, createdAt: row.created_at });
    assert.doesNotMatch(row.payload_json, /伪造|forged\.test|news-read-manual/);
  });

  test('并发和顺序重复阅读都只返回已有的一条记录', async () => {
    const existing = await get(`SELECT id FROM learning_events
      WHERE tenant_id = ? AND user_id = ? AND payload_json::jsonb ->> 'newsId' = ?`,
    tenantId, student.id, validNewsId);
    const results = await Promise.all(Array.from({ length: 8 }, () => recordNewsRead(student, validNewsId, {
      courseId: joinedCourseId, title: '重复请求不覆盖', category: 'politics',
    })));
    assert.ok(results.every((row) => row.id === existing.id));
    const repeated = await recordNewsRead(student, validNewsId, { courseId: joinedCourseId });
    assert.equal(repeated.id, existing.id);
    assert.equal(Number((await get(`SELECT COUNT(*) AS count FROM learning_events
      WHERE tenant_id = ? AND user_id = ? AND payload_json::jsonb ->> 'newsId' = ?`,
    tenantId, student.id, validNewsId)).count), 1);

    await assert.rejects(() => run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json)
      VALUES (?, ?, ?, ?, 'review', '', ?)`, randomUUID(), tenantId, joinedCourseId, student.id,
    JSON.stringify({ kind: 'daily_news_read', newsId: validNewsId })), (error) => error.code === '23505');
    assert.equal(Number((await get(`SELECT COUNT(*) AS count FROM learning_events
      WHERE tenant_id = ? AND user_id = ? AND payload_json::jsonb ->> 'newsId' = ?`,
    tenantId, student.id, validNewsId)).count), 1);
  });
});

test('前端阅读记录只调用专用 API 并提交显式 courseId，不再 DB.add', async () => {
  const source = fs.readFileSync(new URL('../public/assets/app.daily.js', import.meta.url), 'utf8');
  const requests = [];
  const response = { id: 'read-event', newsId: validNewsId, kind: 'daily_news_read', createdAt: '2026-11-26T00:00:00.000Z' };
  const context = {
    console, Date, Intl, URL, Map, Set, Object, Array, String, Number,
    state: {
      role: 'student', user: { accountType: 'student' }, courseId: joinedCourseId,
      data: { courses: [{ id: otherCourseId }], materials: [], news_reads: [] },
    },
    PAGES_T: {}, PAGES_S: {}, AFTER: {},
    document: { querySelector: () => null, addEventListener: () => {} },
    $: () => null,
    head: (title) => `<h1>${title}</h1>`,
    esc: (value) => String(value ?? ''),
    toast: () => {},
    api: async (url, options) => { requests.push({ url, options }); return response; },
    DB: { add: async () => { throw new Error('阅读记录不得再通过通用 DB.add 写入'); } },
  };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'app.daily.js' });
  vm.runInContext(`dailyNewsState.items = dailyNewsSanitizeItems(${JSON.stringify([{
    id: validNewsId, title: '客户端标题', category: 'youth', sourceName: '客户端来源',
    publishedAt: validPublishedAt, url: 'https://client.test/news', chapter: '',
  }])}); dailyNewsState.status = 'ready'; dailyNewsState.role = 'student';`, context);
  await context.dailyNewsRecordRead(validNewsId);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, `/api/news/${validNewsId}/read`);
  assert.equal(requests[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(requests[0].options.body), { courseId: joinedCourseId });
  assert.equal(context.state.data.news_reads.length, 1);
  assert.equal(context.state.data.news_reads[0], response);
  assert.doesNotMatch(source, /DB\.add\('learning_events'/);
});
