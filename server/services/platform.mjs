import { all, get } from '../db.mjs';
import { config } from '../config.mjs';
import { accessibleCourseIds, studentCourseIds, teacherCourseIds } from './authorization.mjs';
import { publicKnowledgeLibrary, publicKnowledgePayload } from './kb-files.mjs';
import { studentActiveAttendanceCheckins } from './attendance-checkins.mjs';

const placeholders = (ids) => ids.map(() => '?').join(',');
const avg = (rows, field = 'score') => rows.length ? rows.reduce((sum, row) => sum + Number(row[field] || 0), 0) / rows.length : 0;
const round = (value, digits = 1) => Number(Number(value).toFixed(digits));
const parseJson = (value, fallback) => {
  try { return JSON.parse(value); } catch { return fallback; }
};

export async function metaForTenant(tenantId = 'default') {
  const rows = await all('SELECT key, value_json FROM app_meta WHERE tenant_id = ?', tenantId);
  return Object.fromEntries(rows.map((row) => [row.key, parseJson(row.value_json, null)]));
}

function mapCourse(row) {
  return {
    id: row.id, name: row.name, code: row.code, term: row.term, schedule: row.schedule,
    progress: Number(row.progress) || 0, owner_id: row.owner_id, created_at: row.created_at,
    description: row.description || '', credits: Number(row.credits) || 0, start_date: row.start_date || '',
    total_weeks: Number(row.total_weeks) || 16, review_week: Number(row.review_week) || 0,
    exam_week: Number(row.exam_week) || 0, status: row.status || 'active',
  };
}
function mapQuestion(row) {
  return {
    id: row.id, question: row.question, category: row.category, anonymous: Boolean(row.anonymous),
    status: row.status, created_at: row.created_at, course_id: row.course_id, class_id: row.class_id,
    author_id: row.author_id,
  };
}
function mapMaterial(row) {
  return {
    id: row.id, course_id: row.course_id, title: row.title, chapter: row.chapter, angle: row.angle, content: row.content,
    url: row.url, source: row.source, adopted: Boolean(row.adopted), created_at: row.created_at,
  };
}
function mapReminder(row) {
  return {
    id: row.id, title: row.title, detail: row.detail, enabled: Boolean(row.enabled),
    kind: row.kind, course_id: row.course_id, schedule: row.schedule, created_at: row.created_at,
    recipient_mode: row.recipient_mode || 'course_students', recipient_ids_json: row.recipient_ids_json || '[]', recurrence: row.recurrence || '',
  };
}
function mapQuestionBank(row) {
  return {
    id: row.id, course_id: row.course_id, stem: row.stem, qtype: row.qtype, options: row.options,
    answer: row.answer, knowledge: row.knowledge, created_at: row.created_at,
  };
}
function mapPaper(row) {
  return {
    id: row.id, course_id: row.course_id, title: row.title, course: row.course, term: row.term,
    paper_json: row.paper_json, paper_html: row.paper_html, config: parseJson(row.config_json, {}),
    created_at: row.created_at,
  };
}

async function chatLogs(userId) {
  const messages = (await all(`SELECT m.id, m.session_id, m.role, m.content, m.sources_json, m.thinking, m.created_at, s.kind FROM chat_messages m
    JOIN chat_sessions s ON s.id = m.session_id WHERE s.user_id = ? ORDER BY m.created_at DESC LIMIT 200`, userId))
    .map((row) => ({ id: row.id, session_id: row.session_id, kind: row.kind, role: row.role, content: row.content, thinking: row.thinking || '', sources: parseJson(row.sources_json, []), created_at: row.created_at }));
  const progress = (await all(`SELECT id, course_id, payload_json, created_at FROM learning_events
    WHERE user_id = ? AND type = 'progress' ORDER BY created_at DESC LIMIT 50`, userId))
    .map((row) => ({ id: row.id, course_id: row.course_id, kind: 'progress', role: 'teacher', content: row.payload_json, created_at: row.created_at }));
  return [...messages, ...progress].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200);
}

async function studentsPayload(user, tenantId) {
  const courseIds = await teacherCourseIds(user);
  if (!courseIds.length) return [];
  return (await all(`SELECT u.id, u.name, cm.student_no, c.code AS class_code, c.name AS class_name
    FROM class_members cm JOIN classes c ON c.id = cm.class_id JOIN users u ON u.id = cm.user_id AND u.tenant_id = c.tenant_id
      AND u.account_type = 'student' AND u.status = 'active'
    WHERE c.tenant_id = ? AND c.course_id IN (${placeholders(courseIds)})
    ORDER BY c.code, cm.student_no`, tenantId, ...courseIds))
    .map((row) => ({ id: row.id, s: row.student_no, n: row.name, c: row.class_code }));
}

async function attendancePayload(user, tenantId) {
  const courseIds = await teacherCourseIds(user);
  if (!courseIds.length) return [];
  return (await all(`SELECT a.*, cs.starts_at AS session_starts_at FROM attendance a
    LEFT JOIN course_sessions cs ON cs.id = a.course_session_id AND cs.tenant_id = a.tenant_id
    WHERE a.tenant_id = ? AND a.course_id IN (${placeholders(courseIds)})
    ORDER BY a.date DESC, a.started_at DESC NULLS LAST, a.created_at DESC`, tenantId, ...courseIds)).map((row) => ({
    id: row.id, d: row.date, c: row.class_name.replace(/班$/, ''), course: row.course_name,
    a: row.expected, p: row.present, abs: row.absent_ids, r: row.remark,
    startedAt: row.started_at || '', sessionStartsAt: row.session_starts_at || '',
    sourceSessionKey: row.source_session_key || '', sourceFile: row.source_file || '',
  }));
}

function sessionLabel(row) {
  const date = new Date(new Date(row.starts_at).getTime() + 8 * 3600000);
  const day = ['日', '一', '二', '三', '四', '五', '六'][date.getUTCDay()];
  const hour = date.getUTCHours();
  const period = hour < 10 ? '1-2' : hour < 12 ? '3-4' : hour < 15 ? '5-6' : '7-8';
  return `周${day}${period}节`;
}

