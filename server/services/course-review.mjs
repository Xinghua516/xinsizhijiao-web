import { HttpError } from '../auth.mjs';
import { all, get, newId, now, run } from '../db.mjs';
import { assertCourseAccess, assertRole } from './authorization.mjs';
import { aiComplete } from './ai.mjs';
import { metaForTenant } from './platform.mjs';
import { notify } from './notifications.mjs';

const inFlight = new Map();

function mapPlan(row) {
  let classIds = [];
  try { classIds = JSON.parse(row.class_ids_json || '[]'); } catch { classIds = []; }
  return {
    id: row.id,
    courseId: row.course_id,
    groupId: row.group_id || '',
    classIds,
    classNames: row.class_names,
    title: row.title,
    content: row.content,
    endedAt: row.ended_at,
    recipientCount: Number(row.recipient_count) || 0,
    createdAt: row.created_at,
  };
}

async function courseScopes(user, courseId) {
  const classes = await all(`SELECT id, name, code FROM classes
    WHERE tenant_id = ? AND course_id = ? ORDER BY code, id`, user.tenantId, courseId);
  const groupLinks = await all(`SELECT tg.id AS group_id, tg.name AS group_name, tgc.class_id
    FROM teaching_groups tg JOIN teaching_group_classes tgc
      ON tgc.tenant_id = tg.tenant_id AND tgc.group_id = tg.id
    WHERE tg.tenant_id = ? AND tg.course_id = ?`, user.tenantId, courseId);
  const sessions = await all(`SELECT id, group_id, class_id, starts_at, ends_at, location
    FROM course_sessions WHERE tenant_id = ? AND course_id = ? ORDER BY starts_at`, user.tenantId, courseId);
  const linkByClass = new Map(groupLinks.map((row) => [row.class_id, row]));
  const scopes = new Map();
  for (const cls of classes) {
    const link = linkByClass.get(cls.id);
    const key = link ? `group:${link.group_id}` : `class:${cls.id}`;
    if (!scopes.has(key)) {
      scopes.set(key, {
        key, groupId: link?.group_id || '', classes: [],
        classIds: [], classNames: '',
      });
    }
    scopes.get(key).classes.push(cls);
  }
  for (const scope of scopes.values()) {
    scope.classIds = scope.classes.map((item) => item.id);
    scope.classNames = scope.classes.map((item) => item.name).filter(Boolean).join('、');
    scope.sessions = scope.groupId
      ? sessions.filter((session) => String(session.group_id) === String(scope.groupId))
      : sessions.filter((session) => !session.group_id && String(session.class_id) === String(scope.classIds[0]));
    const endTimes = scope.sessions.map((session) => Date.parse(session.ends_at)).filter(Number.isFinite);
    scope.lastEnd = endTimes.length ? Math.max(...endTimes) : 0;
    scope.completed = Boolean(endTimes.length) && scope.lastEnd <= Date.now();
    scope.endedAt = scope.completed ? new Date(scope.lastEnd).toISOString() : '';
  }
  return { classes, scopes: [...scopes.values()] };
}

async function notifyScopeStudents(user, course, scope, planId, content) {
  if (!scope.classIds.length) return 0;
  const placeholders = scope.classIds.map(() => '?').join(',');
  const recipients = await all(`SELECT DISTINCT u.id AS user_id
    FROM class_members cm
    JOIN classes c ON c.id = cm.class_id AND c.tenant_id = cm.tenant_id
    JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = ? AND c.course_id = ? AND cm.class_id IN (${placeholders})
      AND u.account_type = 'student' AND u.status = 'active'`,
  user.tenantId, course.id, ...scope.classIds);
  for (const row of recipients) {
    await notify({
      tenantId: user.tenantId,
      userId: row.user_id,
      title: `《${course.name}》复习计划已发布`,
      detail: `${scope.classNames} 已结课（${scope.endedAt.slice(0, 10)}）。\n${content.slice(0, 3500)}`,
      eventType: 'review_plan',
      courseId: course.id,
      entityType: 'course_review_plan',
      entityId: planId,
      href: `#/s-review?course=${encodeURIComponent(course.id)}`,
      dedupeKey: `course-review-plan:${planId}`,
    });
  }
  return recipients.length;
}

