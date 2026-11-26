import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { config } from '../server/config.mjs';

// Every migration and fixture runs in a disposable schema; the public/main schema is never selected.
const schema = 'xszj_teaching_notifications_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA "${schema}"`);
config.dbSchema = schema;
config.nodeEnv = 'test';
config.sessionSecret = randomUUID() + randomUUID();

const { all, closeDb, get, migrate, run } = await import('../server/db.mjs');
const { list, subscribeNotifications } = await import('../server/services/notifications.mjs');
const { completeRemedialTask } = await import('../server/services/remedial.mjs');
const {
  addCourseMember, createRow, finalizeSubmission, listSessionAttendance,
  removeCourseMember, saveSessionAttendance, submitAssignment, updateRow,
} = await import('../server/services/crud.mjs');

const suffix = randomUUID().replaceAll('-', '');
const id = (name) => `${name}-${suffix}-${randomUUID()}`;
const tenantA = id('tenant-a');
const tenantB = id('tenant-b');
const courseId = id('course-a');
const otherCourseId = id('course-other');
const foreignCourseId = id('course-b');
const targetClassId = id('class-target');
const otherClassId = id('class-other');

function actor(name, accountType, tenantId = tenantA, status = 'active') {
  return { id: id(name), tenantId, accountType, name, status };
}

const adminA = actor('admin-a', 'admin');
const owner = actor('owner', 'teacher');
const teacher = actor('teacher', 'teacher');
const ta = actor('ta', 'teacher');
const outsiderTeacher = actor('outsider-teacher', 'teacher');
const studentA = actor('student-a', 'student');
const studentB = actor('student-b', 'student');
const otherStudent = actor('other-student', 'student');
const inactiveStudent = actor('inactive-student', 'student', tenantA, 'disabled');
const directMember = actor('direct-member', 'student');
const foreignTeacher = actor('foreign-teacher', 'teacher', tenantB);
const foreignStudent = actor('foreign-student', 'student', tenantB);
const actors = [adminA, owner, teacher, ta, outsiderTeacher, studentA, studentB, otherStudent,
  inactiveStudent, directMember, foreignTeacher, foreignStudent];

test.after(async () => {
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await setup.end();
});

await migrate();
assert.equal((await get('SELECT current_schema() AS name')).name, schema, '应用池必须进入随机隔离 schema');
await run('INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0), (?, ?, ?, 0), (?, ?, ?, 1)',
  tenantA, '隔离教学通知甲', tenantA, tenantB, '隔离教学通知乙', tenantB, 'demo', '隔离演示占位', 'demo');
for (const user of actors) {
  const role = user.accountType === 'admin' ? 'admin' : user.accountType;
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type, status) VALUES (?, ?, ?, ?, ?, ?)`,
    user.id, user.tenantId, `${user.id}@example.test`, user.name, user.accountType, user.status);
  await run('INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, ?)', user.tenantId, user.id, role);
}
await run(`INSERT INTO courses(id, tenant_id, owner_id, name) VALUES
  (?, ?, ?, ?), (?, ?, ?, ?), (?, ?, ?, ?)`,
  courseId, tenantA, owner.id, '教学通知课程甲', otherCourseId, tenantA, outsiderTeacher.id, '越权边界课程',
  foreignCourseId, tenantB, foreignTeacher.id, '乙校课程');
await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES
  (?, ?, ?, 'teacher'), (?, ?, ?, 'teacher'), (?, ?, ?, 'ta'),
  (?, ?, ?, 'student'), (?, ?, ?, 'student'), (?, ?, ?, 'student'), (?, ?, ?, 'student'),
  (?, ?, ?, 'teacher'), (?, ?, ?, 'teacher'), (?, ?, ?, 'student')`,
  tenantA, courseId, owner.id, tenantA, courseId, teacher.id, tenantA, courseId, ta.id,
  tenantA, courseId, studentA.id, tenantA, courseId, studentB.id, tenantA, courseId, otherStudent.id,
  tenantA, courseId, inactiveStudent.id, tenantA, otherCourseId, outsiderTeacher.id,
  tenantB, foreignCourseId, foreignTeacher.id, tenantB, foreignCourseId, foreignStudent.id);
