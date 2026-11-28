import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, closeDb, get, run } from '../../server/db.mjs';
import { extractDocx } from '../knowledge/office.mjs';
import { demoUser } from '../../server/auth.mjs';
import { aiComplete } from '../../server/services/ai.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const reportDir = path.join(projectRoot, 'motions', '报告', '物联2402');
const tenantId = 'demo';
const courseId = 'course-101';
const reports = [
  {
    file: '李昌润.docx', studentNo: '240321240202', expectedName: '李昌润', groupMembers: [],
  },
  {
    file: '吴文沛组_安吉余村.docx', studentNo: '240321240217', expectedName: '吴文沛',
    groupMembers: ['童昊', '叶张盛', '李想', '杨在恭'],
  },
  {
    file: '物联2402齐紫怡、奚曦、林嘉晨、冯思思调研.docx', studentNo: '240321240227', expectedName: '齐紫怡',
    groupMembers: ['奚曦', '林嘉晨', '冯思思'],
  },
];
const statusLabels = { present: '出勤', late: '迟到', leave: '请假', absent: '缺勤', unknown: '未确认' };
const apply = process.argv.includes('--apply');

function reportText(file) {
  const data = extractDocx(path.join(reportDir, file));
  return { text: data.blocks.map((block) => block.text).join('\n').trim(), stats: data.stats };
}

function parseAiJson(content) {
  const text = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI 未返回 JSON 对象');
  return JSON.parse(text.slice(start, end + 1));
}

async function analyzeReport({ student, report, text, attendance }) {
  const teacher = await demoUser();
  const attendanceLines = attendance.records.length
    ? attendance.records.map((row) => `${row.date} ${statusLabels[row.status] || row.status}`).join('；')
    : '暂无已导入考勤记录';
  const systemPrompt = '你是高校思政课教师，正在根据学生真实提交的调研报告和数据库中已导入的真实考勤记录生成学情分析。只能使用给出的报告与考勤事实，不得编造报告中没有的数据、经历或结论；信息不足时要在分析中明确说明。尽量具体、克制、可核查。只输出 JSON，不要 Markdown 代码块。';
  const userPrompt = `请分析以下学生的调研报告与学习情况。

学生：${student.name}
学号：${student.student_no}
班级：${student.class_name}
报告文件：${report.file}
小组成员：${report.groupMembers.length ? report.groupMembers.join('、') : '无（个人报告）'}
已导入考勤记录：${attendanceLines}
考勤汇总：共 ${attendance.total} 条记录，出勤 ${attendance.present} 次，请假 ${attendance.leave} 次，缺勤 ${attendance.absent} 次

报告正文：
${text.slice(0, 12000)}

请输出严格 JSON：
{
  "reportTitle": "报告标题，取正文中的完整标题，不超过 80 字",
  "tag": "不超过 10 个汉字的学情概括标签",
  "summary": "120-180 字的总体学情分析，必须点出报告主题、使用的方法、论证水平与已导入考勤事实；不要虚构报告未写的内容",
  "strengths": ["2-3 条具体优势，每条不超过 40 字"],
  "suggestions": ["2 条具体改进建议，每条不超过 40 字"]
}`;
  const result = await aiComplete({
    user: teacher, purpose: 'report-analysis', systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
    maxTokens: 1600, timeoutMs: 90000, effort: 'low',
  });
  const parsed = parseAiJson(result.content);
  if (!parsed.summary || !Array.isArray(parsed.strengths) || !Array.isArray(parsed.suggestions)) {
    throw new Error('AI 学情分析缺少必要字段');
  }
  return {
    reportTitle: String(parsed.reportTitle || '').trim() || report.file.replace(/\.docx$/i, ''),
    tag: String(parsed.tag || '调研报告').trim().slice(0, 12),
    summary: String(parsed.summary).trim(),
    strengths: parsed.strengths.map((item) => String(item).trim()).filter(Boolean).slice(0, 3),
    suggestions: parsed.suggestions.map((item) => String(item).trim()).filter(Boolean).slice(0, 3),
  };
}

try {
  for (const report of reports) {
    const student = await get(`SELECT u.id, u.name, cm.student_no, c.name AS class_name, c.code AS class_code
      FROM users u JOIN class_members cm ON cm.user_id = u.id AND cm.tenant_id = u.tenant_id
      JOIN classes c ON c.id = cm.class_id AND c.tenant_id = cm.tenant_id
      WHERE u.tenant_id = ? AND u.account_type = 'student' AND cm.student_no = ? AND c.course_id = ?`,
    tenantId, report.studentNo, courseId);
    if (!student) throw new Error(`未找到学生 ${report.expectedName}（${report.studentNo}）`);
    if (student.name !== report.expectedName) throw new Error(`学号 ${report.studentNo} 对应 ${student.name}，与报告姓名 ${report.expectedName} 不一致`);
    const reportFile = path.join(reportDir, report.file);
    if (!fs.existsSync(reportFile)) throw new Error(`报告文件不存在：${report.file}`);
    if (!apply) {
      console.log(`[预览] ${student.name} · ${student.class_name} · ${report.file}`);
      continue;
    }
    const extracted = reportText(report.file);
    if (extracted.text.length < 800) throw new Error(`${report.file} 正文过短，停止生成`);
    const records = await all(`SELECT a.date, ar.status FROM attendance_records ar
      JOIN attendance a ON a.id = ar.attendance_id AND a.tenant_id = ar.tenant_id
      WHERE ar.tenant_id = ? AND ar.user_id = ? ORDER BY a.date, a.created_at`, tenantId, student.id);
    const attendance = {
      total: records.length,
      present: records.filter((row) => ['present', 'late'].includes(row.status)).length,
      leave: records.filter((row) => row.status === 'leave').length,
      absent: records.filter((row) => row.status === 'absent').length,
      rate: records.length ? Math.round(records.filter((row) => ['present', 'late'].includes(row.status)).length / records.length * 1000) / 10 : 0,
      records,
    };
    const analysis = await analyzeReport({ student, report, text: extracted.text, attendance });
    const stat = fs.statSync(reportFile);
    const payload = {
      studentId: student.id, studentName: student.name, studentNo: student.student_no, className: student.class_name,
      reportFile: report.file, reportTitle: analysis.reportTitle, groupMembers: report.groupMembers,
      tag: analysis.tag, summary: analysis.summary, strengths: analysis.strengths, suggestions: analysis.suggestions,
      attendance: { total: attendance.total, present: attendance.present, leave: attendance.leave, absent: attendance.absent, rate: attendance.rate, records: attendance.records },
      reportDate: stat.mtime.toISOString(), source: 'local-report', analyzedAt: new Date().toISOString(),
    };
    const eventId = `report-analysis-${student.id}`;
    await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
      VALUES (?, ?, ?, ?, 'report_analysis', ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET course_id = excluded.course_id, user_id = excluded.user_id,
        type = excluded.type, chapter = excluded.chapter, payload_json = excluded.payload_json, created_at = excluded.created_at`,
    eventId, tenantId, courseId, student.id, '社会实践调研', JSON.stringify(payload), stat.mtime.toISOString());
    console.log(JSON.stringify({ student: student.name, report: report.file, tag: analysis.tag, summary: analysis.summary }));
  }
  if (!apply) console.log('预览完成。使用 --apply 生成 AI 学情分析并写入数据库。');
} finally {
  await closeDb();
}