async function classSchedulePayload(user, tenantId) {
  const courseIds = await accessibleCourseIds(user);
  if (!courseIds.length) return [];
  const classes = await all(`SELECT c.*, COUNT(DISTINCT u.id) AS students FROM classes c
    LEFT JOIN class_members cm ON cm.class_id = c.id AND cm.tenant_id = c.tenant_id
    LEFT JOIN users u ON u.id = cm.user_id AND u.tenant_id = c.tenant_id
      AND u.account_type = 'student' AND u.status = 'active'
    WHERE c.tenant_id = ? AND c.course_id IN (${placeholders(courseIds)})
    GROUP BY c.id ORDER BY c.code`, tenantId, ...courseIds);
  const groupLinks = await all(`SELECT tgc.class_id, tgc.group_id, g.name AS group_name
    FROM teaching_group_classes tgc JOIN teaching_groups g ON g.id = tgc.group_id AND g.tenant_id = tgc.tenant_id
    WHERE g.tenant_id = ? AND g.course_id IN (${placeholders(courseIds)})`, tenantId, ...courseIds);
  const classById = new Map(classes.map((row) => [row.id, row]));
  const linkByClass = new Map(groupLinks.map((row) => [row.class_id, row]));
  const classesByGroup = new Map();
  for (const link of groupLinks) {
    if (!classesByGroup.has(link.group_id)) classesByGroup.set(link.group_id, []);
    const member = classById.get(link.class_id);
    if (member) classesByGroup.get(link.group_id).push(member);
  }
  for (const members of classesByGroup.values()) members.sort((a, b) => String(a.code).localeCompare(String(b.code)));
  return Promise.all(classes.map(async (row) => {
    const course = await get('SELECT * FROM courses WHERE id = ? AND tenant_id = ?', row.course_id, tenantId);
    const link = linkByClass.get(row.id);
    const group = link ? { id: link.group_id, name: link.group_name } : null;
    const groupClasses = (classesByGroup.get(group?.id) || [row]).map((member) => ({
      id: member.id, name: member.name, code: member.code, students: Number(member.students) || 0,
    }));
    const sessions = await all(`SELECT * FROM course_sessions
      WHERE course_id = ? AND (group_id = ? OR class_id = ?)
      ORDER BY starts_at`, row.course_id, group?.id || '', row.id);
    const labels = [...new Set(sessions.map(sessionLabel))];
    const exam = await get('SELECT * FROM exams WHERE class_id = ? ORDER BY exam_at DESC, created_at DESC LIMIT 1', row.id);
    const totalWeeks = Number(course?.total_weeks) || 16;
    const startDate = String(course?.start_date || '');
    const startTs = startDate ? Date.parse(`${startDate}T00:00:00+08:00`) : NaN;
    const weekNumbers = Number.isFinite(startTs)
      ? sessions.map((session) => Math.floor((Date.parse(session.starts_at) - startTs) / (7 * 86400000)) + 1)
        .filter((week) => Number.isFinite(week) && week > 0)
      : [];
    const startWeek = weekNumbers.length ? Math.min(...weekNumbers) : 1;
    const endWeek = weekNumbers.length ? Math.min(totalWeeks, Math.max(...weekNumbers)) : totalWeeks;
    return {
      id: row.id, course_id: row.course_id, name: row.name, code: row.code, course: course?.name || '',
      grade: row.grade || '', major: row.major || '', capacity: Number(row.capacity) || 0,
      startWeek, endWeek, sessions: labels.length ? labels : (course?.schedule ? [course.schedule] : ['时间待定']),
      group: link ? (groupClasses.length > 1 ? groupClasses.map((member) => member.name).join('、') : '单班授课') : '单班授课',
      groupId: group?.id || '', groupClasses, students: Number(row.students) || 0,
      examDate: exam?.exam_at ? exam.exam_at.slice(0, 10) : '', examLabel: exam?.label || '',
      examWeek: Number(course?.exam_week) || 0, finishWeek: endWeek,
    };
  }));
}

async function coursePlanPayload(user, tenantId, courseId = '') {
  const schedule = await classSchedulePayload(user, tenantId);
  const courseIds = await accessibleCourseIds(user);
  const selectedCourseId = courseIds.includes(courseId) ? courseId : courseIds[0];
  const course = selectedCourseId ? await get('SELECT * FROM courses WHERE id = ? AND tenant_id = ?', selectedCourseId, tenantId) : null;
  const totalWeeks = Number(course?.total_weeks) || 16;
  const startDate = String(course?.start_date || '');
  const start = startDate ? new Date(`${startDate}T00:00:00+08:00`) : null;
  const today = new Date();
  const validStart = start && !Number.isNaN(start.valueOf());
  const week = validStart ? Math.max(1, Math.min(totalWeeks, Math.floor((today.valueOf() - start.valueOf()) / (7 * 86400000)) + 1)) : null;
  const courseSchedule = schedule.filter((item) => item.course_id === selectedCourseId);
  const groupMap = new Map();
  for (const item of courseSchedule) {
    const key = item.groupId || item.id;
    if (!groupMap.has(key)) groupMap.set(key, { id: key, name: '', classes: [], classDetails: [], sessions: item.sessions || [] });
    const group = groupMap.get(key);
    group.classes.push(item.code);
    group.classDetails.push({
      id: item.id, name: item.name, code: item.code, students: item.students,
      examLabel: item.examLabel, examDate: item.examDate,
    });
  }
  for (const group of groupMap.values()) {
    group.name = group.classDetails.map((item) => item.name).join('、');
  }
  return {
    courseId: selectedCourseId || '', course: course?.name || '', totalWeeks,
    sessionsPerWeek: courseSchedule[0]?.sessions?.length || 0,
    anchor: validStart ? { date: startDate, week, timezone: 'Asia/Shanghai' } : null,
    groups: [...groupMap.values()],
  };
}

async function eventScores(userId, courseIds) {
  if (!courseIds.length) return [];
  return (await all(`SELECT course_id, type, chapter, payload_json, created_at FROM learning_events
    WHERE user_id = ? AND course_id IN (${placeholders(courseIds)}) ORDER BY created_at DESC`, userId, ...courseIds))
    .map((row) => ({ ...row, payload: parseJson(row.payload_json, {}) }));
}

function dimensionsFromEvents(events) {
  const countFor = (types) => events.filter((event) => types.includes(event.type)).length;
  return {
    课前预习: countFor(['preview']),
    课堂互动: countFor(['question', 'debate']),
    作业实践: countFor(['practice', 'review']),
    课堂出勤: events.filter((event) => event.type === 'attendance' && ['present', 'late'].includes(event.payload?.status)).length,
  };
}