await run('INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)',
  targetClassId, tenantA, courseId, '目标班', schema, otherClassId, tenantA, courseId, '其他班', `${schema}-other`);
await run(`INSERT INTO class_members(tenant_id, class_id, user_id, student_no, course_id) VALUES
  (?, ?, ?, ?, ?), (?, ?, ?, ?, ?), (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)`,
  tenantA, targetClassId, studentA.id, 'TN-001', courseId,
  tenantA, targetClassId, studentB.id, 'TN-002', courseId,
  tenantA, targetClassId, inactiveStudent.id, 'TN-003', courseId,
  tenantA, otherClassId, otherStudent.id, 'TN-004', courseId);

async function newSession(classId = targetClassId) {
  const sessionId = id('session');
  const startsAt = new Date(Date.now() + 24 * 3600000).toISOString();
  const endsAt = new Date(Date.parse(startsAt) + 3600000).toISOString();
  await run(`INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, location, type)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'lesson')`, sessionId, tenantA, courseId, classId, startsAt, endsAt, '隔离教室');
  return { id: sessionId, startsAt, endsAt };
}

function attendanceRecords(statusA, statusB, remarks = {}) {
  return [
    { studentId: studentA.id, status: statusA, remark: remarks[studentA.id] || '' },
    { studentId: studentB.id, status: statusB, remark: remarks[studentB.id] || '' },
  ];
}

async function noticesFor(user, eventType, entityId) {
  return (await list(user, { limit: 200 })).filter((row) => row.event_type === eventType && row.entity_id === entityId);
}

async function noticeRows(eventType, entityId) {
  return await all(`SELECT * FROM notifications WHERE tenant_id = ? AND event_type = ? AND entity_id = ?
    ORDER BY user_id, seq`, tenantA, eventType, entityId);
}

function assertRecipients(rows, expectedUserIds) {
  assert.deepEqual(rows.map((row) => row.user_id).sort(), [...expectedUserIds].sort());
  assert.equal(new Set(rows.map((row) => `${row.user_id}\0${row.dedupe_key}`)).size, rows.length,
    '同一接收用户不得重复收到同一实体版本通知');
}

function rejectsCode(code) {
  return (error) => error?.status === 403 && error?.code === code;
}

