import { HttpError } from '../auth.mjs';
import { all, get } from '../db.mjs';
import { accessibleCourseIds, assertRole } from './authorization.mjs';
import { aiComplete } from './ai.mjs';
import { knowledgeSearch, metaForTenant, news } from './platform.mjs';

async function teacherCourse(user, courseId) {
  assertRole(user, ['teacher', 'admin']);
  const id = String(courseId || '').trim();
  if (!id) throw new HttpError(400, '请选择课程', 'COURSE_REQUIRED');
  const ids = await accessibleCourseIds(user);
  if (!ids.includes(id)) throw new HttpError(403, '无权访问该课程', 'FORBIDDEN');
  const course = await get('SELECT id, name, term, code, start_date, total_weeks FROM courses WHERE id = ? AND tenant_id = ?', id, user.tenantId);
  if (!course) throw new HttpError(404, '课程不存在', 'COURSE_NOT_FOUND');
  return course;
}

function parseJsonObject(text) {
  const raw = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new HttpError(502, 'AI 未返回可解析的结构化结果', 'AI_INVALID_RESULT');
  try { return JSON.parse(raw.slice(start, end + 1)); }
  catch { throw new HttpError(502, 'AI 返回的结构化结果格式异常', 'AI_INVALID_RESULT'); }
}

function cleanText(value, max = 200) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanList(value, maxItems = 8, maxLength = 160) {
  return (Array.isArray(value) ? value : [])
    .map((item) => cleanText(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

function sourceLabel(hit) {
  const locator = hit.locator || (hit.slide ? `第${hit.slide}页` : '资料片段');
  return `${hit.code ? `${hit.code}章·` : ''}${hit.documentTitle || hit.title || '课程资料'}·${locator}${hit.version ? `·v${hit.version}` : ''}`;
}

function shanghaiTime(value, options = {}) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return String(value || '');
  return date.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false, ...options,
  });
}

function shanghaiClock(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  return date.toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false });
}

function knowledgeContext(hits) {
  return hits.map((hit, index) => `【依据${index + 1}·${sourceLabel(hit)}】${String(hit.text || '').slice(0, 900)}`).join('\n');
}

export async function organizeTeacherKnowledge({ user, courseId, chapter = '', instruction = '' }) {
  const course = await teacherCourse(user, courseId);
  const meta = await metaForTenant(user.tenantId);
  const chapters = Array.isArray(meta.courseChapters) ? meta.courseChapters : [];
  const scope = cleanText(chapter, 120);
  const prompt = cleanText(instruction, 800) || `系统整理${scope || course.name}的核心概念、逻辑关系、课堂重点与易错点`;
  const hits = await knowledgeSearch(user, `${course.name} ${scope} ${prompt}`, 8);
  const notes = await all(`SELECT title, folder FROM knowledge_notes
    WHERE tenant_id = ? AND course_id = ? ORDER BY updated_at DESC LIMIT 20`, user.tenantId, course.id);
  const materials = await all(`SELECT title, chapter, angle, content FROM materials
    WHERE tenant_id = ? AND course_id = ? ${scope ? 'AND chapter = ?' : ''} ORDER BY updated_at DESC LIMIT 8`,
  ...(scope ? [user.tenantId, course.id, scope] : [user.tenantId, course.id]));
  if (!hits.length && !notes.length) {
    throw new HttpError(422, '课程知识库未检索到可用于整理的资料，请调整章节或先补充知识库', 'KNOWLEDGE_CONTEXT_EMPTY');
  }
  const result = await aiComplete({
    user,
    purpose: 'teacher-knowledge-organize',
    maxTokens: 4200,
    effort: 'medium',
    systemPrompt: '你是高校思政课知识库整理助手。请根据给定的课程资料、已有笔记标题和素材，整理成一份可直接入库的中文知识点笔记。只输出 JSON：{"title":"标题","folder":"文件夹","tags":["标签"],"content_md":"Markdown 正文"}。content_md 要求：层级清晰，先给核心概念，再写逻辑关系、课堂重点与易错点、讨论问题；使用 [[概念]] 表示知识关联；只使用给定资料中的事实与表述，不得编造教材原文、页码、政策数字或引文；资料不足处明确写“需教师核对”。',
    messages: [{
      role: 'user',
      content: [
        `课程：${course.name}${course.term ? `（${course.term}）` : ''}`,
        `整理范围：${scope || '整门课程'}`,
        `整理要求：${prompt}`,
        `已有笔记：${notes.map((note) => `${note.title}（${note.folder}）`).join('；') || '无'}`,
        `可用素材：${materials.map((item) => `${item.title}｜${item.angle || ''}`).join('；') || '无'}`,
        `课程资料依据：\n${knowledgeContext(hits) || '未检索到原文片段，仅可参考已有笔记标题，不得补写具体原文。'}`,
      ].join('\n'),
    }],
  });
  const parsed = parseJsonObject(result.content);
  const title = cleanText(parsed.title, 100) || `知识点整理 · ${scope || course.name}`;
  let content = String(parsed.content_md || parsed.content || '').trim();
  if (content.length < 20) throw new HttpError(502, 'AI 未返回可保存的知识正文', 'AI_INVALID_RESULT');
  const sources = [...new Set(hits.map(sourceLabel))];
  if (sources.length) content += `\n\n## 资料依据\n${sources.map((item) => `- ${item}`).join('\n')}`;
  const folder = cleanText(parsed.folder, 60) || (chapters.includes(scope) ? scope : 'AI整理');
  return {
    provider: result.provider,
    model: result.model,
    draft: {
      title,
      folder,
      tags: cleanList(parsed.tags, 8, 24),
      content_md: content.slice(0, 20000),
    },
    sources,
    sourceRefs: hits.map((hit) => ({ sourceType: 'passage', sourceId: hit.id, label: sourceLabel(hit) })),
    existingNotes: notes.map((note) => note.title),
  };
}