async function dashboardPayload(user, tenantId) {
  const courseIds = await teacherCourseIds(user);
  if (!courseIds.length) return null;
  const counts = {
    courses: (await get('SELECT COUNT(*) AS count FROM courses WHERE tenant_id = ? AND id IN (' + placeholders(courseIds) + ')', tenantId, ...courseIds))?.count || 0,
    materials: (await get('SELECT COUNT(*) AS count FROM materials WHERE tenant_id = ? AND owner_id = ? AND adopted = 1', tenantId, user.id))?.count || 0,
    questions: (await get('SELECT COUNT(*) AS count FROM questions WHERE tenant_id = ? AND course_id IN (' + placeholders(courseIds) + ')', tenantId, ...courseIds))?.count || 0,
    chats: (await get(`SELECT COUNT(*) AS count FROM chat_messages m JOIN chat_sessions s ON s.id = m.session_id
      WHERE s.tenant_id = ? AND s.user_id = ?`, tenantId, user.id))?.count || 0,
    previewStudents: (await get(`SELECT COUNT(DISTINCT user_id) AS count FROM learning_events
      WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)}) AND type = 'preview'`, tenantId, ...courseIds))?.count || 0,
  };
  const attendanceTotals = await get(`SELECT COALESCE(SUM(expected),0)::int AS expected,
    COALESCE(SUM(present),0)::int AS present FROM attendance
    WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)})`, tenantId, ...courseIds);
  const attendanceRate = attendanceTotals.expected ? round(attendanceTotals.present / attendanceTotals.expected * 100, 1) : 0;
  const roster = await get(`SELECT COUNT(DISTINCT cm.user_id)::int AS count FROM class_members cm
    JOIN classes cl ON cl.id = cm.class_id AND cl.tenant_id = cm.tenant_id
    JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id AND u.account_type = 'student' AND u.status = 'active'
    WHERE cl.tenant_id = ? AND cl.course_id IN (${placeholders(courseIds)})`, tenantId, ...courseIds);
  const submissionTotals = await get(`SELECT COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE sub.status = 'reviewed')::int AS reviewed
    FROM submissions sub JOIN assignments a ON a.id = sub.assignment_id AND a.tenant_id = sub.tenant_id
    WHERE a.tenant_id = ? AND a.course_id IN (${placeholders(courseIds)})`, tenantId, ...courseIds);
  const answeredQuestions = await get(`SELECT COUNT(*)::int AS count FROM questions
    WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)}) AND status = '已回答'`, tenantId, ...courseIds);
  const recent = await all(`SELECT user_id, COUNT(*) AS count FROM learning_events
    WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)}) AND created_at >= ?
    GROUP BY user_id HAVING COUNT(*) < 3`, tenantId, ...courseIds, new Date(Date.now() - 7 * 86400000).toISOString());
  const pendingQuestions = await all(`SELECT id, question, category FROM questions
    WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)}) AND status = '待回答'
    ORDER BY created_at DESC LIMIT 3`, tenantId, ...courseIds);
  const reviewSubmissions = (await get(`SELECT COUNT(*) AS count FROM submissions sub JOIN assignments a ON a.id = sub.assignment_id
    WHERE a.tenant_id = ? AND a.course_id IN (${placeholders(courseIds)}) AND sub.status = 'needs_revision'`, tenantId, ...courseIds))?.count || 0;
  const reviewSample = await get(`SELECT sub.id FROM submissions sub JOIN assignments a ON a.id = sub.assignment_id
    WHERE a.tenant_id = ? AND a.course_id IN (${placeholders(courseIds)}) AND sub.status = 'needs_revision'
    ORDER BY sub.updated_at DESC LIMIT 1`, tenantId, ...courseIds);
  const tasks = [
    ...pendingQuestions.map((row) => ({ id: row.id, title: `查看学生问题：${row.question}`, detail: row.category, status: '待处理', kind: 'question' })),
    ...(reviewSubmissions ? [{ id: reviewSample?.id || '', title: `复核实践报告 ${reviewSubmissions} 份`, detail: '学生已提交修改稿', status: '待处理', kind: 'assignment' }] : []),
    ...(await all('SELECT id, title, schedule FROM reminders WHERE tenant_id = ? AND owner_id = ? AND enabled = 1 ORDER BY created_at DESC LIMIT 2', tenantId, user.id))
      .map((row) => ({ id: row.id, title: row.title, detail: row.schedule || '已启用', status: '已开启', kind: 'reminder' })),
  ];
  return {
    counts,
    attendanceRate,
    rates: {
      preview: roster?.count ? round(counts.previewStudents / roster.count * 100, 1) : 0,
      participation: attendanceRate,
      practice: submissionTotals.total ? round(submissionTotals.reviewed / submissionTotals.total * 100, 1) : 0,
      response: counts.questions ? round(answeredQuestions.count / counts.questions * 100, 1) : 0,
    },
    attentionCount: recent.length,
    tasks,
    updatedAt: new Date().toISOString(),
  };
}

