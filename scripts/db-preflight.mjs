import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectRoot } from '../server/config.mjs';
import { all, closeDb, get, run, transaction, withDatabaseContext } from '../server/db.mjs';

const quote = (identifier) => `"${String(identifier).replaceAll('"', '""')}"`;
const findings = [];
let database;
let schema;
let migrations = [];
let pendingMigrations = [];
let unknownAppliedMigrations = [];
let migrationNameMismatches = [];

const courseChecks = [
  ['teaching-group/class course mismatch', `SELECT COUNT(*) AS count FROM teaching_group_classes link
    JOIN teaching_groups grp ON grp.id = link.group_id JOIN classes cls ON cls.id = link.class_id
    WHERE grp.course_id IS DISTINCT FROM cls.course_id`],
  ['course session group/course mismatch', `SELECT COUNT(*) AS count FROM course_sessions child
    JOIN teaching_groups parent ON parent.id = child.group_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['course session class/course mismatch', `SELECT COUNT(*) AS count FROM course_sessions child
    JOIN classes parent ON parent.id = child.class_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['exam group/course mismatch', `SELECT COUNT(*) AS count FROM exams child
    JOIN teaching_groups parent ON parent.id = child.group_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['exam class/course mismatch', `SELECT COUNT(*) AS count FROM exams child
    JOIN classes parent ON parent.id = child.class_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['question class/course mismatch', `SELECT COUNT(*) AS count FROM questions child
    JOIN classes parent ON parent.id = child.class_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['assignment class/course mismatch', `SELECT COUNT(*) AS count FROM assignments child
    JOIN classes parent ON parent.id = child.class_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['assignment session/course mismatch', `SELECT COUNT(*) AS count FROM assignments child
    JOIN course_sessions parent ON parent.id = child.course_session_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['attendance class/course mismatch', `SELECT COUNT(*) AS count FROM attendance child
    JOIN classes parent ON parent.id = child.class_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['attendance session/course mismatch', `SELECT COUNT(*) AS count FROM attendance child
    JOIN course_sessions parent ON parent.id = child.course_session_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['attendance record aggregate/course mismatch', `SELECT COUNT(*) AS count FROM attendance_records child
    JOIN attendance parent ON parent.id = child.attendance_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['attendance record class/course mismatch', `SELECT COUNT(*) AS count FROM attendance_records child
    JOIN classes parent ON parent.id = child.class_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['attendance record session/course mismatch', `SELECT COUNT(*) AS count FROM attendance_records child
    JOIN course_sessions parent ON parent.id = child.course_session_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['media chapter/course mismatch', `SELECT COUNT(*) AS count FROM media_assets child
    JOIN course_chapters parent ON parent.id = child.chapter_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['media session/course mismatch', `SELECT COUNT(*) AS count FROM media_assets child
    JOIN course_sessions parent ON parent.id = child.course_session_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['preclass task session/course mismatch', `SELECT COUNT(*) AS count FROM preclass_tasks child
    JOIN course_sessions parent ON parent.id = child.course_session_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['remedial task session/course mismatch', `SELECT COUNT(*) AS count FROM remedial_tasks child
    JOIN course_sessions parent ON parent.id = child.course_session_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['media publication class/course mismatch', `SELECT COUNT(*) AS count FROM media_publications child
    JOIN media_assets media ON media.id = child.media_id JOIN classes cls ON cls.id = child.class_id
    WHERE media.course_id IS DISTINCT FROM cls.course_id`],
  ['fieldwork route chapter/course mismatch', `SELECT COUNT(*) AS count FROM fieldwork_routes child
    JOIN course_chapters parent ON parent.id = child.chapter_id WHERE parent.course_id IS DISTINCT FROM child.course_id`],
  ['fieldwork map/course mismatch', `SELECT COUNT(*) AS count FROM fieldwork_route_versions child
    JOIN fieldwork_routes route ON route.id = child.route_id JOIN media_assets media ON media.id = child.map_media_id
    WHERE route.course_id IS DISTINCT FROM media.course_id`],
  ['fieldwork publication class/course mismatch', `SELECT COUNT(*) AS count FROM fieldwork_publications publication
    JOIN fieldwork_route_versions version ON version.id = publication.route_version_id
    JOIN fieldwork_routes route ON route.id = version.route_id JOIN classes cls ON cls.id = publication.class_id
    WHERE route.course_id IS DISTINCT FROM cls.course_id`],
  ['exam score import batch/exam mismatch', `SELECT COUNT(*) AS count FROM exam_scores score
    JOIN exam_score_import_batches batch ON batch.id = score.source_batch_id
    WHERE score.exam_id IS DISTINCT FROM batch.exam_id`],
];

const dataChecks = [
  ['content revision number is duplicated', `SELECT COUNT(*) AS count FROM (SELECT 1 FROM content_revisions GROUP BY tenant_id, entity_type, entity_id, revision HAVING COUNT(*) > 1) duplicate_revision`],
  ['notification job has invalid run_at timestamp', `SELECT COUNT(*) AS count FROM notification_jobs WHERE NOT pg_input_is_valid(run_at::text, 'timestamp with time zone')`],
  ['course member user/course tenant mismatch', `SELECT COUNT(*) AS count FROM course_members membership
    JOIN courses course ON course.id = membership.course_id JOIN users user_row ON user_row.id = membership.user_id
    WHERE course.tenant_id IS DISTINCT FROM user_row.tenant_id`],
  ['class member user/class tenant mismatch', `SELECT COUNT(*) AS count FROM class_members membership
    JOIN classes cls ON cls.id = membership.class_id JOIN users user_row ON user_row.id = membership.user_id
    WHERE cls.tenant_id IS DISTINCT FROM user_row.tenant_id`],
  ['note material tenant mismatch', `SELECT COUNT(*) AS count FROM knowledge_note_materials link
    JOIN knowledge_notes note ON note.id = link.note_id JOIN materials material ON material.id = link.material_id
    WHERE note.tenant_id IS DISTINCT FROM material.tenant_id`],
  ['submission assignment/user tenant mismatch', `SELECT COUNT(*) AS count FROM submissions submission
    JOIN assignments assignment ON assignment.id = submission.assignment_id JOIN users user_row ON user_row.id = submission.user_id
    WHERE assignment.tenant_id IS DISTINCT FROM user_row.tenant_id`],
  ['student membership points to a class without a course', `SELECT COUNT(*) AS count FROM class_members cm
    JOIN classes cls ON cls.id = cm.class_id WHERE cls.course_id IS NULL`],
  ['class member is not enrolled in its class course', `SELECT COUNT(*) AS count FROM class_members cm
    JOIN classes cls ON cls.id = cm.class_id LEFT JOIN course_members membership
      ON membership.course_id = cls.course_id AND membership.user_id = cm.user_id
    WHERE cls.course_id IS NOT NULL AND membership.user_id IS NULL`],
  ['knowledge note source has an unknown or missing typed target', `SELECT COUNT(*) AS count FROM knowledge_note_sources source
    JOIN knowledge_notes note ON note.id = source.note_id
    WHERE CASE source.source_type
      WHEN 'document' THEN NOT EXISTS (SELECT 1 FROM knowledge_documents target WHERE target.id = source.source_id AND target.tenant_id = note.tenant_id)
      WHEN 'passage' THEN NOT EXISTS (SELECT 1 FROM knowledge_passages target JOIN knowledge_documents doc ON doc.id = target.document_id WHERE target.id = source.source_id AND doc.tenant_id = note.tenant_id)
      WHEN 'material' THEN NOT EXISTS (SELECT 1 FROM materials target WHERE target.id = source.source_id AND target.tenant_id = note.tenant_id)
      WHEN 'question' THEN NOT EXISTS (SELECT 1 FROM questions target WHERE target.id = source.source_id AND target.tenant_id = note.tenant_id)
      WHEN 'assignment' THEN NOT EXISTS (SELECT 1 FROM assignments target WHERE target.id = source.source_id AND target.tenant_id = note.tenant_id)
      ELSE TRUE END`],
];

try {
  await withDatabaseContext({ bypassRls: true }, () => transaction(async () => {
    await run('SET TRANSACTION READ ONLY');
    const connection = await get('SELECT current_database() AS database, current_schema() AS schema');
    database = connection.database;
    schema = connection.schema;
    const tables = new Set((await all(`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`)).map((row) => row.table_name));
    if (!tables.has('schema_migrations')) throw new Error('数据库尚无 schema_migrations；先确认目标库和迁移基线。');
    migrations = await all('SELECT version, name FROM schema_migrations ORDER BY version');
    const localFiles = fs.readdirSync(path.join(projectRoot, 'server', 'migrations')).filter((file) => file.endsWith('.sql')).sort();
    const byVersion = new Map(migrations.map((migration) => [migration.version, migration.name]));
    const localVersions = new Set(localFiles.map((file) => file.split('_')[0]));
    pendingMigrations = localFiles.filter((file) => !byVersion.has(file.split('_')[0]));
    unknownAppliedMigrations = migrations.filter((migration) => !localVersions.has(migration.version)).map((migration) => migration.version);
    migrationNameMismatches = localFiles.filter((file) => byVersion.has(file.split('_')[0]) && byVersion.get(file.split('_')[0]) !== file);
    const columns = await all(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()`);
    const columnsByTable = new Map();
    for (const row of columns) columnsByTable.set(row.table_name, new Set([...(columnsByTable.get(row.table_name) || []), row.column_name]));
    const tablesWithoutTenant = [...tables].filter((table) => !['tenants', 'schema_migrations'].includes(table) && !columnsByTable.get(table)?.has('tenant_id')).sort();
    if (tables.has('users') && columnsByTable.get('users')?.has('email') && columnsByTable.get('users')?.has('tenant_id')) {
      const duplicateEmails = await get('SELECT COUNT(*) AS count FROM (SELECT tenant_id, lower(email) FROM users GROUP BY tenant_id, lower(email) HAVING COUNT(*) > 1) duplicates');
      if (Number(duplicateEmails.count)) findings.push({ severity: 'blocker', check: 'case-insensitive duplicate user emails (blocks migration 021)', rows: Number(duplicateEmails.count) });
    }
    const unvalidated = await all(`SELECT conrelid::regclass::text AS table_name, conname AS constraint_name FROM pg_constraint WHERE contype = 'f' AND NOT convalidated AND connamespace = current_schema()::regnamespace ORDER BY 1, 2`);

    const foreignKeys = await all(`SELECT source.relname AS child, target.relname AS parent,
        array_agg(source_column.attname::text ORDER BY key.ord) AS source_columns,
        array_agg(target_column.attname::text ORDER BY key.ord) AS target_columns
      FROM pg_constraint fk
      JOIN pg_class source ON source.oid = fk.conrelid
      JOIN pg_namespace source_ns ON source_ns.oid = source.relnamespace
      JOIN pg_class target ON target.oid = fk.confrelid
      JOIN pg_namespace target_ns ON target_ns.oid = target.relnamespace
      CROSS JOIN LATERAL unnest(fk.conkey, fk.confkey) WITH ORDINALITY AS key(source_attnum, target_attnum, ord)
      JOIN pg_attribute source_column ON source_column.attrelid = source.oid AND source_column.attnum = key.source_attnum
      JOIN pg_attribute target_column ON target_column.attrelid = target.oid AND target_column.attnum = key.target_attnum
      WHERE fk.contype = 'f' AND source_ns.nspname = current_schema() AND target_ns.nspname = current_schema()
      GROUP BY fk.oid, source.relname, target.relname ORDER BY 1, 2`);
    const tenantColumn = (table) => columnsByTable.get(table)?.has('tenant_id') || false;
    for (const fk of foreignKeys) {
      if (!tenantColumn(fk.child) || !tenantColumn(fk.parent)) continue;
      const pairs = fk.source_columns.map((column, index) => [column, fk.target_columns[index]]);
      if (pairs.some(([column]) => column === 'tenant_id')) continue;
      const protectedByComposite = foreignKeys.some((candidate) => candidate.child === fk.child && candidate.parent === fk.parent
        && candidate.source_columns.includes('tenant_id') && candidate.target_columns.includes('tenant_id')
        && pairs.every(([source, target]) => candidate.source_columns.some((column, index) => column === source && candidate.target_columns[index] === target)));
      if (protectedByComposite) continue;
      const join = pairs.map(([source, target]) => `child.${quote(source)} = parent.${quote(target)}`).join(' AND ');
      const result = await get(`SELECT COUNT(*) AS count FROM ${quote(fk.child)} child JOIN ${quote(fk.parent)} parent ON ${join} WHERE child.tenant_id IS DISTINCT FROM parent.tenant_id`);
      if (Number(result.count)) findings.push({ severity: 'blocker', check: `cross-tenant FK ${fk.child} -> ${fk.parent}`, rows: Number(result.count) });
    }

    for (const [check, sql] of [...courseChecks, ...dataChecks]) {
      const child = check.startsWith('content revision') ? 'content_revisions'
        : check.startsWith('notification job') ? 'notification_jobs'
        : check.startsWith('course member') ? 'course_members'
        : check.startsWith('note material') ? 'knowledge_note_materials'
          : check.startsWith('submission') ? 'submissions'
            : check.startsWith('student membership') || check.startsWith('class member') ? 'class_members'
        : check.startsWith('knowledge note source') ? 'knowledge_note_sources'
          : check.startsWith('teaching-group') ? 'teaching_group_classes'
            : check.startsWith('course session') ? 'course_sessions'
              : check.startsWith('exam ') ? (check.startsWith('exam score') ? 'exam_scores' : 'exams')
                : check.startsWith('question ') ? 'questions'
                  : check.startsWith('assignment ') ? 'assignments'
                    : check.startsWith('attendance record') ? 'attendance_records'
                      : check.startsWith('attendance ') ? 'attendance'
                        : check.startsWith('media chapter') || check.startsWith('media session') ? 'media_assets'
                          : check.startsWith('preclass') ? 'preclass_tasks'
                            : check.startsWith('remedial') ? 'remedial_tasks'
                              : check.startsWith('media publication') ? 'media_publications'
                                : check.startsWith('fieldwork route') ? 'fieldwork_routes'
                                  : check.startsWith('fieldwork map') ? 'fieldwork_route_versions'
                                    : check.startsWith('fieldwork publication') ? 'fieldwork_publications' : null;
      if (!child || !tables.has(child)) continue;
      const result = await get(sql);
      if (Number(result.count)) findings.push({ severity: check === 'class member is not enrolled in its class course' ? 'repairable' : 'blocker', check, rows: Number(result.count) });
    }

    if (columnsByTable.get('users')?.has('account_type')) {
      const accountTypeChecks = [
        ['course_members', 'course membership conflicts with account type', `SELECT COUNT(*) AS count FROM course_members m
          JOIN users u ON u.id = m.user_id WHERE CASE m.role WHEN 'student' THEN 'student' ELSE 'teacher' END IS DISTINCT FROM u.account_type`],
        ['class_members', 'class membership belongs to a non-student account', `SELECT COUNT(*) AS count FROM class_members m
          JOIN users u ON u.id = m.user_id WHERE u.account_type IS DISTINCT FROM 'student'`],
        ['exam_roster', 'exam roster belongs to a non-student account', `SELECT COUNT(*) AS count FROM exam_roster r
          JOIN users u ON u.id = r.student_user_id WHERE u.account_type IS DISTINCT FROM 'student'`],
        ['remedial_tasks', 'remedial task belongs to a non-student account', `SELECT COUNT(*) AS count FROM remedial_tasks r
          JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.student_user_id WHERE u.account_type IS DISTINCT FROM 'student'`],
        ['preclass_responses', 'preclass response belongs to a non-student account', `SELECT COUNT(*) AS count FROM preclass_responses r
          JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.student_user_id WHERE u.account_type IS DISTINCT FROM 'student'`],
        ['fieldwork_selections', 'fieldwork selection belongs to a non-student account', `SELECT COUNT(*) AS count FROM fieldwork_selections r
          JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.student_user_id WHERE u.account_type IS DISTINCT FROM 'student'`],
        ['fieldwork_submissions', 'fieldwork submission belongs to a non-student account', `SELECT COUNT(*) AS count FROM fieldwork_submissions r
          JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.student_user_id WHERE u.account_type IS DISTINCT FROM 'student'`],
        ['attendance_records', 'attendance record belongs to a non-student account', `SELECT COUNT(*) AS count FROM attendance_records r
          JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.user_id WHERE u.account_type IS DISTINCT FROM 'student'`],
        ['submissions', 'assignment submission belongs to a non-student account', `SELECT COUNT(*) AS count FROM submissions r
          JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.user_id WHERE u.account_type IS DISTINCT FROM 'student'`],
        ['grades', 'grade record belongs to a non-student account', `SELECT COUNT(*) AS count FROM grades r
          JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.user_id WHERE u.account_type IS DISTINCT FROM 'student'`],
        ['courses', 'course owner is not a teacher or administrator', `SELECT COUNT(*) AS count FROM courses c
          JOIN users u ON u.id = c.owner_id WHERE u.account_type NOT IN ('teacher','admin')`],
      ];
      for (const [table, check, sql] of accountTypeChecks) {
        if (!tables.has(table)) continue;
        const { count } = await get(sql);
        if (Number(count)) findings.push({ severity: 'blocker', check, rows: Number(count) });
      }
    }

    console.log(JSON.stringify({ mode: 'READ_ONLY', database, schema, appliedMigrations: migrations, pendingMigrations, unknownAppliedMigrations, migrationNameMismatches, tablesWithoutTenant,
      unvalidatedForeignKeys: unvalidated, findings }, null, 2));
  }));
  if (findings.some((finding) => finding.severity === 'blocker')) process.exitCode = 2;
} catch (error) {
  console.error(`只读迁移预检失败：${error.message}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