export async function searchTeacherMaterials({ user, courseId, chapter = '', query = '', limit = 5 }) {
  const course = await teacherCourse(user, courseId);
  const meta = await metaForTenant(user.tenantId);
  const chapters = Array.isArray(meta.courseChapters) ? meta.courseChapters : [];
  const scope = cleanText(chapter, 120);
  const keyword = cleanText(query, 160);
  const count = Math.min(Math.max(Number(limit) || 5, 1), 5);
  const rows = await news(user, 100, '', { includeContent: true });
  const existing = await all('SELECT title, url FROM materials WHERE tenant_id = ? AND course_id = ?', user.tenantId, course.id);
  const existingKeys = new Set(existing.flatMap((item) => [String(item.title || ''), String(item.url || '')]).filter(Boolean));
  const terms = [...new Set(`${keyword} ${scope} ${course.name}`.split(/[\s，。！？、；：,.;:!?]+/).map((item) => item.trim()).filter((item) => item.length >= 2))];
  const ranked = rows.map((item) => {
    const text = `${item.title || ''} ${item.summary || ''} ${item.content || ''} ${item.chapter || ''}`;
    const score = terms.reduce((sum, term) => sum + (text.includes(term) ? term.length : 0), 0);
    return { item, score };
  }).sort((a, b) => b.score - a.score || String(b.item.publishedAt).localeCompare(String(a.item.publishedAt)));
  const selected = (keyword ? ranked.filter((entry) => entry.score > 0) : ranked)
    .map((entry) => entry.item)
    .filter((item) => !existingKeys.has(String(item.title || '')) && !existingKeys.has(String(item.url || '')))
    .slice(0, 12);
  if (!selected.length) {
    return { items: [], searched: rows.length, message: keyword ? '近期官方要闻中没有找到与关键词匹配且尚未入库的素材' : '近期官方要闻中没有尚未入库的素材' };
  }
  const newsById = new Map(selected.map((item) => [String(item.id), item]));
  const result = await aiComplete({
    user,
    purpose: 'teacher-material-search',
    maxTokens: 3000,
    effort: 'medium',
    systemPrompt: `你是高校思政课备课素材助手。下面是平台近期采集的官方新闻，含真实标题、摘要和链接。请为教师挑选最多 ${count} 条适合课堂使用的素材，并写出课堂讨论角度与素材要点。只输出 JSON：{"items":[{"newsId":"必须是给定 ID","chapter":"标准章节","angle":"课堂讨论角度","content":"2-4句素材要点"}]}。不得编造新闻标题、链接、日期或事实；只能使用给定 newsId；章节必须从给定列表选择；不确定的细节提醒教师打开原文核对。`,
    messages: [{
      role: 'user',
      content: JSON.stringify({
        course: { id: course.id, name: course.name, term: course.term },
        targetChapter: scope,
        query: keyword,
        chapters,
        news: selected.map((item) => ({
          newsId: item.id, title: item.title, summary: item.summary, source: item.sourceName,
          body: item.content ? item.content.replace(/\s+/g, ' ').slice(0, 900) : '',
          publishedAt: item.publishedAt, url: item.url, chapter: item.chapter,
        })),
      }),
    }],
  });
  const parsed = parseJsonObject(result.content);
  const items = [];
  for (const raw of Array.isArray(parsed.items) ? parsed.items : []) {
    const article = newsById.get(String(raw.newsId || ''));
    if (!article) continue;
    const angle = cleanText(raw.angle, 240);
    const content = cleanText(raw.content, 900);
    if (!angle || !content) continue;
    const rawChapter = cleanText(raw.chapter, 120);
    const itemChapter = chapters.includes(rawChapter) ? rawChapter : (chapters.includes(scope) ? scope : (article.chapter || '时政素材'));
    items.push({
      newsId: article.id,
      title: article.title,
      chapter: itemChapter,
      angle,
      content,
      url: article.url,
      source: article.sourceName || article.source || '',
      publishedAt: article.publishedAt,
    });
    if (items.length >= count) break;
  }
  if (!items.length) throw new HttpError(502, 'AI 未返回可用的素材草稿，请调整关键词后重试', 'AI_INVALID_RESULT');
  return { provider: result.provider, model: result.model, searched: rows.length, candidates: selected.length, items };
}