const normalizeChapterKey = (value) => String(value || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
function chapterMarker(value) {
  const key = normalizeChapterKey(value);
  const marker = key.match(/第[一二三四五六七八九十百零〇\d]+章/);
  return marker ? marker[0] : (key.includes('导论') ? '导论' : '');
}
function chapterMatches(value, chapter) {
  const key = normalizeChapterKey(value);
  if (!key) return false;
  const marker = chapterMarker(key);
  if (marker && marker === chapterMarker(chapter.title)) return true;
  const aliases = [chapter.code, chapter.title, `${chapter.code}${chapter.title}`]
    .map(normalizeChapterKey).filter(Boolean);
  return aliases.some((alias) => key === alias || key.startsWith(alias) || (alias.startsWith(key) && key.length >= 2));
}
function classScopeMatches(value, names) {
  const key = normalizeChapterKey(value);
  if (!key) return false;
  return names.some((name) => {
    const target = normalizeChapterKey(name);
    return target && (key === target || key.includes(target) || (target.includes(key) && key.length >= 2));
  });
}

async function studentHomePayload(user, tenantId, meta) {
  const courseIds = await studentCourseIds(user);
  const events = await eventScores(user.id, courseIds);
  const classRows = courseIds.length ? await all(`SELECT c.id, c.name, c.course_id
    FROM class_members cm JOIN classes c ON c.id = cm.class_id AND c.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = ? AND cm.user_id = ? AND c.course_id IN (${placeholders(courseIds)})
    ORDER BY c.code, c.id`, tenantId, user.id, ...courseIds) : [];
  const classIds = classRows.map((row) => row.id);
  const groupRows = classIds.length ? await all(`SELECT DISTINCT tg.id AS group_id, tg.name, tg.course_id
    FROM teaching_group_classes tgc JOIN teaching_groups tg ON tg.id = tgc.group_id AND tg.tenant_id = tgc.tenant_id
    WHERE tgc.tenant_id = ? AND tgc.class_id = ANY(?::text[])`, tenantId, classIds) : [];
  const scopeNamesByCourse = new Map();
  for (const row of [...classRows, ...groupRows]) {
    if (!scopeNamesByCourse.has(row.course_id)) scopeNamesByCourse.set(row.course_id, []);
    scopeNamesByCourse.get(row.course_id).push(row.name);
  }
  const chapterRows = courseIds.length ? await all(`SELECT id, tenant_id, course_id, code, title, sort_order
    FROM course_chapters WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)}) AND status = 'active'
    ORDER BY course_id, sort_order, id`, tenantId, ...courseIds) : [];
  const sessionRows = courseIds.length ? await all(`SELECT id, course_id, group_id, class_id, starts_at, ends_at
    FROM course_sessions WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)})`, tenantId, ...courseIds) : [];
  const classTeachingProgress = {};
  for (const courseId of courseIds) {
    const myClassIds = new Set(classRows.filter((row) => row.course_id === courseId).map((row) => row.id));
    const myGroupIds = new Set(groupRows.filter((row) => row.course_id === courseId).map((row) => row.group_id));
    const relevant = sessionRows.filter((row) => row.course_id === courseId
      && (myGroupIds.has(row.group_id) || (!row.group_id && myClassIds.has(row.class_id))));
    const completed = relevant.filter((row) => Date.parse(row.ends_at) <= Date.now()).length;
    classTeachingProgress[courseId] = {
      percent: relevant.length ? round(completed / relevant.length * 100, 0) : 0,
      completedSessions: completed,
      totalSessions: relevant.length,
    };
  }
  const chaptersByCourse = new Map();
  for (const chapter of chapterRows) {
    if (!chaptersByCourse.has(chapter.course_id)) chaptersByCourse.set(chapter.course_id, []);
    chaptersByCourse.get(chapter.course_id).push(chapter);
  }
  const findChapter = (courseId, value) => (chaptersByCourse.get(courseId) || []).find((chapter) => chapterMatches(value, chapter));
  const teacherProgressEvents = courseIds.length ? await all(`SELECT user_id, course_id, payload_json, created_at
    FROM learning_events WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)}) AND type = 'progress'
    ORDER BY created_at DESC`, tenantId, ...courseIds) : [];
  const assignmentRows = courseIds.length ? await all(`SELECT a.id, a.course_id, a.chapter, a.class_id, sub.status,
      sub.updated_at AS submission_updated_at
    FROM assignments a
    LEFT JOIN submissions sub ON sub.assignment_id = a.id AND sub.tenant_id = a.tenant_id AND sub.user_id = ?
    WHERE a.tenant_id = ? AND a.course_id IN (${placeholders(courseIds)}) AND a.status = 'published'
      AND (${classIds.length ? 'a.class_id IS NULL OR a.class_id = ANY(?::text[])' : 'a.class_id IS NULL'})
    ORDER BY a.created_at`, user.id, tenantId, ...courseIds, ...(classIds.length ? [classIds] : [])) : [];
  const mediaRows = classIds.length && courseIds.length ? await all(`SELECT m.id, m.course_id, m.chapter_id, m.duration_seconds,
      prog.status AS progress_status, prog.max_position_seconds, prog.duration_seconds AS progress_duration, prog.recorded_at AS progress_recorded_at
    FROM media_assets m
    JOIN media_publications mp ON mp.media_id = m.id AND mp.tenant_id = m.tenant_id
      AND mp.class_id = ANY(?::text[]) AND mp.unpublished_at IS NULL
    LEFT JOIN LATERAL (
      SELECT status, max_position_seconds, duration_seconds, recorded_at FROM media_progress_events e
      WHERE e.tenant_id = m.tenant_id AND e.media_id = m.id AND e.user_id = ?
      ORDER BY recorded_at DESC LIMIT 1
    ) prog ON true
    WHERE m.tenant_id = ? AND m.course_id IN (${placeholders(courseIds)}) AND m.ingest_status = 'ready'`,
  classIds, user.id, tenantId, ...courseIds) : [];
  const assignmentByChapter = new Map();
  for (const row of assignmentRows) {
    const chapter = findChapter(row.course_id, row.chapter);
    if (!chapter) continue;
    const score = row.status === 'reviewed' ? 1 : row.status === 'submitted' ? 0.75 : row.status === 'needs_revision' ? 0.4 : 0;
    const existing = assignmentByChapter.get(chapter.id) || { score: 0, updatedAt: null };
    assignmentByChapter.set(chapter.id, {
      score: Math.max(existing.score, score),
      updatedAt: [existing.updatedAt, row.submission_updated_at].filter(Boolean).sort().at(-1) || null,
    });
  }
  const mediaByChapter = new Map();
  const seenMedia = new Set();
  for (const row of mediaRows) {
    if (seenMedia.has(row.id) || !row.chapter_id) continue;
    seenMedia.add(row.id);
    const duration = Number(row.progress_duration || row.duration_seconds) || 0;
    const watched = Number(row.max_position_seconds) || 0;
    const ratio = row.progress_status === 'completed' ? 1 : duration ? Math.min(1, Math.max(0, watched / duration)) : 0;
    const existing = mediaByChapter.get(row.chapter_id) || { ratios: [], recordedAt: null };
    existing.ratios.push(ratio);
    existing.recordedAt = [existing.recordedAt, row.progress_recorded_at].filter(Boolean).sort().at(-1) || null;
    mediaByChapter.set(row.chapter_id, existing);
  }
  const classTaughtByChapter = new Map();
  for (const event of teacherProgressEvents) {
    const names = scopeNamesByCourse.get(event.course_id) || [];
    if (!names.length) continue;
    const rows = parseJson(event.payload_json, {})?.rows || [];
    for (const row of rows) {
      if (!classScopeMatches(row.class, names)) continue;
      const chapter = findChapter(event.course_id, row.chapter);
      if (!chapter || classTaughtByChapter.has(chapter.id)) continue;
      classTaughtByChapter.set(chapter.id, row.status === '已完成' ? 1 : row.status === '下次课' ? 0.5 : row.status === '待补齐' ? 0.25 : 0);
    }
  }
  const chapterPosition = new Map();
  for (const [, chapters] of chaptersByCourse) {
    chapters.forEach((chapter, index) => chapterPosition.set(chapter.id, { index, count: chapters.length }));
  }
  const chapterProgress = {};
  let totalChapters = 0;
  let progressTotal = 0;
  for (const chapter of chapterRows) {
    const chapterEvents = events.filter((event) => event.course_id === chapter.course_id && chapterMatches(event.chapter, chapter));
    const explicitCompleted = chapterEvents.some((event) => event.type === 'progress'
      && (parseJson(event.payload_json, {})?.rows || []).some((row) => row?.status === '已完成' && chapterMatches(row.chapter, chapter)));
    const preview = chapterEvents.some((event) => event.type === 'preview') ? 1 : 0;
    const interaction = chapterEvents.some((event) => ['question', 'review', 'debate'].includes(event.type)) ? 1 : 0;
    const practiceEvent = chapterEvents.some((event) => event.type === 'practice') ? 1 : 0;
    const assignment = assignmentByChapter.get(chapter.id);
    const media = mediaByChapter.get(chapter.id);
    const classTaught = classTaughtByChapter.get(chapter.id);
    const signals = { preview, practice: Math.max(practiceEvent, assignment?.score || 0), interaction };
    let weight = 25 + 35 + 20;
    let score = signals.preview * 25 + signals.practice * 35 + signals.interaction * 20;
    if (media?.ratios.length) {
      signals.video = round(media.ratios.reduce((sum, value) => sum + value, 0) / media.ratios.length, 2);
      weight += 20;
      score += signals.video * 20;
    }
    if (classTaught !== undefined) signals.classTaught = classTaught;
    const personalProgress = explicitCompleted ? 100 : round(score / weight * 100, 0);
    const position = chapterPosition.get(chapter.id) || { index: 0, count: 1 };
    const classRatio = (classTeachingProgress[chapter.course_id]?.percent || 0) / 100;
    const chapterStart = position.index / position.count;
    const chapterEnd = (position.index + 1) / position.count;
    const ratioCoverage = classRatio >= chapterEnd ? 100 : classRatio <= chapterStart ? 0
      : round((classRatio - chapterStart) / (chapterEnd - chapterStart) * 100, 0);
    const teacherCoverage = classTaught === undefined ? null : round(classTaught * 100, 0);
    const classCoverage = teacherCoverage ?? ratioCoverage;
    const progress = explicitCompleted ? 100 : Math.min(100, Math.max(classCoverage, personalProgress));
    const status = progress >= 100 ? 'completed' : progress > 0 ? 'in_progress' : 'not_started';
    const progressSource = teacherCoverage !== null ? 'teacher' : classCoverage > 0 ? 'class' : personalProgress > 0 ? 'personal' : 'none';
    const lastActivityAt = [
      ...chapterEvents.map((event) => event.created_at),
      assignment?.updatedAt,
      media?.recordedAt,
    ].filter(Boolean).sort().at(-1) || null;
    (chapterProgress[chapter.course_id] ||= []).push({
      id: chapter.id, code: chapter.code, title: chapter.title, status, progress,
      classCoverage, personalProgress, progressSource, eventCount: chapterEvents.length, signals, lastActivityAt,
    });
    totalChapters += 1;
    progressTotal += progress;
  }
  const weekAgo = Date.now() - 7 * 86400000;
  const weeklyPreviews = events.filter((event) => event.type === 'preview' && new Date(event.created_at).getTime() >= weekAgo).length;
  const questionCount = (await get('SELECT COUNT(*) AS count FROM questions WHERE tenant_id = ? AND author_id = ?', tenantId, user.id))?.count || 0;
  const days = [...new Set(events.map((event) => event.created_at.slice(0, 10)))].sort().reverse();
  let streak = 0;
  for (let index = 0; index < days.length; index += 1) {
    const expected = new Date(Date.now() - index * 86400000).toISOString().slice(0, 10);
    if (days[index] === expected) streak += 1; else break;
  }
  const dimensions = dimensionsFromEvents(events);
  const latestSession = await get('SELECT id, kind FROM chat_sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1', user.id);
  const chatPreview = latestSession ? (await all('SELECT role, content, sources_json, thinking FROM chat_messages WHERE session_id = ? ORDER BY created_at', latestSession.id))
    .map((row) => ({ role: row.role, content: row.content, thinking: row.thinking || '', sources: parseJson(row.sources_json, []) })) : [];
  const assignments = courseIds.length ? await all(`SELECT a.id, a.title, a.chapter, a.due_at, sub.status, sub.id AS submission_id
    FROM assignments a
    LEFT JOIN class_members cm ON cm.user_id = ? AND cm.class_id = a.class_id
    LEFT JOIN submissions sub ON sub.assignment_id = a.id AND sub.user_id = ?
    WHERE a.tenant_id = ? AND a.status = 'published' AND a.course_id IN (${placeholders(courseIds)})
      AND (a.class_id IS NULL OR cm.user_id IS NOT NULL)
    ORDER BY a.due_at LIMIT 5`, user.id, user.id, tenantId, ...courseIds) : [];
  return {
    progress: totalChapters ? round(progressTotal / totalChapters, 0) : 0,
    chapterProgress,
    classTeachingProgress,
    weeklyPreviews,
    questionCount,
    streak,
    dimensions,
    tasks: assignments.map((row) => ({ id: row.id, submission_id: row.submission_id || '', title: row.title, chapter: row.chapter,
      dueAt: row.due_at, status: row.status || '待完成' })),
    chatPreview,
    updatedAt: new Date().toISOString(),
  };
}

async function reportAnalysesPayload(tenantId, courseIds) {
  if (!courseIds.length) return [];
  const rows = await all(`SELECT DISTINCT ON (user_id) user_id, payload_json, created_at
    FROM learning_events WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)}) AND type = 'report_analysis'
    ORDER BY user_id, created_at DESC, id DESC`, tenantId, ...courseIds);
  return rows.map((row) => {
    const payload = parseJson(row.payload_json, {});
    if (!payload || !payload.studentName || !payload.summary) return null;
    return {
      studentId: row.user_id,
      studentName: payload.studentName,
      studentNo: payload.studentNo || '',
      className: payload.className || '',
      reportTitle: payload.reportTitle || '',
      reportFile: payload.reportFile || '',
      groupMembers: Array.isArray(payload.groupMembers) ? payload.groupMembers : [],
      tag: payload.tag || '调研报告分析',
      summary: payload.summary,
      strengths: Array.isArray(payload.strengths) ? payload.strengths : [],
      suggestions: Array.isArray(payload.suggestions) ? payload.suggestions : [],
      attendance: payload.attendance || null,
      analyzedAt: payload.analyzedAt || row.created_at,
    };
  }).filter(Boolean).slice(0, 8);
}

async function analyticsPayload(user, tenantId) {
  const courseIds = await teacherCourseIds(user);
  if (!courseIds.length) return null;
  const attendance = await all(`SELECT expected, present FROM attendance WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)})`, tenantId, ...courseIds);
  const expected = attendance.reduce((sum, row) => sum + row.expected, 0);
  const present = attendance.reduce((sum, row) => sum + row.present, 0);
  const students = await studentsPayload(user, tenantId);
  const samples = await Promise.all(students.slice(0, 4).map(async (student) => {
    const events = await eventScores(student.id, courseIds);
    const dimensions = dimensionsFromEvents(events);
    const strongest = Object.entries(dimensions).sort((a, b) => b[1] - a[1])[0];
    return { ...student, dimensions, tag: strongest && strongest[1] > 0 ? `${strongest[0]}参与较多` : '等待学习数据' };
  }));
  const topics = (await all(`SELECT category, COUNT(*) AS count FROM questions WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)})
    GROUP BY category ORDER BY count DESC`, tenantId, ...courseIds)).map((row) => ({ name: row.category, count: row.count }));
  const eventRows = await all(`SELECT user_id, type, payload_json FROM learning_events WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)})`, tenantId, ...courseIds);
  const events = eventRows.map((row) => ({ type: row.type, payload: parseJson(row.payload_json, {}) }));
  const participationRate = (types) => students.length
    ? round(new Set(eventRows.filter((row) => types.includes(row.type)).map((row) => row.user_id)).size / students.length * 100, 1) : 0;
  const attendanceRate = expected ? round(present / expected * 100, 1) : 0;
  return {
    students: students.length,
    classes: new Set(students.map((student) => student.c)).size,
    attendanceRecords: attendance.length,
    attendanceRate,
    rates: {
      attendance: attendanceRate,
      interaction: participationRate(['question', 'debate']),
      practice: participationRate(['practice', 'review']),
      preview: participationRate(['preview']),
    },
    dimensions: dimensionsFromEvents(events),
    reportAnalyses: await reportAnalysesPayload(tenantId, courseIds),
    samples,
    topics,
    updatedAt: new Date().toISOString(),
  };
}

async function portraitPayload(user, tenantId) {
  const courseIds = await accessibleCourseIds(user);
  const events = await eventScores(user.id, courseIds);
  const dimensions = dimensionsFromEvents(events);
  const tags = Object.entries(dimensions).filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name);
  const timeline = [...new Map(events.map((event) => [event.created_at.slice(0, 10), event])).values()]
    .sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-6)
    .map((event) => ({ date: event.created_at.slice(0, 10), type: event.type, chapter: event.chapter }));
  const strongest = Object.entries(dimensions).sort((a, b) => b[1] - a[1])[0];
  return {
    dimensions,
    tags: tags.length ? tags : ['等待学习数据'],
    timeline,
    comment: strongest?.[1] ? `当前${strongest[0]}参与次数较多，建议继续结合课程理论分析实际问题，并加强不同章节之间的概念辨析。` : '完成预习、提问或对话后，系统将在这里生成描述性学习参与画像。',
    source: 'database',
    updatedAt: new Date().toISOString(),
  };
}

