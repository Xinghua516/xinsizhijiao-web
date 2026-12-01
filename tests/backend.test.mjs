import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { config } from '../server/config.mjs';
import pg from 'pg';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xszj-test-'));
const schema = 'xszj_test_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query('CREATE SCHEMA ' + schema);
config.dbSchema = schema;
if (!config.dbSchema.startsWith('xszj_test_')) throw new Error('测试必须使用隔离 schema，禁止写入业务库');
config.nodeEnv = 'test';
config.uploadDir = path.join(tempDir, 'uploads');
config.aiProvider = 'demo';
process.env.UPLOAD_DIR = path.join(tempDir, 'uploads');
process.env.AI_PROVIDER = 'demo';
process.env.SESSION_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

const { closeDb, all, get, run, transaction, migrate } = await import('../server/db.mjs');
await migrate();
const { seedDatabase, databaseSummary, ensureDatabase, bootstrapProductionAdmin } = await import('../server/seed.mjs');
const { demoUser, hashPassword, verifyPassword, loginUser, createSession, sessionUser, destroySession, publicUser, requestTeacherRole, activateStudentAccount, requestPasswordReset, resetPassword } = await import('../server/auth.mjs');
const { adminCreateRow, adminCreateUser, adminDeleteRow, adminExecuteSql, adminTableRows, adminTables, adminUpdateRow, adminUpdateUser, adminUsers, adminResetPassword, createStudentActivation, adminOverview, adminPlatformSettings, adminUpdatePlatformSettings, adminColleges, adminCreateCollege, adminUpdateCollege, adminDeleteCollege, adminOnlineUsers, adminDeleteUser } = await import('../server/services/admin.mjs');
const { bootstrap, knowledgeSearch, metaForTenant, news } = await import('../server/services/platform.mjs');
const { storeNews } = await import('../scripts/news/fetch.mjs');
const { createNote, getNote, updateNote, knowledgeGraph, createKnowledgeDocument, attachNoteSource, listKnowledgeDocuments, listNoteRevisions, restoreNoteRevision } = await import('../server/services/knowledge.mjs');
const { addChatMessage, assertChatSession, assertDebateRoundLimit, calendarEvents, chatHistory, createAnswer, createChatSession, createRow, deleteRow, finalizeSubmission, listAnswers, listSubmissionRevisions, listSessionAttendance, saveAttendance, saveSessionAttendance, submitAssignment, updateRow } = await import('../server/services/crud.mjs');
const { createFile, deleteFile, filePath, getFile, listFiles } = await import('../server/services/files.mjs');
const { runDueNotifications } = await import('../server/services/jobs.mjs');
const { isoDateInZone } = await import('../server/services/learning-common.mjs');
const { listCourseReviewPlans } = await import('../server/services/course-review.mjs');
const { notify } = await import('../server/services/notifications.mjs');
const { studentLearningAnalysis } = await import('../server/services/learning-analysis.mjs');
const { chat, generatePaper, reviewSubmission, providerInfo } = await import('../server/services/ai.mjs');
const { headObject } = await import('../server/services/object-storage.mjs');
const { examLearningSummary, examResultsCsv, exportExamResultsCsv } = await import('../server/services/exam-scores.mjs');
const { createMediaLink, listCourseMedia, publishMedia, playbackMedia, saveMediaProgress } = await import('../server/services/media.mjs');
const { completeRemedialTask, listRemedialTasks, reviewRemedialCompletion, getRemedialCompletionFile } = await import('../server/services/remedial.mjs');
const { createFieldworkRoute, publishFieldworkRoute, getFieldworkSelection, setFieldworkSelection, playbackFieldworkMap, submitFieldwork, listFieldworkSubmissions, getFieldworkSubmissionFile } = await import('../server/services/fieldwork.mjs');
const { configurePreclass, preclassSummary, savePreclassResponse } = await import('../server/services/preclass.mjs');
const { sessionLearningStatus } = await import('../server/services/learning-status.mjs');
const knowledgeSource = JSON.parse(fs.readFileSync(path.resolve('data/knowledge/knowledge.json'), 'utf8'));
const publicKnowledgeCatalog = JSON.parse(fs.readFileSync(path.resolve('data/knowledge/public-catalog.json'), 'utf8'));

test.after(async () => {
  await closeDb();
  await setup.query('DROP SCHEMA ' + schema + ' CASCADE');
  await setup.end();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('数据库迁移与演示种子完整', async () => {
  const result = await seedDatabase({ force: true });
  assert.equal(result.students, 275);
  assert.equal((await loginUser('teacher@xszj.edu.cn', '123456', 'demo')).accountType, 'teacher');
  assert.equal((await loginUser('student@xszj.edu.cn', '123456', 'demo')).accountType, 'student');
  assert.equal(result.classes, 7);
  assert.equal(result.knowledgePassages, knowledgeSource.passages.length);
  const second = await seedDatabase();
  assert.equal(second.knowledgePassages, knowledgeSource.passages.length);
  const sourceRef = await get("SELECT id, note_id, source_id FROM knowledge_note_sources WHERE tenant_id = 'demo' AND source_type = 'passage' ORDER BY id LIMIT 1");
  const sourceDocument = await get('SELECT id FROM knowledge_documents WHERE tenant_id = ? ORDER BY id LIMIT 1', 'demo');
  assert.ok(sourceRef && sourceDocument);
  await run("UPDATE knowledge_documents SET checksum = 'forced-isolated-test-refresh' WHERE id = ?", sourceDocument.id);
  await seedDatabase();
  assert.ok(await get("SELECT id FROM knowledge_note_sources WHERE tenant_id = ? AND note_id = ? AND source_type = 'passage' AND source_id = ?", 'demo', sourceRef.note_id, sourceRef.source_id), '重新构建课件片段后必须保留有效笔记来源');
  const summary = await databaseSummary();
  assert.equal(summary.users, 278);
  assert.equal(summary.attendance, 7);
  assert.equal(summary.news_items, 0);
  assert.equal(summary.knowledge_passages, knowledgeSource.passages.length);
});

test('033 将日历提醒的状态与时间从标题迁移到详情', async () => {
  const courseId = 'reminder-copy-course-' + randomUUID();
  await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)', courseId, 'demo', 'demo-teacher', '提醒文案规范化测试');
  try {
    const rows = [
      ['reminder-copy-a', '物联2402班 12月28日后 · 时间待定', '2026-12-28'],
      ['reminder-copy-b', '网络2401班 11月30日考试', '2026-11-30'],
      ['reminder-copy-c', '数控2671班 课程提醒', '2026-09-03'],
    ];
    for (const [id, title, schedule] of rows) {
      await run('INSERT INTO reminders(id, tenant_id, course_id, owner_id, kind, title, detail, schedule) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, 'demo', courseId, 'demo-teacher', 'calendar', title, id === 'reminder-copy-c' ? '持续授课 · 2026-09-03' : '', schedule);
    }
    await run(fs.readFileSync(path.resolve('server/migrations/033_normalize_calendar_reminders.sql'), 'utf8'));
    const ongoing = await get('SELECT title, detail FROM reminders WHERE id = ?', rows[0][0]);
    const exam = await get('SELECT title, detail FROM reminders WHERE id = ?', rows[1][0]);
    const normalized = await get('SELECT title, detail FROM reminders WHERE id = ?', rows[2][0]);
    assert.equal(ongoing.title, '物联2402班 课程提醒');
    assert.match(ongoing.detail, /持续授课/);
    assert.equal(exam.title, '网络2401班 考试提醒');
    assert.match(exam.detail, /11月30日考试/);
    assert.deepEqual(normalized, { title: '数控2671班 课程提醒', detail: '持续授课 · 2026-09-03' });
  } finally {
    await run("DELETE FROM reminders WHERE id IN ('reminder-copy-a','reminder-copy-b','reminder-copy-c')");
    await run('DELETE FROM courses WHERE id = ?', courseId);
  }
});

test('数据库复合外键拒绝跨课程班级归属和失效知识来源', async () => {
  const courseId = 'fk-course-' + randomUUID();
  const classId = 'fk-class-' + randomUUID();
  const studentId = (await get("SELECT user_id FROM class_members WHERE class_id <> 'class-01' ORDER BY user_id LIMIT 1")).user_id;
  await assert.rejects(() => transaction(async () => {
    await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)', courseId, 'demo', 'demo-teacher', '完整性隔离测试');
    await run('INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES (?, ?, ?, ?, ?)', classId, 'demo', courseId, '完整性隔离测试', classId);
    await run('INSERT INTO class_members(tenant_id, course_id, class_id, user_id, student_no) VALUES (?, ?, ?, ?, ?)', 'demo', courseId, 'class-01', studentId, 'FK-' + randomUUID());
  }), (error) => error.code === '23503');
  const note = await get('SELECT id FROM knowledge_notes WHERE tenant_id = ? ORDER BY id LIMIT 1', 'demo');
  assert.ok(note);
  await assert.rejects(() => run('INSERT INTO knowledge_note_sources(id, tenant_id, note_id, source_type, source_id) VALUES (?, ?, ?, ?, ?)', randomUUID(), 'demo', note.id, 'passage', 'missing-passage-' + randomUUID()), (error) => error.code === '23503');
});

test('生产启动只校验已发布迁移并使用显式正式管理员引导', async () => {
  await seedDatabase();
  const previousNodeEnv = config.nodeEnv;
  config.nodeEnv = 'production';
  try {
    await assert.rejects(() => seedDatabase(), /生产环境禁止写入演示种子/);
    const email = `initial-admin-${randomUUID()}@example.edu.cn`;
    const created = await bootstrapProductionAdmin({ email, password: 'production-bootstrap-password-2026', name: '隔离管理员' });
    assert.equal(created.created, true);
    const replay = await bootstrapProductionAdmin({ email, password: 'ignored-password-does-not-reset', name: '不可覆盖' });
    assert.equal(replay.created, false);
    assert.equal(replay.userId, created.userId);
    assert.deepEqual((await all('SELECT role FROM user_roles WHERE user_id = ? ORDER BY role', created.userId)).map((row) => row.role), ['admin']);
    await assert.rejects(() => ensureDatabase(), /仍有演示租户/);
    await run("UPDATE tenants SET is_demo = 0 WHERE id = 'demo'");
    assert.deepEqual(await ensureDatabase(), []);
    await run("UPDATE tenants SET is_demo = 1 WHERE id = 'demo'");
    assert.equal((await get("SELECT is_demo FROM tenants WHERE id = 'default'")).is_demo, 0);
  } finally {
    config.nodeEnv = previousNodeEnv;
  }
});
test('密码哈希、登录与会话校验，禁用账号不能登录或新建会话', async () => {
  const hash = hashPassword('123456');
  assert.equal(verifyPassword('123456', hash), true);
  assert.equal(verifyPassword('wrong', hash), false);
  const user = await loginUser('teacher@xszj.edu.cn', '123456', 'demo');
  assert.ok(user.roles.includes('teacher'));
  const session = await createSession(user.id);
  const restored = await sessionUser(session.token);
  assert.equal(restored.id, user.id);
  await run("UPDATE users SET status = 'disabled' WHERE id = ? AND tenant_id = ?", user.id, user.tenantId);
  await assert.rejects(() => loginUser('teacher@xszj.edu.cn', '123456', 'demo'), (error) => error.status === 401);
  await assert.rejects(() => createSession(user.id), (error) => error.status === 401);
  await run("UPDATE users SET status = 'active' WHERE id = ? AND tenant_id = ?", user.id, user.tenantId);
});

test('不同标签页会话令牌互相独立，退出一个不影响另一个', async () => {
  const teacher = await loginUser('teacher@xszj.edu.cn', '123456', 'demo');
  const student = await loginUser('student@xszj.edu.cn', '123456', 'demo');
  const teacherTab = await createSession(teacher.id);
  const studentTab = await createSession(student.id);
  assert.equal((await sessionUser(teacherTab.token)).id, teacher.id);
  assert.equal((await sessionUser(studentTab.token)).id, student.id);
  await destroySession(teacherTab.token);
  assert.equal(await sessionUser(teacherTab.token), null);
  assert.equal((await sessionUser(studentTab.token)).id, student.id);
  await destroySession(studentTab.token);
});

test('登录邮箱别名映射到同一教师账号', async () => {
  const canonical = await loginUser('teacher@xszj.edu.cn', '123456', 'demo');
  const alias = await loginUser('teacher@sxzj.edu.cn', '123456', 'demo');
  assert.equal(alias.id, canonical.id);
  assert.equal(alias.accountType, 'teacher');
  assert.equal(alias.name, canonical.name);
  const canonicalHome = await bootstrap(canonical);
  const aliasHome = await bootstrap(alias);
  assert.deepEqual(aliasHome.courses.map((course) => course.id), canonicalHome.courses.map((course) => course.id));
  await assert.rejects(() => loginUser('teacher@sxzj.edu.cn', 'wrong-password', 'demo'),
    (error) => error.status === 401);
  assert.equal((await all("SELECT id FROM users WHERE tenant_id = 'demo' AND lower(email) = 'teacher@sxzj.edu.cn'")).length, 0);
});

test('bootstrap 返回动态业务数据与知识库', async () => {
  const user = await demoUser();
  const data = await bootstrap(user);
  assert.equal(data.courses.length, 3);
  assert.equal(data.students.length, 276);
  assert.equal(data.attendance.length, 7);
  assert.equal(data.knowledge.passages.length, publicKnowledgeCatalog.counts.passages);
  assert.equal(data.knowledge.graphNodes, undefined);
  assert.equal(data.knowledge.graphLinks, undefined);
  assert.equal(data.dashboard.counts.courses, 3);
  assert.equal(data.meta.courseChapters.length, 19);
});

test('学情分析出勤率来自考勤表并返回数据库中的学生报告分析', async () => {
  const teacher = await demoUser();
  const student = await get(`SELECT u.id, u.name, cm.student_no, c.name AS class_name
    FROM class_members cm JOIN users u ON u.id = cm.user_id JOIN classes c ON c.id = cm.class_id
    WHERE cm.tenant_id = 'demo' AND cm.course_id = 'course-101' ORDER BY cm.student_no LIMIT 1`);
  const eventId = 'report-analysis-test-' + randomUUID();
  await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
    VALUES (?, 'demo', 'course-101', ?, 'report_analysis', '社会实践调研', ?, now())`,
  eventId, student.id, JSON.stringify({
    studentName: student.name, studentNo: student.student_no, className: student.class_name,
    reportFile: '测试报告.docx', reportTitle: '习近平新时代中国特色社会主义思想在浙江的实践',
    tag: '调研报告分析', summary: '报告采用文献调研法，能够结合理论文本与公开数据展开分析。',
    strengths: ['材料来源清晰'], suggestions: ['补充一手调研'],
    attendance: { total: 1, present: 1, leave: 0, absent: 0, rate: 100, records: [] },
  }));
  const data = await bootstrap(teacher);
  for (const key of ['attendance', 'interaction', 'practice', 'preview']) {
    assert.ok(Number.isFinite(data.analytics.rates[key]));
    assert.ok(data.analytics.rates[key] >= 0 && data.analytics.rates[key] <= 100);
  }
  const report = data.analytics.reportAnalyses.find((item) => item.studentId === student.id);
  assert.ok(report);
  assert.equal(report.reportFile, '测试报告.docx');
  assert.equal(report.summary, '报告采用文献调研法，能够结合理论文本与公开数据展开分析。');
});

test('学生学情分析按账号返回真实考核指标并关联报告', async () => {
  const teacher = await demoUser();
  const student = await get(`SELECT u.id, u.name, u.student_no, cm.student_no AS roster_no
    FROM class_members cm JOIN users u ON u.id = cm.user_id
    WHERE cm.tenant_id = 'demo' AND cm.course_id = 'course-101' AND u.account_type = 'student'
    ORDER BY cm.student_no LIMIT 1`);
  const reportId = 'report-analysis-linked-' + randomUUID();
  await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
    VALUES (?, 'demo', 'course-101', ?, 'report_analysis', '社会实践调研', ?, now())`,
  reportId, student.id, JSON.stringify({
    studentName: student.name, studentNo: student.roster_no, className: '测试班',
    reportFile: '账号关联报告.docx', reportTitle: '真实账号关联测试',
    tag: '账号关联', summary: '该报告分析由学生账号关联。', strengths: [], suggestions: [],
  }));
  const data = await studentLearningAnalysis(teacher, 'course-101', student.id);
  assert.equal(data.student.id, student.id);
  assert.equal(data.student.studentNo, student.student_no || '');
  assert.equal(data.metrics.length, 6);
  assert.deepEqual(data.metrics.map((metric) => metric.key), ['preclass', 'preclassQuestions', 'attendance', 'questions', 'assignments', 'remedial']);
  assert.deepEqual([...new Set(data.metrics.map((metric) => metric.stage))], ['pre', 'in', 'post']);
  for (const metric of data.metrics) {
    if (metric.value != null) assert.ok(Number.isFinite(metric.value));
    if (metric.denominator != null) assert.ok(Number(metric.denominator) >= Number(metric.numerator));
  }
  assert.equal(data.report.reportFile, '账号关联报告.docx');
  assert.match(data.metricNote, /数据库/);
});