export async function analyzeTeacherLearning({ user, courseId, instruction = '' }) {
  const course = await teacherCourse(user, courseId);
  const classes = await all(`SELECT c.id, c.name, COUNT(cm.user_id)::int AS students
    FROM classes c LEFT JOIN class_members cm ON cm.class_id = c.id
    WHERE c.tenant_id = ? AND c.course_id = ? GROUP BY c.id, c.name ORDER BY c.name`, user.tenantId, course.id);
  const attendance = await all(`SELECT a.expected, a.present, a.class_id, c.name AS class_name, a.date
    FROM attendance a LEFT JOIN classes c ON c.id = a.class_id
    WHERE a.tenant_id = ? AND a.course_id = ? ORDER BY a.date DESC`, user.tenantId, course.id);
  const questionRows = await all(`SELECT category, status, COUNT(*)::int AS count FROM questions
    WHERE tenant_id = ? AND course_id = ? GROUP BY category, status`, user.tenantId, course.id);
  const eventRows = await all(`SELECT type, COUNT(*)::int AS count FROM learning_events
    WHERE tenant_id = ? AND course_id = ? GROUP BY type`, user.tenantId, course.id);
  const expected = attendance.reduce((sum, row) => sum + Number(row.expected || 0), 0);
  const present = attendance.reduce((sum, row) => sum + Number(row.present || 0), 0);
  const categories = new Map();
  for (const row of questionRows) categories.set(row.category, (categories.get(row.category) || 0) + Number(row.count || 0));
  const context = {
    course: { id: course.id, name: course.name, term: course.term },
    classes: classes.map((item) => ({ id: item.id, name: item.name, students: Number(item.students) || 0 })),
    studentCount: classes.reduce((sum, item) => sum + (Number(item.students) || 0), 0),
    attendance: { records: attendance.length, expected, present, rate: expected ? Math.round(present / expected * 1000) / 10 : 0 },
    questions: { total: [...categories.values()].reduce((sum, count) => sum + count, 0), categories: [...categories].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 10) },
    learningEvents: eventRows.map((row) => ({ type: row.type, count: Number(row.count) || 0 })),
    generatedAt: new Date().toISOString(),
  };
  const result = await aiComplete({
    user,
    purpose: 'teacher-learning-analysis',
    maxTokens: 3000,
    effort: 'medium',
    systemPrompt: '你是高校思政课学情分析助手。只根据给定的真实统计数据，分析课程学习情况，不编造学生姓名、人数、分数或不存在的数据。只输出 JSON：{"overview":"总体判断","strengths":["优势"],"risks":["风险"],"actions":[{"priority":"高|中|低","title":"行动标题","detail":"具体做法"}]}。语言面向任课教师，建议要可执行，并明确数据不足时先补什么数据。',
    messages: [{ role: 'user', content: `${cleanText(instruction, 500) ? `教师关注点：${cleanText(instruction, 500)}\n` : ''}真实学情数据：\n${JSON.stringify(context)}` }],
  });
  const parsed = parseJsonObject(result.content);
  const overview = cleanText(parsed.overview, 1200) || '当前数据不足，建议先完成教学数据采集。';
  const strengths = cleanList(parsed.strengths, 6, 260);
  const risks = cleanList(parsed.risks, 6, 260);
  const actions = (Array.isArray(parsed.actions) ? parsed.actions : []).slice(0, 6).map((item) => ({
    priority: ['高', '中', '低'].includes(cleanText(item.priority, 4)) ? cleanText(item.priority, 4) : '中',
    title: cleanText(item.title, 100),
    detail: cleanText(item.detail, 500),
  })).filter((item) => item.title);
  const title = `学情分析 · ${course.name} · ${new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}`;
  const lines = [
    `# ${title}`,
    `数据时间：${shanghaiTime(context.generatedAt, { year: 'numeric', month: '2-digit', day: '2-digit' })}（Asia/Shanghai）`,
    '## 数据概览',
    `- 教学班：${classes.length} 个`,
    `- 学生：${context.studentCount} 人`,
    `- 考勤记录：${context.attendance.records} 次，平均到课率 ${context.attendance.rate}%（${present}/${expected}）`,
    `- 学生提问：${context.questions.total} 条`,
    `- 学习事件：${context.learningEvents.map((item) => `${item.type} ${item.count}`).join('；') || '暂无'}`,
    '', '## 总体判断', overview,
  ];
  if (strengths.length) lines.push('', '## 优势', ...strengths.map((item) => `- ${item}`));
  if (risks.length) lines.push('', '## 风险与关注点', ...risks.map((item) => `- ${item}`));
  if (actions.length) lines.push('', '## 建议行动', ...actions.map((item) => `- **${item.priority}优先｜${item.title}**：${item.detail}`));
  return {
    provider: result.provider, model: result.model, context, analysis: { overview, strengths, risks, actions },
    draft: { title, folder: '学情分析', tags: ['学情分析', course.name], content_md: lines.join('\n') },
  };
}