test('考勤状态变化仅通知本人且详情只含状态，重放与仅改备注不重复', async () => {
  const session = await newSession();
  const privateRemark = `仅教师可见的考勤备注-${suffix}`;
  const streamed = [];
  const unsubscribe = subscribeNotifications(tenantA, studentA.id, (row) => streamed.push(row));
  try {
    const first = await saveSessionAttendance(owner, courseId, session.id, {
      classId: targetClassId,
      records: attendanceRecords('absent', 'present', { [studentA.id]: privateRemark, [studentB.id]: `他生备注-${suffix}` }),
    });
    assert.equal(first.remedialDispatch.created, 1);
    await new Promise((resolve) => setImmediate(resolve));

    const recordA = await get(`SELECT id FROM attendance_records WHERE tenant_id = ? AND course_session_id = ? AND user_id = ?`,
      tenantA, session.id, studentA.id);
    const recordB = await get(`SELECT id FROM attendance_records WHERE tenant_id = ? AND course_session_id = ? AND user_id = ?`,
      tenantA, session.id, studentB.id);
    const noticeA = (await noticesFor(studentA, 'attendance.changed', recordA.id))[0];
    const noticeB = (await noticesFor(studentB, 'attendance.changed', recordB.id))[0];
    assert.ok(noticeA);
    assert.ok(noticeB);
    assert.equal(noticeA.detail, '缺勤');
    assert.equal(noticeB.detail, '出勤');
    assert.equal(noticeA.course_id, courseId);
    assert.match(noticeA.dedupe_key, new RegExp(`^attendance:${recordA.id}:absent:v`));
    const exposed = JSON.stringify([noticeA.title, noticeA.detail, noticeA.href, noticeA.entity_id]);
    for (const secret of [studentB.name, studentB.id, privateRemark, '他生备注', '目标班', '教学通知课程甲']) {
      assert.ok(!exposed.includes(secret), `考勤通知不得泄露 ${secret}`);
    }
    assert.deepEqual(streamed.filter((row) => row.event_type === 'attendance.changed').map((row) => row.id), [noticeA.id],
      '统一 notify 应在事务提交后推送一次');

    await saveSessionAttendance(owner, courseId, session.id, { classId: targetClassId, records: attendanceRecords('absent', 'present') });
    await saveSessionAttendance(owner, courseId, session.id, {
      classId: targetClassId,
      records: attendanceRecords('absent', 'present', { [studentA.id]: `备注变更-${suffix}` }),
    });
    assert.equal((await noticesFor(studentA, 'attendance.changed', recordA.id)).length, 1, '相同状态重放或仅改备注不得重复');
    assert.equal((await noticesFor(studentB, 'attendance.changed', recordB.id)).length, 1);
    assert.equal(streamed.filter((row) => row.event_type === 'attendance.changed').length, 1);
    assert.deepEqual(await noticesFor(otherStudent, 'attendance.changed', recordA.id), []);
    assert.deepEqual(await noticesFor(inactiveStudent, 'attendance.changed', recordA.id), []);
    assert.deepEqual(await noticesFor(owner, 'attendance.changed', recordA.id), []);
    assert.deepEqual(await noticesFor(foreignStudent, 'attendance.changed', recordA.id), []);
  } finally {
    unsubscribe();
  }
});

test('考勤更正取消未完成补学仅通知目标学生，状态变更与取消通知分别去重', async () => {
  const session = await newSession();
  const initial = attendanceRecords('absent', 'present');
  await saveSessionAttendance(owner, courseId, session.id, { classId: targetClassId, records: initial });
  const task = await get(`SELECT id FROM remedial_tasks WHERE tenant_id = ? AND course_session_id = ? AND student_user_id = ?`,
    tenantA, session.id, studentA.id);
  assert.ok(task);
  await completeRemedialTask(studentA, task.id, { submissionText: '待审核的补学证据' }, `teaching-remedial-${suffix}`);

  const corrected = attendanceRecords('present', 'leave');
  const result = await saveSessionAttendance(owner, courseId, session.id, { classId: targetClassId, records: corrected });
  assert.equal(result.remedialDispatch.cancelled, 1);
  assert.equal((await get('SELECT status FROM remedial_tasks WHERE id = ?', task.id)).status, 'cancelled');

  const cancelled = await noticesFor(studentA, 'remedial.cancelled', task.id);
  assert.equal(cancelled.length, 1);
  assert.equal(cancelled[0].user_id, studentA.id);
  assert.match(cancelled[0].dedupe_key, new RegExp(`^remedial:${task.id}:cancelled:v`));
  assert.ok(!JSON.stringify(cancelled[0]).includes(studentB.name));
  assert.deepEqual(await noticesFor(studentB, 'remedial.cancelled', task.id), []);
  assert.deepEqual(await noticeRows('remedial.cancelled', task.id).then((rows) => rows.map((row) => row.user_id)), [studentA.id]);

  await saveSessionAttendance(owner, courseId, session.id, { classId: targetClassId, records: corrected });
  assert.equal((await noticesFor(studentA, 'remedial.cancelled', task.id)).length, 1, '重复保存不得重复取消通知');
  assert.equal((await noticesFor(studentA, 'attendance.changed', task.id)).length, 0, '考勤与补学通知实体不得混用');
});