test('后建班级回填真实学生，答复 DTO 保留编辑 ID，学习事件不再伪造分数', async () => {
  const teacher = await demoUser();
  const student = await publicUser(await get("SELECT * FROM users WHERE tenant_id = 'demo' AND email = 'student@xszj.edu.cn'"));
  const suffix = randomUUID();
  const cls = await createRow('classes', teacher, { name: '后建回填班' + suffix, code: 'BACKFILL-' + suffix, course_id: 'course-101' });
  const expected = await get(`SELECT COUNT(*)::int AS count FROM course_members cm JOIN users u ON u.id = cm.user_id
    WHERE cm.tenant_id = 'demo' AND cm.course_id = 'course-101' AND cm.role = 'student'
      AND u.account_type = 'student' AND u.status = 'active'`);
  const actual = await get(`SELECT COUNT(*)::int AS count FROM class_members WHERE tenant_id = 'demo' AND class_id = ?`, cls.id);
  assert.equal(actual.count, expected.count);
  const missingNumbers = await get(`SELECT COUNT(*)::int AS count FROM class_members cm JOIN users u ON u.id = cm.user_id
    WHERE cm.tenant_id = 'demo' AND cm.class_id = ? AND COALESCE(NULLIF(cm.student_no, ''), NULLIF(u.student_no, '')) = ''`, cls.id);
  assert.equal(missingNumbers.count, 0, '后建班级回填不能丢失真实学号');
  const question = await createRow('questions', student, { course_id: 'course-101', class_id: 'class-01', question: '答复编辑回归-' + suffix });
  const answer = await createAnswer(teacher, question.id, '真实答复内容');
  const payload = await bootstrap(teacher);
  const dto = payload.questions.find((row) => row.id === question.id);
  assert.equal(dto.answer.id, answer.id);
  assert.equal(dto.answer.content, '真实答复内容');
  await createRow('learning_events', student, { type: 'preview', course_id: 'course-101', payload: {} });
  const event = await get(`SELECT payload_json FROM learning_events WHERE tenant_id = 'demo' AND user_id = ? AND type = 'preview'
    ORDER BY created_at DESC LIMIT 1`, student.id);
  assert.equal(Object.hasOwn(JSON.parse(event.payload_json), 'score'), false);
});

test('时政速览只读采集新闻，按租户和原文链接幂等保存', async () => {
  const user = await demoUser();
  const item = {
    title: '自动采集新闻测试', point: '简短摘要', source: '央视网', sourceUrl: 'https://news.cctv.com/',
    url: 'https://news.cctv.com/test/unique-news-item.shtml', publishedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  };
  await run(`INSERT INTO news_items(id, tenant_id, title, source, url, published_at, origin)
    VALUES ('manual-news-test', ?, '旧种子新闻', '旧来源', 'https://example.test/manual-news', '2026-11-01', 'manual')`, user.tenantId);
  await storeNews([item]);
  await storeNews([{ ...item, title: '自动采集新闻测试（已更新）' }]);
  const visible = await news(user, 20);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].title, '自动采集新闻测试（已更新）');
  assert.equal(visible[0].source, '央视网');
  assert.equal((await get("SELECT origin FROM news_items WHERE id = 'manual-news-test'")).origin, 'manual');
  assert.equal((await all('SELECT tenant_id, url FROM news_items WHERE url = ?', item.url)).length, 2);
});

test('bootstrap 批量返回每个问题的最新答复并使用复合索引', async () => {
  const user = await demoUser();
  const question = await get("SELECT id FROM questions WHERE tenant_id = ? AND status = '已回答' LIMIT 1", user.tenantId);
  assert.ok(question);
  await run('INSERT INTO answers(id, tenant_id, question_id, teacher_id, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    'answer-latest-query-test', user.tenantId, question.id, user.id, '较新的答复', '2099-01-01T00:00:00.000Z');

  const payload = await bootstrap(user);
  assert.equal(payload.questions.find((item) => item.id === question.id)?.answer?.content, '较新的答复');

  const plan = await all(`EXPLAIN (COSTS OFF) SELECT id FROM answers
    WHERE question_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`, question.id);
  assert.ok(plan.some((row) => row['QUERY PLAN'].includes('idx_answers_question_latest')));
});
test('完整课程知识库覆盖多来源并支持溯源检索', async () => {
  const user = await demoUser();
  assert.equal(knowledgeSource.meta.slides, 1271);
  assert.equal(knowledgeSource.meta.questions, 68);
  assert.ok(knowledgeSource.meta.documents >= 35);
  assert.ok(knowledgeSource.meta.reports >= 13);
  const hits = await knowledgeSearch(user, '中国式现代化的本质要求', 6);
  assert.ok(hits.length >= 3);
  assert.ok(hits.every((hit) => hit.locator && hit.documentTitle && hit.sourceType));
  assert.ok(hits.some((hit) => hit.sourceType === 'textbook' || hit.sourceType === 'courseware'));
  const answer = await chat({ user, purpose: 'qa', messages: [{ role: 'user', content: '中国式现代化的本质要求是什么？' }] });
  assert.ok(answer.sources.every((source) => !String(source.label ?? source).includes('第0页')));
  assert.ok(answer.sources.some((source) => source.passageId && source.kind === 'knowledge'));
});

test('知识笔记支持 Markdown、标签与双向链接', async () => {
  const user = await demoUser();
  const note = await createNote(user, { title: '测试现代化', content: '# 测试\n与[[中国式现代化]]相关', tags: ['测试'], folder: '第二章' });
  assert.equal(note.title, '测试现代化');
  assert.deepEqual(note.tags, ['测试']);
  const linked = await getNote(user, note.id);
  assert.ok(linked.outgoing.some((item) => item.target_title === '中国式现代化'));
  const updated = await updateNote(user, note.id, { content: '# 更新\n与[[高质量发展]]相关' });
  assert.equal(updated.outgoing[0].target_title, '高质量发展');
  const graph = await knowledgeGraph(user);
  const courseGraph = await knowledgeGraph(user, { courseId: 'course-101' });
  assert.ok(courseGraph.notes.every((note) => note.course_id === 'course-101'));
  assert.ok(graph.notes.some((item) => item.id === note.id));
});

test('管理员接口要求管理员角色', async () => {
  const teacher = await demoUser();
  await assert.rejects(() => adminTables(teacher), /权限/);
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const tables = await adminTables(admin);
  assert.ok(tables.some((table) => table.name === 'knowledge_notes'));
  assert.equal(tables.find((table) => table.name === 'users').protected, true);
  assert.ok((await adminUsers(admin)).some((user) => user.email === 'admin@xszj.edu.cn'));
});

test('SQL 控制台拦截危险语句并要求写确认', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const select = await adminExecuteSql(admin, { sql: "SELECT id, title FROM knowledge_notes WHERE tenant_id = 'demo' LIMIT 5;" });
  assert.equal(select.kind, 'select');
  await assert.rejects(() => adminExecuteSql(admin, { sql: 'DROP TABLE materials;' }), /仅允许/);
  await assert.rejects(() => adminExecuteSql(admin, { sql: 'SELECT 1; SELECT 2;' }), /单条/);
  await assert.rejects(() => adminExecuteSql(admin, { sql: 'SELECT * FROM materials;' }), /租户/);
  await assert.rejects(() => adminExecuteSql(admin, { sql: "UPDATE materials SET adopted = 1 WHERE id = 'material-301';", confirmWrite: true }), /数据表|行级/);
});

test('管理员行级 CRUD 可操作知识笔记', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  await adminCreateRow(admin, 'knowledge_notes', {
    tenant_id: 'demo', course_id: 'course-101', title: '管理员测试笔记', content_md: '测试',
    tags_json: '[]', folder: '测试', created_by: admin.id,
  });
  const data = await adminTableRows(admin, 'knowledge_notes', { query: '管理员测试笔记' });
  const row = data.rows.find((item) => item.title === '管理员测试笔记');
  assert.ok(row);
  await adminDeleteRow(admin, 'knowledge_notes', { id: row.id });
});

test('新闻表只允许采集脚本写入，管理员通用 CRUD 只读', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  assert.equal((await adminTables(admin)).find((table) => table.name === 'news_items').protected, true);
  const id = 'admin-news-readonly-' + randomUUID();
  await run(`INSERT INTO news_items(id, tenant_id, title, source, url, published_at, origin)
    VALUES (?, 'demo', '管理员只读新闻测试', '央视网', ?, '2026-11-26T00:00:00.000Z', 'manual')`, id, `https://news.cctv.com/${id}.shtml`);
  const data = await adminTableRows(admin, 'news_items', { query: '管理员只读新闻测试' });
  assert.ok(data.rows.some((row) => row.id === id));
  await assert.rejects(() => adminCreateRow(admin, 'news_items', { tenant_id: 'demo', title: '禁止手工新增' }), error => error.status === 403);
  await assert.rejects(() => adminUpdateRow(admin, 'news_items', { id, title: '禁止手工修改' }), error => error.status === 403);
  await assert.rejects(() => adminDeleteRow(admin, 'news_items', { id }), error => error.status === 403);
  assert.ok(await get('SELECT id FROM news_items WHERE id = ?', id));
});

