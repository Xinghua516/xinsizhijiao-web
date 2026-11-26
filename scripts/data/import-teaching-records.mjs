import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extractXlsxRows, sha256 } from '../knowledge/office.mjs';
import { all, closeDb, get, migrate, run, transaction } from '../../server/db.mjs';

const projectRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const rosterDir = join(projectRoot, 'motions', '学生名单');
const attendanceDir = join(projectRoot, 'motions', '签到');
const reportPath = join(projectRoot, 'data', 'teaching', 'import-report.json');
const tenantId = 'demo';
const courseId = 'course-101';

function listFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && extname(entry.name).toLowerCase() === '.xlsx' && !entry.name.startsWith('~$'))
    .map((entry) => join(directory, entry.name)).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
}

function clean(value) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
}

function sourceFile(path) {
  return relative(projectRoot, path).replace(/\\/g, '/');
}

function getSheet(path, sheetName) {
  const sheets = extractXlsxRows(path);
  const sheet = sheets.find((item) => item.name === sheetName);
  if (!sheet) throw new Error(`${sourceFile(path)}：缺少工作表 ${sheetName}`);
  return sheet.rows;
}

function headerIndex(rows, required) {
  const index = rows.findIndex((row) => required.every((name) => row.includes(name)));
  if (index < 0) throw new Error(`找不到表头：${required.join('、')}`);
  return index;
}

function columnMap(row) {
  return new Map(row.map((name, index) => [clean(name), index]));
}

function cell(row, columns, name) {
  const index = columns.get(name);
  return index === undefined ? '' : clean(row[index]);
}

function readRosters() {
  const students = [];
  const byId = new Map();
  for (const path of listFiles(rosterDir)) {
    const rows = getSheet(path, '班级名册');
    const start = headerIndex(rows, ['学号/工号', '姓名', '班级']);
    const columns = columnMap(rows[start]);
    for (const row of rows.slice(start + 1)) {
      const studentNo = cell(row, columns, '学号/工号');
      const name = cell(row, columns, '姓名');
      if (!studentNo || !name) continue;
      if (!/^\d{11,12}$/.test(studentNo)) throw new Error(`${sourceFile(path)}：学号格式异常 ${studentNo}`);
      const student = {
        studentNo, name, dept: cell(row, columns, '院系'), major: cell(row, columns, '专业'),
        className: cell(row, columns, '班级'), entryYear: cell(row, columns, '入学年份'),
        school: cell(row, columns, '学校'), sourceFile: sourceFile(path),
      };
      if (!student.className) throw new Error(`${sourceFile(path)}：${name} 缺少班级`);
      const previous = byId.get(studentNo);
      if (previous && JSON.stringify({ ...previous, sourceFile: '' }) !== JSON.stringify({ ...student, sourceFile: '' })) {
        throw new Error(`学生 ${studentNo} 在多份名单中信息冲突`);
      }
      if (!previous) { byId.set(studentNo, student); students.push(student); }
    }
  }
  if (!students.length) throw new Error('未读取到学生名单');
  return students.sort((a, b) => a.className.localeCompare(b.className, 'zh-CN', { numeric: true }) || a.studentNo.localeCompare(b.studentNo));
}

function normalizeStatus(value) {
  const status = clean(value);
  if (/已签|教师代签/.test(status)) return 'present';
  if (/迟到/.test(status)) return 'late';
  if (/缺勤|未签/.test(status)) return 'absent';
  if (/病假|事假|公假/.test(status)) return 'leave';
  return 'unknown';
}

function isoFromSource(value) {
  const match = clean(value).match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})$/);
  return match ? `${match[1]}T${match[2]}+08:00` : '';
}