export async function generateTeacherQuestions({ user, courseId, chapter = '', qtype = '', count = 3, instruction = '' }) {
  const course = await teacherCourse(user, courseId);
  const meta = await metaForTenant(user.tenantId);
  const types = Array.isArray(meta.paperTypes) ? meta.paperTypes : [];
  const type = types.find((item) => item.name === qtype) || types.find((item) => item.key === qtype) || types[0];
  if (!type) throw new HttpError(422, '当前平台未配置题型', 'QUESTION_TYPE_REQUIRED');
  const chapters = Array.isArray(meta.courseChapters) ? meta.courseChapters : [];
  const scope = cleanText(chapter, 120);
  const total = Math.min(Math.max(Number(count) || 3, 1), 8);
  const hits = await knowledgeSearch(user, `${course.name} ${scope} ${instruction || type.name}`, 6);
  if (!hits.length) throw new HttpError(422, '课程知识库未检索到命题依据，请调整章节', 'KNOWLEDGE_CONTEXT_EMPTY');
  const hasOptions = type.field === 'options';
  const result = await aiComplete({
    user,
    purpose: 'teacher-question-generate',
    maxTokens: 4000,
    effort: 'medium',
    systemPrompt: `你是高校思政课题库命题助手。请依据给定课程资料，生成 ${total} 道“${type.name}”题目。只输出 JSON：{"items":[{"stem":"题干","options":["A. ...","B. ..."],"answer":"答案","knowledge":"知识点"}]}。${hasOptions ? '必须提供至少两个可选项，答案使用 A/B/C/ABC 等字母。' : 'options 为空数组，answer 给出完整参考答案。'} 题干准确、符合课程表述，不得编造教材原文、政策数字或数据；知识点写核心概念。`,
    messages: [{
      role: 'user',
      content: [
        `课程：${course.name}${course.term ? `（${course.term}）` : ''}`,
        `章节：${scope || '课程综合'}`,
        `命题要求：${cleanText(instruction, 800) || '覆盖核心概念与理解应用，难度适中'}`,
        `课程资料依据：\n${knowledgeContext(hits)}`,
      ].join('\n'),
    }],
  });
  const parsed = parseJsonObject(result.content);
  const items = [];
  for (const raw of Array.isArray(parsed.items) ? parsed.items : []) {
    const stem = cleanText(raw.stem, 1200);
    const answer = cleanText(raw.answer, 1200);
    const options = hasOptions
      ? (Array.isArray(raw.options) ? raw.options.map((item) => cleanText(item, 300)).filter(Boolean) : String(raw.options || '').split(/\r?\n/).map((item) => cleanText(item, 300)).filter(Boolean))
      : [];
    if (!stem || !answer || (hasOptions && options.length < 2)) continue;
    items.push({
      qtype: type.name,
      stem,
      options: options.join('\n'),
      answer,
      knowledge: cleanText(raw.knowledge, 160) || scope || type.name,
    });
    if (items.length >= total) break;
  }
  if (!items.length) throw new HttpError(502, 'AI 未返回可入库的题目，请调整要求后重试', 'AI_INVALID_RESULT');
  return {
    provider: result.provider, model: result.model, qtype: { key: type.key, name: type.name, field: type.field || '' },
    chapter: chapters.includes(scope) ? scope : scope, sources: [...new Set(hits.map(sourceLabel))], items,
  };
}