test('AI Provider 与组卷结果可校验', async () => {
  const user = await demoUser();
  assert.equal(providerInfo().provider, 'demo');
  const suffix = randomUUID();
  await createRow('question_bank', user, { course_id: 'course-101', stem: '组卷题库上下文-' + suffix, qtype: '简答题', answer: '真实题库答案', knowledge: '课程知识点' });
  await createRow('materials', user, { course_id: 'course-101', title: '组卷素材上下文-' + suffix, chapter: '第一章', content: '真实备课素材内容', adopted: true });
  const result = await generatePaper({ user, course: '习近平新时代中国特色社会主义思想概论', term: '2026-2027学年第一学期', counts: { single: 2, multi: 0, blank: 0, judge: 0, short: 0, essay: 0 }, courseId: 'course-101' });
  assert.equal(result.data.single.length, 2);
  assert.ok(result.data.single.every((item) => item.stem && item.answer));
  assert.ok(result.sources.some((source) => source.includes('课程题库')));
  assert.ok(result.sources.some((source) => source.includes('备课素材')));
  const payload = await bootstrap(user);
  assert.ok(payload.question_bank.every((row) => row.course_id));
  assert.ok(payload.materials.every((row) => row.course_id));
  assert.ok(payload.papers.every((row) => row.course_id));
});

test('学生提交实践报告可持久化并更新', async () => {
  const studentId = (await get("SELECT cm.user_id FROM class_members cm WHERE cm.class_id = (SELECT class_id FROM assignments WHERE id = 'assignment-501') LIMIT 1")).user_id;
  const user = await publicUser(await get('SELECT * FROM users WHERE id = ?', studentId));
  const first = await submitAssignment(user, 'assignment-501', '第一版报告：结合理论与材料分析共同富裕。');
  assert.equal(first.status, 'submitted');
  const second = await submitAssignment(user, 'assignment-501', '第二版报告：补充理论框架与权威来源。');
  assert.equal(second.id, first.id);
  const parallel = await Promise.all([
    submitAssignment(user, 'assignment-501', '并发提交版本 A'),
    submitAssignment(user, 'assignment-501', '并发提交版本 B'),
  ]);
  assert.ok(parallel.every((row) => row.id === first.id));
  const current = await get('SELECT revision FROM submissions WHERE tenant_id = ? AND assignment_id = ? AND user_id = ?', user.tenantId, 'assignment-501', user.id);
  assert.equal(current.revision, Number(second.revision) + 2);
  const history = await all("SELECT revision FROM content_revisions WHERE tenant_id = ? AND entity_type = 'submission' AND entity_id = ? ORDER BY revision", user.tenantId, first.id);
  assert.equal(new Set(history.map((row) => row.revision)).size, history.length);
  assert.match(second.content, /第二版/);
  const teacher = await demoUser();
  const draft = await createRow('assignments', teacher, { title: '未发布实践任务', course_id: 'course-101', status: 'draft' });
  await assert.rejects(() => submitAssignment(user, draft.id, '不应提交草稿'), error => error.status === 409 && error.code === 'ASSIGNMENT_NOT_PUBLISHED');
  assert.equal((await bootstrap(user)).assignments.some((item) => item.assignment_id === draft.id), false);
});

test('AI 验收返回结构化结果并写回提交记录', async () => {
  const user = await demoUser();
  const result = await reviewSubmission({ user, submissionId: 'submission-1', rubric: { 理论依据: 40, 材料结合: 30, 论证逻辑: 30 } });
  assert.equal(typeof result.score, 'number');
  assert.equal(typeof result.passed, 'boolean');
  assert.ok(Array.isArray(result.issues));
});

test('账号由管理员创建、账号类型绑定账号本体且禁止自助升权', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const teacherEmail = 'issued-' + Date.now() + '@example.edu.cn';
  const teacher = await adminCreateUser(admin, { name: '管理员发放教师', email: teacherEmail, dept: '思政教研室', password: 'Teach8er', accountType: 'teacher' });
  assert.equal(teacher.accountType, 'teacher');
  assert.equal(teacher.status, 'active');
  assert.deepEqual(teacher.roles, ['teacher']);
  assert.equal('password' in teacher, false);
  assert.equal((await loginUser(teacherEmail, 'Teach8er', 'demo', { mode: 'admin' })).accountType, 'teacher');
  const studentEmail = 'issued-student-' + Date.now() + '@example.edu.cn';
  const student = await adminCreateUser(admin, { name: '管理员发放学生', email: studentEmail, password: 'Student8', accountType: 'student', studentNo: '88' + randomUUID().replace(/\D/g, '').slice(0, 6) });
  assert.equal(student.accountType, 'student');
  assert.equal((await loginUser(studentEmail, 'Student8', 'demo')).accountType, 'student');
  await assert.rejects(() => requestTeacherRole(student, '申请教师角色'), (error) => error.status === 410 && error.code === 'ACCOUNT_SELF_SERVICE_DISABLED');
  await assert.rejects(() => adminCreateUser(admin, { name: '无效类型', email: 'invalid-' + Date.now() + '@example.edu.cn', password: 'Student8', accountType: 'staff' }),
    (error) => error.status === 422);
  await assert.rejects(() => adminUpdateUser(admin, teacher.id, { accountType: 'student', roles: ['student', 'teacher'] }),
    (error) => error.status === 422);
  const listed = (await adminUsers(admin)).find((item) => item.id === teacher.id);
  assert.deepEqual(Object.keys(listed).sort(), ['accountType', 'activationRequired', 'collegeId', 'collegeName', 'createdAt', 'dept', 'email', 'id', 'name', 'status', 'studentNo'].sort());
  assert.equal(listed.accountType, 'teacher');
  assert.equal(listed.activationRequired, false);
  await assert.rejects(() => adminCreateUser(admin, { name: '重复账号', email: teacherEmail.toUpperCase(), password: 'Student8', accountType: 'student', studentNo: '89' + randomUUID().replace(/\D/g, '').slice(0, 6) }),
    (error) => error.status === 409);
  const session = await createSession(teacher.id);
  await adminUpdateUser(admin, teacher.id, { accountType: 'student', roles: ['student'], studentNo: '96' + randomUUID().replace(/\D/g, '').slice(0, 6) });
  assert.equal((await sessionUser(session.token)), null);
  assert.deepEqual((await all('SELECT role FROM user_roles WHERE tenant_id = ? AND user_id = ?', 'demo', teacher.id)).map((row) => row.role), ['student']);
});

test('学院 CRUD 与账号发放、编辑、删除取消关联', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const suffix = randomUUID();
  const college = await adminCreateCollege(admin, { name: '测试学院' + suffix, code: 'COL-' + suffix.slice(0, 6) });
  assert.ok((await adminColleges(admin)).some((row) => row.id === college.id && row.userCount === 0));
  const created = await adminCreateUser(admin, {
    name: '学院联动学生', email: 'college-student-' + suffix + '@example.edu.cn',
    accountType: 'student', studentNo: 'CS-' + suffix, password: 'College8',
  });
  const withCollege = await adminCreateUser(admin, {
    name: '学院联动教师', email: 'college-teacher-' + suffix + '@example.edu.cn',
    accountType: 'teacher', password: 'College8', collegeId: college.id,
  });
  assert.equal(withCollege.collegeId, college.id);
  assert.equal(withCollege.collegeName, '测试学院' + suffix);
  const renamed = await adminUpdateCollege(admin, college.id, { name: '改名学院' + suffix });
  assert.equal(renamed.name, '改名学院' + suffix);
  const teacherRow = (await adminUsers(admin)).find((row) => row.id === withCollege.id);
  assert.equal(teacherRow.collegeName, '改名学院' + suffix);
  const studentRow = (await adminUsers(admin)).find((row) => row.id === created.id);
  assert.equal(studentRow.collegeId, null);
  await adminUpdateUser(admin, created.id, { collegeId: college.id });
  assert.equal((await adminUsers(admin)).find((row) => row.id === created.id).collegeName, '改名学院' + suffix);
  await adminDeleteCollege(admin, college.id);
  assert.equal((await adminUsers(admin)).find((row) => row.id === created.id).collegeId, null);
});

test('管理员删除账号：会话与学生数据级联，业务历史阻断删除', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const suffix = randomUUID();
  const student = await adminCreateUser(admin, {
    name: '待删除学生', email: `delete-student-${suffix}@example.edu.cn`,
    accountType: 'student', password: 'Delete88', studentNo: 'D-' + suffix,
  });
  const session = await createSession(student.id);
  assert.ok(await sessionUser(session.token));
  await adminDeleteUser(admin, student.id);
  assert.equal(await get('SELECT id FROM users WHERE id = ? AND tenant_id = ?', student.id, 'demo'), null);
  assert.equal(await sessionUser(session.token), null);
  assert.equal(await get('SELECT id FROM sessions WHERE user_id = ?', student.id), null);
  await assert.rejects(() => adminDeleteUser(admin, admin.id), error => error.status === 409 && error.code === 'CANNOT_DELETE_SELF');
  await assert.rejects(() => adminDeleteUser({ id: 'not-admin', tenantId: 'demo', accountType: 'teacher', roles: ['teacher'] }, student.id), /权限/);

  const teacher = await adminCreateUser(admin, {
    name: '有课程教师', email: `delete-teacher-${suffix}@example.edu.cn`, accountType: 'teacher', password: 'Delete88',
  });
  const courseId = 'delete-course-' + suffix;
  await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)', courseId, 'demo', teacher.id, '删除保护课程');
  try {
    await assert.rejects(() => adminDeleteUser(admin, teacher.id),
      error => error.status === 409 && error.code === 'ACCOUNT_HAS_BUSINESS_HISTORY' && /courses/.test(error.message));
    assert.ok(await get('SELECT id FROM users WHERE id = ?', teacher.id), '被业务历史引用的账号不得删除');
  } finally {
    await run('DELETE FROM courses WHERE id = ?', courseId);
    await adminDeleteUser(admin, teacher.id);
  }
});

test('学生首次登录使用管理员一次性激活码设置密码并自动建立会话', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const email = 'activation-' + Date.now() + '@example.edu.cn';
  const studentNo = '99' + randomUUID().replace(/\D/g, '').slice(0, 6);
  const student = await adminCreateUser(admin, { name: '首次激活学生', email, dept: '测试学院', accountType: 'student', studentNo });
  assert.equal((await adminUsers(admin)).find((item) => item.id === student.id).activationRequired, true);
  await assert.rejects(() => adminUpdateUser(admin, student.id, { accountType: 'teacher', roles: ['teacher'] }),
    error => error.status === 409 && error.code === 'ACCOUNT_ACTIVATION_REQUIRED');
  const cls = await get("SELECT id, course_id FROM classes WHERE tenant_id = 'demo' ORDER BY id LIMIT 1");
  await run('INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES (?, ?, ?, ?)', 'demo', cls.course_id, student.id, 'student');
  await run('INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no) VALUES (?, ?, ?, ?, ?)', 'demo', cls.id, cls.course_id, student.id, studentNo);
  const oldSession = await createSession(student.id);
  await assert.rejects(() => loginUser(email, '', 'demo'), error => error.status === 403 && error.code === 'ACCOUNT_ACTIVATION_REQUIRED');

  const first = await createStudentActivation(admin, student.id);
  const second = await createStudentActivation(admin, student.id);
  assert.match(first.activationCode, /^\d{8}$/);
  assert.match(second.activationCode, /^\d{8}$/);
  assert.ok(Date.parse(second.expiresAt) > Date.now());
  const stored = await get("SELECT token_hash, purpose, consumed_at FROM password_reset_tokens WHERE tenant_id = 'demo' AND user_id = ? AND purpose = 'activation'", student.id);
  assert.equal(stored.token_hash, createHash('sha256').update(second.activationCode).digest('hex'));
  assert.notEqual(stored.token_hash, second.activationCode);
  assert.equal(stored.consumed_at, null);
  await assert.rejects(() => activateStudentAccount({ tenantId: 'demo', studentNo, activationCode: first.activationCode, password: 'Activate8' }),
    error => error.status === 400 && error.code === 'ACTIVATION_CODE_INVALID');

  const activated = await activateStudentAccount({ tenantId: 'demo', studentNo, activationCode: second.activationCode, password: 'Activate8' });
  assert.equal(activated.id, student.id);
  assert.equal(activated.accountType, 'student');
  assert.equal((await loginUser(email, 'Activate8', 'demo')).id, student.id);
  assert.equal(await sessionUser(oldSession.token), null);
  const consumed = await get("SELECT consumed_at FROM password_reset_tokens WHERE tenant_id = 'demo' AND user_id = ? AND purpose = 'activation'", student.id);
  assert.ok(consumed.consumed_at);
  await assert.rejects(() => activateStudentAccount({ tenantId: 'demo', studentNo: email, activationCode: second.activationCode, password: 'Activate8' }),
    error => error.status === 400 && error.code === 'ACTIVATION_CODE_INVALID');
  await assert.rejects(() => createStudentActivation(admin, student.id), error => error.status === 409 && error.code === 'ACCOUNT_ALREADY_ACTIVATED');
});

