import { HttpError } from '../auth.mjs';
import {
  all, auditBusiness, assertTeacherCourse, get, now, run,
} from './learning-common.mjs';
import { aiComplete } from './ai.mjs';

const percent = (numerator, denominator) => denominator
  ? Math.round(numerator / denominator * 1000) / 10 : null;
const parseJson = (value, fallback) => {
  try { return JSON.parse(value); } catch { return fallback; }
};

async function studentContext(user, courseId, studentId) {
  await assertTeacherCourse(user, courseId);
  const student = await get(`SELECT id, name, student_no FROM users
    WHERE tenant_id = ? AND id = ? AND account_type = 'student' AND status = 'active'`, user.tenantId, studentId);
  if (!student) throw new HttpError(404, '学生账号不存在或不可用', 'STUDENT_NOT_FOUND');
  const classes = await all(`SELECT c.id, c.name, c.code FROM classes c
    JOIN class_members cm ON cm.class_id = c.id AND cm.tenant_id = c.tenant_id
    WHERE cm.tenant_id = ? AND cm.user_id = ? AND c.course_id = ? ORDER BY c.code`, user.tenantId, student.id, courseId);
  if (!classes.length) throw new HttpError(403, '该学生不在当前课程中', 'STUDENT_NOT_IN_COURSE');
  const classIds = classes.map((row) => row.id);
  const groups = (await all(`SELECT DISTINCT group_id FROM teaching_group_classes
    WHERE tenant_id = ? AND class_id = ANY(?::text[])`, user.tenantId, classIds)).map((row) => row.group_id).filter(Boolean);
  return { student, classes, classIds, groups };
}

async function latestReport(user, courseId, studentId) {
  const row = await get(`SELECT id, payload_json, created_at FROM learning_events
    WHERE tenant_id = ? AND course_id = ? AND user_id = ? AND type = 'report_analysis'
    ORDER BY created_at DESC, id DESC LIMIT 1`, user.tenantId, courseId, studentId);
  if (!row) return null;
  const payload = parseJson(row.payload_json, {});
  return {
    id: row.id, reportTitle: payload.reportTitle || '', reportFile: payload.reportFile || '',
    tag: payload.tag || '', summary: payload.summary || '',
    strengths: Array.isArray(payload.strengths) ? payload.strengths : [],
    suggestions: Array.isArray(payload.suggestions) ? payload.suggestions : [],
    groupMembers: Array.isArray(payload.groupMembers) ? payload.groupMembers : [],
    createdAt: row.created_at,
  };
}

async function latestGeneratedAnalysis(user, courseId, studentId) {
  const row = await get(`SELECT payload_json, created_at FROM learning_events
    WHERE tenant_id = ? AND course_id = ? AND user_id = ? AND type = 'learning_analysis'
    ORDER BY created_at DESC, id DESC LIMIT 1`, user.tenantId, courseId, studentId);
  if (!row) return null;
  const payload = parseJson(row.payload_json, {});
  if (!payload.analysis?.summary) return null;
  return {
    ...payload.analysis,
    generatedAt: payload.analysis.generatedAt || row.created_at,
    provider: payload.analysis.provider || '', model: payload.analysis.model || '',
  };
}