test('创建和发布作业仅通知实际目标学生，草稿与非目标班级不接收', async () => {
  const draft = await createRow('assignments', owner, {
    title: '目标班草稿作业', course_id: courseId, class_id: targetClassId, status: 'draft',
  });
  assert.deepEqual(await noticeRows('assignment.created', draft.id), []);
  assert.deepEqual(await noticeRows('assignment.published', draft.id), []);

  const published = await updateRow('assignments', draft.id, owner, { status: 'published' });
  assert.equal(published.status, 'published');
  const publishRows = await noticeRows('assignment.published', draft.id);
  assertRecipients(publishRows, [studentA.id, studentB.id]);
  assert.ok(publishRows.every((row) => row.course_id === courseId && row.entity_type === 'assignment'));
  assert.ok(publishRows.every((row) => row.dedupe_key.includes(draft.id) && row.dedupe_key.includes('published')));

  await updateRow('assignments', draft.id, owner, { title: '已发布作业标题更新', status: 'published' });
  assert.equal((await noticeRows('assignment.published', draft.id)).length, 2, '重复发布状态不得重复通知');

  const courseWide = await createRow('assignments', owner, {
    title: '全课程作业', course_id: courseId, status: 'published',
  });
  assertRecipients(await noticeRows('assignment.created', courseWide.id), [studentA.id, studentB.id, otherStudent.id]);
  assert.deepEqual(await noticesFor(inactiveStudent, 'assignment.created', courseWide.id), [], '停用学生不应接收');
  assert.deepEqual(await noticesFor(foreignStudent, 'assignment.created', courseWide.id), [], '不得跨租户接收');
  assert.deepEqual(await noticesFor(teacher, 'assignment.created', courseWide.id), [], '教师团队不应接收学生作业通知');
});

test('学生提交和重提交仅通知课程教师团队，版本键去重且不携带作业正文', async () => {
  const assignment = await createRow('assignments', owner, {
    title: '提交通知作业', course_id: courseId, class_id: targetClassId, status: 'published',
  });
  const privateContent = `学生私有作业正文-${suffix}`;
  const first = await submitAssignment(studentA, assignment.id, privateContent);
  assert.equal(first.revision, 1);
  const firstRows = await noticeRows('assignment.submitted', first.id);
  assertRecipients(firstRows, [owner.id, teacher.id, ta.id]);
  assert.ok(firstRows.every((row) => row.dedupe_key.endsWith(':submitted:v1')));
  assert.ok(firstRows.every((row) => !JSON.stringify(row).includes(privateContent)));

  const second = await submitAssignment(studentA, assignment.id, '修订后的作业正文');
  assert.equal(second.revision, 2);
  const secondRows = await noticeRows('assignment.submitted', second.id);
  assert.equal(secondRows.length, 6, '三个教师团队账号各收到两个版本');
  for (const version of [1, 2]) {
    assertRecipients(secondRows.filter((row) => row.dedupe_key.endsWith(`:submitted:v${version}`)), [owner.id, teacher.id, ta.id]);
  }
  assert.equal(new Set(secondRows.map((row) => row.dedupe_key)).size, 2, '每个版本共享实体版本键，但按接收用户隔离');
  assert.deepEqual(await noticesFor(adminA, 'assignment.submitted', first.id), [], '非课程教师管理员不接收');
  assert.deepEqual(await noticesFor(outsiderTeacher, 'assignment.submitted', first.id), [], '其他课程教师不接收');
  assert.deepEqual(await noticesFor(studentB, 'assignment.submitted', first.id), [], '其他学生不接收');

  const beforeRejected = (await noticeRows('assignment.submitted', first.id)).length;
  await assert.rejects(() => submitAssignment(otherStudent, assignment.id, '越权提交'), (error) => error.status === 403);
  await assert.rejects(() => submitAssignment(foreignStudent, assignment.id, '跨租户提交'), (error) => error.status === 404);
  await assert.rejects(() => submitAssignment(owner, assignment.id, '教师不能代学生提交'), rejectsCode('FORBIDDEN'));
  await assert.rejects(() => submitAssignment(null, assignment.id, '匿名提交'), rejectsCode('FORBIDDEN'));
  assert.equal((await noticeRows('assignment.submitted', first.id)).length, beforeRejected, '越权提交不得产生通知');
});