test('未激活账号不能绕过激活码重置密码，激活成功不清空 IP 限流', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const email = 'activation-reset-' + Date.now() + '@example.edu.cn';
  const studentNo = '95' + randomUUID().replace(/\D/g, '').slice(0, 6);
  const student = await adminCreateUser(admin, { name: '激活重置边界学生', email, accountType: 'student', studentNo });
  await requestPasswordReset(email, 'demo');
  assert.equal(await get("SELECT id FROM password_reset_tokens WHERE tenant_id = 'demo' AND user_id = ? AND purpose = 'reset'", student.id), null);
  await assert.rejects(() => loginUser(email, '', 'demo'), error => error.status === 403 && error.code === 'ACCOUNT_ACTIVATION_REQUIRED');

  const clientAddress = '203.0.113.77';
  const subjectHash = createHmac('sha256', config.sessionSecret).update(`login_ip\0${clientAddress}`).digest('hex');
  const timestamp = new Date().toISOString();
  await run(`INSERT INTO auth_rate_limits(tenant_id, scope, subject_hash, window_started_at, attempts, updated_at)
    VALUES ('demo', 'login_ip', ?, ?, 119, ?) ON CONFLICT (tenant_id, scope, subject_hash)
    DO UPDATE SET attempts = 119, window_started_at = EXCLUDED.window_started_at, updated_at = EXCLUDED.updated_at`, subjectHash, timestamp, timestamp);
  const activation = await createStudentActivation(admin, student.id);
  await activateStudentAccount({ tenantId: 'demo', studentNo, activationCode: activation.activationCode, password: 'Activate8' }, { clientAddress });
  assert.equal(Number((await get("SELECT attempts FROM auth_rate_limits WHERE tenant_id = 'demo' AND scope = 'login_ip' AND subject_hash = ?", subjectHash)).attempts), 120);
  await assert.rejects(() => loginUser(email, 'Activate8', 'demo', { clientAddress }), error => error.status === 429 && error.code === 'RATE_LIMITED');
});

test('管理员重置密码会撤销学生待使用激活码', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const email = 'reset-activation-' + Date.now() + '@example.edu.cn';
  const student = await adminCreateUser(admin, { name: '重置密码学生', email, accountType: 'student', studentNo: '97' + randomUUID().replace(/\D/g, '').slice(0, 6) });
  const activation = await createStudentActivation(admin, student.id);
  assert.ok(await get("SELECT id FROM password_reset_tokens WHERE tenant_id = 'demo' AND user_id = ? AND purpose = 'activation'", student.id));
  const resetToken = 'known-reset-' + randomUUID();
  await run(`INSERT INTO password_reset_tokens(id, tenant_id, user_id, token_hash, expires_at, consumed_at, created_at, purpose)
    VALUES (?, 'demo', ?, ?, ?, NULL, now(), 'reset')`, randomUUID(), student.id,
    createHash('sha256').update(resetToken).digest('hex'), new Date(Date.now() + 3600000).toISOString());
  await adminResetPassword(admin, student.id, 'Reset8er');
  assert.equal(await get("SELECT id FROM password_reset_tokens WHERE tenant_id = 'demo' AND user_id = ? AND purpose = 'activation'", student.id), null);
  assert.equal(await get("SELECT id FROM password_reset_tokens WHERE tenant_id = 'demo' AND user_id = ? AND purpose = 'reset'", student.id), null);
  await assert.rejects(() => resetPassword(resetToken, 'Another8'), error => error.status === 400);
  assert.equal((await loginUser(email, 'Reset8er', 'demo')).id, student.id);
  await assert.rejects(() => activateStudentAccount({ tenantId: 'demo', studentNo: email, activationCode: activation.activationCode, password: 'Activate8' }),
    error => error.status === 400 && error.code === 'ACTIVATION_CODE_INVALID');
});

test('登录失败按邮箱跨实例限流并给出 Retry-After', async () => {
  const email = 'rate-' + Date.now() + '@example.edu.cn';
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await assert.rejects(() => loginUser(email, 'wrong-password', 'demo'), (error) => error.status === 401);
  }
  await assert.rejects(() => loginUser(email, 'wrong-password', 'demo'), (error) =>
    error.status === 429 && error.code === 'RATE_LIMITED' && error.retryAfterSeconds > 0);
});

test('教师答复写入 answers 并同步问题状态', async () => {
  const teacher = await demoUser();
  const question = await get("SELECT id FROM questions WHERE status = '待回答' LIMIT 1");
  const answer = await createAnswer(teacher, question.id, '请结合教材第二章梳理概念内涵。');
  assert.equal(answer.question_id, question.id);
  assert.equal((await listAnswers(teacher, question.id))[0].content, '请结合教材第二章梳理概念内涵。');
  assert.equal((await get('SELECT status FROM questions WHERE id = ?', question.id)).status, '已回答');
});

test('日历读取真实课次与考试， Bootstrap 暴露 submission_id', async () => {
  const teacher = await demoUser();
  const events = await calendarEvents(teacher, '2026-09-01', '2027-01-31');
  assert.ok(events.some((item) => item.kind === 'session'));
  assert.ok(events.some((item) => item.kind === 'exam'));
  const data = await bootstrap(teacher);
  const netClasses = data.classSchedule.filter((item) => item.groupId === 'group-net');
  assert.deepEqual(netClasses.map((item) => item.name).sort(), ['网络2401班', '网络2402班']);
  assert.ok(netClasses.every((item) => item.groupClasses.length === 2));
  assert.ok(netClasses.every((item) => !item.group.includes('合班')));
  assert.ok(netClasses.every((item) => item.startWeek === 1 && item.endWeek === 12));
  const moldClasses = data.classSchedule.filter((item) => item.groupId === 'group-mold');
  assert.ok(moldClasses.length > 0);
  assert.ok(moldClasses.every((item) => item.startWeek === 5 && item.endWeek === 16));
  const netPlan = data.coursePlans['course-101'].groups.find((item) => item.id === 'group-net');
  assert.deepEqual(netPlan.classDetails.map((item) => item.name).sort(), ['网络2401班', '网络2402班']);
  assert.ok(!netPlan.name.includes('合班'));
  const groupSession = events.find((item) => item.kind === 'session'
    && Array.isArray(item.class_names) && item.class_names.includes('网络2401班'));
  assert.ok(groupSession);
  assert.deepEqual([...groupSession.class_names].sort(), ['网络2401班', '网络2402班']);
  const netMonday = data.courseSessions.find((item) => item.group_id === 'group-net' && String(item.starts_at).slice(0, 10) === '2026-09-07');
  assert.equal(netMonday.location, '6-402');
  assert.equal(data.user.id, teacher.id);
  assert.ok(data.assignments.some((item) => item.submission_id));
});

async function createForeignCourseForIsolationTest() {
  const ownerId = randomUUID();
  const courseId = 'foreign-course-' + randomUUID();
  await run('INSERT INTO users(id, tenant_id, email, name, password_hash, status, account_type) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ownerId, 'default', `${ownerId}@example.edu.cn`, '跨租户课程教师', hashPassword('Foreign8'), 'active', 'teacher');
  await run("INSERT INTO user_roles(tenant_id, user_id, role) VALUES ('default', ?, 'teacher')", ownerId);
  await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)', courseId, 'default', ownerId, '越权课程');
  return courseId;
}

test('多课程通用创建必须显式指定可访问课程，拒绝缺失和越权课程', async () => {
  const teacher = await demoUser();
  const suffix = randomUUID();
  const cases = [
    ['classes', { name: '隔离班级', code: suffix }],
    ['teaching_groups', { name: '隔离教学组' }],
    ['course_sessions', { starts_at: '2027-01-01T08:00:00.000Z', ends_at: '2027-01-01T09:00:00.000Z' }],
    ['exams', { label: '隔离考试' }],
    ['questions', { question: '隔离问题' }],
    ['materials', { title: '隔离素材', chapter: '导论' }],
    ['reminders', { title: '隔离提醒', enabled: false }],
    ['question_bank', { stem: '隔离题目', qtype: '单选题' }],
    ['papers', { title: '隔离试卷', paper_json: '{}', paper_html: '<p></p>' }],
    ['attendance', { date: '2027-01-01', class_name: '隔离班级', expected: 1, present: 1 }],
    ['assignments', { title: '隔离任务' }],
    ['learning_events', { type: 'preview', payload: { suffix } }],
  ];
  for (const [table, payload] of cases) {
    await assert.rejects(() => createRow(table, teacher, payload), error => error.status === 400 && error.code === 'COURSE_ID_REQUIRED', `${table} 缺少 course_id 必须被拒绝`);
    const created = await createRow(table, teacher, { ...payload, course_id: 'course-102' });
    assert.equal(created.course_id, 'course-102', `${table} 应写入显式选择的课程`);
  }
  const createdCourse = await createRow('courses', teacher, { name: '无课程归属的新课程', code: suffix });
  assert.ok(createdCourse.id);
  const foreignCourseId = await createForeignCourseForIsolationTest();
  await assert.rejects(() => createRow('assignments', teacher, { title: '越权任务', course_id: foreignCourseId }),
    error => error.status === 403 && error.code === 'FORBIDDEN');
});

test('多课程学生提问和学习事件写入显式课程并拒绝越权课程', async () => {
  const student = await publicUser(await get("SELECT * FROM users WHERE tenant_id = 'demo' AND email = 'student@xszj.edu.cn'"));
  await run("INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES (?, 'course-102', ?, 'student') ON CONFLICT DO NOTHING", student.tenantId, student.id);
  const question = await createRow('questions', student, { question: '第二门课程问题', course_id: 'course-102' });
  const event = await createRow('learning_events', student, { type: 'preview', course_id: 'course-102', payload: { questionId: question.id } });
  assert.equal(question.course_id, 'course-102');
  assert.equal(event.course_id, 'course-102');
  assert.equal((await get("SELECT course_id FROM learning_events WHERE user_id = ? AND type = 'question' ORDER BY created_at DESC, id DESC LIMIT 1", student.id))?.course_id, 'course-102');
  const foreignCourseId = await createForeignCourseForIsolationTest();
  await assert.rejects(() => createRow('questions', student, { question: '越权问题', course_id: foreignCourseId }),
    error => error.status === 403 && error.code === 'FORBIDDEN');
});