export async function bootstrap(user) {
  const tenantId = user.tenantId;
  const tenantName = (await get('SELECT name FROM tenants WHERE id = ?', tenantId))?.name || '';
  const meta = await metaForTenant(tenantId);
  const courseIds = await accessibleCourseIds(user);
  const teacherIds = await teacherCourseIds(user);
  const visibleCourseIds = user.accountType === 'teacher' || user.accountType === 'admin' ? teacherIds : [];
  const questionScope = visibleCourseIds.length
    ? `(q.author_id = ? OR q.course_id IN (${placeholders(visibleCourseIds)}))`
    : 'q.author_id = ?';
  const questionParams = visibleCourseIds.length
    ? [tenantId, user.id, ...visibleCourseIds]
    : [tenantId, user.id];
  const isStudent = user.accountType === 'student';
  let studentClassIds = [], studentGroupIds = [];
  if (isStudent) {
    studentClassIds = (await all('SELECT DISTINCT class_id FROM class_members WHERE tenant_id = ? AND user_id = ?',
      tenantId, user.id)).map((row) => row.class_id).filter(Boolean);
    studentGroupIds = studentClassIds.length
      ? (await all('SELECT DISTINCT group_id FROM teaching_group_classes WHERE tenant_id = ? AND class_id = ANY(?::text[])',
        tenantId, studentClassIds)).map((row) => row.group_id).filter(Boolean)
      : [];
  }
  const questions = (await all(`
    SELECT q.*, a.id AS latest_answer_id, a.content AS latest_answer_content, a.created_at AS latest_answer_created_at
    FROM (
      SELECT q.*
      FROM questions q
      WHERE q.tenant_id = ? AND ${questionScope}
      ORDER BY q.created_at DESC, q.id DESC
      LIMIT 200
    ) q
    LEFT JOIN answers a ON a.id = (
      SELECT latest.id
      FROM answers latest
      WHERE latest.tenant_id = q.tenant_id AND latest.question_id = q.id
      ORDER BY latest.created_at DESC, latest.id DESC
      LIMIT 1
    ) AND a.tenant_id = q.tenant_id
    ORDER BY q.created_at DESC, q.id DESC`, ...questionParams))
    .map((row) => {
      const mapped = { ...mapQuestion(row), is_mine: row.author_id === user.id };
      if (row.latest_answer_content != null) {
        mapped.answer = { id: row.latest_answer_id, content: row.latest_answer_content, created_at: row.latest_answer_created_at };
      }
      if (!teacherIds.length || (mapped.anonymous && !mapped.is_mine)) delete mapped.author_id;
      return mapped;
    });
  return {
    user,
    tenantName,
    courses: courseIds.length ? (await all('SELECT * FROM courses WHERE tenant_id = ? AND id IN (' + placeholders(courseIds) + ') ORDER BY created_at DESC', tenantId, ...courseIds)).map(mapCourse) : [],
    questions,
    materials: (await all('SELECT * FROM materials WHERE tenant_id = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 200', tenantId, user.id)).map(mapMaterial),
    reminders: (await all('SELECT * FROM reminders WHERE tenant_id = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 200', tenantId, user.id)).map(mapReminder),
    chat_logs: await chatLogs(user.id),
    news_reads: user.accountType === 'student' ? await newsReads(user) : [],
    question_bank: (await all('SELECT * FROM question_bank WHERE tenant_id = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 200', tenantId, user.id)).map(mapQuestionBank),
    papers: (await all('SELECT * FROM papers WHERE tenant_id = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 200', tenantId, user.id)).map(mapPaper),
    assignments: courseIds.length ? await (async () => {
      const canTeach = teacherIds.length > 0;
      const params = canTeach ? [tenantId, ...courseIds] : [user.id, tenantId, ...courseIds, user.id];
      return (await all(`SELECT a.*, sub.id AS submission_id, sub.content AS submission_content, u.name AS student_name, sub.status AS submission_status, sub.score, sub.feedback, sub.revision, sub.review_json, sub.published_at
        FROM assignments a LEFT JOIN submissions sub ON sub.assignment_id = a.id${canTeach ? '' : ' AND sub.user_id = ?'}
        LEFT JOIN users u ON u.id = sub.user_id
        WHERE a.tenant_id = ? AND a.course_id IN (${placeholders(courseIds)})${canTeach ? '' : ` AND a.status = 'published' AND (a.class_id IS NULL OR EXISTS (
          SELECT 1 FROM class_members scm WHERE scm.class_id = a.class_id AND scm.user_id = ? AND scm.tenant_id = a.tenant_id))`}
        ORDER BY a.created_at DESC, sub.created_at DESC LIMIT 200`, ...params)).map((row) => ({
          id: row.submission_id || row.id, submission_id: row.submission_id || '', assignment_id: row.id, title: row.title, chapter: row.chapter,
          requirements: row.requirements, due_at: row.due_at, rubric: parseJson(row.rubric_json, {}),
          course_id: row.course_id, class_id: row.class_id,
          status: row.status, student_name: canTeach ? (row.student_name || '') : '', submission_status: row.submission_status || '',
          score: row.score, feedback: row.feedback || '', content: row.submission_content || '',
          revision: row.revision || 1, review: parseJson(row.review_json, {}), published_at: row.published_at || '',
        }));
    })() : [],
    students: await studentsPayload(user, tenantId),
    attendance: await attendancePayload(user, tenantId),
    attendanceHistory: user.accountType === 'student' ? await studentAttendanceHistory(user, tenantId) : [],
    attendanceCheckins: user.accountType === 'student' ? await studentActiveAttendanceCheckins(user) : [],
    classes: courseIds.length ? await all(`SELECT * FROM classes WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)})${isStudent ? ' AND id = ANY(?::text[])' : ''} ORDER BY code`,
      tenantId, ...courseIds, ...(isStudent ? [studentClassIds] : [])) : [],
    courseSessions: courseIds.length ? await all(`SELECT * FROM course_sessions WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)})${isStudent
      ? ' AND ((class_id IS NULL AND (group_id IS NULL OR group_id = ANY(?::text[]))) OR class_id = ANY(?::text[]) OR group_id = ANY(?::text[]))'
      : ''} ORDER BY starts_at`,
      tenantId, ...courseIds, ...(isStudent ? [studentGroupIds, studentClassIds, studentGroupIds] : [])) : [],
    exams: courseIds.length ? await all(`SELECT * FROM exams WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)})${isStudent ? ' AND (class_id IS NULL OR class_id = ANY(?::text[]))' : ''} ORDER BY exam_at`,
      tenantId, ...courseIds, ...(isStudent ? [studentClassIds] : [])) : [],
    teachingGroups: courseIds.length ? await all(`SELECT * FROM teaching_groups WHERE tenant_id = ? AND course_id IN (${placeholders(courseIds)}) ORDER BY name`, tenantId, ...courseIds) : [],
    teachingGroupClasses: await all(`SELECT tgc.* FROM teaching_group_classes tgc JOIN teaching_groups g ON g.id = tgc.group_id
      WHERE g.tenant_id = ? AND g.course_id IN (${courseIds.length ? placeholders(courseIds) : "''"})`, tenantId, ...courseIds),
    classSchedule: await classSchedulePayload(user, tenantId),
    coursePlan: await coursePlanPayload(user, tenantId),
    coursePlans: Object.fromEntries(await Promise.all(courseIds.map(async (id) => [id, await coursePlanPayload(user, tenantId, id)]))),
    knowledge: publicKnowledgePayload(),
    notifications: await all('SELECT * FROM notifications WHERE tenant_id = ? AND user_id = ? ORDER BY seq DESC LIMIT 50', tenantId, user.id),
    notificationUnreadCount: Number((await get('SELECT COUNT(*)::int AS count FROM notifications WHERE tenant_id = ? AND user_id = ? AND read_at IS NULL', tenantId, user.id)).count),
    meta: {
      courseChapters: meta.courseChapters || [], paperTypes: meta.paperTypes || [],
      schoolName: meta.schoolName || tenantName, defaultRubric: meta.defaultRubric || {},
      authoritySources: meta.authoritySources || [], coursePlan: meta.coursePlan,
      debateTopics: meta.debateTopics || [], previewQuestions: meta.previewQuestions || [], suggestedQuestions: meta.suggestedQuestions || [], systemPrompts: meta.systemPrompts || {}, knowledgeMeta: meta.knowledgeMeta || {},
      aiModel: meta.aiModel || '', aiModels: [...config.minimaxModels],
    },
    dashboard: await dashboardPayload(user, tenantId),
    studentHome: await studentHomePayload(user, tenantId, meta),
    analytics: await analyticsPayload(user, tenantId),
    portrait: await portraitPayload(user, tenantId),
  };
}