test('finalizeSubmission 仅 publish=true 通知成绩发布，同一提交版本去重', async () => {
  const assignment = await createRow('assignments', owner, {
    title: '成绩发布作业', course_id: courseId, class_id: targetClassId, status: 'published',
  });
  const submission = await submitAssignment(studentA, assignment.id, '成绩发布回归提交');

  await assert.rejects(() => finalizeSubmission(outsiderTeacher, submission.id, { score: 99, publish: true }),
    (error) => error.status === 403);
  await assert.rejects(() => finalizeSubmission(studentA, submission.id, { score: 99, publish: true }),
    rejectsCode('FORBIDDEN'));
  assert.deepEqual(await noticesFor(studentA, 'submission.grade_published', submission.id), []);

  const draftReview = await finalizeSubmission(owner, submission.id, { score: 80, feedback: '尚未发布', publish: false });
  assert.equal(draftReview.published_at, null);
  assert.equal((await get('SELECT published_at FROM grades WHERE tenant_id = ? AND assignment_id = ? AND user_id = ?',
    tenantA, assignment.id, studentA.id)).published_at, null);
  assert.deepEqual(await noticesFor(studentA, 'submission.grade_published', submission.id), [], 'publish=false 不得发送成绩发布通知');

  await finalizeSubmission(owner, submission.id, { score: 81, feedback: '仍非布尔 true', publish: 'true' });
  assert.deepEqual(await noticesFor(studentA, 'submission.grade_published', submission.id), [], '只有布尔 true 才表示发布');

  await finalizeSubmission(owner, submission.id, { score: 92, feedback: '正式发布', publish: true });
  const published = await noticesFor(studentA, 'submission.grade_published', submission.id);
  assert.equal(published.length, 1);
  assert.equal(published[0].user_id, studentA.id);
  assert.match(published[0].detail, /92/);
  assert.ok(published[0].dedupe_key.endsWith(':grade_published:v1'));
  assert.deepEqual(await noticeRows('submission.grade_published', submission.id).then((rows) => rows.map((row) => row.user_id)), [studentA.id]);

  await finalizeSubmission(owner, submission.id, { score: 93, feedback: '重复终审', publish: true });
  assert.equal((await noticesFor(studentA, 'submission.grade_published', submission.id)).length, 1, '同一提交版本重复终审不得重复通知');

  const resubmitted = await submitAssignment(studentA, assignment.id, '成绩发布后的新版本');
  assert.equal(resubmitted.revision, 2);
  await finalizeSubmission(owner, submission.id, { score: 95, publish: true });
  const versions = await noticesFor(studentA, 'submission.grade_published', submission.id);
  assert.equal(versions.length, 2, '新提交版本重新发布应产生新通知');
  assert.deepEqual(versions.map((row) => row.dedupe_key).sort(), [
    `submission:${submission.id}:grade_published:v1`,
    `submission:${submission.id}:grade_published:v2`,
  ]);
});

test('匿名与跨租户边界拒绝越权操作且学生只能读取本人考勤', async () => {
  const session = await newSession();
  await saveSessionAttendance(owner, courseId, session.id, { classId: targetClassId, records: attendanceRecords('present', 'absent') });
  const own = await listSessionAttendance(studentA, courseId, session.id, targetClassId);
  assert.deepEqual(own.records.map((row) => row.studentId), [studentA.id]);
  assert.ok(!JSON.stringify(own).includes(studentB.name));

  await assert.rejects(() => saveSessionAttendance(null, courseId, session.id, {
    classId: targetClassId, records: attendanceRecords('absent', 'present'),
  }), rejectsCode('FORBIDDEN'));
  await assert.rejects(() => saveSessionAttendance(studentA, courseId, session.id, {
    classId: targetClassId, records: attendanceRecords('absent', 'present'),
  }), rejectsCode('FORBIDDEN'));
  await assert.rejects(() => saveSessionAttendance(outsiderTeacher, courseId, session.id, {
    classId: targetClassId, records: attendanceRecords('absent', 'present'),
  }), (error) => error.status === 403);
  await assert.rejects(() => createRow('assignments', studentA, {
    title: '匿名越权作业', course_id: courseId, status: 'published',
  }), rejectsCode('FORBIDDEN'));
  await assert.rejects(() => createRow('assignments', outsiderTeacher, {
    title: '跨课程越权作业', course_id: courseId, status: 'published',
  }), (error) => error.status === 403);

  assert.deepEqual(await list({ ...studentA, tenantId: tenantB }, { limit: 200 }), [], '通知列表不得跨租户');
  await assert.rejects(() => list(null), (error) => error.status === 401);
  assert.equal((await get(`SELECT status FROM attendance_records WHERE tenant_id = ? AND course_session_id = ? AND user_id = ?`,
    tenantA, session.id, studentA.id)).status, 'present', '越权考勤保存不得落库');
});