test('通用写接口限制教师角色、问题班级归属和提醒收件人范围', async () => {
  const student = await publicUser(await get("SELECT * FROM users WHERE tenant_id = 'demo' AND email = 'student@xszj.edu.cn'"));
  const teacher = await demoUser();
  for (const [table, payload] of [
    ['courses', { name: '学生越权建课' }],
    ['materials', { title: '学生越权素材', chapter: '导论', course_id: 'course-101' }],
    ['reminders', { title: '学生越权提醒', course_id: 'course-101', enabled: false }],
    ['question_bank', { stem: '学生越权题目', qtype: '单选题', course_id: 'course-101' }],
    ['papers', { title: '学生越权试卷', paper_json: '{}', paper_html: '<p></p>', course_id: 'course-101' }],
  ]) {
    await assert.rejects(() => createRow(table, student, payload), error => error.status === 403 && error.code === 'FORBIDDEN');
  }

  const suffix = randomUUID();
  const ownClass = await createRow('classes', teacher, { name: '本人班级' + suffix, code: 'OWN' + suffix, course_id: 'course-102' });
  const otherClass = await createRow('classes', teacher, { name: '其他班级' + suffix, code: 'OTHER' + suffix, course_id: 'course-102' });
  await run("INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no) VALUES (?, ?, 'course-102', ?, ?) ON CONFLICT (class_id, user_id) DO NOTHING",
    student.tenantId, ownClass.id, student.id, suffix);
  const outsiderId = 'question-outsider-' + randomUUID();
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type, student_no)
    VALUES (?, 'demo', ?, '非课程学生', 'student', ?)`, outsiderId, `${outsiderId}@example.test`, outsiderId);
  await run("INSERT INTO user_roles(tenant_id, user_id, role) VALUES ('demo', ?, 'student')", outsiderId);
  const outsider = await publicUser(await get('SELECT * FROM users WHERE id = ?', outsiderId));
  await assert.rejects(() => createRow('questions', outsider, { question: '伪造其他班级问题', course_id: 'course-102', class_id: otherClass.id }),
    error => error.status === 403 && error.code === 'FORBIDDEN');
  const question = await createRow('questions', student, { question: '本人班级问题', course_id: 'course-102', class_id: ownClass.id });
  assert.equal(question.class_id, ownClass.id);

  const admin = await publicUser(await get("SELECT * FROM users WHERE tenant_id = 'demo' AND email = 'admin@xszj.edu.cn'"));
  await assert.rejects(() => createRow('reminders', teacher, { title: '越权指定收件人', course_id: 'course-101',
    recipient_mode: 'custom', recipient_ids_json: [admin.id], enabled: false }),
  error => error.status === 403 && error.code === 'FORBIDDEN');
});

test('租户元数据与平台设置不跨租户回退', async () => {
  const tenantId = 'meta-isolated-' + randomUUID();
  await run('INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0)', tenantId, '隔离租户', tenantId);
  const originals = await all("SELECT key, value_json FROM app_meta WHERE tenant_id = 'default' AND key IN ('schoolName','systemPrompts')");
  try {
    await run(`INSERT INTO app_meta(tenant_id, key, value_json) VALUES ('default', 'schoolName', ?), ('default', 'systemPrompts', ?)
      ON CONFLICT (tenant_id, key) DO UPDATE SET value_json = EXCLUDED.value_json`,
      JSON.stringify('默认学校私密配置'), JSON.stringify({ qa: '默认租户提示词' }));
    assert.deepEqual(await metaForTenant(tenantId), {});
    const settings = await adminPlatformSettings({ id: 'isolated-admin', tenantId, accountType: 'admin' });
    assert.deepEqual(settings, { schoolName: '', defaultRubric: {}, storageQuotaBytes: config.tenantStorageQuotaBytes });
  } finally {
    for (const row of originals) {
      await run(`INSERT INTO app_meta(tenant_id, key, value_json) VALUES ('default', ?, ?)
        ON CONFLICT (tenant_id, key) DO UPDATE SET value_json = EXCLUDED.value_json`, row.key, row.value_json);
    }
  }
});

test('提醒创建同步通知任务并支持重复规则', async () => {
  const teacher = await demoUser();
  const reminder = await createRow('reminders', teacher, { title: '审计每日提醒', schedule: '每日 07:00', recurrence: 'daily', enabled: true, kind: 'reminder', course_id: 'course-101' });
  const job = await get("SELECT * FROM notification_jobs WHERE reminder_id = ? AND status = 'pending'", reminder.id);
  assert.ok(job);
  assert.equal(job.recurrence, 'daily');
  assert.ok(new Date(job.run_at).getTime() > Date.now());
});

test('到期提醒采用租约并发领取且通知幂等', async () => {
  const teacher = await demoUser();
  const reminder = await createRow('reminders', teacher, { title: '审计即时提醒', schedule: new Date(Date.now() + 60000).toISOString(), enabled: true, kind: 'reminder', recipient_mode: 'custom', recipient_ids_json: JSON.stringify([teacher.id]), course_id: 'course-101' });
  const pending = await get('SELECT * FROM notification_jobs WHERE reminder_id = ?', reminder.id);
  assert.ok(pending);
  await run(`UPDATE notification_jobs SET run_at = ? WHERE id = ?`, new Date(Date.now() - 60000).toISOString(), pending.id);
  const job = await get('SELECT * FROM notification_jobs WHERE id = ?', pending.id);
  const claimed = await Promise.all([runDueNotifications(), runDueNotifications()]);
  assert.ok(claimed.reduce((sum, count) => sum + count, 0) >= 1);
  assert.equal((await get('SELECT status FROM notification_jobs WHERE reminder_id = ?', reminder.id)).status, 'delivered');
  const dedupeKey = `reminder:${reminder.id}:${new Date(job.run_at).toISOString()}:${teacher.id}`;
  assert.equal((await all('SELECT id FROM notifications WHERE tenant_id = ? AND user_id = ? AND dedupe_key = ?', teacher.tenantId, teacher.id, dedupeKey)).length, 1);
  await runDueNotifications();
  assert.equal((await all('SELECT id FROM notifications WHERE tenant_id = ? AND user_id = ? AND dedupe_key = ?', teacher.tenantId, teacher.id, dedupeKey)).length, 1);
});

test('学生级考勤同步汇总记录与学习事件', async () => {
  const teacher = await demoUser();
  const cls = await get("SELECT id FROM classes WHERE course_id = 'course-101' LIMIT 1");
  const student = await get('SELECT user_id FROM class_members WHERE class_id = ? LIMIT 1', cls.id);
  const session = await get(`SELECT DISTINCT s.*, t.timezone FROM course_sessions s\n    JOIN tenants t ON t.id = s.tenant_id\n    LEFT JOIN teaching_group_classes tgc ON tgc.group_id = s.group_id\n    WHERE s.course_id = 'course-101' AND (s.class_id = ? OR tgc.class_id = ?)\n    ORDER BY s.starts_at, s.id LIMIT 1`, cls.id, cls.id);
  assert.ok(session, '测试班级应有至少一个正式课次');
  const row = await saveAttendance(teacher, { classId: cls.id, courseId: 'course-101', date: isoDateInZone(session.starts_at, session.timezone), records: [{ userId: student.user_id, status: 'present' }] });
  assert.ok(row.id);
  assert.equal(row.course_session_id, session.id);
  assert.equal((await get('SELECT status FROM attendance_records WHERE attendance_id = ? AND user_id = ?', row.id, student.user_id)).status, 'present');
  assert.ok(await get("SELECT id FROM learning_events WHERE user_id = ? AND type = 'attendance'", student.user_id));
});

test('V2.4 课次考勤按班隔离、拒绝不完整快照并发重试幂等', async () => {
  const teacher = await demoUser();
  const cls = await get("SELECT id FROM classes WHERE tenant_id = ? AND id = 'class-01'", teacher.tenantId);
  const members = await all(`SELECT cm.user_id, cm.student_no FROM class_members cm
    JOIN user_roles ur ON ur.user_id = cm.user_id AND ur.role = 'student'
    WHERE cm.class_id = ? ORDER BY cm.student_no, cm.user_id`, cls.id);
  assert.ok(members.length > 1);
  const sessionId = 'audit-attendance-' + randomUUID();
  const startsAt = new Date(Date.now() + 96 * 60 * 60 * 1000).toISOString();
  await run('INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, location, type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    sessionId, teacher.tenantId, 'course-101', cls.id, startsAt, new Date(Date.parse(startsAt) + 3600000).toISOString(), '测试教室', 'lesson');

  await assert.rejects(() => listSessionAttendance(teacher, 'course-101', sessionId), (error) => error.code === 'ATTENDANCE_SCOPE_REQUIRED');
  await assert.rejects(() => listSessionAttendance(teacher, 'course-101', sessionId, 'class-other-tenant'), (error) => error.code === 'SESSION_CLASS_MISMATCH');
  const initial = await listSessionAttendance(teacher, 'course-101', sessionId, cls.id);
  assert.equal(initial.classId, cls.id);
  assert.equal(initial.records.length, members.length);
  assert.ok(initial.records.every((row) => row.studentName && row.studentNo && row.status === 'unknown'), JSON.stringify(initial.records.filter((row) => !row.studentName || !row.studentNo || row.status !== 'unknown')));

  const snapshot = members.map((member, index) => ({ studentId: member.user_id, status: index === 0 ? 'absent' : 'present', remark: '' }));
  await assert.rejects(() => saveSessionAttendance(teacher, 'course-101', sessionId, { classId: cls.id, records: snapshot.slice(1) }),
    (error) => error.code === 'INCOMPLETE_ATTENDANCE_SNAPSHOT');
  const [saved, replay] = await Promise.all([
    saveSessionAttendance(teacher, 'course-101', sessionId, { classId: cls.id, records: snapshot }),
    saveSessionAttendance(teacher, 'course-101', sessionId, { classId: cls.id, records: snapshot }),
  ]);
  assert.equal(saved.records.length, members.length);
  assert.equal(saved.summary.absent, 1);
  assert.equal(saved.summary.present, members.length - 1);
  assert.equal(saved.remedialDispatch.created + replay.remedialDispatch.created, 1);
  assert.equal((await get('SELECT COUNT(*)::int AS count FROM remedial_tasks WHERE tenant_id = ? AND course_session_id = ? AND student_user_id = ?',
    teacher.tenantId, sessionId, members[0].user_id)).count, 1);

  const student = await publicUser(await get('SELECT * FROM users WHERE id = ?', members[0].user_id));
  const own = await listSessionAttendance(student, 'course-101', sessionId, cls.id);
  assert.equal(own.records.length, 1);
  assert.equal(own.records[0].studentId, student.id);
  assert.equal(own.records[0].status, 'absent');
  await assert.rejects(() => listSessionAttendance(student, 'course-101', sessionId, 'not-a-class'),
    (error) => error.code === 'SESSION_CLASS_MISMATCH');
});

test('V2.4 研学选点仅恢复本人当前版本，地图签名严格绑定路线媒体', async () => {
  const teacher = await demoUser();
  const cls = await get("SELECT id FROM classes WHERE tenant_id = ? AND course_id = 'course-101' ORDER BY id LIMIT 1", teacher.tenantId);
  const student = await publicUser(await get(`SELECT u.* FROM users u JOIN class_members cm ON cm.user_id = u.id
    JOIN user_roles ur ON ur.user_id = u.id AND ur.role = 'student' WHERE cm.class_id = ? ORDER BY cm.student_no LIMIT 1`, cls.id));
  let chapter = await get("SELECT id FROM course_chapters WHERE tenant_id = ? AND course_id = 'course-101' AND status = 'active' ORDER BY sort_order LIMIT 1", teacher.tenantId);
  if (!chapter) {
    chapter = { id: 'audit-fieldwork-chapter-' + randomUUID() };
    await run("INSERT INTO course_chapters(id, tenant_id, course_id, code, title, created_by) VALUES (?, ?, 'course-101', ?, '隔离测试章节', ?)", chapter.id, teacher.tenantId, chapter.id, teacher.id);
  }
  const fileId = 'audit-fieldwork-map-file-' + randomUUID();
  const mediaId = 'audit-fieldwork-map-' + randomUUID();
  await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key, entity_type, entity_id, status)
    VALUES (?, ?, ?, '测试路线地图.png', 'image/png', 16, ?, '', '', 'ready')`, fileId, teacher.tenantId, teacher.id, `${teacher.tenantId}/maps/${fileId}.png`);
  await run(`INSERT INTO media_assets(id, tenant_id, course_id, chapter_id, file_id, kind, title, ingest_status, created_by)
    VALUES (?, ?, 'course-101', ?, ?, 'fieldwork_map', '隔离测试地图', 'ready', ?)`, mediaId, teacher.tenantId, chapter.id, fileId, teacher.id);
  const previousStorage = [config.objectStorageEndpoint, config.objectStorageBucket, config.objectStorageRegion, config.objectStorageAccessKey, config.objectStorageSecretKey];
  config.objectStorageEndpoint = 'https://storage.example.test';
  config.objectStorageBucket = 'isolated-qa';
  config.objectStorageRegion = 'us-east-1';
  config.objectStorageAccessKey = 'isolated-access';
  config.objectStorageSecretKey = 'isolated-secret';
  try {
    const route = await createFieldworkRoute(teacher, 'course-101', chapter.id, {
      title: '隔离测试路线', instructions: '仅用于 V2.4 契约验证', mapMediaId: mediaId,
      points: [{ name: '测试点位', markerX: 0.25, markerY: 0.75, prompt: '记录观察结果' }],
    });
    await publishFieldworkRoute(teacher, route.id, { classIds: [cls.id] });
    const empty = await getFieldworkSelection(student, route.id);
    assert.deepEqual(empty.pointIds, []);
    assert.equal(empty.updatedAt, null);
    const pointId = route.points[0].id;
    await setFieldworkSelection(student, route.id, [pointId]);
    const restored = await getFieldworkSelection(student, route.id);
    assert.deepEqual(restored.pointIds, [pointId]);
    assert.ok(restored.updatedAt);
    const outsiderId = 'fieldwork-outsider-' + randomUUID();
    await run(`INSERT INTO users(id, tenant_id, email, name, account_type, student_no)
      VALUES (?, ?, ?, '研学越权学生', 'student', ?)`, outsiderId, teacher.tenantId, `${outsiderId}@example.test`, outsiderId);
    await run("INSERT INTO course_members(tenant_id, course_id, user_id, role, student_no) VALUES (?, 'course-101', ?, 'student', ?)",
      teacher.tenantId, outsiderId, outsiderId);
    const outsider = { id: outsiderId, tenantId: teacher.tenantId, accountType: 'student' };
    const attachment = await createFile(student, { name: '研学记录.txt', mime: 'text/plain', dataBase64: Buffer.from('研学观察记录').toString('base64') });
    const submission = await submitFieldwork(student, pointId, { content: '完成点位调研观察', attachmentIds: [attachment.id] }, 'fieldwork-attachment-test-01');
    const teacherSubmissions = await listFieldworkSubmissions(teacher, route.id);
    const submissionDto = teacherSubmissions.items.find(item => item.id === submission.id);
    assert.equal(submissionDto.attachments[0].id, attachment.id);
    assert.match(submissionDto.attachments[0].downloadUrl, /fieldwork-submissions/);
    assert.equal((await getFieldworkSubmissionFile(teacher, submission.id, attachment.id)).id, attachment.id);
    assert.equal((await getFieldworkSubmissionFile(student, submission.id, attachment.id)).id, attachment.id);
    await assert.rejects(() => getFieldworkSubmissionFile(outsider, submission.id, attachment.id), error => error.code === 'FORBIDDEN');
    const playback = await playbackFieldworkMap(student, route.id);
    const localTokenKey = (url) => {
      const token = new URL(url, 'http://localhost').pathname.split('/').at(-1);
      return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    };
    const playbackClaims = localTokenKey(playback.url);
    assert.equal(playbackClaims.method, 'GET');
    assert.match(playbackClaims.key, /audit-fieldwork-map-file-/);
    assert.ok(Date.parse(playback.expiresAt) > Date.now());
    assert.equal(localTokenKey((await playbackFieldworkMap(teacher, route.id)).url).key, playbackClaims.key);
    await assert.rejects(() => getFieldworkSelection(outsider, route.id), (error) => error.code === 'ROUTE_NOT_AVAILABLE');
  } finally {
    [config.objectStorageEndpoint, config.objectStorageBucket, config.objectStorageRegion, config.objectStorageAccessKey, config.objectStorageSecretKey] = previousStorage;
  }
});
test('课次统一学情状态汇总课前、考勤、课堂任务与补学', async () => {
  const teacher = await demoUser();
  const cls = await get("SELECT id FROM classes WHERE tenant_id = ? AND course_id = 'course-101' ORDER BY id LIMIT 1", teacher.tenantId);
  const member = await get('SELECT user_id FROM class_members WHERE class_id = ? ORDER BY student_no LIMIT 1', cls.id);
  const student = await publicUser(await get('SELECT * FROM users WHERE id = ?', member.user_id));
  const sessionId = 'audit-learning-status-' + randomUUID();
  const startsAt = new Date(Date.now() + 72 * 3600000).toISOString();
  await run('INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, location, type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    sessionId, teacher.tenantId, 'course-101', cls.id, startsAt, new Date(Date.parse(startsAt) + 3600000).toISOString(), '测试教室', 'lesson');
  await configurePreclass(teacher, 'course-101', sessionId, { questionPrompt: '说明本课次困惑', hotspotIds: [], dueAt: new Date(Date.now() + 24 * 3600000).toISOString() });
  await savePreclassResponse(student, 'course-101', sessionId, { questions: [{ content: '概念关系不清' }], rankedHotspotIds: [] });
  await saveAttendance(teacher, { courseId: 'course-101', classId: cls.id, courseSessionId: sessionId, date: isoDateInZone(startsAt, 'Asia/Shanghai'), records: [{ userId: student.id, status: 'present' }] });
  const assignment = await createRow('assignments', teacher, { title: '课次课堂任务', course_id: 'course-101', class_id: cls.id, course_session_id: sessionId, status: 'published' });
  await submitAssignment(student, assignment.id, '课堂任务提交内容');
  const status = await sessionLearningStatus(teacher, 'course-101', sessionId);
  const row = status.items.find(item => item.studentId === student.id);
  assert.equal(row.preclassStatus, 'submitted');
  assert.equal(row.attendanceStatus, 'present');
  assert.equal(row.classTaskStatus, 'submitted');
  assert.equal(row.remedialStatus, 'none');
  assert.match(status.metricDefinitions.attendance, /学生级考勤/);
  await assert.rejects(() => sessionLearningStatus(student, 'course-101', sessionId), error => error.code === 'FORBIDDEN');
});

test('课前任务版本并发保护、学生重复保存幂等且汇总口径完整', async () => {
  const teacher = await demoUser();
  const cls = await get("SELECT id FROM classes WHERE course_id = 'course-101' ORDER BY id LIMIT 1");
  const member = await get('SELECT user_id FROM class_members WHERE class_id = ? ORDER BY user_id LIMIT 1', cls.id);
  const student = await publicUser(await get('SELECT * FROM users WHERE id = ?', member.user_id));
  const sessionId = 'audit-preclass-' + randomUUID();
  const startsAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
  const dueAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  await run('INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, location, type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    sessionId, teacher.tenantId, 'course-101', cls.id, startsAt, new Date(Date.parse(startsAt) + 90 * 60 * 1000).toISOString(), '测试教室', 'lesson');
  await configurePreclass(teacher, 'course-101', sessionId, { questionPrompt: '请阅读后提问', hotspotIds: [], dueAt });
  await savePreclassResponse(student, 'course-101', sessionId, { questions: [{ content: '问题甲' }], rankedHotspotIds: [] });
  await savePreclassResponse(student, 'course-101', sessionId, { questions: [{ content: '问题乙' }, { content: '问题丙' }], rankedHotspotIds: [] });
  const summary = await preclassSummary(teacher, 'course-101', sessionId);
  assert.equal(summary.responseCount, 1);
  assert.equal(summary.missingCount, summary.rosterCount - 1);
  assert.deepEqual(summary.questions.map((row) => row.content).sort(), ['问题丙', '问题乙']);
  assert.equal((await get('SELECT COUNT(*)::int AS count FROM preclass_responses WHERE task_id = ?', summary.taskId)).count, 1);
});

test('缺席生成补学任务；学生提交后须经教师审核才完成', async () => {
  const teacher = await demoUser();
  const cls = await get("SELECT id FROM classes WHERE tenant_id = 'demo' AND id = 'class-01'");
  const member = await get('SELECT user_id FROM class_members WHERE class_id = ? ORDER BY user_id LIMIT 1', cls.id);
  const student = await publicUser(await get('SELECT * FROM users WHERE id = ?', member.user_id));
  const session = await get(`SELECT DISTINCT s.*, t.timezone FROM course_sessions s JOIN tenants t ON t.id = s.tenant_id
    LEFT JOIN teaching_group_classes tgc ON tgc.group_id = s.group_id
    WHERE s.course_id = 'course-101' AND (s.class_id = ? OR tgc.class_id = ?)
    ORDER BY s.starts_at, s.id LIMIT 1`, cls.id, cls.id);
  const attendance = await saveAttendance(teacher, { courseId: 'course-101', classId: cls.id, courseSessionId: session.id,
    date: isoDateInZone(session.starts_at, session.timezone), records: [{ userId: student.id, status: 'absent' }] });
  const task = (await listRemedialTasks(student, session.id)).items.find((item) => item.status === 'pending');
  assert.ok(task);
  assert.equal(task.courseSessionStartsAt, new Date(session.starts_at).toISOString());
  assert.equal(task.courseSessionLocation, session.location || '');
  assert.ok(task.resources.length >= 18, '缺席后应自动推送课程课件');
  assert.match(task.resources[0].label, /导论/);
  assert.match(task.resources.at(-1).label, /第十七章/);
  const assignedNotice = await get("SELECT href FROM notifications WHERE tenant_id = 'demo' AND user_id = ? AND event_type = 'remedial.assigned' ORDER BY created_at DESC LIMIT 1", student.id);
  assert.match(assignedNotice.href, /course=course-101/);
  assert.match(assignedNotice.href, new RegExp('session=' + session.id));
  assert.doesNotMatch(assignedNotice.href, /undefined/);
  const attachment = await createFile(student, { name: '补学证据.txt', mime: 'text/plain', dataBase64: Buffer.from('补学证据').toString('base64') });
  const first = await completeRemedialTask(student, task.id, { submissionText: '完成补学内容并提交反思。', attachmentIds: [attachment.id] }, 'remedial-review-test-01');
  assert.equal(first.status, 'submitted');
  assert.equal((await get('SELECT status FROM remedial_tasks WHERE id = ?', task.id)).status, 'submitted');
  const replay = await completeRemedialTask(student, task.id, { submissionText: '完成补学内容并提交反思。', attachmentIds: [attachment.id] }, 'remedial-review-test-01');
  assert.equal(replay.id, first.id);
  const teacherView = (await listRemedialTasks(teacher, session.id)).items.find(item => item.id === task.id);
  assert.equal(teacherView.latestCompletion.attachments[0].id, attachment.id);
  assert.match(teacherView.latestCompletion.attachments[0].downloadUrl, /remedial-completions/);
  assert.equal((await getRemedialCompletionFile(teacher, first.id, attachment.id)).id, attachment.id);
  assert.equal((await getRemedialCompletionFile(student, first.id, attachment.id)).id, attachment.id);
  const outsider = await publicUser(await get(`SELECT * FROM users
    WHERE tenant_id = ? AND account_type = 'student' AND id <> ? ORDER BY id LIMIT 1`, student.tenantId, student.id));
  assert.ok(outsider);
  await assert.rejects(() => getRemedialCompletionFile(outsider, first.id, attachment.id), error => error.code === 'FORBIDDEN');
  await reviewRemedialCompletion(teacher, task.id, { status: 'completed', feedback: '证据完整' });
  assert.equal((await get('SELECT status FROM remedial_tasks WHERE id = ?', task.id)).status, 'completed');
  assert.equal((await get('SELECT status FROM remedial_completions WHERE id = ?', first.id)).status, 'completed');
  assert.ok(attendance.course_session_id);
});

test('考试学情汇总使用可追溯的截止时点口径并批量聚合', async () => {
  const teacher = await demoUser();
  const summary = await examLearningSummary(teacher, 'course-101', 'exam-class-01');
  assert.equal(summary.scope.examId, 'exam-class-01');
  assert.ok(summary.scope.studentCount > 0);
  assert.ok(Number.isInteger(summary.classSummary.attendanceSessions));
  assert.ok(summary.students.every((student) => Number.isInteger(student.preclass.denominator)
    && Number.isInteger(student.assignments.denominator) && Number.isInteger(student.video.denominator)));
  assert.match(summary.metricDefinitions.video, /不可变学习进度事件/);
});

test('教师终审发布成绩并保留提交版本', async () => {
  const teacher = await demoUser();
  const studentId = (await get("SELECT cm.user_id FROM class_members cm WHERE cm.class_id = (SELECT class_id FROM assignments WHERE id = 'assignment-501') LIMIT 1")).user_id;
  const student = await publicUser(await get('SELECT * FROM users WHERE id = ?', studentId));
  const submission = await submitAssignment(student, 'assignment-501', '终审测试报告：结合理论与权威材料展开论证。');
  const revisions = await listSubmissionRevisions(teacher, submission.id);
  assert.ok(revisions.length >= 1);
  const reviewed = await finalizeSubmission(teacher, submission.id, { score: 88, feedback: '论证完整', publish: true });
  assert.equal(reviewed.score, 88);
  assert.ok(reviewed.published_at);
  assert.equal((await get('SELECT score FROM grades WHERE assignment_id = ? AND user_id = ?', 'assignment-501', studentId)).score, 88);
});

test('AI 聊天拒绝写入他人会话', async () => {
  const teacher = await demoUser();
  const studentId = (await get('SELECT user_id FROM class_members LIMIT 1')).user_id;
  const student = await publicUser(await get('SELECT * FROM users WHERE id = ?', studentId));
  const session = await createChatSession(teacher, { kind: 'qa', title: '归属测试' });
  await assert.rejects(() => addChatMessage(student, session.id, 'user', '越权写入'), /对话不存在/);
  assert.ok(await addChatMessage(teacher, session.id, 'user', '本人写入'));
  const assistant = await addChatMessage(teacher, session.id, 'assistant', '检索后的回答', [{ label: '联网检索·示例', url: 'https://news.example.edu/quantum', kind: 'web' }], '先核对日期再回答');
  assert.equal(assistant.thinking, '先核对日期再回答');
  const history = await chatHistory(teacher, session.id);
  const saved = history.find((message) => message.role === 'assistant');
  assert.equal(saved.thinking, '先核对日期再回答');
  assert.equal(saved.sources[0].url, 'https://news.example.edu/quantum');
  assert.equal((await assertChatSession(teacher, session.id)).id, session.id);
});

test('结课复习计划只返回学生本人班级的计划', async () => {
  const teacher = await demoUser();
  await run("DELETE FROM course_review_plans WHERE tenant_id = 'demo' AND course_id = 'course-101'");
  const networkStudentRow = await get(`SELECT u.* FROM users u JOIN class_members cm ON cm.user_id = u.id
    JOIN classes c ON c.id = cm.class_id WHERE c.code = '网络2401' AND u.tenant_id = 'demo' LIMIT 1`);
  const otherStudentRow = await get(`SELECT u.* FROM users u JOIN class_members cm ON cm.user_id = u.id
    JOIN classes c ON c.id = cm.class_id WHERE c.code = '数控2671' AND u.tenant_id = 'demo' LIMIT 1`);
  await run(`INSERT INTO course_review_plans(id, tenant_id, course_id, scope_key, group_id, class_ids_json, class_names, title, content, ended_at, created_by)
    VALUES ('review-plan-test', 'demo', 'course-101', 'group:group-net', 'group-net', '["class-06","class-07"]', '网络2401班、网络2402班', '网络班复习计划', '真实复习计划正文', '2026-11-26T00:00:00.000Z', ?)`,
  teacher.id);
  try {
    const networkStudent = await publicUser(networkStudentRow);
    const otherStudent = await publicUser(otherStudentRow);
    const networkView = await listCourseReviewPlans(networkStudent, 'course-101');
    const otherView = await listCourseReviewPlans(otherStudent, 'course-101');
    assert.deepEqual(networkView.items.map((item) => item.id), ['review-plan-test']);
    assert.ok(networkView.myClasses.some((item) => item.name === '网络2401班' && item.completed));
    assert.deepEqual(otherView.items, []);
    assert.ok(otherView.myClasses.some((item) => item.name === '数控2671班' && !item.completed));
    assert.deepEqual((await listCourseReviewPlans(teacher, 'course-101')).items.map((item) => item.id), ['review-plan-test']);
  } finally {
    await run("DELETE FROM course_review_plans WHERE id = 'review-plan-test' AND tenant_id = 'demo'");
  }
});

test('通知链接统一为应用内哈希路由', async () => {
  const dedupeKey = `notification-href-test-${randomUUID()}`;
  try {
    const result = await notify({
      tenantId: 'demo', userId: 'demo-student', title: '复习计划已发布', eventType: 'review_plan',
      courseId: 'course-101', href: '/#/s-review?course=course-101', dedupeKey,
    });
    assert.equal(result.notification.href, '#/s-review?course=course-101');
    const stored = await get('SELECT href FROM notifications WHERE tenant_id = ? AND user_id = ? AND dedupe_key = ?',
      'demo', 'demo-student', dedupeKey);
    assert.equal(stored.href, '#/s-review?course=course-101');
  } finally {
    await run('DELETE FROM notifications WHERE tenant_id = ? AND dedupe_key = ?', 'demo', dedupeKey);
  }
});

test('思辨讨论按当前会话限制五轮，切换会话后重新计数', async () => {
  const student = await publicUser(await get("SELECT * FROM users WHERE tenant_id = 'demo' AND email = 'student@xszj.edu.cn'"));
  const session = await createChatSession(student, { kind: 'debate', title: '五轮限制' });
  for (let index = 0; index < 5; index += 1) {
    await assertDebateRoundLimit(student, session.id);
    await addChatMessage(student, session.id, 'user', `第 ${index + 1} 轮观点`);
  }
  await assert.rejects(() => assertDebateRoundLimit(student, session.id), (error) => error.code === 'DEBATE_ROUND_LIMIT');
  const next = await createChatSession(student, { kind: 'debate', title: '新辩题' });
  await assertDebateRoundLimit(student, next.id);
});

test('知识库支持课件版本、来源与笔记版本恢复', async () => {
  const teacher = await demoUser();
  const document = await createKnowledgeDocument(teacher, { courseId: 'course-101', title: '审计课件', version: 'v2', sourceType: 'courseware', sourceKey: 'audit-courseware', passages: [{ title: '第二章', code: '02', section: '中国式现代化', slide: 1, locator: '第1页', text: '中国式现代化审计片段' }] });
  assert.equal(document.status, 'active');
  assert.equal(document.passages[0].locator, '第1页');
  assert.equal(document.passages[0].chapter_code, '02');
  const textbook = await createKnowledgeDocument(teacher, { courseId: 'course-101', title: '审计教材', sourceType: 'textbook', sourceKey: 'audit-textbook', passages: [{ title: '第二章', locator: '第二节', text: '中国式现代化教材审计片段' }] });
  assert.equal(textbook.source_type, 'textbook');
  const activeDocuments = (await listKnowledgeDocuments(teacher)).filter((item) => item.status === 'active');
  assert.ok(activeDocuments.some((item) => item.id === document.id));
  assert.ok(activeDocuments.some((item) => item.id === textbook.id));
  const note = await createNote(teacher, { title: '审计来源笔记', content: '# 初始内容' });
  const linked = await attachNoteSource(teacher, note.id, { sourceType: 'passage', sourceId: document.passages[0].id, label: '审计课件' });
  assert.equal(linked.sources.length, 1);
  await updateNote(teacher, note.id, { content: '# 更新内容' });
  const revisions = await listNoteRevisions(teacher, note.id);
  assert.ok(revisions.length >= 2);
  const restored = await restoreNoteRevision(teacher, note.id, revisions[revisions.length - 1].id);
  assert.match(restored.content_md, /初始内容/);
});

test('S3 HEAD 显式请求并签名 SHA-256 校验和', async () => {
  const keys = ['objectStorageEndpoint', 'objectStorageRegion', 'objectStorageBucket', 'objectStorageAccessKey', 'objectStorageSecretKey'];
  const before = Object.fromEntries(keys.map((key) => [key, config[key]]));
  const originalFetch = globalThis.fetch;
  let request;
  Object.assign(config, {
    objectStorageEndpoint: 'https://objects.example.test', objectStorageRegion: 'us-east-1',
    objectStorageBucket: 'learning', objectStorageAccessKey: 'test-access', objectStorageSecretKey: 'test-secret',
  });
  globalThis.fetch = async (_url, options) => {
    request = options;
    return new Response(null, { status: 200, headers: {
      'content-length': '1234', 'content-type': 'video/mp4', 'x-amz-checksum-sha256': 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=',
    } });
  };
  try {
    const head = await headObject('demo/media.mp4', 's3');
    assert.equal(head.checksumSha256, 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=');
    assert.equal(request.headers['x-amz-checksum-mode'], 'ENABLED');
    assert.match(request.headers.Authorization, /SignedHeaders=host;x-amz-checksum-mode;x-amz-content-sha256;x-amz-date/);
  } finally {
    globalThis.fetch = originalFetch;
    Object.assign(config, before);
  }
});

test('附件上传、列表、下载路径与删除完整可用', async () => {
  const teacher = await demoUser();
  const file = await createFile(teacher, { name: 'audit.txt', mime: 'text/plain', dataBase64: Buffer.from('审计附件').toString('base64'), entityType: 'knowledge_note', entityId: 'note-modernization' });
  assert.equal(file.size, Buffer.byteLength('审计附件'));
  assert.equal((await listFiles(teacher, 'knowledge_note', 'note-modernization'))[0].id, file.id);
  assert.ok(fs.existsSync(filePath(file)));
  await assert.rejects(() => createFile(teacher, { name: 'invalid.txt', mime: 'text/plain', dataBase64: 'not-base64' }),
    (error) => error.code === 'INVALID_FILE_ENCODING');
  const usedMap = await get("SELECT f.id FROM files f JOIN media_assets m ON m.file_id = f.id WHERE m.kind = 'fieldwork_map' LIMIT 1");
  if (usedMap) {
    await assert.rejects(() => deleteFile(teacher, usedMap.id), (error) => error.code === 'FILE_IN_USE');
    assert.ok(await get('SELECT id FROM files WHERE id = ?', usedMap.id));
  }
  const submission = await get("SELECT id, user_id FROM submissions WHERE assignment_id = 'assignment-501' ORDER BY updated_at DESC LIMIT 1");
  const student = await publicUser(await get('SELECT * FROM users WHERE id = ?', submission.user_id));
  const privateFile = await createFile(student, { name: 'private-evidence.txt', mime: 'text/plain',
    dataBase64: Buffer.from('学生专属证据').toString('base64'), entityType: 'submission', entityId: submission.id });
  assert.equal((await listFiles(student, 'submission', submission.id)).some((item) => item.id === privateFile.id), true);
  assert.equal((await getFile(teacher, privateFile.id)).id, privateFile.id);
  assert.equal((await listFiles(teacher, 'submission', submission.id)).some((item) => item.id === privateFile.id), true);
  const originalKey = privateFile.storage_key;
  await run("UPDATE files SET storage_key = 'other-tenant/stolen.txt' WHERE id = ?", privateFile.id);
  await assert.rejects(() => getFile(student, privateFile.id), error => error.status === 404 && error.code === 'FILE_NOT_FOUND');
  await run('UPDATE files SET storage_key = ? WHERE id = ?', originalKey, privateFile.id);
  await deleteFile(student, privateFile.id);
  await deleteFile(teacher, file.id);
  assert.equal(await get('SELECT id FROM files WHERE id = ?', file.id), null);
});

test('作业附件按班级成员与发布状态隔离上传和读取', async () => {
  const teacher = await demoUser();
  const studentA = await publicUser(await get("SELECT * FROM users WHERE tenant_id = 'demo' AND email = 'student@xszj.edu.cn'"));
  const suffix = randomUUID();
  const studentBId = 'assignment-student-' + suffix;
  await run(`INSERT INTO users(id, tenant_id, email, name, status, account_type, student_no)
    VALUES (?, 'demo', ?, '跨班学生', 'active', 'student', ?)`, studentBId, `${studentBId}@example.test`, suffix);
  const studentB = { id: studentBId, tenantId: 'demo', accountType: 'student' };
  const classA = await createRow('classes', teacher, { name: '作业甲班' + suffix, code: 'HW-A' + suffix, course_id: 'course-101' });
  const classB = await createRow('classes', teacher, { name: '作业乙班' + suffix, code: 'HW-B' + suffix, course_id: 'course-101' });
  await run("INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES ('demo', 'course-101', ?, 'student') ON CONFLICT DO NOTHING", studentBId);
  await run("INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no) VALUES ('demo', ?, 'course-101', ?, ?), ('demo', ?, 'course-101', ?, ?) ON CONFLICT (class_id, user_id) DO NOTHING",
    classA.id, studentA.id, suffix + 'a', classB.id, studentBId, suffix + 'b');
  const published = await createRow('assignments', teacher, { title: '班级作业', course_id: 'course-101', class_id: classA.id, status: 'published' });
  const draft = await createRow('assignments', teacher, { title: '未发布作业', course_id: 'course-101', class_id: classA.id, status: 'draft' });
  const file = await createFile(teacher, { name: 'assignment.txt', mime: 'text/plain', dataBase64: Buffer.from('作业附件').toString('base64'),
    entityType: 'assignment', entityId: published.id });
  assert.ok((await listFiles(studentA, 'assignment', published.id)).some((item) => item.id === file.id));
  assert.equal((await getFile(studentA, file.id)).id, file.id);
  assert.deepEqual(await listFiles(studentB, 'assignment', published.id), []);
  await assert.rejects(() => getFile(studentB, file.id), error => error.status === 404 && error.code === 'FILE_NOT_FOUND');
  await assert.rejects(() => createFile(studentB, { name: 'cross-class.txt', mime: 'text/plain', dataBase64: Buffer.from('越权').toString('base64'),
    entityType: 'assignment', entityId: published.id }), error => error.status === 403 && error.code === 'FORBIDDEN');
  await assert.rejects(() => createFile(studentA, { name: 'draft.txt', mime: 'text/plain', dataBase64: Buffer.from('草稿').toString('base64'),
    entityType: 'assignment', entityId: draft.id }), error => error.status === 403 && error.code === 'FORBIDDEN');
  await deleteFile(teacher, file.id);
});

test('管理员可维护学校名称和默认评分配置', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const original = await adminPlatformSettings(admin);
  try {
    const settings = await adminUpdatePlatformSettings(admin, { schoolName: '测试学校', defaultRubric: { 理论理解: 40, 材料分析: 30, 论证表达: 30 }, storageQuotaBytes: 1024 * 1024 });
    assert.equal(settings.schoolName, '测试学校');
    assert.deepEqual(settings.defaultRubric, { 理论理解: 40, 材料分析: 30, 论证表达: 30 });
    assert.equal(settings.storageQuotaBytes, 1024 * 1024);
    assert.equal((await adminPlatformSettings(admin)).schoolName, '测试学校');
    const payload = await bootstrap(await demoUser());
    assert.equal(payload.meta.schoolName, '测试学校');
    assert.deepEqual(payload.meta.defaultRubric, { 理论理解: 40, 材料分析: 30, 论证表达: 30 });
    await assert.rejects(() => adminUpdatePlatformSettings(admin, { defaultRubric: { 理论理解: 50, 材料分析: 20 } }), error => error.status === 422);
  } finally {
    await adminUpdatePlatformSettings(admin, original);
  }
});

test('管理员治理概览聚合存储、通知与成绩且成绩导出留审计', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const teacher = await demoUser();
  const overview = await adminOverview(admin);
  assert.ok(overview.governance.storage.files >= 0);
  assert.equal(typeof overview.governance.storage.bytes, 'number');
  assert.ok(overview.governance.storage.limitBytes > 0);
  assert.ok(overview.governance.storage.usedBytes >= 0);
  assert.ok(Array.isArray(overview.governance.storage.byBackend));
  assert.equal(typeof overview.governance.notifications.jobsByStatus, 'object');
  assert.ok(Array.isArray(overview.governance.grades.exams));
  assert.ok(overview.governance.grades.exams.some((exam) => exam.id === 'exam-class-01'));

  const exported = await exportExamResultsCsv(admin, 'exam-class-01');
  assert.match(exported.filename, /^exam-exam-class-01-results\.csv$/);
  assert.ok(exported.content.startsWith('\uFEFF'));
  assert.match(exported.content, /"学号","姓名","状态","分数","发布时间"/);
  assert.ok(exported.rows > 0);
  assert.ok(await get("SELECT id FROM audit_logs WHERE tenant_id = 'demo' AND action = 'export' AND entity = 'exams' AND entity_id = 'exam-class-01'"));
  await assert.rejects(() => exportExamResultsCsv(teacher, 'exam-class-01'), error => error.status === 403 && error.code === 'FORBIDDEN');

  const safeCsv = examResultsCsv([{ studentNo: '=1+1', studentName: '@formula', status: 'scored', score: 90, publishedAt: '2026-11-27T00:00:00.000Z' }]);
  assert.match(safeCsv, /"'=1\+1"/);
  assert.match(safeCsv, /"'@formula"/);
  assert.match(safeCsv, /"已评分"/);
  assert.doesNotMatch(safeCsv, /"scored"/);
});

test('管理员在线状态来自真实会话、实时连接并按租户隔离', async () => {
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const teacher = await loginUser('teacher@xszj.edu.cn', '123456', 'demo');
  const session = await createSession(teacher.id, { clientIp: '127.0.0.1', userAgent: 'Mozilla/5.0 TestAgent/1.0' });
  const tokenHash = createHash('sha256').update(session.token).digest('hex');
  await run("UPDATE sessions SET last_seen_at = '2000-01-01T00:00:00.000Z' WHERE token_hash = ?", tokenHash);
  assert.equal((await sessionUser(session.token)).id, teacher.id);
  const touched = await get('SELECT last_seen_at, client_ip, user_agent FROM sessions WHERE token_hash = ?', tokenHash);
  assert.ok(Date.parse(touched.last_seen_at) > Date.parse('2020-01-01'), '认证请求必须刷新最后活动时间');
  assert.equal(touched.client_ip, '127.0.0.1');
  assert.match(touched.user_agent, /TestAgent/);

  const data = await adminOnlineUsers(admin, { connectedUserIds: [teacher.id] });
  const row = data.items.find((item) => item.id === teacher.id);
  assert.ok(row, '在线列表必须包含真实登录账号');
  assert.equal(row.state, 'online');
  assert.equal(row.connected, true);
  assert.ok(row.lastSeenAt);
  assert.ok(row.sessionCount >= 1);
  assert.ok(data.summary.onlineUsers >= 1);
  assert.ok(data.summary.connectedUsers >= 1);
  assert.ok(data.summary.activeSessions >= 1);

  const withoutStream = await adminOnlineUsers(admin);
  assert.equal(withoutStream.items.find((item) => item.id === teacher.id).connected, false);
  const otherTenant = await adminOnlineUsers({ id: 'online-other-admin', tenantId: 'default', accountType: 'admin', roles: ['admin'] });
  assert.ok(!otherTenant.items.some((item) => item.id === teacher.id), '在线列表不得跨租户');
  await assert.rejects(() => adminOnlineUsers(teacher), /权限/);
  await run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
});

test('bootstrap 返回租户学校名称与动态评分配置', async () => {  const payload = await bootstrap(await demoUser());
  assert.ok(payload.tenantName);
  assert.equal(payload.meta.schoolName, '浙江机电职业技术学院');
  assert.equal(Object.values(payload.meta.defaultRubric).reduce((sum, value) => sum + Number(value), 0), 100);
});

test('教学周锚点使用真实开学日期，缺失时禁止推算', async () => {
  const teacher = await demoUser();
  await run("UPDATE courses SET start_date = '2026-09-07' WHERE id = 'course-101' AND tenant_id = 'demo'");
  let payload = await bootstrap(teacher);
  assert.equal(payload.coursePlans['course-101'].anchor.date, '2026-09-07');
  assert.equal(payload.coursePlans['course-101'].anchor.timezone, 'Asia/Shanghai');
  assert.ok(Number.isInteger(payload.coursePlans['course-101'].anchor.week));
  await run("UPDATE courses SET start_date = '' WHERE id = 'course-101' AND tenant_id = 'demo'");
  payload = await bootstrap(teacher);
  assert.equal(payload.coursePlans['course-101'].anchor, null);
});

test('学生章节进度只反映真实学习事件和显式完成状态', async () => {
  const student = await loginUser('student@xszj.edu.cn', '123456', 'demo');
  const course = await get(`SELECT c.id FROM courses c JOIN course_members cm ON cm.course_id = c.id
    WHERE c.tenant_id = 'demo' AND cm.user_id = ? AND cm.role = 'student' LIMIT 1`, student.id);
  const prefix = 'QA' + Date.now();
  for (let index = 0; index < 3; index += 1) {
    await run(`INSERT INTO course_chapters(id, tenant_id, course_id, code, title, sort_order, created_by)
      VALUES (?, 'demo', ?, ?, ?, ?, 'demo-teacher')`, `${prefix}-${index}`, course.id, `${prefix}-${index + 1}`, `测试章节${index + 1}`, 1000 + index);
  }
  const chapters = await all(`SELECT id, code, title FROM course_chapters
    WHERE tenant_id = 'demo' AND course_id = ? AND code LIKE ? ORDER BY sort_order, id`, course.id, `${prefix}-%`);
  assert.ok(chapters.length >= 3);
  await run("DELETE FROM learning_events WHERE tenant_id = 'demo' AND user_id = ?", student.id);
  await createRow('learning_events', student, { type: 'preview', course_id: course.id, chapter: chapters[0].code, payload: { source: 'test' } });
  await createRow('learning_events', student, { type: 'progress', course_id: course.id, chapter: chapters[1].code,
    payload: { rows: [{ class: '测试班', chapter: chapters[1].title, status: '已完成' }] } });
  const home = (await bootstrap(student)).studentHome;
  const rows = home.chapterProgress[course.id];
  const first = rows.find((row) => row.id === chapters[0].id);
  const second = rows.find((row) => row.id === chapters[1].id);
  const third = rows.find((row) => row.id === chapters[2].id);
  assert.equal(first.personalProgress, 31);
  assert.equal(first.progress, Math.max(first.classCoverage, first.personalProgress));
  assert.equal(first.signals.preview, 1);
  assert.equal(first.eventCount, 1);
  assert.equal(second.status, 'completed');
  assert.equal(second.personalProgress, 100);
  assert.equal(second.progress, 100);
  assert.equal(third.personalProgress, 0);
  assert.equal(third.progress, third.classCoverage);
  assert.equal(home.progress, Math.round(rows.reduce((sum, row) => sum + row.progress, 0) / rows.length));
  assert.ok(home.classTeachingProgress[course.id].totalSessions > 0);
  assert.ok(home.classTeachingProgress[course.id].percent > 0);
  assert.ok(home.classTeachingProgress[course.id].completedSessions <= home.classTeachingProgress[course.id].totalSessions);
  const cls = await get(`SELECT c.id, c.name FROM class_members cm JOIN classes c
    ON c.id = cm.class_id AND c.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = 'demo' AND cm.user_id = ? AND c.course_id = ? LIMIT 1`, student.id, course.id);
  const teacher = await demoUser();
  const classProgressEvent = `qa-class-progress-${Date.now()}`;
  await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
    VALUES (?, 'demo', ?, ?, 'progress', '', ?, ?)`, classProgressEvent, course.id, teacher.id,
  JSON.stringify({ rows: [{ class: cls.name, chapter: chapters[2].title, status: '已完成' }] }), new Date().toISOString());
  try {
    const withClass = (await bootstrap(student)).studentHome;
    const classChapter = withClass.chapterProgress[course.id].find((row) => row.id === chapters[2].id);
    assert.equal(classChapter.signals.classTaught, 1);
    assert.equal(classChapter.classCoverage, 100);
    assert.equal(classChapter.progressSource, 'teacher');
    assert.equal(classChapter.status, 'completed');
    assert.equal(classChapter.progress, 100);
  } finally {
    await run('DELETE FROM learning_events WHERE id = ? AND tenant_id = ?', classProgressEvent, 'demo');
    await run('DELETE FROM learning_events WHERE tenant_id = ? AND user_id = ? AND course_id = ? AND chapter = ANY(?::text[])',
      'demo', student.id, course.id, chapters.map((chapter) => chapter.code));
    await run('DELETE FROM course_chapters WHERE tenant_id = ? AND id = ANY(?::text[])', 'demo', chapters.map((chapter) => chapter.id));
  }
});

test('教师进度记录可编辑删除并实时影响学生章节进度', async () => {
  const student = await loginUser('student@xszj.edu.cn', '123456', 'demo');
  const teacher = await demoUser();
  const course = await get(`SELECT c.id FROM courses c JOIN course_members cm ON cm.course_id = c.id
    WHERE c.tenant_id = 'demo' AND cm.user_id = ? AND cm.role = 'student' LIMIT 1`, student.id);
  const cls = await get(`SELECT c.id, c.name FROM class_members cm JOIN classes c
    ON c.id = cm.class_id AND c.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = 'demo' AND cm.user_id = ? AND c.course_id = ? LIMIT 1`, student.id, course.id);
  const chapter = await get(`SELECT id, title FROM course_chapters
    WHERE tenant_id = 'demo' AND course_id = ? AND status = 'active' ORDER BY sort_order DESC, id DESC LIMIT 1`, course.id);
  const eventId = `qa-progress-edit-${Date.now()}`;
  await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
    VALUES (?, 'demo', ?, ?, 'progress', '', ?, ?)`, eventId, course.id, teacher.id,
  JSON.stringify({ rows: [{ class: cls.name, chapter: chapter.title, status: '下次课' }] }), new Date().toISOString());
  const chapterRow = async () => (await bootstrap(student)).studentHome.chapterProgress[course.id].find((row) => row.id === chapter.id);
  try {
    assert.equal((await chapterRow()).signals.classTaught, 0.5);
    await updateRow('learning_events', eventId, teacher, {
      payload: [{ class: cls.name, chapter: chapter.title, status: '已完成' }],
    });
    const updated = await chapterRow();
    assert.equal(updated.signals.classTaught, 1);
    assert.equal(updated.progressSource, 'teacher');
    await deleteRow('learning_events', eventId, teacher);
    assert.equal((await chapterRow()).signals.classTaught, undefined);
    assert.equal(await get('SELECT id FROM learning_events WHERE id = ? AND tenant_id = ?', eventId, 'demo'), null);
  } finally {
    await run('DELETE FROM learning_events WHERE id = ? AND tenant_id = ?', eventId, 'demo');
  }
});