export async function studentLearningAnalysis(user, courseId, studentId) {
  const { student, classes, classIds, groups } = await studentContext(user, courseId, studentId);
  const attendance = await get(`SELECT COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE status IN ('present','late'))::int AS present,
    COUNT(*) FILTER (WHERE status = 'leave')::int AS leave,
    COUNT(*) FILTER (WHERE status = 'absent')::int AS absent
    FROM attendance_records WHERE tenant_id = ? AND course_id = ? AND user_id = ?`,
  user.tenantId, courseId, studentId);
  const preclassAssigned = await get(`SELECT COUNT(DISTINCT pt.id)::int AS count
    FROM preclass_tasks pt JOIN course_sessions s ON s.id = pt.course_session_id AND s.tenant_id = pt.tenant_id
    WHERE pt.tenant_id = ? AND pt.course_id = ? AND pt.is_current = true
      AND (s.class_id = ANY(?::text[]) OR (s.class_id IS NULL AND (s.group_id IS NULL OR s.group_id = ANY(?::text[]))))`,
  user.tenantId, courseId, classIds, groups);
  const preclassResponses = await get(`SELECT COUNT(DISTINCT pr.task_id)::int AS count
    FROM preclass_responses pr JOIN preclass_tasks pt ON pt.id = pr.task_id AND pt.tenant_id = pr.tenant_id
      JOIN course_sessions s ON s.id = pt.course_session_id AND s.tenant_id = pt.tenant_id
    WHERE pr.tenant_id = ? AND pr.student_user_id = ? AND pt.course_id = ? AND pt.is_current = true
      AND (s.class_id = ANY(?::text[]) OR (s.class_id IS NULL AND (s.group_id IS NULL OR s.group_id = ANY(?::text[]))))`,
  user.tenantId, studentId, courseId, classIds, groups);
  const preclassQuestions = await get(`SELECT COUNT(*)::int AS count
    FROM preclass_questions pq JOIN preclass_responses pr ON pr.id = pq.response_id AND pr.tenant_id = pq.tenant_id
      JOIN preclass_tasks pt ON pt.id = pq.task_id AND pt.tenant_id = pq.tenant_id
      JOIN course_sessions s ON s.id = pt.course_session_id AND s.tenant_id = pt.tenant_id
    WHERE pr.tenant_id = ? AND pr.student_user_id = ? AND pt.course_id = ? AND pt.is_current = true
      AND (s.class_id = ANY(?::text[]) OR (s.class_id IS NULL AND (s.group_id IS NULL OR s.group_id = ANY(?::text[]))))`,
  user.tenantId, studentId, courseId, classIds, groups);
  const assignments = await all(`SELECT a.id, a.title, a.due_at, sub.status
    FROM assignments a LEFT JOIN submissions sub ON sub.assignment_id = a.id
      AND sub.tenant_id = a.tenant_id AND sub.user_id = ?
    WHERE a.tenant_id = ? AND a.course_id = ? AND a.status = 'published'
      AND (a.class_id IS NULL OR a.class_id = ANY(?::text[])) ORDER BY a.created_at`, studentId, user.tenantId, courseId, classIds);
  const submitted = assignments.filter((row) => row.status).length;
  const reviewed = assignments.filter((row) => row.status === 'reviewed').length;
  const remedial = await get(`SELECT COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE status = 'completed')::int AS completed
    FROM remedial_tasks WHERE tenant_id = ? AND course_id = ? AND student_user_id = ? AND status <> 'cancelled'`,
  user.tenantId, courseId, studentId);
  const questions = await get(`SELECT COUNT(*)::int AS count FROM questions
    WHERE tenant_id = ? AND course_id = ? AND author_id = ?`, user.tenantId, courseId, studentId);
  const report = await latestReport(user, courseId, studentId);
  const analysis = await latestGeneratedAnalysis(user, courseId, studentId);
  const attendancePresent = attendance.present;
  const metrics = [
    { key: 'preclass', stage: 'pre', label: '课前任务完成率', value: percent(preclassResponses.count, preclassAssigned.count), unit: '%',
      numerator: preclassResponses.count, denominator: preclassAssigned.count,
      detail: preclassAssigned.count ? `${preclassResponses.count}/${preclassAssigned.count} 次` : '本课程尚未向该班布置课前任务' },
    { key: 'preclassQuestions', stage: 'pre', label: '课前问题', value: preclassQuestions.count, unit: '条',
      numerator: preclassQuestions.count, denominator: null, detail: '本人提交的课前问题' },
    { key: 'attendance', stage: 'in', label: '课堂出勤率', value: percent(attendancePresent, attendance.total), unit: '%',
      numerator: attendancePresent, denominator: attendance.total,
      detail: attendance.total ? `${attendancePresent}/${attendance.total} 条已导入考勤` : '暂无已导入考勤' },
    { key: 'questions', stage: 'in', label: '课堂提问', value: questions.count, unit: '次',
      numerator: questions.count, denominator: null, detail: '本人主动提交的课程问题' },
    { key: 'assignments', stage: 'post', label: '作业提交率', value: percent(submitted, assignments.length), unit: '%',
      numerator: submitted, denominator: assignments.length,
      detail: assignments.length ? `${submitted}/${assignments.length} 项 · 已复核 ${reviewed} 项` : '本课程尚未向该班发布作业' },
    { key: 'remedial', stage: 'post', label: '补学任务完成率', value: percent(remedial.completed, remedial.total), unit: '%',
      numerator: remedial.completed, denominator: remedial.total,
      detail: remedial.total ? `${remedial.completed}/${remedial.total} 项` : '暂无补学任务' },
  ];
  return {
    student: {
      id: student.id, name: student.name, studentNo: student.student_no || '',
      classIds, className: classes.map((row) => row.name).join('、'),
    },
    metrics, report, analysis, asOf: now(),
    metricNote: '指标分别来自考勤记录、课前任务、作业提交、补学任务和课程提问数据库。',
  };
}