test('教师直接添加和移除课程成员仅通知目标用户，重复操作与跨租户目标不通知', async () => {
  await addCourseMember(owner, courseId, { userId: directMember.id, role: 'student', classId: targetClassId, studentNo: 'TN-005' });
  const addedEntity = courseId;
  const firstAdded = await noticesFor(directMember, 'course_member.added', addedEntity);
  assert.equal(firstAdded.length, 1);
  assert.equal(firstAdded[0].user_id, directMember.id);
  assert.match(firstAdded[0].dedupe_key, /^course-member:.*:added:v/);
  assert.deepEqual(await noticeRows('course_member.added', addedEntity).then((rows) => rows.map((row) => row.user_id)), [directMember.id]);

  await addCourseMember(owner, courseId, { userId: directMember.id, role: 'student', classId: targetClassId, studentNo: 'TN-005' });
  assert.equal((await noticesFor(directMember, 'course_member.added', addedEntity)).length, 1, '重复添加不得重复通知');

  await assert.rejects(() => addCourseMember(studentA, courseId, { userId: directMember.id, role: 'student' }), rejectsCode('FORBIDDEN'));
  await assert.rejects(() => addCourseMember(outsiderTeacher, courseId, { userId: directMember.id, role: 'student' }),
    (error) => error.status === 403);
  await assert.rejects(() => addCourseMember(owner, courseId, { userId: foreignStudent.id, role: 'student' }),
    (error) => error.status === 404);
  assert.equal((await noticesFor(directMember, 'course_member.added', addedEntity)).length, 1);

  await removeCourseMember(owner, courseId, directMember.id);
  const removed = await noticesFor(directMember, 'course_member.removed', addedEntity);
  assert.equal(removed.length, 1);
  assert.match(removed[0].dedupe_key, /^course-member:.*:removed:v/);
  assert.deepEqual(await noticeRows('course_member.removed', addedEntity).then((rows) => rows.map((row) => row.user_id)), [directMember.id]);
  assert.equal(await get('SELECT user_id FROM course_members WHERE tenant_id = ? AND course_id = ? AND user_id = ?',
    tenantA, courseId, directMember.id), null);
  assert.equal(await get('SELECT user_id FROM class_members WHERE tenant_id = ? AND class_id = ? AND user_id = ?',
    tenantA, targetClassId, directMember.id), null);

  await removeCourseMember(owner, courseId, directMember.id);
  await removeCourseMember(owner, courseId, foreignStudent.id);
  assert.equal((await noticesFor(directMember, 'course_member.removed', addedEntity)).length, 1, '重复移除不得重复通知');
  assert.deepEqual(await noticesFor(foreignStudent, 'course_member.removed', addedEntity), [], '跨租户用户不能成为移除通知目标');
  assert.ok(await get('SELECT user_id FROM course_members WHERE tenant_id = ? AND course_id = ? AND user_id = ?',
    tenantB, foreignCourseId, foreignStudent.id), '越权移除不得影响其他租户课程成员');

  await addCourseMember(owner, courseId, { userId: directMember.id, role: 'student' });
  assert.equal((await noticesFor(directMember, 'course_member.added', addedEntity)).length, 2, '重新加入是新成员版本');
  await removeCourseMember(owner, courseId, directMember.id);
});