export async function studentAttendanceHistory(user, tenantId = user.tenantId) {
  if (user.accountType !== 'student') return [];
  return await all(`SELECT ar.id, ar.status, ar.remark, ar.checked_at, ar.updated_at,
      a.date, c.name AS course_name, cl.name AS class_name, s.starts_at, s.ends_at
    FROM attendance_records ar
    JOIN attendance a ON a.id = ar.attendance_id AND a.tenant_id = ar.tenant_id
    JOIN classes cl ON cl.id = ar.class_id AND cl.tenant_id = ar.tenant_id
    JOIN courses c ON c.id = ar.course_id AND c.tenant_id = ar.tenant_id
    JOIN course_sessions s ON s.id = ar.course_session_id AND s.tenant_id = ar.tenant_id
    WHERE ar.tenant_id = ? AND ar.user_id = ?
    ORDER BY s.starts_at DESC, ar.updated_at DESC LIMIT 100`, tenantId, user.id);
}

export async function availableCourses(user) {
  return (await all(`SELECT id, name, code, term, schedule FROM courses c
    WHERE c.tenant_id = ? AND c.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM course_members cm WHERE cm.course_id = c.id AND cm.user_id = ?)
    ORDER BY c.created_at DESC`, user.tenantId, user.id)).map(mapCourse);
}