function readAttendance(roster) {
  const rosterByNo = new Map(roster.map((student) => [student.studentNo, student]));
  const sessions = [];
  const sessionKeys = new Set();
  const warnings = [];
  for (const path of listFiles(attendanceDir)) {
    const rows = getSheet(path, '签到详情');
    const start = headerIndex(rows, ['姓名', '学号/工号', '签到状态']);
    const columns = columnMap(rows[start]);
    const metadata = rows.slice(0, start).map((row) => row.map(clean).filter(Boolean).join(' ')).join(' ');
    const course = metadata.match(/课程：\s*([^发]+?)(?:\s+发起教师|$)/)?.[1]?.trim() || '习近平新时代中国特色社会主义思想概论';
    const teacher = metadata.match(/发起教师：\s*([^\s]+)/)?.[1] || '';
    const startedAt = isoFromSource(metadata.match(/发起时间：\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})/)?.[1] || '');
    const classGroup = metadata.match(/班级：\s*([^已]+?)(?:\s+已签|$)/)?.[1]?.trim() || '';
    const method = metadata.match(/签到方式：\s*([^\s]+)/)?.[1] || '';
    const title = clean(rows[0]?.[0]) || basename(path, '.xlsx');
    if (!startedAt || !classGroup) throw new Error(`${sourceFile(path)}：缺少签到时间或班级`);
    const sourceSessionKey = sha256(`${course}|${classGroup}|${startedAt}`).slice(0, 20);
    if (sessionKeys.has(sourceSessionKey)) throw new Error(`${sourceFile(path)}：签到场次重复`);
    sessionKeys.add(sourceSessionKey);
    const records = [];
    const seen = new Set();
    for (const row of rows.slice(start + 1)) {
      const studentNo = cell(row, columns, '学号/工号');
      const name = cell(row, columns, '姓名');
      if (!studentNo && !name) continue;
      if (!/^\d{11,12}$/.test(studentNo)) throw new Error(`${sourceFile(path)}：学号格式异常 ${studentNo}`);
      if (seen.has(studentNo)) throw new Error(`${sourceFile(path)}：学生 ${studentNo} 重复出现`);
      seen.add(studentNo);
      const student = rosterByNo.get(studentNo);
      if (!student) throw new Error(`${sourceFile(path)}：签到学生 ${studentNo} 不在名单中`);
      if (name && name !== student.name) warnings.push(`${sourceFile(path)}：${studentNo} 姓名与名单不一致，以名单为准`);
      const sourceClass = cell(row, columns, '行政班级');
      if (sourceClass && sourceClass !== student.className) warnings.push(`${sourceFile(path)}：${studentNo} 班级与名单不一致，以名单为准`);
      const rawStatus = cell(row, columns, '签到状态');
      records.push({
        studentNo, userId: `student-${studentNo}`, className: student.className, rawStatus,
        status: normalizeStatus(rawStatus), checkedAt: isoFromSource(cell(row, columns, '时间')) || startedAt,
      });
    }
    if (!records.length) throw new Error(`${sourceFile(path)}：未读取到签到明细`);
    const classes = new Map();
    for (const record of records) {
      if (!classes.has(record.className)) classes.set(record.className, []);
      classes.get(record.className).push(record);
    }
    sessions.push({
      sourceSessionKey, sourceFile: sourceFile(path), checksum: sha256(readFileSync(path)), course, teacher,
      startedAt, date: startedAt.slice(0, 10), classGroup, method, title,
      classes: [...classes.entries()].map(([className, items]) => ({ className, records: items })).sort((a, b) => a.className.localeCompare(b.className, 'zh-CN', { numeric: true })),
    });
  }
  if (!sessions.length) throw new Error('未读取到签到表');
  return { sessions, warnings };
}

function summarize(roster, sessions) {
  const classMap = new Map();
  for (const student of roster) {
    if (!classMap.has(student.className)) classMap.set(student.className, { code: student.className, major: student.major, entryYear: student.entryYear, count: 0 });
    classMap.get(student.className).count += 1;
  }
  const records = sessions.flatMap((session) => session.classes.flatMap((item) => item.records));
  const statusCounts = {};
  for (const record of records) statusCounts[record.status] = (statusCounts[record.status] || 0) + 1;
  return {
    students: roster.length,
    classes: [...classMap.values()].map((item) => ({ ...item, capacity: item.count })).sort((a, b) => a.code.localeCompare(b.code, 'zh-CN', { numeric: true })),
    sourceFiles: sessions.length,
    sourceSessions: sessions.length,
    classAttendanceRows: sessions.reduce((sum, session) => sum + session.classes.length, 0),
    attendanceRecords: records.length,
    statusCounts,
    sessions: sessions.map((session) => ({
      sourceFile: session.sourceFile, title: session.title, date: session.date, startedAt: session.startedAt,
      classes: session.classes.map((item) => ({
        className: item.className, expected: item.records.length,
        present: item.records.filter((record) => ['present', 'late'].includes(record.status)).length,
        leave: item.records.filter((record) => record.status === 'leave').length,
        absent: item.records.filter((record) => record.status === 'absent').length,
      })),
    })),
  };
}