async function generatePlan(user, course, scope, chapters, exam) {
  const chapterTitles = chapters.map((chapter) => typeof chapter === 'string' ? chapter : chapter?.title).filter(Boolean);
  const examText = exam ? [exam.label, exam.exam_at].filter(Boolean).join(' ') : '未提供';
  const todayText = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const result = await aiComplete({
    user,
    purpose: 'course-review-plan',
    maxTokens: 3000,
    effort: 'low',
    systemPrompt: '你是高校思政课复习助教。教学组已经结课，请生成一份 400—600 字的精简期末复习计划：按模块合并相关章节，列出 5—6 条复习任务，每条写清“复习重点｜练习或产出”；再给 3—4 条考前时间安排，最后给 2—3 条 AI 助学使用建议。今天日期已给出。若考试日期已提供：按今天到考试日的剩余时间倒排，禁止写早于今天的日期；若剩余时间紧张，只安排可执行的短期任务。若考试日期未提供：使用 D-14、D-7 等相对日期。只使用给定信息，不重复课程名和班级名，不输出英文字段名，不编造数据，不使用 HTML，每行一条中文。',
    messages: [{
      role: 'user',
      content: [
        `今天日期：${todayText}`,
        `课程：${course.name}${course.code ? `（${course.code}）` : ''}，${course.term || ''}`,
        `教学组：${scope.classNames}`,
        `结课日期：${scope.endedAt.slice(0, 10)}`,
        `本教学组已授课次：${scope.sessions.length} 次`,
        `考试：${examText}`,
        `章节：${chapterTitles.join('；')}`,
      ].join('\n'),
    }],
  });
  const content = String(result.content || '').trim();
  if (!content) throw new HttpError(502, '复习计划生成结果为空，请稍后重试', 'REVIEW_PLAN_EMPTY');
  return content;
}

async function ensureCourseReviewPlansOnce(user, courseId) {
  assertRole(user, ['teacher', 'admin']);
  await assertCourseAccess(user, courseId);
  const course = await get('SELECT * FROM courses WHERE id = ? AND tenant_id = ?', courseId, user.tenantId);
  if (!course) throw new HttpError(404, '课程不存在', 'COURSE_NOT_FOUND');
  const { scopes } = await courseScopes(user, courseId);
  const completed = scopes.filter((scope) => scope.completed);
  if (!completed.length) {
    const items = await all(`SELECT * FROM course_review_plans WHERE tenant_id = ? AND course_id = ? ORDER BY ended_at DESC`, user.tenantId, courseId);
    return { items: items.map(mapPlan), errors: [], generated: 0 };
  }
  const meta = await metaForTenant(user.tenantId);
  const chapters = Array.isArray(meta.courseChapters) ? meta.courseChapters : [];
  const existing = new Set((await all('SELECT scope_key FROM course_review_plans WHERE tenant_id = ? AND course_id = ?',
    user.tenantId, courseId)).map((row) => row.scope_key));
  const errors = [];
  let generated = 0;
  for (const scope of completed) {
    if (existing.has(scope.key)) continue;
    try {
      const placeholders = scope.classIds.map(() => '?').join(',');
      const exam = scope.classIds.length
        ? await get(`SELECT exam_at, label FROM exams WHERE tenant_id = ? AND course_id = ?
            AND class_id IN (${placeholders}) AND exam_at <> '' ORDER BY exam_at DESC LIMIT 1`,
          user.tenantId, courseId, ...scope.classIds)
        : null;
      const content = await generatePlan(user, course, scope, chapters, exam);
      const planId = newId();
      const inserted = await get(`INSERT INTO course_review_plans(
          id, tenant_id, course_id, scope_key, group_id, class_ids_json, class_names, title, content, ended_at, recipient_count, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT (tenant_id, course_id, scope_key) DO NOTHING RETURNING *`,
      planId, user.tenantId, course.id, scope.key, scope.groupId || null, JSON.stringify(scope.classIds), scope.classNames,
      `《${course.name}》复习计划 · ${scope.classNames}`, content, scope.endedAt, user.id);
      if (!inserted) continue;
      const recipientCount = await notifyScopeStudents(user, course, scope, planId, content);
      await run('UPDATE course_review_plans SET recipient_count = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
        recipientCount, now(), planId, user.tenantId);
      generated += 1;
    } catch (error) {
      errors.push({ className: scope.classNames, message: error.message || '复习计划生成失败' });
    }
  }
  const items = await all(`SELECT * FROM course_review_plans WHERE tenant_id = ? AND course_id = ? ORDER BY ended_at DESC`, user.tenantId, courseId);
  return { items: items.map(mapPlan), errors, generated };
}

