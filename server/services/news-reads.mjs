import { HttpError } from '../auth.mjs';
import { get, newId, now } from '../db.mjs';
import { assertRole, studentCourseIds } from './authorization.mjs';

const DAILY_NEWS_READ_WHERE = `type = 'review'
  AND payload_json::jsonb ->> 'kind' = 'daily_news_read'
  AND payload_json::jsonb ->> 'newsId' = ?`;

function readDto(row) {
  return {
    ...JSON.parse(row.payload_json),
    id: row.id,
    chapter: row.chapter,
    createdAt: row.created_at,
  };
}

export async function recordNewsRead(user, newsId, payload = {}) {
  assertRole(user, ['student']);

  const id = typeof newsId === 'string' ? newsId.trim() : '';
  if (!id || id.length > 180) throw new HttpError(422, '要闻 ID 无效', 'VALIDATION_ERROR');
  const courseId = typeof payload?.courseId === 'string' ? payload.courseId.trim() : '';
  if (!courseId || courseId.length > 180) throw new HttpError(422, '请选择已加入的课程', 'VALIDATION_ERROR');
  if (!(await studentCourseIds(user)).includes(courseId)) {
    throw new HttpError(403, '无权在未加入的课程记录阅读', 'FORBIDDEN');
  }

  const article = await get(`SELECT id, title, point, source, url, published_at, category, chapter
    FROM news_items
    WHERE id = ? AND tenant_id = ? AND origin = 'crawler'
      AND published_at::timestamptz >= now() - interval '72 hours'
      AND published_at::timestamptz <= now() + interval '3 hours'`, id, user.tenantId);
  if (!article) throw new HttpError(404, '要闻不存在、已过期或不是采集新闻', 'NEWS_NOT_FOUND');

  // Every payload field comes from the tenant-scoped, time-bounded database row.
  const record = {
    kind: 'daily_news_read',
    action: 'read',
    newsId: article.id,
    title: article.title,
    category: article.category,
    sourceName: article.source,
    url: article.url,
    publishedAt: new Date(article.published_at).toISOString(),
    chapter: article.chapter || '',
  };
  const inserted = await get(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
    VALUES (?, ?, ?, ?, 'review', ?, ?, ?)
    ON CONFLICT DO NOTHING
    RETURNING id, chapter, payload_json, created_at`, newId(), user.tenantId, courseId, user.id,
  article.chapter || '', JSON.stringify(record), now());
  if (inserted) return readDto(inserted);

  // ON CONFLICT waits for a competing insert; this lookup returns that committed row.
  const existing = await get(`SELECT id, chapter, payload_json, created_at FROM learning_events
    WHERE tenant_id = ? AND user_id = ? AND ${DAILY_NEWS_READ_WHERE}`, user.tenantId, user.id, id);
  if (!existing) throw new Error('每日要闻阅读记录幂等查询失败');
  return readDto(existing);
}
