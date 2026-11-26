import { all, get, newId, now, run, transaction } from '../db.mjs';
import { preclassSummary, preclassTeacherTeam } from './preclass.mjs';
import { nextReminderDate } from './crud.mjs';
import { expireDueAttendanceCheckins } from './attendance-checkins.mjs';
import { notify } from './notifications.mjs';

async function reminderNotificationsEnabled(userId, tenantId) {
  const user = await get('SELECT notification_preferences_json FROM users WHERE id = ? AND tenant_id = ? AND status = ?',
    userId, tenantId, 'active');
  if (!user) return false;
  let preferences = {};
  try { preferences = JSON.parse(user.notification_preferences_json || '{}'); } catch { preferences = {}; }
  return preferences.enabled !== false && preferences.courseReminders !== false;
}

export async function runDueNotifications() {
  await expireDueAttendanceCheckins();
  const jobs = await transaction(async () => {
    await run(`UPDATE notification_jobs SET status = 'failed', locked_until = NULL, locked_by = NULL,
      last_error = '达到最大投递尝试次数' WHERE attempts >= 8 AND (
        (status = 'pending' AND run_at <= now()) OR (status = 'processing' AND locked_until <= now()))`);
    const due = await all(`SELECT * FROM notification_jobs
      WHERE attempts < 8 AND ((status = 'pending' AND run_at <= now())
        OR (status = 'processing' AND locked_until <= now()))
      ORDER BY run_at, id FOR UPDATE SKIP LOCKED LIMIT 10`);
    const claimed = [];
    for (const job of due) {
      const lease = newId();
      await run(`UPDATE notification_jobs SET status = 'processing', attempts = attempts + 1,
        locked_until = now() + interval '10 minutes', locked_by = ? WHERE tenant_id = ? AND id = ?`, lease, job.tenant_id, job.id);
      claimed.push({ ...job, locked_by: lease, attempts: Number(job.attempts || 0) + 1 });
    }
    return claimed;
  });

  for (const job of jobs) {
    try {
      await transaction(async () => {
        const lease = await get(`SELECT id FROM notification_jobs
          WHERE tenant_id = ? AND id = ? AND status = 'processing' AND locked_by = ? FOR UPDATE`, job.tenant_id, job.id, job.locked_by);
        if (!lease) return;
        const reminder = await get('SELECT * FROM reminders WHERE id = ? AND tenant_id = ?', job.reminder_id, job.tenant_id);
        if (!reminder || !reminder.enabled) {
          await run(`UPDATE notification_jobs SET status = 'cancelled', locked_until = NULL, locked_by = NULL
            WHERE tenant_id = ? AND id = ? AND locked_by = ?`, job.tenant_id, job.id, job.locked_by);
          return;
        }
        let candidateIds = [];
        if (reminder.recipient_mode === 'custom') {
          try {
            const ids = JSON.parse(reminder.recipient_ids_json || '[]');
            if (Array.isArray(ids)) candidateIds = ids.filter((id) => typeof id === 'string');
          } catch { candidateIds = []; }
        } else {
          candidateIds = (await all(`SELECT DISTINCT cm.user_id FROM course_members cm
            WHERE cm.tenant_id = ? AND cm.course_id = ? AND cm.role = 'student'`, reminder.tenant_id, reminder.course_id)).map((row) => row.user_id);
        }
        candidateIds = [...new Set(candidateIds)];
        const recipients = candidateIds.length
          ? await all(`SELECT id AS user_id FROM users WHERE tenant_id = ? AND status = 'active' AND id = ANY(?::text[]) ORDER BY id`, reminder.tenant_id, candidateIds)
          : [];
        const runKey = new Date(job.run_at).toISOString();
        for (const recipient of recipients) {
          if (!await reminderNotificationsEnabled(recipient.user_id, reminder.tenant_id)) continue;
          await notify({
            tenantId: reminder.tenant_id, userId: recipient.user_id,
            title: reminder.title, detail: reminder.detail, eventType: 'reminder.due',
            courseId: reminder.course_id, entityType: 'reminder', entityId: reminder.id,
            dedupeKey: `reminder:${reminder.id}:${runKey}:${recipient.user_id}`,
          });
        }
        if (!recipients.length && reminder.recipient_mode !== 'custom'
          && await reminderNotificationsEnabled(reminder.owner_id, reminder.tenant_id)) {
          await notify({
            tenantId: reminder.tenant_id, userId: reminder.owner_id,
            title: reminder.title, detail: reminder.detail, eventType: 'reminder.due',
            courseId: reminder.course_id, entityType: 'reminder', entityId: reminder.id,
            dedupeKey: `reminder:${reminder.id}:${runKey}:${reminder.owner_id}`,
          });
        }
        if (job.recurrence) {
          const next = nextReminderDate(reminder.schedule, job.recurrence, new Date(job.run_at));
          if (!next) {
            await run(`UPDATE notification_jobs SET status = 'failed', locked_until = NULL, locked_by = NULL,
              last_error = '重复提醒计划无效' WHERE tenant_id = ? AND id = ? AND locked_by = ?`, job.tenant_id, job.id, job.locked_by);
          } else {
            await run(`UPDATE notification_jobs SET run_at = ?, status = 'pending', attempts = 0,
              last_error = '', delivered_at = NULL, locked_until = NULL, locked_by = NULL
              WHERE tenant_id = ? AND id = ? AND locked_by = ?`, next, job.tenant_id, job.id, job.locked_by);
          }
        } else {
          await run(`UPDATE notification_jobs SET status = 'delivered', delivered_at = now(), locked_until = NULL, locked_by = NULL
            WHERE tenant_id = ? AND id = ? AND locked_by = ?`, job.tenant_id, job.id, job.locked_by);
        }
      });
    } catch (error) {
      await run(`UPDATE notification_jobs SET status = CASE WHEN attempts >= 8 THEN 'failed' ELSE 'pending' END,
        last_error = ?, locked_until = NULL, locked_by = NULL,
        run_at = CASE WHEN attempts >= 8 THEN run_at ELSE now() + make_interval(mins => LEAST(60, GREATEST(1, attempts * 2))) END
        WHERE tenant_id = ? AND id = ? AND status = 'processing' AND locked_by = ?`,
      String(error.message || '投递失败').slice(0, 1000), job.tenant_id, job.id, job.locked_by);
    }
  }
  return jobs.length;
}