test('XLSX 学生名单与签到按实际班级幂等导入', async () => {
  const { importTeachingRecords } = await import('../scripts/data/import-teaching-records.mjs');
  const reportFile = path.join(tempDir, 'teaching-import-report.json');
  const preview = await importTeachingRecords({ dryRun: true, reportFile });
  assert.equal(preview.students, 275);
  assert.equal(preview.classes.length, 7);
  assert.equal(preview.classAttendanceRows, 14);
  assert.equal(preview.attendanceRecords, 547);
  assert.deepEqual(preview.statusCounts, { leave: 61, present: 483, absent: 3 });
  const first = await importTeachingRecords({ dryRun: false, reportFile });
  const second = await importTeachingRecords({ dryRun: false, reportFile });
  assert.equal(first.attendanceRows, 14);
  assert.equal(first.attendanceRecords, 547);
  assert.equal(second.attendanceRows, 14);
  assert.equal(second.attendanceRecords, 547);
  assert.equal((await get("SELECT COUNT(*)::int AS count FROM users WHERE email LIKE '%@demo.xszj.local' AND name LIKE '同学%'")).count, 0);
  assert.equal((await get("SELECT COUNT(*)::int AS count FROM classes WHERE code LIKE '%/%'")).count, 0);
  assert.equal((await get("SELECT COUNT(*)::int AS count FROM attendance WHERE tenant_id = 'demo' AND course_id = 'course-101' AND class_name IN ('物联2401班', '物联2402班') AND date = '2026-11-20'")).count, 4);
  assert.equal((await get("SELECT COUNT(*)::int AS count FROM attendance_records WHERE tenant_id = 'demo' AND course_id = 'course-101' AND source_file <> ''")).count, 547);
});