export async function dashboard(user) {
  return await dashboardPayload(user, user.tenantId);
}
export async function studentHome(user) {
  return await studentHomePayload(user, user.tenantId, await metaForTenant(user.tenantId));
}
export async function analytics(user) {
  return await analyticsPayload(user, user.tenantId);
}
export async function portrait(user) {
  return await portraitPayload(user, user.tenantId);
}

function mapNewsRow(row, { includeContent = false } = {}) {
  const published = new Date(row.published_at);
  const publishedPrecision = row.published_precision === 'date' ? 'date' : 'minute';
  const content = String(row.content || '').trim();
  const localSummary = String(row.point || '').trim()
    || (content ? `${content.replace(/\s+/g, ' ').slice(0, 180)}${content.length > 180 ? '…' : ''}` : '');
  return {
    id: row.id, title: row.title, summary: localSummary, point: row.point || '',
    hasContent: Boolean(content),
    ...(includeContent ? { content } : {}),
    category: row.category || 'politics', publishedAt: published.toISOString(), publishedPrecision,
    source: row.source, sourceName: row.source, url: row.url, homeUrl: row.source_url,
    chapter: row.chapter || '',
    date: publishedPrecision === 'date'
      ? new Intl.DateTimeFormat('zh-CN', {
          timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
        }).format(published).replaceAll('/', '-')
      : published.toLocaleString('zh-CN', {
          timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', hour12: false,
        }),
  };
}

