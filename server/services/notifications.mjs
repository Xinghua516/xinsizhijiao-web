import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { HttpError } from '../auth.mjs';
import { config } from '../config.mjs';
import { afterCommit, all, databaseSslOptions, get, newId, now, run, withDatabaseContext } from '../db.mjs';

const events = new EventEmitter();
events.setMaxListeners(0);
const channel = (tenantId, userId) => `${String(tenantId)}\0${String(userId)}`;
const NOTIFICATION_CHANNEL = 'xszj_notifications';
const instanceId = randomUUID();
let listenerClient = null;
let listenerStarting = null;
let reconnectTimer = null;
let reconnectAttempt = 0;
let listenerStopped = false;
let listenerState = 'stopped';
let listenerConnectedAt = null;

export function notificationListenerMetrics() {
  return {
    status: listenerState,
    reconnectAttempt,
    connectedAt: listenerConnectedAt,
    channel: NOTIFICATION_CHANNEL,
    pollFallbackMs: 2000,
  };
}

function scope(user) {
  if (!user?.tenantId || !user?.id) throw new HttpError(401, '通知查询需要明确的租户和用户', 'UNAUTHORIZED');
  return { tenantId: String(user.tenantId), userId: String(user.id) };
}

function clean(value, maxLength) {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, maxLength);
}

function normalizeHref(value) {
  const href = clean(value, 1000);
  return href.startsWith('/#/') ? href.slice(1) : href;
}

export function subscribeNotifications(tenantId, userId, listener) {
  if (typeof listener !== 'function') throw new TypeError('通知订阅器必须是函数');
  const name = channel(tenantId, userId);
  events.on(name, listener);
  return () => events.off(name, listener);
}

function scheduleListenerReconnect() {
  if (listenerStopped || reconnectTimer) return;
  listenerState = 'reconnecting';
  listenerConnectedAt = null;
  const delay = Math.min(30_000, 500 * 2 ** reconnectAttempt);
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startNotificationListener().catch(() => {});
  }, delay);
  reconnectTimer.unref();
}

async function relayNotification(payload) {
  let event;
  try { event = JSON.parse(payload); } catch { return; }
  if (!event || event.origin === instanceId) return;
  const tenantId = typeof event.tenantId === 'string' ? event.tenantId : '';
  const userId = typeof event.userId === 'string' ? event.userId : '';
  const id = typeof event.id === 'string' ? event.id : '';
  if (!tenantId || !userId || !id) return;
  const row = await withDatabaseContext({ tenantId, userId }, () =>
    get('SELECT * FROM notifications WHERE id = ? AND tenant_id = ? AND user_id = ?', id, tenantId, userId));
  if (row) events.emit(channel(tenantId, userId), row);
}

async function connectNotificationListener() {
  listenerState = 'connecting';
  listenerConnectedAt = null;
  const connection = config.databaseUrl
    ? { connectionString: config.databaseUrl }
    : { host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword };
  const client = new pg.Client({
    ...connection,
    ...(databaseSslOptions === undefined ? {} : { ssl: databaseSslOptions }),
    application_name: 'xinsizhijiao-notifications',
    ...(config.dbSchema !== 'public' ? { options: `-c search_path=${config.dbSchema},public` } : {}),
  });
  listenerClient = client;
  client.on('notification', (message) => {
    if (message.channel !== NOTIFICATION_CHANNEL) return;
    relayNotification(message.payload).catch((error) => console.error('跨进程通知转发失败：', error.message));
  });
  client.on('error', (error) => {
    console.error('PostgreSQL 通知监听连接错误：', error.message);
    if (listenerClient === client) listenerClient = null;
    client.end().catch(() => {});
    scheduleListenerReconnect();
  });
  client.on('end', () => {
    if (listenerClient === client) listenerClient = null;
    scheduleListenerReconnect();
  });
  try {
    await client.connect();
    if (listenerStopped || listenerClient !== client) {
      await client.end().catch(() => {});
      return;
    }
    await client.query(`LISTEN ${NOTIFICATION_CHANNEL}`);
    reconnectAttempt = 0;
    listenerState = 'connected';
    listenerConnectedAt = now();
  } catch (error) {
    listenerState = 'reconnecting';
    listenerConnectedAt = null;
    if (listenerClient === client) listenerClient = null;
    await client.end().catch(() => {});
    throw error;
  }
}

export async function startNotificationListener() {
  if (listenerStopped || listenerClient) return;
  if (listenerStarting) return listenerStarting;
  listenerStarting = connectNotificationListener().catch((error) => {
    scheduleListenerReconnect();
    throw error;
  }).finally(() => { listenerStarting = null; });
  return listenerStarting;
}