async function applyImport(roster, sessions, summary, warnings) {
  await migrate();
  await transaction(async () => {
    const tenant = await get('SELECT id FROM tenants WHERE id = ?', tenantId);
    const course = await get('SELECT id FROM courses WHERE id = ? AND tenant_id = ?', courseId, tenantId);
    if (!tenant || !course) throw new Error('演示租户或课程不存在，请先执行 db:seed');
    const classRows = await all('SELECT * FROM classes WHERE tenant_id = ? AND course_id = ?', tenantId, courseId);
    const classIds = new Map(classRows.map((row) => [row.code, row.id]));
    for (const item of summary.classes) {
      const id = classIds.get(item.code) || `class-${sha256(item.code).slice(0, 10)}`;
      await run(`INSERT INTO classes(id, tenant_id, course_id, name, code, grade, major, capacity)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, grade = excluded.grade, major = excluded.major, capacity = excluded.capacity`,
      id, tenantId, courseId, `${item.code}班`, item.code, `${item.entryYear}级`, item.major, item.capacity);
      classIds.set(item.code, id);
    }
    for (const student of roster) {
      const userId = `student-${student.studentNo}`;
      const existing = await get('SELECT id FROM users WHERE id = ? AND tenant_id = ?', userId, tenantId);
      if (existing) {
        await run('UPDATE users SET name = ?, dept = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', student.name, student.dept, new Date().toISOString(), userId, tenantId);
      } else {
        await run(`INSERT INTO users(id, tenant_id, email, name, dept, password_hash, status, created_at, updated_at, account_type)
          VALUES (?, ?, ?, ?, ?, NULL, 'active', ?, ?, 'student')`, userId, tenantId, `${student.studentNo}@demo.xszj.local`, student.name, student.dept, new Date().toISOString(), new Date().toISOString());
      }
      await run("INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, 'student') ON CONFLICT DO NOTHING", tenantId, userId);
      await run("INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES (?, ?, ?, 'student') ON CONFLICT DO NOTHING", tenantId, courseId, userId);
      await run(`INSERT INTO class_members(tenant_id, class_id, user_id, student_no, course_id) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(class_id, user_id) DO UPDATE SET student_no = excluded.student_no`, tenantId, classIds.get(student.className), userId, student.studentNo, courseId);
    }
    await run("DELETE FROM attendance WHERE tenant_id = ? AND course_id = ? AND class_id IS NULL AND class_name LIKE '%/%'", tenantId, courseId);
    for (const session of sessions) {
      for (const classItem of session.classes) {
        const classId = classIds.get(classItem.className);
        if (!classId) throw new Error(`班级 ${classItem.className} 未创建`);
        const sourceKey = `${session.sourceSessionKey}|${classItem.className}`;
        const existing = await get('SELECT * FROM attendance WHERE tenant_id = ? AND course_id = ? AND source_key = ?', tenantId, courseId, sourceKey)
          || await get(`SELECT * FROM attendance WHERE tenant_id = ? AND course_id = ? AND date = ? AND source_key = ''
            AND (class_id = ? OR REPLACE(class_name, '班', '') = ?) ORDER BY created_at LIMIT 1`, tenantId, courseId, session.date, classId, classItem.className);
        const attendanceId = existing?.id || `attendance-${sha256(sourceKey).slice(0, 16)}`;
        const present = classItem.records.filter((record) => ['present', 'late'].includes(record.status)).length;
        const leave = classItem.records.filter((record) => record.status === 'leave').length;
        const absent = classItem.records.filter((record) => record.status === 'absent').length;
        const proxy = classItem.records.filter((record) => /教师代签/.test(record.rawStatus)).length;
        const absentIds = classItem.records.filter((record) => record.status === 'absent').map((record) => record.studentNo).join('、');
        const remark = `${session.title}；来源：${basename(session.sourceFile)}；发起教师：${session.teacher || '未标注'}；签到方式：${session.method || '未标注'}；已签${present - proxy}、教师代签${proxy}、请假${leave}、缺勤${absent}`;
        await run(`INSERT INTO attendance(id, tenant_id, course_id, class_id, date, class_name, course_name, expected, present, absent_ids, remark,
            source_key, source_session_key, source_file, started_at, checksum)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET class_id = excluded.class_id, date = excluded.date, class_name = excluded.class_name,
            course_name = excluded.course_name, expected = excluded.expected, present = excluded.present, absent_ids = excluded.absent_ids,
            remark = excluded.remark, source_key = excluded.source_key, source_session_key = excluded.source_session_key,
            source_file = excluded.source_file, started_at = excluded.started_at, checksum = excluded.checksum`,
        attendanceId, tenantId, courseId, classId, session.date, `${classItem.className}班`, session.course,
        classItem.records.length, present, absentIds, remark, sourceKey, session.sourceSessionKey, session.sourceFile, session.startedAt, session.checksum);
        await run('DELETE FROM attendance_records WHERE attendance_id = ?', attendanceId);
        for (let offset = 0; offset < classItem.records.length; offset += 100) {
          const batch = classItem.records.slice(offset, offset + 100);
          const values = batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(',');
          const params = batch.flatMap((record) => [
            `ar-${sha256(`${attendanceId}|${record.studentNo}`).slice(0, 20)}`, tenantId, attendanceId, courseId, classId, null,
            record.userId, record.status, `${record.rawStatus}｜${session.sourceFile}`, null, record.checkedAt, record.checkedAt,
            session.sourceFile, record.rawStatus, record.checkedAt,
          ]);
          await run(`INSERT INTO attendance_records(id, tenant_id, attendance_id, course_id, class_id, course_session_id, user_id, status,
              remark, recorded_by, created_at, updated_at, source_file, raw_status, checked_at) VALUES ${values}`, ...params);
          const events = batch.map((record) => [
            `event-attendance-${sha256(`${attendanceId}|${record.studentNo}`).slice(0, 20)}`, tenantId, courseId, record.userId,
            'attendance', '', JSON.stringify({ attendanceId, classId, status: record.status, score: record.status === 'absent' ? 40 : 90, source: 'xlsx-import' }), record.checkedAt,
          ]);
          for (const event of events) {
            await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, created_at = excluded.created_at`, ...event);
          }
        }
      }
    }
  });
  const [attendanceRows, attendanceRecords] = await Promise.all([
    get("SELECT COUNT(*)::int AS count FROM attendance WHERE tenant_id = ? AND course_id = ? AND source_key <> ''", tenantId, courseId),
    get("SELECT COUNT(*)::int AS count FROM attendance_records WHERE tenant_id = ? AND course_id = ? AND source_file <> ''", tenantId, courseId),
  ]);
  return { ...summary, attendanceRows: attendanceRows.count, attendanceRecords: attendanceRecords.count };
}

export async function importTeachingRecords({ dryRun = true, reportFile = reportPath } = {}) {
  const roster = readRosters();
  const { sessions, warnings } = readAttendance(roster);
  const summary = summarize(roster, sessions);
  if (dryRun) return { ...summary, warnings, dryRun: true };
  const result = await applyImport(roster, sessions, summary, warnings);
  mkdirSync(join(projectRoot, 'data', 'teaching'), { recursive: true });
  writeFileSync(reportFile, `${JSON.stringify({ ...result, warnings, appliedAt: new Date().toISOString() }, null, 2)}\n`);
  return { ...result, warnings, dryRun: false, report: sourceFile(reportFile) };
}

async function main() {
  try {
    const apply = process.argv.includes('--apply');
    const result = await importTeachingRecords({ dryRun: !apply });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