export async function runDuePreclassDigests() {
  const due = await transaction(async () => {
    const jobs = await all(`SELECT * FROM preclass_digest_jobs
      WHERE (status = 'pending' AND run_at <= now()) OR (status = 'processing' AND locked_until < now())
      ORDER BY run_at, id FOR UPDATE SKIP LOCKED LIMIT 20`);
    const claimed = [];
    for (const job of jobs) {
      const updated = await get(`UPDATE preclass_digest_jobs SET status = 'processing', attempts = attempts + 1,
        locked_until = now() + interval '2 minutes', updated_at = now() WHERE id = ? AND tenant_id = ? RETURNING *`,
      job.id, job.tenant_id);
      if (updated) claimed.push(updated);
    }
    return claimed;
  });
  for (const job of due) {
    try {
      await transaction(async () => {
        const lease = await get(`SELECT id FROM preclass_digest_jobs
          WHERE tenant_id = ? AND id = ? AND status = 'processing' AND attempts = ? FOR UPDATE`,
        job.tenant_id, job.id, job.attempts);
        if (!lease) return;
        const task = await get(`SELECT t.*, c.name AS course_name, s.starts_at FROM preclass_tasks t
          JOIN courses c ON c.id = t.course_id AND c.tenant_id = t.tenant_id
          JOIN course_sessions s ON s.id = t.course_session_id AND s.tenant_id = t.tenant_id
          WHERE t.id = ? AND t.tenant_id = ?`, job.task_id, job.tenant_id);
        if (!task || task.status !== 'open') {
          await run(`UPDATE preclass_digest_jobs SET status = 'cancelled', locked_until = NULL, updated_at = now()
            WHERE tenant_id = ? AND id = ? AND attempts = ?`, job.tenant_id, job.id, job.attempts);
          return;
        }
        const teachers = await preclassTeacherTeam(job.tenant_id, task.course_id);
        if (!teachers.length) {
          const error = new Error('课前任务没有可接收汇总的教师账号');
          error.code = 'PRECLASS_TEACHER_NOT_FOUND';
          throw error;
        }
        const summary = await preclassSummary({
          id: teachers[0].id, tenantId: teachers[0].tenant_id,
          accountType: teachers[0].account_type, roles: [teachers[0].account_type],
        }, task.course_id, task.course_session_id);
        const topQuestions = summary.questions.slice(0, 5).map((item) => `${item.content}（${item.responseCount}）`).join('；') || '暂无学生问题';
        const topHotspots = summary.hotspotResults.slice(0, 3).map((item) => `${item.label}（${item.votes} 票）`).join('、') || '暂无热点投票';
        const detail = `课次 ${task.course_session_id} 将于 ${new Date(task.starts_at).toISOString()} 开始。课前响应 ${summary.responseCount}/${summary.rosterCount}，缺交 ${summary.missingCount} 人。高频问题：${topQuestions}。热点排序：${topHotspots}。`;
        for (const teacher of teachers) {
          await notify({
            tenantId: job.tenant_id, userId: teacher.id,
            title: `课前任务汇总：${task.course_name}`, detail,
            eventType: 'preclass.digest.ready', courseId: task.course_id,
            entityType: 'preclass_task', entityId: task.id,
            href: `#/t-preview?course=${encodeURIComponent(task.course_id)}&session=${encodeURIComponent(task.course_session_id)}`,
            dedupeKey: `preclass-digest:${job.task_id}:${teacher.id}`,
          });
        }
        await run(`UPDATE preclass_digest_jobs SET status = 'delivered', locked_until = NULL, delivered_at = now(), last_error_code = '', updated_at = now()
          WHERE tenant_id = ? AND id = ? AND attempts = ?`, job.tenant_id, job.id, job.attempts);
      });
    } catch (error) {
      const failed = Number(job.attempts) >= 8;
      await run(`UPDATE preclass_digest_jobs SET status = ?, locked_until = NULL, last_error_code = ?,
        run_at = CASE WHEN ? THEN run_at ELSE now() + make_interval(mins => LEAST(60, GREATEST(1, attempts * 2))) END,
        updated_at = now() WHERE tenant_id = ? AND id = ? AND status = 'processing' AND attempts = ?`,
      failed ? 'failed' : 'pending', String(error.code || 'DIGEST_FAILED').slice(0, 80), failed,
      job.tenant_id, job.id, job.attempts);
    }
  }
  return due.length;
}