export async function stopNotificationListener() {
  listenerStopped = true;
  listenerState = 'stopped';
  listenerConnectedAt = null;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  const client = listenerClient;
  listenerClient = null;
  listenerStarting = null;
  if (client) await client.end().catch(() => {});
}

// notify is safe both inside db.transaction() and in autocommit mode. A dedupe
// hit returns the existing row but never publishes it again.
export async function notify({
  tenantId, userId, title, detail = '', eventType = 'general', courseId = null,
  entityType = '', entityId = '', href = '', dedupeKey = '',
}) {
  if (!tenantId || !userId) throw new HttpError(422, '通知必须指定租户和接收用户', 'NOTIFICATION_SCOPE_REQUIRED');
  const normalizedTitle = clean(title, 300);
  if (!normalizedTitle) throw new HttpError(422, '通知标题不能为空', 'NOTIFICATION_TITLE_REQUIRED');
  const dedupe = clean(dedupeKey, 300);
  const values = [
    newId(), String(tenantId), String(userId), normalizedTitle, clean(detail, 4000),
    clean(eventType, 120) || 'general', courseId ? String(courseId) : null,
    clean(entityType, 120), clean(entityId, 180), normalizeHref(href), dedupe || null,
  ];
  const inserted = await get(`INSERT INTO notifications(
      id, tenant_id, user_id, title, detail, event_type, course_id, entity_type, entity_id, href, dedupe_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (tenant_id, user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING *`, ...values);
  if (inserted) {
    await run('SELECT pg_notify(?, ?)', NOTIFICATION_CHANNEL, JSON.stringify({
      origin: instanceId, tenantId: String(tenantId), userId: String(userId), id: inserted.id, seq: Number(inserted.seq),
    }));
    afterCommit(() => events.emit(channel(tenantId, userId), inserted));
    return { inserted: true, notification: inserted };
  }
  if (!dedupe) throw new Error('通知插入失败且未提供去重键');
  const existing = await get('SELECT * FROM notifications WHERE tenant_id = ? AND user_id = ? AND dedupe_key = ?',
    tenantId, userId, dedupe);
  return { inserted: false, notification: existing };
}

export async function list(user, { limit = 50, afterSeq = 0, beforeSeq = 0 } = {}) {
  const { tenantId, userId } = scope(user);
  const pageSize = Math.min(200, Math.max(1, Number(limit) || 50));
  const after = Math.max(0, Number(afterSeq) || 0);
  const before = Math.max(0, Number(beforeSeq) || 0);
  if (before) return await all(`SELECT * FROM notifications
    WHERE tenant_id = ? AND user_id = ? AND seq > ? AND seq < ?
    ORDER BY seq DESC LIMIT ?`, tenantId, userId, after, before, pageSize);
  return await all(`SELECT * FROM notifications
    WHERE tenant_id = ? AND user_id = ? AND seq > ?
    ORDER BY seq DESC LIMIT ?`, tenantId, userId, after, pageSize);
}

export async function listAfter(user, afterSeq = 0, limit = 100) {
  const { tenantId, userId } = scope(user);
  const seq = Math.max(0, Number(afterSeq) || 0);
  const pageSize = Math.min(500, Math.max(1, Number(limit) || 100));
  return await all(`SELECT * FROM notifications
    WHERE tenant_id = ? AND user_id = ? AND seq > ?
    ORDER BY seq ASC LIMIT ?`, tenantId, userId, seq, pageSize);
}

export async function unreadCount(user) {
  const { tenantId, userId } = scope(user);
  return Number((await get('SELECT COUNT(*)::int AS count FROM notifications WHERE tenant_id = ? AND user_id = ? AND read_at IS NULL',
    tenantId, userId)).count);
}

export async function markAllRead(user) {
  const { tenantId, userId } = scope(user);
  const result = await run(`UPDATE notifications SET read_at = ?
    WHERE tenant_id = ? AND user_id = ? AND read_at IS NULL`, now(), tenantId, userId);
  return { updated: Number(result.changes) || 0 };
}

export async function markRead(user, id) {
  const { tenantId, userId } = scope(user);
  const notificationId = clean(id, 180);
  const row = await get(`UPDATE notifications SET read_at = COALESCE(read_at, ?)
    WHERE id = ? AND tenant_id = ? AND user_id = ? RETURNING *`, now(), notificationId, tenantId, userId);
  if (!row) throw new HttpError(404, '通知不存在', 'NOTIFICATION_NOT_FOUND');
  return row;
}