export async function news(user, limit = 20, category = '', { includeContent = false } = {}) {
  if (!user?.tenantId) throw new Error('news requires an authenticated user');
  const categories = ['politics', 'youth', 'campus'];
  if (category && !categories.includes(category)) return [];
  const requested = Number(limit);
  const boundedLimit = Number.isFinite(requested) ? Math.min(Math.max(Math.trunc(requested), 1), 300) : 20;
  const params = [user.tenantId];
  let categorySql = '';
  if (category) { categorySql = ' AND category = ?'; params.push(category); }
  params.push(boundedLimit);
  const rows = await all(`SELECT * FROM news_items
    WHERE tenant_id = ? AND origin = 'crawler'${categorySql}
      AND published_at::timestamptz >= now() - interval '72 hours'
      AND published_at::timestamptz <= now() + interval '3 hours'
    ORDER BY published_at DESC, created_at DESC, id DESC LIMIT ?`, ...params);
  const seen = new Set();
  return rows.filter((row) => {
    const published = new Date(row.published_at);
    if (Number.isNaN(published.valueOf())) return false;
    const titleKey = String(row.title || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
    const key = `title:${titleKey}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((row) => mapNewsRow(row, { includeContent }));
}

export async function newsItem(user, id) {
  if (!user?.tenantId) throw new Error('newsItem requires an authenticated user');
  const row = await get(`SELECT * FROM news_items WHERE id = ? AND tenant_id = ? AND origin = 'crawler'`, id, user.tenantId);
  return row ? mapNewsRow(row, { includeContent: true }) : null;
}

async function newsReads(user) {
  const rows = await all(`SELECT id, chapter, payload_json, created_at FROM learning_events
    WHERE tenant_id = ? AND user_id = ? AND type = 'review'
      AND payload_json::jsonb ->> 'kind' = 'daily_news_read'
    ORDER BY created_at DESC, id DESC LIMIT 250`, user.tenantId, user.id);
  return rows.map((row) => ({ id: row.id, chapter: row.chapter, ...parseJson(row.payload_json, {}), createdAt: row.created_at }));
}

export async function knowledgeSearch(user, query, topK = 5) {
  if (!user) throw new Error('knowledgeSearch requires an authenticated user');
  const q = String(query || '').replace(/[，。？！、；：""''（）()《》\s]/g, '');
  if (q.length < 2) return [];
  const kb = publicKnowledgeLibrary();
  const stopwords = new Set(['什么', '如何', '为什么', '怎么', '哪些', '是否', '可以', '需要', '进行', '相关', '内容', '问题', '课程', '教材', '课件', '理解', '说明', '介绍', '分析', '结合', '谈谈']);
  const terms = new Set([q]);
  const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
  for (const item of segmenter.segment(q)) {
    const term = item.segment.trim();
    if (term.length >= 2 && !stopwords.has(term)) terms.add(term);
  }
  for (let len = 4; len >= 2; len -= 1) {
    for (let index = 0; index <= q.length - len; index += 1) terms.add(q.slice(index, index + len));
  }
  const sourceWeight = { textbook: 3, courseware: 2, syllabus: 1 };
  const ranked = kb.passages.map((passage) => {
    let score = sourceWeight[passage.sourceType] || 0;
    let matched = false;
    for (const term of terms) {
      const textIndex = passage.text.indexOf(term);
      if (textIndex >= 0) { score += term.length * (4 - Math.min(textIndex / 40, 3)); matched = true; }
      if (passage.title.includes(term)) { score += term.length * 3; matched = true; }
      if (passage.section?.includes(term)) { score += term.length * 2; matched = true; }
      if (passage.documentTitle?.includes(term)) { score += term.length * 2; matched = true; }
    }
    if (passage.text.includes(q)) { score += 20; matched = true; }
    if (passage.section?.includes(q)) score += 30;
    if (passage.title.includes(q)) score += 20;
    if (passage.documentTitle?.includes(q)) score += 10;
    if (passage.sourceType === 'courseware' && passage.text.length < 100 && !/[。！？；]/.test(passage.text)) score -= 80;
    if (String(passage.quality || '').startsWith('ocr')) score *= 0.75;
    return { passage, score, matched };
  }).filter((item) => item.matched && item.score > 0).sort((a, b) => b.score - a.score || a.passage.id.localeCompare(b.passage.id));
  const limit = Math.min(Math.max(Number(topK) || 5, 1), 20);
  const selected = [];
  const documentCounts = new Map();
  for (const item of ranked) {
    const count = documentCounts.get(item.passage.documentId) || 0;
    if (count >= 1) continue;
    selected.push(item.passage);
    documentCounts.set(item.passage.documentId, count + 1);
    if (selected.length >= limit) return selected;
  }
  for (const item of ranked) {
    if (selected.includes(item.passage)) continue;
    selected.push(item.passage);
    if (selected.length >= limit) break;
  }
  return selected;
}

export async function knowledgeTopics(user, limit = 8) {
  if (!user) throw new Error('knowledgeTopics requires an authenticated user');
  const kb = publicKnowledgeLibrary();
  const counts = new Map();
  for (const passage of kb.passages) {
    const label = passage.title || kb.chapters[Number(passage.ch)]?.title || '';
    if (!label || label.length < 4) continue;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, Math.min(Math.max(Number(limit) || 8, 1), 50))
    .map(([label, weight]) => ({ label, chapter: label, chapters: [], weight }));
}