test('视频导学支持 HTTPS 链接并发布给学生播放', async () => {
  const teacher = await demoUser();
  const cls = await get("SELECT id FROM classes WHERE tenant_id = ? AND course_id = 'course-101' ORDER BY id LIMIT 1", teacher.tenantId);
  const student = await publicUser(await get(`SELECT u.* FROM users u JOIN class_members cm ON cm.user_id = u.id AND cm.class_id = ?
    WHERE u.tenant_id = ? AND u.account_type = 'student' ORDER BY u.id LIMIT 1`, cls.id, teacher.tenantId));
  const link = await createMediaLink(teacher, 'course-101', {
    kind: 'video', url: 'https://cdn.example.edu.cn/demo/lesson.mp4', title: '隔离测试外链视频',
  });
  assert.equal(link.sourceType, 'link');
  const media = (await listCourseMedia(teacher, 'course-101')).items.find((item) => item.id === link.mediaId);
  assert.equal(media.sourceType, 'link');
  await publishMedia(teacher, link.mediaId, { classIds: [cls.id] });
  const playback = await playbackMedia(student, link.mediaId);
  assert.equal(playback.sourceType, 'link');
  assert.equal(playback.url, 'https://cdn.example.edu.cn/demo/lesson.mp4');
  await saveMediaProgress(student, link.mediaId, { positionSeconds: 12, durationSeconds: 120 });
  const resumed = await playbackMedia(student, link.mediaId);
  assert.equal(resumed.resumePositionSeconds, 12);
  await assert.rejects(() => createMediaLink(teacher, 'course-101', {
    kind: 'video', url: 'http://insecure.example/demo.mp4', title: '坏链接',
  }), (error) => error.code === 'INVALID_MEDIA_URL');
});