function parseAiJson(content) {
  const text = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new HttpError(502, 'AI 未返回有效学情分析', 'INVALID_ANALYSIS_RESPONSE');
  const raw = text.slice(start, end + 1);
  try {
    return JSON.parse(raw);
  } catch (error) {
    try {
      return JSON.parse(raw.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"'));
    } catch {
      console.error('AI 学情分析 JSON 解析失败：', error.message, raw.slice(0, 1200));
      throw new HttpError(502, 'AI 返回格式异常，请重试生成', 'INVALID_ANALYSIS_RESPONSE');
    }
  }
}

export async function generateStudentLearningAnalysis(user, courseId, studentId) {
  const context = await studentLearningAnalysis(user, courseId, studentId);
  const stageLabels = { pre: '课前', in: '课中', post: '课后' };
  const metricText = ['pre', 'in', 'post'].map((stage) => {
    const rows = context.metrics.filter((metric) => metric.stage === stage).map((metric) => {
      const value = metric.value == null ? '无数据' : `${metric.value}${metric.unit}`;
      return `${metric.label}：${value}（${metric.detail}）`;
    });
    return `【${stageLabels[stage]}】\n${rows.join('\n')}`;
  }).join('\n\n');
  const reportText = context.report
    ? `已有关联调研报告：${context.report.reportTitle}；报告分析摘要：${context.report.summary}`
    : '该学生暂无本地调研报告分析，只能依据上述平台学习指标生成分析。';
  const promptContent = `学生：${context.student.name}（${context.student.studentNo}）
班级：${context.student.className}

真实考核指标：
${metricText}

${reportText}

请只输出一个合法 JSON 对象，不要 Markdown、解释或多余文字：
{"tag":"不超过10个汉字的总体标签","summary":"120-180字，概括三段整体表现；不得虚构","stages":{"pre":{"summary":"60-100字，评价课前任务、课前问题与预习表现","strengths":["1-2条具体优势"],"suggestions":["1条具体建议"]},"in":{"summary":"60-100字，评价课堂出勤、课堂提问与参与情况","strengths":["1-2条具体优势"],"suggestions":["1条具体建议"]},"post":{"summary":"60-100字，评价作业提交、复核、补学与报告情况","strengths":["1-2条具体优势"],"suggestions":["1条具体建议"]}}}`;
  const stageKeys = ['pre', 'in', 'post'];
  const validStage = (stage) => stage && typeof stage.summary === 'string'
    && Array.isArray(stage.strengths) && Array.isArray(stage.suggestions);
  let result = null;
  let parsed = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      result = await aiComplete({
        user, purpose: 'student-learning-analysis',
        systemPrompt: '你是高校思政课教师。请根据给出的真实学习指标和报告摘要，分别生成课前、课中、课后三段式学情分析。只能使用已给出的事实，不得编造分数、行为或报告内容；某阶段没有数据时必须明确说明。输出严格 JSON，不要 Markdown。',
        messages: [{ role: 'user', content: `${promptContent}${attempt ? '\n\n上一次输出不是合法 JSON。请重新输出完整、合法、可被 JSON.parse 解析的对象，所有字符串必须使用英文双引号并正确转义。' : ''}` }],
        maxTokens: 4200, timeoutMs: 90000, effort: 'low',
      });
      parsed = parseAiJson(result.content);
      if (!parsed.summary || !parsed.stages || !stageKeys.every((stage) => validStage(parsed.stages[stage]))) {
        throw new HttpError(502, 'AI 学情分析缺少三段式字段', 'INVALID_ANALYSIS_RESPONSE');
      }
      break;
    } catch (error) {
      if (attempt >= 1 || error.code !== 'INVALID_ANALYSIS_RESPONSE') throw error;
    }
  }
  if (!parsed) throw new HttpError(502, 'AI 返回格式异常，请重试生成', 'INVALID_ANALYSIS_RESPONSE');
  const stages = Object.fromEntries(stageKeys.map((stage) => [stage, {
    summary: String(parsed.stages[stage].summary).trim(),
    strengths: parsed.stages[stage].strengths.map((item) => String(item).trim()).filter(Boolean).slice(0, 3),
    suggestions: parsed.stages[stage].suggestions.map((item) => String(item).trim()).filter(Boolean).slice(0, 3),
  }]));
  const analysis = {
    tag: String(parsed.tag || '综合学情分析').trim().slice(0, 12),
    summary: String(parsed.summary).trim(),
    stages,
    generatedAt: now(), provider: result.provider, model: result.model,
  };
  const payload = {
    studentId: context.student.id, studentName: context.student.name,
    studentNo: context.student.studentNo, className: context.student.className,
    metrics: context.metrics, report: context.report, analysis, source: 'database+ai',
  };
  const eventId = `learning-analysis-${context.student.id}`;
  await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
    VALUES (?, ?, ?, ?, 'learning_analysis', '学情分析', ?, ?)
    ON CONFLICT(id) DO UPDATE SET course_id = excluded.course_id, user_id = excluded.user_id,
      type = excluded.type, chapter = excluded.chapter, payload_json = excluded.payload_json, created_at = excluded.created_at`,
  eventId, user.tenantId, courseId, context.student.id, JSON.stringify(payload), analysis.generatedAt);
  await auditBusiness(user, 'generate', 'learning_analysis', eventId, {
    studentId: context.student.id, metricKeys: context.metrics.map((metric) => metric.key), model: result.model,
  });
  return await studentLearningAnalysis(user, courseId, studentId);
}