export async function listCourseReviewPlans(user, courseId) {
  assertRole(user, ['student', 'teacher', 'admin']);
  await assertCourseAccess(user, courseId);
  const rows = await all(`SELECT * FROM course_review_plans WHERE tenant_id = ? AND course_id = ? ORDER BY ended_at DESC`,
    user.tenantId, courseId);
  if (user.accountType !== 'student') return { items: rows.map(mapPlan) };
  const classRows = await all(`SELECT c.id, c.name
    FROM class_members cm JOIN classes c ON c.id = cm.class_id AND c.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = ? AND cm.user_id = ? AND c.course_id = ? ORDER BY c.code, c.id`,
  user.tenantId, user.id, courseId);
  const classIds = new Set(classRows.map((row) => String(row.id)));
  const { scopes } = await courseScopes(user, courseId);
  const scopeByClass = new Map();
  for (const scope of scopes) {
    for (const id of scope.classIds) scopeByClass.set(String(id), scope);
  }
  const myClasses = classRows.map((row) => ({
    id: row.id,
    name: row.name,
    completed: Boolean(scopeByClass.get(String(row.id))?.completed),
  }));
  return {
    items: rows.map(mapPlan).filter((plan) => plan.classIds.some((id) => classIds.has(String(id)))),
    myClasses,
  };
}

export async function ensureCourseReviewPlans(user, courseId) {
  const key = `${user.tenantId}:${courseId}`;
  if (inFlight.has(key)) return inFlight.get(key);
  const promise = ensureCourseReviewPlansOnce(user, courseId).finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

export function startCourseReviewPlanScheduler({ intervalMs = 6 * 60 * 60 * 1000, initialDelayMs = 30000 } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const owners = await all(`SELECT c.id AS course_id, u.id AS user_id, u.tenant_id, u.account_type, u.status
        FROM courses c JOIN users u ON u.id = c.owner_id AND u.tenant_id = c.tenant_id
        WHERE c.status = 'active' AND u.account_type IN ('teacher','admin') AND u.status = 'active'`);
      for (const owner of owners) {
        try {
          await ensureCourseReviewPlans({
            id: owner.user_id,
            tenantId: owner.tenant_id,
            accountType: owner.account_type,
          }, owner.course_id);
        } catch (error) {
          console.error(`复习计划检查失败（${owner.course_id}）：`, error.message);
        }
      }
    } finally {
      running = false;
    }
  };
  const initial = setTimeout(() => { tick().catch((error) => console.error('复习计划定时检查失败：', error.message)); }, initialDelayMs);
  const timer = setInterval(() => { tick().catch((error) => console.error('复习计划定时检查失败：', error.message)); }, intervalMs);
  initial.unref?.();
  timer.unref?.();
  return () => { clearTimeout(initial); clearInterval(timer); };
}