export async function buildTeacherSchedule({ user, courseId, days = 14, instruction = '', chapter = '' }) {
  const course = await teacherCourse(user, courseId);
  const meta = await metaForTenant(user.tenantId);
  const chapters = Array.isArray(meta.courseChapters) ? meta.courseChapters : [];
  const scopeChapter = chapters.includes(cleanText(chapter, 120)) ? cleanText(chapter, 120) : '';
  const scopeDays = Math.min(Math.max(Number(days) || 14, 3), 30);
  const now = Date.now();
  const end = now + scopeDays * 86400000;
  const sessions = (await all(`SELECT s.*, c.name AS class_name FROM course_sessions s
    LEFT JOIN classes c ON c.id = s.class_id
    WHERE s.tenant_id = ? AND s.course_id = ? ORDER BY s.starts_at`, user.tenantId, course.id))
    .filter((row) => {
      const start = Date.parse(row.starts_at);
      return Number.isFinite(start) && start >= now - 12 * 3600000 && start <= end;
    });
  if (!sessions.length) throw new HttpError(422, `当前课程未来 ${scopeDays} 天没有已排课次`, 'COURSE_SESSION_EMPTY');
  const exams = (await all('SELECT * FROM exams WHERE tenant_id = ? AND course_id = ? ORDER BY exam_at', user.tenantId, course.id))
    .filter((row) => {
      const time = Date.parse(row.exam_at);
      return Number.isFinite(time) && time >= now - 12 * 3600000 && time <= end;
    });
  const classes = await all('SELECT id, name FROM classes WHERE tenant_id = ? AND course_id = ?', user.tenantId, course.id);
  const groupRows = await all(`SELECT tgc.group_id, c.name FROM teaching_group_classes tgc
    JOIN classes c ON c.id = tgc.class_id WHERE c.tenant_id = ? AND c.course_id = ?`, user.tenantId, course.id);
  const groupNames = new Map();
  for (const row of groupRows) {
    if (!groupNames.has(row.group_id)) groupNames.set(row.group_id, []);
    groupNames.get(row.group_id).push(row.name);
  }
  const className = (classId) => classes.find((item) => item.id === classId)?.name || '';
  const sessionClassName = (row) => row.class_name || (groupNames.get(row.group_id) || []).join('、') || '课程';
  const sessionRows = sessions.map((row) => ({
    sessionId: row.id,
    date: shanghaiTime(row.starts_at, { year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }),
    time: `${shanghaiClock(row.starts_at)}–${shanghaiClock(row.ends_at)}`,
    className: sessionClassName(row),
    location: row.location || '',
  }));
  const examRows = exams.map((row) => ({
    label: row.label,
    date: shanghaiTime(row.exam_at, { year: 'numeric', month: '2-digit', day: '2-digit' }),
    className: className(row.class_id) || (groupNames.get(row.group_id) || []).join('、') || '',
  }));
  const result = await aiComplete({
    user,
    purpose: 'teacher-schedule-content',
    maxTokens: 7000,
    effort: 'medium',
    systemPrompt: '你是高校思政课教学计划助手。请根据给定的真实课次、考试安排和标准章节，为每次课生成可执行的教学准备与课堂安排。只输出 JSON：{"title":"计划标题","summary":"总体说明","items":[{"sessionId":"必须是给定 ID","topic":"章节名","preparation":["课前准备"],"inClass":["课堂活动"],"afterClass":["课后任务"],"risk":"需要提醒的风险"}]}。必须覆盖每一个给定 sessionId；topic 必须严格从 standardChapters 中原文选择一个章节名，不得自造模块名、项目名或教材名称；每个课次的 preparation、inClass、afterClass 各 1-2 条，每条不超过 60 个汉字；不得编造日期、班级、地点、考试或章节不存在的信息；只输出一个完整 JSON 对象，不要输出 Markdown、解释或省略号。',
    messages: [{
      role: 'user',
      content: [
        `课程：${course.name}${course.term ? `（${course.term}）` : ''}`,
        `课程开始日期：${course.start_date || '未设置'}`,
        `规划范围：未来 ${scopeDays} 天`,
        `指定章节：${scopeChapter || '未指定，请从标准章节中按教学进度选择'}`,
        `教师要求：${cleanText(instruction, 800) || '按正常教学进度准备'}`,
        `标准章节（topic 只能原样取自这里）：\n${JSON.stringify(chapters)}`,
        `真实课次：\n${JSON.stringify(sessionRows)}`,
        `考试安排：\n${examRows.length ? JSON.stringify(examRows) : '无'}`,
      ].join('\n'),
    }],
  });
  const parsed = parseJsonObject(result.content);
  const byId = new Map((Array.isArray(parsed.items) ? parsed.items : []).map((item) => [String(item.sessionId || ''), item]));
  const items = sessions.map((session) => {
    const raw = byId.get(String(session.id)) || {};
    const rawTopic = cleanText(raw.topic, 160);
    const matchedChapter = scopeChapter || chapters.find((chapter) => rawTopic === chapter || rawTopic.includes(chapter));
    const fallback = !matchedChapter;
    return {
      sessionId: session.id,
      date: shanghaiTime(session.starts_at, { year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }),
      time: `${shanghaiClock(session.starts_at)}–${shanghaiClock(session.ends_at)}`,
      className: sessionClassName(session),
      location: session.location || '',
      topic: matchedChapter || '需教师核对教学章节',
      preparation: cleanList(raw.preparation, 5, 240).length ? cleanList(raw.preparation, 5, 240) : (fallback ? ['核对课件、教材与课堂素材'] : []),
      inClass: cleanList(raw.inClass, 5, 240).length ? cleanList(raw.inClass, 5, 240) : (fallback ? ['按课程计划组织教学'] : []),
      afterClass: cleanList(raw.afterClass, 5, 240).length ? cleanList(raw.afterClass, 5, 240) : (fallback ? ['布置课后阅读与练习'] : []),
      risk: cleanText(raw.risk, 240) || (fallback ? '需教师核对章节进度' : ''),
    };
  });
  const title = cleanText(parsed.title, 100) || `教学安排 · ${course.name} · 未来${scopeDays}天`;
  const lines = [
    `# ${title}`,
    `课程：${course.name}${course.term ? `（${course.term}）` : ''}`,
    `规划范围：未来 ${scopeDays} 天（${shanghaiTime(new Date(now), { year: 'numeric', month: '2-digit', day: '2-digit' })} 起）`,
    cleanText(parsed.summary, 1200) ? `\n${cleanText(parsed.summary, 1200)}` : '',
    '## 课次安排',
    ...items.map((item) => [
      `### ${item.date} ${item.time} · ${item.className}${item.location ? ` · ${item.location}` : ''}`,
      `**章节：** ${item.topic}`,
      item.preparation.length ? `- 课前准备：${item.preparation.join('；')}` : '',
      item.inClass.length ? `- 课堂活动：${item.inClass.join('；')}` : '',
      item.afterClass.length ? `- 课后任务：${item.afterClass.join('；')}` : '',
      item.risk ? `- 风险提醒：${item.risk}` : '',
    ].filter(Boolean).join('\n')),
  ];
  if (examRows.length) lines.push('', '## 考试节点', ...examRows.map((item) => `- ${item.date} ${item.label}${item.className ? `（${item.className}）` : ''}`));
  return {
    provider: result.provider, model: result.model, title, sessions: sessionRows, exams: examRows, items,
    draft: { title, folder: '教学安排', tags: ['教学安排', course.name], content_md: lines.join('\n') },
  };
}
