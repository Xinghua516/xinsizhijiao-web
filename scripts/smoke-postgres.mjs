import assert from 'node:assert/strict';
import { all, closeDb, withDatabaseContext } from '../server/db.mjs';
import { demoUser, loginUser } from '../server/auth.mjs';
import { adminTables } from '../server/services/admin.mjs';
import { dashboard, bootstrap, knowledgeSearch } from '../server/services/platform.mjs';

try {
  await withDatabaseContext({ bypassRls: true }, async () => {
  const teacher = await demoUser();
  const admin = await loginUser('admin@xszj.edu.cn', 'admin123456', 'demo');
  const [payload, tables, passages] = await Promise.all([
    bootstrap(teacher), adminTables(admin), knowledgeSearch(teacher, '中国式现代化的本质要求', 5),
  ]);
  assert.equal(payload.students.length, 276, '学生数据数量不匹配');
  assert.ok(payload.attendance.length >= 14, '班级考勤汇总数量不足');
  assert.ok(payload.students.every((student) => !student.n.startsWith('同学')), '学生姓名尚未导入');
  assert.ok(payload.knowledge.passages.length >= 1500, '知识片段数量不足');
  assert.ok(payload.assignments.length >= 4, '任务数据数量不足');
  assert.ok(tables.length >= 50, '业务表结构不完整');
  assert.ok(passages.length > 0, '知识检索未命中');

  const concurrent = await Promise.all(Array.from({ length: 50 }, () => dashboard(teacher)));
  assert.equal(concurrent.length, 50);
  assert.ok(concurrent.every((item) => item && item.counts.courses === 3));
  const counts = await all(`SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM knowledge_passages) AS passages,
    (SELECT COUNT(*) FROM attendance_records WHERE tenant_id = 'demo' AND source_file <> '') AS attendance_records`);
  assert.equal(counts[0].attendance_records, 547, '学生级考勤明细数量不匹配');
  console.log(JSON.stringify({ ok: true, concurrentDashboards: concurrent.length, users: counts[0].users, knowledgePassages: counts[0].passages, attendanceRecords: counts[0].attendance_records, tableMetadata: tables.length }, null, 2));
  });
} finally {
  await closeDb();
}
