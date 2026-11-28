import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, closeDb, get, run, transaction } from '../../server/db.mjs';
import { publicKnowledgeLibrary } from '../../server/services/kb-files.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tenantId = 'demo';
const courseId = 'course-101';
const prefix = 'seed-activity-';
const apply = process.argv.includes('--apply');
const now = new Date();
const meta = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data', 'seed', 'meta.json'), 'utf8'));
const chapters = meta.courseChapters.filter((chapter) => chapter !== '实践');
const defaultRubric = meta.defaultRubric || {};

const hash = (value) => {
  let result = 2166136261;
  for (const char of String(value)) {
    result ^= char.codePointAt(0);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
};
const pick = (list, seed) => list[hash(seed) % list.length];
const dateAfter = (base, hours) => new Date(new Date(base).getTime() + hours * 3600000).toISOString();
const dateBefore = (base, hours) => new Date(new Date(base).getTime() - hours * 3600000).toISOString();
const roundRate = (numerator, denominator) => denominator ? Math.round(numerator / denominator * 1000) / 10 : null;

const reflectionPool = [
  '通过本章学习，我进一步理解了理论观点与现实实践之间的联系。',
  '我尝试用课程概念解释身边的治理和发展案例，发现需要补充更多一手材料。',
  '本章内容让我认识到，分析社会问题不能只停留在结论，还要说明条件和机制。',
  '我完成了材料梳理和观点提炼，但对不同概念之间的边界还需要继续辨析。',
  '本次学习中我把课堂理论与调研材料结合，形成了较完整的分析框架。',
  '我关注到政策目标、实施条件和群众感受之间的关系，仍需加强论证层次。',
];
const questionPool = [
  ['“两个结合”在理解中国式现代化时应该怎样具体运用？', '基础理解'],
  ['为什么说高质量发展是全面建设社会主义现代化国家的首要任务？', '基础理解'],
  ['共同富裕与市场机制之间是什么关系？', '思辨讨论'],
  ['“全过程人民民主”如何体现在基层治理的具体环节中？', '思辨讨论'],
  ['如何理解生态文明建设与经济发展的辩证统一？', '时政关联'],
  ['国家安全体系的各个领域之间如何协同？', '基础理解'],
  ['青年学生可以通过哪些方式参与基层社会治理？', '实践思考'],
  ['如何用课程理论分析最近的科技创新政策？', '时政关联'],
  ['“以人民为中心”与效率优先是否矛盾？', '思辨讨论'],
  ['中华优秀传统文化在新时代文化建设中起什么作用？', '基础理解'],
];
const answerPool = [
  '可以结合教材中的核心概念先梳理理论逻辑，再用具体案例说明条件、机制和效果。',
  '建议从目标、主体、制度和评价四个层面展开分析，注意区分价值判断与事实判断。',
  '这个问题需要回到具体语境：先明确概念内涵，再比较不同实践的约束条件。',
  '可先从群众身边的实际问题入手，结合权威材料和课堂讨论形成自己的论证链条。',
];

function groupStudents(groupClasses, membersByClass) {
  const seen = new Set();
  return groupClasses.flatMap((classId) => membersByClass.get(classId) || [])
    .filter((student) => {
      if (seen.has(student.user_id)) return false;
      seen.add(student.user_id);
      return true;
    });
}

function passagesForChapter(library, chapter, index) {
  const key = String(chapter || '').replace(/^第.+?章\s*/, '').slice(0, 12);
  const matches = library.passages.filter((passage) => passage.sourceType === 'courseware'
    && ((passage.documentTitle || '').includes(key) || (passage.chapter || '').includes(key)));
  const fallback = library.passages.filter((passage) => passage.sourceType === 'courseware');
  const source = (matches.length ? matches : fallback).filter((passage, i, arr) => arr.findIndex((p) => p.documentId === passage.documentId) === i);
  return source.slice(index % Math.max(1, source.length - 2), (index % Math.max(1, source.length - 2)) + 3);
}

try {
  const teacher = await get(`SELECT id FROM users WHERE tenant_id = ? AND email = 'teacher@xszj.edu.cn'`, tenantId);
  if (!teacher) throw new Error('演示教师不存在，请先运行 db:seed');
  const course = await get(`SELECT id FROM courses WHERE tenant_id = ? AND id = ?`, tenantId, courseId);
  if (!course) throw new Error('演示课程不存在，请先运行 db:seed');
  const classes = await all(`SELECT id, code, name FROM classes WHERE tenant_id = ? AND course_id = ? ORDER BY code`, tenantId, courseId);
  const classIds = classes.map((row) => row.id);
  const members = await all(`SELECT cm.class_id, cm.user_id, u.name, cm.student_no, u.student_no AS account_no
    FROM class_members cm JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = ? AND cm.course_id = ? AND u.account_type = 'student' AND u.status = 'active'
    ORDER BY cm.class_id, cm.student_no`, tenantId, courseId);
  const membersByClass = new Map();
  for (const member of members) {
    if (!membersByClass.has(member.class_id)) membersByClass.set(member.class_id, []);
    membersByClass.get(member.class_id).push(member);
  }
  const groups = await all(`SELECT g.id, g.name, tgc.class_id FROM teaching_groups g
    JOIN teaching_group_classes tgc ON tgc.group_id = g.id AND tgc.tenant_id = g.tenant_id
    WHERE g.tenant_id = ? AND g.course_id = ? ORDER BY g.id`, tenantId, courseId);
  const groupClasses = new Map();
  for (const row of groups) {
    if (!groupClasses.has(row.id)) groupClasses.set(row.id, []);
    groupClasses.get(row.id).push(row.class_id);
  }
  const sessions = await all(`SELECT id, group_id, class_id, starts_at FROM course_sessions
    WHERE tenant_id = ? AND course_id = ? ORDER BY starts_at`, tenantId, courseId);
  const library = publicKnowledgeLibrary();
  const summary = { preclassTasks: 0, preclassResponses: 0, preclassQuestions: 0, assignments: 0, submissions: 0, grades: 0, questions: 0, answers: 0, events: 0 };

  if (!apply) {
    console.log(JSON.stringify({ classes: classes.length, members: members.length, groups: groupClasses.size, sessions: sessions.length, summary: '预览完成，使用 --apply 写入学习活动数据' }, null, 2));
  } else {
    await transaction(async () => {
      await run("DELETE FROM learning_events WHERE tenant_id = ? AND id LIKE 'seed-activity-%'", tenantId);
      await run("DELETE FROM grades WHERE tenant_id = ? AND id LIKE 'seed-activity-%'", tenantId);
      await run("DELETE FROM answers WHERE tenant_id = ? AND id LIKE 'seed-activity-%'", tenantId);
      await run("DELETE FROM questions WHERE tenant_id = ? AND id LIKE 'seed-activity-%'", tenantId);
      await run("DELETE FROM assignments WHERE tenant_id = ? AND id LIKE 'seed-activity-%'", tenantId);
      await run("DELETE FROM preclass_tasks WHERE tenant_id = ? AND id LIKE 'seed-activity-%'", tenantId);

      let chapterCursor = 0;
      for (const [groupIndex, [groupId, classGroup]] of [...groupClasses.entries()].entries()) {
        const groupSessions = sessions.filter((session) => session.group_id === groupId);
        const past = groupSessions.filter((session) => new Date(session.starts_at) <= now).slice(-3);
        const future = groupSessions.filter((session) => new Date(session.starts_at) > now).slice(0, 2);
        const chosen = [...past, ...future].slice(-5);
        const students = groupStudents(classGroup, membersByClass);
        for (const [taskIndex, session] of chosen.entries()) {
          const chapter = chapters[(chapterCursor + taskIndex) % chapters.length];
          const taskId = `${prefix}preclass-${session.id}`;
          const dueAt = dateBefore(session.starts_at, 24);
          const createdAt = dateBefore(session.starts_at, 96);
          const status = new Date(dueAt) <= now ? 'closed' : 'open';
          await run(`INSERT INTO preclass_tasks(id, tenant_id, course_id, course_session_id, version_no, question_prompt, due_at, status, is_current, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, 1, ?, ?, ?, true, ?, ?, ?)`,
          taskId, tenantId, courseId, session.id, `结合“${chapter}”，提出一个你希望在课堂上重点讨论的问题，并选择你最想了解的知识点。`, dueAt, status, teacher.id, createdAt, createdAt);
          summary.preclassTasks += 1;
          const hotspots = passagesForChapter(library, chapter, taskIndex + groupIndex).slice(0, 3);
          const hotspotRows = hotspots.map((passage, index) => ({
            id: `${prefix}hotspot-${session.id}-${index}`, passage,
            label: String(passage.title || passage.section || passage.chapter || passage.documentTitle || '课程知识点').slice(0, 80),
          }));
          for (const [index, hotspot] of hotspotRows.entries()) {
            await run(`INSERT INTO preclass_hotspots(id, tenant_id, task_id, source_id, label, sort_order, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`, hotspot.id, tenantId, taskId, hotspot.passage.id, hotspot.label, index, createdAt);
          }
          for (const [studentIndex, student] of students.entries()) {
            const mandatory = taskIndex === chosen.length - 1 || hash(student.user_id + session.id) % 100 < 74;
            if (!mandatory) continue;
            const responseId = `${prefix}preclass-response-${session.id}-${student.user_id}`;
            const submittedAt = new Date(dueAt) > new Date() ? dateBefore(new Date(), 2 + hash(responseId) % 18) : dateBefore(dueAt, 2 + hash(responseId) % 16);
            await run(`INSERT INTO preclass_responses(id, tenant_id, task_id, student_user_id, submitted_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?)`, responseId, tenantId, taskId, student.user_id, submittedAt, submittedAt);
            summary.preclassResponses += 1;
            const questionCount = hash(responseId + 'q') % 10 < 5 ? 1 + hash(responseId + 'qc') % 2 : 0;
            for (let qIndex = 0; qIndex < questionCount; qIndex += 1) {
              const content = qIndex === 0
                ? `学习“${chapter}”时，我想进一步弄清楚：${[questionPool[(hash(responseId + chapter) % questionPool.length)][0]]}`
                : `课堂讨论中如何把“${chapter}”与身边实际案例结合起来？`;
              await run(`INSERT INTO preclass_questions(id, tenant_id, task_id, response_id, position, content, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)`, `${prefix}preclass-question-${responseId}-${qIndex}`, tenantId, taskId, responseId, qIndex, content, submittedAt);
              summary.preclassQuestions += 1;
            }
            const rankCount = hotspotRows.length ? 1 + hash(responseId + 'rank') % hotspotRows.length : 0;
            for (let rank = 1; rank <= rankCount; rank += 1) {
              const hotspot = hotspotRows[(hash(responseId + 'h' + rank) + rank) % hotspotRows.length];
              await run(`INSERT INTO preclass_response_hotspots(tenant_id, task_id, response_id, hotspot_id, rank, created_at)
                VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, tenantId, taskId, responseId, hotspot.id, rank, submittedAt);
            }
            await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
              VALUES (?, ?, ?, ?, 'preview', ?, ?, ?)`, `${prefix}event-preclass-${session.id}-${student.user_id}`, tenantId, courseId, student.user_id, chapter,
            JSON.stringify({ taskId, sessionId: session.id, source: 'seed-activity' }), submittedAt);
            summary.events += 1;
          }
          chapterCursor += 1;
        }
      }

      for (const [classIndex, cls] of classes.entries()) {
        const classMembers = membersByClass.get(cls.id) || [];
        for (const assignmentIndex of [0, 1]) {
          const chapter = chapters[(classIndex * 2 + assignmentIndex) % chapters.length];
          const assignmentId = `${prefix}assignment-${cls.id}-${assignmentIndex}`;
          const pastDue = assignmentIndex === 0;
          const dueAt = pastDue ? dateBefore(now, 24 * 14) : dateAfter(now, 24 * 10);
          const createdAt = pastDue ? dateBefore(now, 24 * 30) : dateBefore(now, 24 * 3);
          await run(`INSERT INTO assignments(id, tenant_id, course_id, class_id, title, chapter, requirements, due_at, rubric_json, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?)`,
          assignmentId, tenantId, courseId, cls.id, `${chapter} · 学习实践与理论分析`, chapter,
          `围绕“${chapter}”完成一篇学习实践分析，要求结合理论概念、具体案例和个人观察，说明观点与依据。`,
          dueAt, JSON.stringify(defaultRubric), createdAt, createdAt);
          summary.assignments += 1;
          for (const [studentIndex, student] of classMembers.entries()) {
            const participates = pastDue || hash(student.user_id + assignmentId) % 100 < 45;
            if (!participates) continue;
            const submissionId = `${prefix}submission-${cls.id}-${assignmentIndex}-${student.user_id}`;
            const reviewed = pastDue && hash(submissionId + 'reviewed') % 100 < 82;
            const status = pastDue ? (reviewed ? 'reviewed' : 'needs_revision') : 'submitted';
            const submittedAt = dateBefore(dueAt, 12 + hash(submissionId) % 120);
            const score = reviewed ? 70 + hash(submissionId + 'score') % 29 : null;
            const feedback = reviewed ? '材料与观点基本对应，建议进一步压缩复述、突出自己的分析。' : (pastDue ? '请补充具体案例和理论依据后再次提交。' : '');
            const review = reviewed ? JSON.stringify({ status: 'reviewed', summary: '已按课程要求完成复核。' }) : JSON.stringify({});
            await run(`INSERT INTO submissions(id, tenant_id, assignment_id, user_id, content, file_id, status, score, feedback, created_at, updated_at, revision, review_json, reviewed_by, reviewed_at, published_at)
              VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
            submissionId, tenantId, assignmentId, student.user_id,
            `${pick(reflectionPool, submissionId)} 本报告结合“${chapter}”梳理了课程概念、案例与个人观察，并尝试形成自己的分析结论。`,
            status, score, feedback, submittedAt, submittedAt, review,
            reviewed ? teacher.id : null, reviewed ? submittedAt : null, reviewed ? submittedAt : null);
            summary.submissions += 1;
            if (reviewed) {
              await run(`INSERT INTO grades(id, tenant_id, course_id, user_id, assignment_id, score, comment, created_at, graded_by, published_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              `${prefix}grade-${cls.id}-${assignmentIndex}-${student.user_id}`, tenantId, courseId, student.user_id, assignmentId, score,
              '依据课程评分维度完成复核。', reviewed ? submittedAt : now.toISOString(), teacher.id, reviewed ? submittedAt : null);
              summary.grades += 1;
            }
            await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
              VALUES (?, ?, ?, ?, 'practice', ?, ?, ?)`, `${prefix}event-assignment-${assignmentId}-${student.user_id}`, tenantId, courseId, student.user_id, chapter,
            JSON.stringify({ assignmentId, title: `${chapter} · 学习实践与理论分析`, status }), submittedAt);
            summary.events += 1;
          }
        }
      }

      for (const [classIndex, cls] of classes.entries()) {
        const classMembers = membersByClass.get(cls.id) || [];
        for (let questionIndex = 0; questionIndex < 5; questionIndex += 1) {
          const [question, category] = questionPool[(classIndex * 2 + questionIndex) % questionPool.length];
          const student = classMembers[(hash(cls.id + questionIndex) + questionIndex) % Math.max(1, classMembers.length)];
          if (!student) continue;
          const questionId = `${prefix}question-${cls.id}-${questionIndex}`;
          const answered = (classIndex + questionIndex) % 3 !== 0;
          const createdAt = dateBefore(now, 24 * (4 + questionIndex));
          await run(`INSERT INTO questions(id, tenant_id, course_id, class_id, author_id, question, category, anonymous, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, questionId, tenantId, courseId, cls.id, student.user_id, question, category,
          questionIndex === 1 ? 1 : 0, answered ? '已回答' : '待回答', createdAt, createdAt);
          summary.questions += 1;
          if (answered) {
            await run(`INSERT INTO answers(id, question_id, teacher_id, content, created_at, tenant_id, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`, `${prefix}answer-${cls.id}-${questionIndex}`, questionId, teacher.id,
            answerPool[(classIndex + questionIndex) % answerPool.length], dateAfter(createdAt, 4), tenantId, dateAfter(createdAt, 4));
            summary.answers += 1;
          }
          await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
            VALUES (?, ?, ?, ?, 'question', ?, ?, ?)`, `${prefix}event-question-${cls.id}-${questionIndex}`, tenantId, courseId, student.user_id,
          chapters[classIndex % chapters.length], JSON.stringify({ questionId, category, answered }), createdAt);
          summary.events += 1;
        }
      }
    });
    console.log(JSON.stringify({ applied: true, members: members.length, classes: classes.length, ...summary }, null, 2));
  }
} finally {
  await closeDb();
}
