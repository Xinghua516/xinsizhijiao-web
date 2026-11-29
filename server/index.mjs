import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { config, isProduction } from './config.mjs';
import { closeDb, get, newId, run, transaction, withDatabaseContext } from './db.mjs';
import { ensureDatabase } from './seed.mjs';
import {
  HttpError, createSession, demoUser, destroySession, loginUser,
  requestCourseEnrollment, reviewAccessRequest, listAccessRequests, listMyAccessRequests,
  requestPasswordReset, resetPassword, prunePasswordResetTokens, sessionUser, updateProfile, pruneAuthRateLimits,
  activateStudentAccount,
} from './auth.mjs';
import {
  analytics, availableCourses, bootstrap, dashboard, knowledgeSearch, knowledgeTopics, news, newsItem, portrait, studentHome, studentAttendanceHistory,
} from './services/platform.mjs';
import { aiSearchKnowledge, chat, generatePaper, aiUsage, analyzeKnowledge, analyzePaper, ocrCapture, providerInfo, reviewSubmission, suggestFollowUpQuestions, summarizeChatTitle } from './services/ai.mjs';
import { analyzeTeacherLearning, buildTeacherSchedule, generateTeacherQuestions, organizeTeacherKnowledge, searchTeacherMaterials } from './services/teacher-ai.mjs';
import {
  attachMaterial, attachNoteSource, createKnowledgeDocument, createNote, deleteNote, detachMaterial, detachNoteSource,
  getNote, knowledgeGraph, listKnowledgeDocuments, listNoteRevisions, listNotes, restoreNoteRevision, updateNote,
} from './services/knowledge.mjs';
import {
  addChatMessage, assertChatSession, assertDebateRoundLimit, calendarEvents, chatHistory, classMembers, courseMembers, createChatSession, listChatSessions, updateChatSessionTitle,
  addCourseMember, createRow, deleteRow, finalizeSubmission, listSessionAttendance, listSubmissionRevisions,
  attendanceDetail, correctAttendance,
  removeCourseMember, rollCall, saveAttendance, saveSessionAttendance, setTeachingGroupClass, submitAssignment, syncAllReminderJobs, updateRow,
} from './services/crud.mjs';
import { runDueNotifications, runDuePreclassDigests } from './services/jobs.mjs';
import { adminOperations, healthSummary, readinessSummary, recordApiRequest } from './services/ops.mjs';
import { listCourseChapters, createCourseChapter, createMediaUploadIntent, createMediaLink, completeMediaUpload, listCourseMedia, publishMedia, unpublishMedia, playbackMedia, saveMediaProgress, listMediaProgress } from './services/media.mjs';
import { getPreclass, configurePreclass, savePreclassResponse, preclassSummary } from './services/preclass.mjs';
import { sessionLearningStatus } from './services/learning-status.mjs';
import { listRemedialTasks, completeRemedialTask, reviewRemedialCompletion, bindRemedialResources, getRemedialCompletionFile } from './services/remedial.mjs';
import { createFieldworkRoute, listFieldworkRoutes, updateFieldworkRoute, publishFieldworkRoute, getFieldworkSelection, playbackFieldworkMap, setFieldworkSelection, submitFieldwork, listMyFieldworkSubmissions, listFieldworkSubmissions, reviewFieldworkSubmission, getFieldworkSubmissionFile } from './services/fieldwork.mjs';
import { createScoreImportBatch, getScoreImportBatch, confirmScoreImport, listExamResults, publishExamResults, correctExamScore, examLearningSummary, exportExamResultsCsv } from './services/exam-scores.mjs';
import { deleteKnowledgeResource, getPublishedKnowledgeResource, getPublishedKnowledgeResourceFile, importKnowledgeResource, listKnowledgeResources, setKnowledgeResourceStatus } from './services/knowledge-resources.mjs';
import { publicKnowledgeLibrary, publishedKnowledgePassage } from './services/kb-files.mjs';
import { listCourseQuestions, listMyQuestions, createCourseQuestion, getQuestion, listAnswers, createAnswer, updateAnswer, listAnswerRevisions, notifyQuestionTeachers } from './services/questions.mjs';
import { list as listNotifications, listAfter, markAllRead, markRead, startNotificationListener, stopNotificationListener, subscribeNotifications, unreadCount } from './services/notifications.mjs';
import { ensureCourseReviewPlans, listCourseReviewPlans, startCourseReviewPlanScheduler } from './services/course-review.mjs';
import { studentLearningAnalysis, generateStudentLearningAnalysis } from './services/learning-analysis.mjs';
import { attendanceCheckinQr, closeAttendanceCheckin, startAttendanceCheckin, studentActiveAttendanceCheckins, submitAttendanceCheckin, teacherAttendanceCheckinView } from './services/attendance-checkins.mjs';
import { recordNewsRead } from './services/news-reads.mjs';
import { createFile, completeFileUpload, createFileUploadIntent, deleteFile, filePath, getFile, getFileDownload, listFiles, notificationPreferences, updateNotificationPreferences } from './services/files.mjs';
import { createPlaybackUrl, localStorageMetadataPath, localStoragePath, objectStorageEndpointOrigin, verifyLocalStorageToken } from './services/object-storage.mjs';
import { contentSecurityPolicy } from './services/security-headers.mjs';
import {
  adminCreateRow, adminCreateUser, adminDeleteRow, adminExecuteSql, adminOverview, adminResetPassword,
  adminTableRows, adminTables, adminUpdateRow, adminUpdateUser, adminUsers, createStudentActivation,
  adminAiSettings, adminUpdateAiSettings,
  adminPlatformSettings, adminUpdatePlatformSettings, adminColleges, adminCreateCollege, adminUpdateCollege, adminDeleteCollege,
  adminOnlineUsers, adminDeleteUser,
} from './services/admin.mjs';

if (isProduction && (config.sessionSecret.length < 32 || config.sessionSecret === 'xinsizhijiao-local-development-secret' || config.sessionSecret.startsWith('change-this'))) {
  throw new Error('生产环境必须配置至少 32 个字符的随机 SESSION_SECRET。');
}

const applied = await ensureDatabase();
const aiInfo = providerInfo();
console.log(`AI 服务：${aiInfo.provider} · ${aiInfo.model} · ${aiInfo.configured ? '已配置' : '未配置'}`);
await pruneAuthRateLimits();
await withDatabaseContext({ bypassRls: true }, () => syncAllReminderJobs());
await startNotificationListener().catch((error) => console.error('通知监听启动失败，将由数据库轮询兜底：', error.message));
if (config.nodeEnv !== 'test') startCourseReviewPlanScheduler();
if (applied.length) console.log(`数据库迁移完成：${applied.join(', ')}`);

const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf', '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

function sendJson(response, status, data, headers = {}) {
  const body = JSON.stringify(data);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), ...headers });
  response.end(body);
}
function requestBaseUrl(request) {
  if (config.publicAppUrl) return config.publicAppUrl;
  const proto = String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (config.nodeEnv === 'production' ? 'https' : 'http');
  let host = String(request.headers['x-forwarded-host'] || request.headers.host || '').split(',')[0].trim();
  if (config.nodeEnv !== 'production') {
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?$/i.exec(host);
    if (local) {
      const address = Object.values(networkInterfaces()).flat()
        .find((item) => item && item.family === 'IPv4' && !item.internal)?.address;
      if (address) host = `${address}:${local[2] || config.port}`;
    }
  }
  return host ? `${proto}://${host}` : '';
}

function sendFileDownload(response, row) {
  const target = filePath(row);
  response.writeHead(200, {
    'Content-Type': row.mime || 'application/octet-stream',
    'Content-Length': fs.statSync(target).size,
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  fs.createReadStream(target).pipe(response);
}

function sendAuthorizedFileDownload(response, row) {
  if (row.storage_backend === 's3') {
    const url = createPlaybackUrl(row.storage_key, 's3');
    if (!url) throw new HttpError(503, '文件对象存储未配置', 'FILE_STORAGE_NOT_CONFIGURED');
    response.writeHead(302, { Location: url, 'Cache-Control': 'private, no-store' });
    response.end();
    return;
  }
  sendFileDownload(response, row);
}

function sendFileRange(response, target, { mime = 'application/octet-stream', name = 'download', disposition = 'attachment', range = '' } = {}) {
  const stat = fs.statSync(target);
  response.setHeader('Accept-Ranges', 'bytes');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'private, no-store');
  response.setHeader('Content-Type', mime);
  response.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(name)}`);
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (match) {
    const start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2] || 0));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= stat.size) {
      response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      response.end();
      return;
    }
    response.writeHead(206, { 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${stat.size}` });
    fs.createReadStream(target, { start, end }).pipe(response);
    return;
  }
  response.writeHead(200, { 'Content-Length': stat.size });
  fs.createReadStream(target).pipe(response);
}

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((part) => {
    const index = part.indexOf('=');
    if (index < 1) return ['', ''];
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

function sessionCookie(token, expiresAt) {
  const secure = isProduction ? '; Secure' : '';
  return `xszj_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)}${secure}`;
}

function clearCookie() {
  return `xszj_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isProduction ? '; Secure' : ''}`;
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 12 * 1024 * 1024) throw new HttpError(413, '请求体过大');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, '请求体不是合法 JSON', 'INVALID_JSON_BODY'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, '请求体必须是 JSON 对象', 'INVALID_JSON_BODY');
  }
  return body;
}

function requestSessionToken(request, url) {
  const header = request.headers['x-session-token'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  let target = url;
  if (!target) {
    try { target = new URL(request.url, 'http://localhost'); } catch { target = null; }
  }
  const queryToken = target?.searchParams?.get('sessionToken');
  if (queryToken) return queryToken;
  const cookies = parseCookies(request.headers.cookie || '');
  return cookies.xszj_session;
}

async function requireUser(request, url) {
  const token = requestSessionToken(request, url);
  const user = await sessionUser(token);
  if (!user) throw new HttpError(401, '请先登录', 'UNAUTHORIZED');
  return { user, token };
}

async function issueSession(response, user, request) {
  const session = await createSession(user.id, {
    clientIp: request?.socket?.remoteAddress || '',
    userAgent: String(request?.headers?.['user-agent'] || ''),
  });
  sendJson(response, 200, { user, expiresAt: session.expiresAt, sessionToken: session.token }, { 'Set-Cookie': sessionCookie(session.token, session.expiresAt) });
}

function checkOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return;
  try {
    const host = request.headers.host;
    if (new URL(origin).host !== host) throw new HttpError(403, '跨站请求被拒绝', 'CSRF_BLOCKED');
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(403, '非法请求来源');
  }
}

function checkNotificationStreamOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return;
  checkOrigin(request);
  try {
    const parsed = new URL(origin);
    const forwardedProtocol = String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const protocol = forwardedProtocol || (request.socket.encrypted ? 'https:' : 'http:');
    if (!['http:', 'https:'].includes(protocol) || parsed.protocol !== protocol || parsed.host !== request.headers.host) {
      throw new HttpError(403, '跨站请求被拒绝', 'CSRF_BLOCKED');
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(403, '非法请求来源');
  }
}

const NOTIFICATION_STREAM_MAX_CONNECTIONS = 100;
const NOTIFICATION_STREAM_MAX_PER_USER = 2;
const NOTIFICATION_STREAM_POLL_MS = 2_000;
const NOTIFICATION_STREAM_HEARTBEAT_MS = 20_000;
const notificationConnections = new Map();

function notificationConnectionCount() {
  let count = 0;
  for (const responses of notificationConnections.values()) count += responses.size;
  return count;
}

function notificationConnectedUserIds(tenantId) {
  const userIds = [];
  const prefix = String(tenantId) + '\0';
  for (const key of notificationConnections.keys()) {
    if (key.startsWith(prefix)) userIds.push(key.slice(prefix.length));
  }
  return userIds;
}

async function handleNotificationStream(request, response, url) {
  let streaming = false;
  let cleanup = () => {};
  try {
    checkNotificationStreamOrigin(request);
    const { user, token } = await requireUser(request, url);
    const queryLastEventId = url.searchParams.get('lastEventId');
    const rawLastEventId = request.headers['last-event-id'] ?? queryLastEventId ?? undefined;
    if (rawLastEventId !== undefined && (!/^\d+$/.test(String(rawLastEventId)) || !Number.isSafeInteger(Number(rawLastEventId)))) {
      throw new HttpError(400, 'Last-Event-ID 无效', 'INVALID_LAST_EVENT_ID');
    }
    const key = `${user.tenantId}\0${user.id}`;
    const connections = notificationConnections.get(key) || new Set();
    if (notificationConnectionCount() >= NOTIFICATION_STREAM_MAX_CONNECTIONS || connections.size >= NOTIFICATION_STREAM_MAX_PER_USER) {
      throw new HttpError(503, '实时通知连接过多，请稍后重试', 'NOTIFICATION_STREAM_BUSY');
    }
    connections.add(response);
    notificationConnections.set(key, connections);
    cleanup = () => {
      connections.delete(response);
      if (!connections.size) notificationConnections.delete(key);
    };

    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'private, no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    streaming = true;

    let stopped = false;
    let polling = false;
    let heartbeatElapsed = 0;
    let lastSeq = rawLastEventId === undefined
      ? Number(await withDatabaseContext({ tenantId: user.tenantId, userId: user.id, accountType: user.accountType },
        () => get('SELECT COALESCE(MAX(seq), 0) AS seq FROM notifications WHERE tenant_id = ? AND user_id = ?', user.tenantId, user.id)).then((row) => row.seq))
      : Number(rawLastEventId);
    const seen = new Set();
    const unsubscribe = subscribeNotifications(user.tenantId, user.id, (row) => {
      if (!stopped && Number(row.seq) > lastSeq && !seen.has(row.seq)) send(row);
    });
    const clearTimer = () => clearInterval(timer);
    const close = () => {
      if (stopped) return;
      stopped = true;
      clearTimer();
      unsubscribe();
      connections.delete(response);
      if (!connections.size) notificationConnections.delete(key);
      if (!response.destroyed) response.end();
    };
    cleanup = close;
    const timer = setInterval(() => { void poll(); }, NOTIFICATION_STREAM_POLL_MS);
    timer.unref();
    response.on('close', close);
    request.on('aborted', close);

    function send(row) {
      const seq = Number(row.seq);
      if (!Number.isSafeInteger(seq) || seq <= lastSeq || seen.has(seq) || stopped || response.destroyed) return;
      seen.add(seq);
      lastSeq = seq;
      if (seen.size > 1_000) seen.delete(seen.values().next().value);
      const payload = `id: ${seq}\nevent: notification\ndata: ${JSON.stringify(row)}\n\n`;
      if (response.writableLength > 1_000_000) { close(); return; }
      response.write(payload);
    }

    async function poll() {
      if (stopped || polling) return;
      polling = true;
      try {
        const rows = await withDatabaseContext({ tenantId: user.tenantId, userId: user.id, accountType: user.accountType }, async () => {
          if (!await sessionUser(token)) return null;
          return await listAfter(user, lastSeq, 200);
        });
        if (rows === null) {
          if (!stopped) response.write('event: session-expired\ndata: {}\n\n');
          close();
          return;
        }
        for (const row of rows) send(row);
        heartbeatElapsed += NOTIFICATION_STREAM_POLL_MS;
        if (heartbeatElapsed >= NOTIFICATION_STREAM_HEARTBEAT_MS) {
          heartbeatElapsed = 0;
          if (!stopped) response.write(': heartbeat\n\n');
        }
      } catch (error) {
        if (!stopped) console.error('通知流读取失败：', error.message);
        close();
      } finally {
        polling = false;
      }
    }

    response.write(`retry: 3000\n: connected ${lastSeq}\n\n`);
    await poll();
  } catch (error) {
    if (streaming) {
      cleanup();
      if (!response.destroyed) response.end();
    } else {
      const status = error instanceof HttpError ? error.status : 500;
      if (status >= 500) console.error(error);
      sendJson(response, status, {
        error: error instanceof HttpError ? error.message : '通知流连接失败',
        code: error instanceof HttpError ? error.code : 'INTERNAL_ERROR',
      }, error.retryAfterSeconds ? { 'Retry-After': String(error.retryAfterSeconds) } : {});
    }
  } finally {
    if (!streaming) cleanup();
  }
}

async function serveStatic(request, response) {
  let staticUrl;
  try { staticUrl = new URL(request.url, 'http://localhost'); }
  catch { response.writeHead(400); response.end('Bad Request'); return; }
  let pathname;
  try { pathname = decodeURIComponent(staticUrl.pathname); }
  catch { response.writeHead(400); response.end('Bad Request'); return; }
  if (pathname === '/') pathname = '/index.html';
  const relative = pathname.replace(/^\/+/, '');
  const target = path.resolve(config.staticRoot, relative);
  if (!target.startsWith(path.resolve(config.staticRoot) + path.sep) && target !== path.resolve(config.staticRoot)) {
    response.writeHead(403); response.end('Forbidden'); return;
  }
  let file = target;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    if (!path.extname(relative)) file = path.join(config.staticRoot, 'index.html');
    else { response.writeHead(404); response.end('Not Found'); return; }
  }
  if (!fs.existsSync(file)) { response.writeHead(404); response.end('Not Found'); return; }
  const type = mimeTypes[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const isDocument = path.basename(file) === 'index.html';
  const versioned = staticUrl.searchParams.has('v');
  const cacheControl = !isProduction
    ? 'no-store'
    : isDocument ? 'no-cache, no-store, must-revalidate'
      : versioned ? 'public, max-age=31536000, immutable' : 'no-cache, must-revalidate';
  response.writeHead(200, {
    'Content-Type': type,
    'Content-Length': fs.statSync(file).size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(file).pipe(response);
}

async function handleApi(request, response, url) {
  const pathname = url.pathname;
  const method = request.method;

  if (pathname === '/api/health' && method === 'GET') {
    return sendJson(response, 200, healthSummary());
  }
  if (pathname === '/api/ready' && method === 'GET') {
    return sendJson(response, 200, await readinessSummary());
  }
  if (pathname === '/api/admin/ops' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminOperations(user, { notificationStreams: {
      connections: notificationConnectionCount(),
      maxConnections: NOTIFICATION_STREAM_MAX_CONNECTIONS,
      maxPerUser: NOTIFICATION_STREAM_MAX_PER_USER,
    } }));
  }

  if (pathname === '/api/admin/overview' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminOverview(user));
  }

  if (pathname === '/api/admin/online' && method === 'GET') {
    const { user } = await requireUser(request);
    const data = await adminOnlineUsers(user, { connectedUserIds: notificationConnectedUserIds(user.tenantId) });
    return sendJson(response, 200, data, { 'Cache-Control': 'no-store' });
  }

  const adminExamExportMatch = pathname.match(/^\/api\/admin\/exams\/([^/]+)\/export\.csv$/);
  if (adminExamExportMatch && method === 'GET') {
    const { user } = await requireUser(request);
    const exported = await exportExamResultsCsv(user, adminExamExportMatch[1]);
    response.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${exported.filename}"`,
      'Content-Length': Buffer.byteLength(exported.content),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(exported.content);
    return;
  }

  if (pathname === '/api/admin/ai-settings' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminAiSettings(user));
  }
  if (pathname === '/api/admin/ai-settings' && method === 'PUT') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminUpdateAiSettings(user, await readBody(request)));
  }
  if (pathname === '/api/admin/platform-settings' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminPlatformSettings(user));
  }
  if (pathname === '/api/admin/platform-settings' && method === 'PUT') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminUpdatePlatformSettings(user, await readBody(request)));
  }

  if (pathname === '/api/admin/tables' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { tables: await adminTables(user) });
  }

  const adminTableMatch = pathname.match(/^\/api\/admin\/tables\/([a-z_][a-z0-9_]*)$/);
  if (adminTableMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminTableRows(user, adminTableMatch[1], {
      limit: url.searchParams.get('limit'), offset: url.searchParams.get('offset'), query: url.searchParams.get('q'),
    }));
  }
  if (adminTableMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await adminCreateRow(user, adminTableMatch[1], await readBody(request)));
  }
  if (adminTableMatch && (method === 'PATCH' || method === 'PUT')) {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, await adminUpdateRow(user, adminTableMatch[1], body.keys || {}, body.values || {}));
  }
  if (adminTableMatch && method === 'DELETE') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, await adminDeleteRow(user, adminTableMatch[1], body.keys || {}));
  }

  if (pathname === '/api/admin/sql' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminExecuteSql(user, await readBody(request)));
  }

  if (pathname === '/api/admin/colleges' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await adminColleges(user) });
  }
  if (pathname === '/api/admin/colleges' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await adminCreateCollege(user, await readBody(request)));
  }
  const adminCollegeMatch = pathname.match(/^\/api\/admin\/colleges\/([^/]+)$/);
  if (adminCollegeMatch && method === 'PATCH') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminUpdateCollege(user, adminCollegeMatch[1], await readBody(request)));
  }
  if (adminCollegeMatch && method === 'DELETE') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminDeleteCollege(user, adminCollegeMatch[1]));
  }

  if (pathname === '/api/admin/users' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, { user: await adminCreateUser(user, await readBody(request)) });
  }

  if (pathname === '/api/admin/users' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { users: await adminUsers(user) });
  }
  const adminUserMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  const adminActivationMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/activation$/);
  if (adminActivationMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await createStudentActivation(user, adminActivationMatch[1]));
  }
  if (adminUserMatch && method === 'DELETE') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminDeleteUser(user, adminUserMatch[1]));
  }
  if (adminUserMatch && (method === 'PATCH' || method === 'PUT')) {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await adminUpdateUser(user, adminUserMatch[1], await readBody(request)));
  }
  const adminPasswordMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/password$/);
  if (adminPasswordMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, await adminResetPassword(user, adminPasswordMatch[1], body.password));
  }

  if (pathname === '/api/auth/config' && method === 'GET') {
    return sendJson(response, 200, { tenantId: config.defaultTenantId }, { 'Cache-Control': 'no-store' });
  }

  if ((pathname === '/api/auth/code' || pathname === '/api/auth/verify') && method === 'POST') {
    checkOrigin(request);
    throw new HttpError(410, '账号由管理员统一创建，不支持自助注册', 'ACCOUNT_SELF_SERVICE_DISABLED');
  }

  if (pathname === '/api/auth/password-reset/request' && method === 'POST') {
    checkOrigin(request);
    const body = await readBody(request);
    await requestPasswordReset(body.email, body.tenantId || 'default');
    return sendJson(response, 200, { ok: true, message: '如果该邮箱对应的账号可用，重置链接已发送，请查收邮件' });
  }
  if (pathname === '/api/auth/password-reset/confirm' && method === 'POST') {
    checkOrigin(request);
    const body = await readBody(request);
    await resetPassword(body.token, body.password);
    return sendJson(response, 200, { ok: true }, { 'Set-Cookie': clearCookie() });
  }

  if (pathname === '/api/auth/activate' && method === 'POST') {
    checkOrigin(request);
    const body = await readBody(request);
    const user = await activateStudentAccount(body, { clientAddress: request.socket.remoteAddress || '' });
    return await issueSession(response, user, request);
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    checkOrigin(request);
    const body = await readBody(request);
    const user = await loginUser(body.email, body.password, body.tenantId || 'default', {
      clientAddress: request.socket.remoteAddress || '',
    });
    return await issueSession(response, user, request);
  }

  if (pathname === '/api/auth/demo' && method === 'POST') {
    checkOrigin(request);
    const body = await readBody(request);
    if (config.demoShareCode && body.sharecode !== config.demoShareCode) throw new HttpError(403, '评审分享码无效');
    return await issueSession(response, await demoUser(), request);
  }

  if (pathname === '/api/auth/session' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { user });
  }

  if (pathname === '/api/auth/tab-session' && method === 'POST') {
    checkOrigin(request);
    const cookies = parseCookies(request.headers.cookie || '');
    const user = await sessionUser(cookies.xszj_session);
    if (!user) throw new HttpError(401, '请先登录', 'UNAUTHORIZED');
    const session = await createSession(user.id, {
      clientIp: request.socket.remoteAddress || '',
      userAgent: String(request.headers['user-agent'] || ''),
    });
    return sendJson(response, 200, { user, expiresAt: session.expiresAt, sessionToken: session.token });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    checkOrigin(request);
    const headerToken = String(request.headers['x-session-token'] || '').trim();
    const cookies = parseCookies(request.headers.cookie || '');
    await destroySession(headerToken || cookies.xszj_session);
    return sendJson(response, 200, { ok: true }, headerToken ? {} : { 'Set-Cookie': clearCookie() });
  }

  if (pathname === '/api/profile' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { user });
  }

  if (pathname === '/api/profile' && method === 'PUT') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, { user: await updateProfile(user, body) });
  }

  if (pathname === '/api/access/teacher' && method === 'POST') {
    checkOrigin(request);
    throw new HttpError(410, '教师账号由管理员统一创建，不支持自助申请账号类型', 'ACCOUNT_SELF_SERVICE_DISABLED');
  }
  if (pathname === '/api/access/course' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 201, await requestCourseEnrollment(user, body.courseId, body.message));
  }
  if (pathname === '/api/access/mine' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await listMyAccessRequests(user) });
  }
  if (pathname === '/api/admin/access-requests' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await listAccessRequests(user, url.searchParams.get('status') || 'pending') });
  }
  const accessReviewMatch = pathname.match(/^\/api\/admin\/access-requests\/([^/]+)$/);
  if (accessReviewMatch && method === 'PATCH') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, await reviewAccessRequest(user, accessReviewMatch[1], body.action));
  }

  if (pathname === '/api/notification-preferences' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await notificationPreferences(user));
  }
  if (pathname === '/api/notification-preferences' && method === 'PUT') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await updateNotificationPreferences(user, await readBody(request)));
  }

  if (pathname === '/api/courses/available' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await availableCourses(user) });
  }

  if (pathname === '/api/bootstrap' && method === 'GET') {
    const { user } = await requireUser(request);
    const payload = await bootstrap(user);
    const [items, count] = await Promise.all([listNotifications(user), unreadCount(user)]);
    return sendJson(response, 200, { ...payload, notifications: items, notificationUnreadCount: count });
  }

  if (pathname === '/api/dashboard' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await dashboard(user));
  }

  if (pathname === '/api/student/home' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await studentHome(user));
  }

  if (pathname === '/api/analytics' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await analytics(user));
  }

  if (pathname === '/api/portrait' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await portrait(user));
  }

  if (pathname === '/api/news' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await news(user, url.searchParams.get('limit'), url.searchParams.get('category') || '') });
  }

  const newsItemMatch = pathname.match(/^\/api\/news\/([^/]+)$/);
  if (newsItemMatch && method === 'GET') {
    const { user } = await requireUser(request);
    const item = await newsItem(user, newsItemMatch[1]);
    if (!item) throw new HttpError(404, '要闻不存在', 'NEWS_NOT_FOUND');
    return sendJson(response, 200, item, { 'Cache-Control': 'private, no-store' });
  }

  const newsReadMatch = pathname.match(/^\/api\/news\/([^/]+)\/read$/);
  if (newsReadMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, await recordNewsRead(user, newsReadMatch[1], body));
  }

  const knowledgePassageMatch = pathname.match(/^\/api\/knowledge\/passages\/([^/]+)$/);
  if (knowledgePassageMatch && method === 'GET') {
    const { user } = await requireUser(request);
    const passage = publishedKnowledgePassage(knowledgePassageMatch[1]);
    if (!passage) throw new HttpError(404, '知识内容不存在或未发布', 'KNOWLEDGE_PASSAGE_NOT_FOUND');
    return sendJson(response, 200, passage, { 'Cache-Control': 'private, no-store' });
  }

  if (pathname === '/api/knowledge/search' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await knowledgeSearch(user, url.searchParams.get('q'), url.searchParams.get('top')) });
  }

  if (pathname === '/api/knowledge/topics' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await knowledgeTopics(user, url.searchParams.get('limit')) });
  }

  if (pathname === '/api/knowledge/notes' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await listNotes(user, {
      courseId: url.searchParams.get('courseId'), folder: url.searchParams.get('folder'),
      tag: url.searchParams.get('tag'), query: url.searchParams.get('q'),
    }) });
  }

  if (pathname === '/api/knowledge/notes' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await createNote(user, await readBody(request)));
  }

  const noteMatch = pathname.match(/^\/api\/knowledge\/notes\/([^/]+)$/);
  if (noteMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await getNote(user, noteMatch[1]));
  }
  if (noteMatch && (method === 'PATCH' || method === 'PUT')) {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await updateNote(user, noteMatch[1], await readBody(request)));
  }
  if (noteMatch && method === 'DELETE') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await deleteNote(user, noteMatch[1]));
  }

  if (pathname === '/api/knowledge/graph' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await knowledgeGraph(user, { courseId: url.searchParams.get('courseId') || '' }));
  }

  if (pathname === '/api/knowledge/ai-search' && method === 'POST') {
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, await aiSearchKnowledge({ user, query: body.query, courseId: body.courseId || '' }));
  }

  if (pathname === '/api/knowledge/resources' && method === 'GET') {
    const { user } = await requireUser(request);
    if (user.accountType === 'admin') return sendJson(response, 200, await listKnowledgeResources(user, url.searchParams.get('status') || ''));
    const library = publicKnowledgeLibrary();
    return sendJson(response, 200, { items: [...library.documents.values()], generation: library.generation });
  }
  if (pathname === '/api/knowledge/resources' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await importKnowledgeResource(user, await readBody(request)));
  }
  const knowledgeResourceStatusMatch = pathname.match(/^\/api\/knowledge\/resources\/([^/]+)\/(publish|withdraw)$/);
  if (knowledgeResourceStatusMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const status = knowledgeResourceStatusMatch[2] === 'publish' ? 'published' : 'withdrawn';
    return sendJson(response, 200, await setKnowledgeResourceStatus(user, knowledgeResourceStatusMatch[1], status));
  }
  const knowledgeResourceMatch = pathname.match(/^\/api\/knowledge\/resources\/([^/]+)$/);
  if (knowledgeResourceMatch && method === 'DELETE') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await deleteKnowledgeResource(user, knowledgeResourceMatch[1]));
  }
  if (knowledgeResourceMatch && method === 'GET') {
    const { user } = await requireUser(request);
    const document = getPublishedKnowledgeResource(user, knowledgeResourceMatch[1]);
    if (!document) throw new HttpError(404, '知识资源不存在或未发布', 'KNOWLEDGE_RESOURCE_NOT_FOUND');
    return sendJson(response, 200, document);
  }
  const knowledgeResourceDownloadMatch = pathname.match(/^\/api\/knowledge\/resources\/([^/]+)\/download$/);
  if (knowledgeResourceDownloadMatch && (method === 'GET' || method === 'HEAD')) {
    const { user } = await requireUser(request);
    const resource = getPublishedKnowledgeResourceFile(user, knowledgeResourceDownloadMatch[1]);
    await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
      VALUES (?, ?, ?, ?, 'knowledge_resources', ?, ?)`, newId(), user.tenantId, user.id, method === 'HEAD' ? 'head' : 'download', resource.document.id,
      JSON.stringify({ checksum: resource.document.checksumSha256, size: resource.document.sizeBytes }));
    const mediaValue = String(resource.document.mediaType || '').toLowerCase();
    const mimeEntry = Object.entries(mimeTypes).find(([, mime]) => mime.split(';', 1)[0] === mediaValue);
    const mediaExtension = mediaValue.startsWith('.') ? mediaValue : (mimeEntry?.[0] || path.extname(resource.document.title || '').toLowerCase() || '');
    const resourceMime = mimeTypes[mediaExtension] || mimeEntry?.[1] || 'application/octet-stream';
    const resourceName = String(resource.document.title || 'knowledge-resource') + mediaExtension;
    const resourceDisposition = url.searchParams.get('disposition') === 'inline' ? 'inline' : 'attachment';
    if (method === 'HEAD') {
      response.writeHead(200, { 'Content-Type': resourceMime, 'Content-Length': resource.document.sizeBytes, 'Content-Disposition': `${resourceDisposition}; filename*=UTF-8''${encodeURIComponent(resourceName)}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' });
      response.end();
      return;
    }
    sendFileRange(response, resource.path, {
      mime: resourceMime,
      name: resourceName,
      disposition: resourceDisposition,
      range: request.headers.range || '',
    });
    return;
  }

  if (pathname === '/api/knowledge/documents' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await listKnowledgeDocuments(user) });
  }
  if (pathname === '/api/knowledge/documents' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await createKnowledgeDocument(user, await readBody(request)));
  }

  const noteRevisionsMatch = pathname.match(/^\/api\/knowledge\/notes\/([^/]+)\/revisions$/);
  if (noteRevisionsMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await listNoteRevisions(user, noteRevisionsMatch[1]) });
  }
  const noteRestoreMatch = pathname.match(/^\/api\/knowledge\/notes\/([^/]+)\/revisions\/([^/]+)\/restore$/);
  if (noteRestoreMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await restoreNoteRevision(user, noteRestoreMatch[1], noteRestoreMatch[2]));
  }

  const noteSourceMatch = pathname.match(/^\/api\/knowledge\/notes\/([^/]+)\/sources\/([^/]+)$/);
  if (noteSourceMatch && method === 'DELETE') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await detachNoteSource(user, noteSourceMatch[1], noteSourceMatch[2]));
  }
  if (pathname.match(/^\/api\/knowledge\/notes\/([^/]+)\/sources$/) && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const id = pathname.match(/^\/api\/knowledge\/notes\/([^/]+)\/sources$/)[1];
    return sendJson(response, 200, await attachNoteSource(user, id, await readBody(request)));
  }

  const noteMaterialMatch = pathname.match(/^\/api\/knowledge\/notes\/([^/]+)\/materials\/([^/]+)$/);
  if (noteMaterialMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await attachMaterial(user, noteMaterialMatch[1], noteMaterialMatch[2]));
  }
  if (noteMaterialMatch && method === 'DELETE') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await detachMaterial(user, noteMaterialMatch[1], noteMaterialMatch[2]));
  }

  if (pathname === '/api/ai/provider' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, providerInfo());
  }

  if (pathname === '/api/ai/analyze' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await analyzeKnowledge({ user, ...(await readBody(request)) }));
  }

  if (pathname === '/api/ai/review' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await reviewSubmission({ user, ...(await readBody(request)) }));
  }

  if (pathname === '/api/ai/analyze-paper' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await analyzePaper({ user, ...(await readBody(request)) }));
  }

  if (pathname === '/api/ai/ocr' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, await ocrCapture({ user, image: body.image, mode: body.mode }));
  }

  if (pathname === '/api/ai/chat' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    const session = body.sessionId ? await assertChatSession(user, body.sessionId) : await createChatSession(user, { kind: body.kind || body.purpose || 'qa', title: body.title || '新对话' });
    const sessionId = session.id;
    const lastQuestion = body.messages?.length ? String(body.messages[body.messages.length - 1].content || '').trim() : '';
    await transaction(async () => {
      if ((body.purpose || body.kind) === 'debate') {
        await run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', `debate-round:${user.tenantId}:${sessionId}`);
        await assertDebateRoundLimit(user, sessionId);
      }
      if (body.messages?.length) await addChatMessage(user, sessionId, 'user', body.messages[body.messages.length - 1].content);
    });
    const defaultTitles = new Set(['', '新对话', '新会话', '课程答疑', '反驳式问答']);
    const messageCount = Number((await get('SELECT COUNT(*)::int AS count FROM chat_messages WHERE tenant_id = ? AND session_id = ?',
      user.tenantId, sessionId)).count) || 0;
    const titlePromise = ['qa', 'teacher'].includes(session.kind) && defaultTitles.has(String(session.title || '')) && messageCount <= 1 && lastQuestion
      ? summarizeChatTitle({ user, question: lastQuestion })
        .then(async (title) => {
          if (!title) return '';
          await updateChatSessionTitle(user, sessionId, title);
          return title;
        })
        .catch(() => '')
      : null;
    const result = await chat({ user, purpose: body.purpose || body.kind || 'qa', messages: body.messages || [], systemPrompt: body.systemPrompt || '', model: body.model || '' });
    await addChatMessage(user, sessionId, 'assistant', result.content, result.sources, result.thinking);
    const generatedTitle = titlePromise ? await titlePromise : '';
    return sendJson(response, 200, { ...result, sessionId, title: generatedTitle || session.title });
  }

  if (pathname === '/api/ai/suggestions' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    const sessionId = String(body.sessionId || '').trim();
    if (!sessionId) throw new HttpError(400, '缺少对话标识', 'CHAT_SESSION_REQUIRED');
    const session = await assertChatSession(user, sessionId);
    const messages = await chatHistory(user, sessionId);
    const teacher = session.kind === 'teacher';
    return sendJson(response, 200, { items: await suggestFollowUpQuestions({
      user, messages, audience: teacher ? 'teacher' : 'student',
      fallback: teacher ? [
        '怎样把本章内容设计成课堂导入？',
        '哪些讨论题能引发学生深入思考？',
        '如何根据学情开展分层教学？',
        '哪些案例适合用于本章教学？',
      ] : [],
    }) });
  }

  const teacherAiMatch = pathname.match(/^\/api\/teacher-ai\/(knowledge-organize|materials|analytics|questions|schedule)$/);
  if (teacherAiMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    const tool = teacherAiMatch[1];
    let result;
    if (tool === 'knowledge-organize') result = await organizeTeacherKnowledge({ user, ...body });
    else if (tool === 'materials') result = await searchTeacherMaterials({ user, ...body });
    else if (tool === 'analytics') result = await analyzeTeacherLearning({ user, ...body });
    else if (tool === 'questions') result = await generateTeacherQuestions({ user, ...body });
    else result = await buildTeacherSchedule({ user, ...body });
    return sendJson(response, 200, result);
  }

  if (pathname === '/api/ai/paper' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, await generatePaper({ user, ...body }));
  }

  if (pathname === '/api/ai/usage' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await aiUsage(user));
  }

  if (pathname === '/api/chat/sessions' && method === 'GET') {
    const { user } = await requireUser(request);
    const url = new URL(request.url, 'http://localhost');
    return sendJson(response, 200, { items: await listChatSessions(user, {
      kind: url.searchParams.get('kind') || '',
      limit: Number(url.searchParams.get('limit')) || 30,
    }) });
  }
  if (pathname === '/api/chat/sessions' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 201, await createChatSession(user, body));
  }

  const chatMatch = pathname.match(/^\/api\/chat\/sessions\/([^/]+)$/);
  if (chatMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { messages: await chatHistory(user, chatMatch[1]) });
  }

  const dataMatch = pathname.match(/^\/api\/data\/([a-z_]+)(?:\/([^/]+))?$/);
  if (dataMatch) {
    const { user } = await requireUser(request);
    const [, table, id] = dataMatch;
    if (method === 'POST' && !id) {
      checkOrigin(request);
      const body = await readBody(request);
      if (table === 'learning_events' && body.payload?.kind === 'daily_news_read') {
        throw new HttpError(400, '每日要闻阅读记录必须通过专用接口写入', 'DAILY_NEWS_READ_ENDPOINT_REQUIRED');
      }
      const created = table === 'questions'
        ? await transaction(async () => {
          const row = await createRow(table, user, body);
          await notifyQuestionTeachers(user, row);
          return row;
        })
        : await createRow(table, user, body);
      return sendJson(response, 201, created);
    }
    if ((method === 'PATCH' || method === 'PUT') && id) {
      checkOrigin(request);
      const body = await readBody(request);
      if (table === 'learning_events' && body.payload?.kind === 'daily_news_read') {
        throw new HttpError(400, '每日要闻阅读记录必须通过专用接口写入', 'DAILY_NEWS_READ_ENDPOINT_REQUIRED');
      }
      return sendJson(response, 200, await updateRow(table, id, user, body));
    }
    if (method === 'DELETE' && id) {
      checkOrigin(request);
      return sendJson(response, 200, await deleteRow(table, id, user));
    }
  }

  const chapterCollectionMatch = pathname.match(/^\/api\/courses\/([^/]+)\/chapters$/);
  if (chapterCollectionMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await listCourseChapters(user, chapterCollectionMatch[1]));
  }
  if (chapterCollectionMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await createCourseChapter(user, chapterCollectionMatch[1], await readBody(request)));
  }

  const mediaUploadIntentMatch = pathname.match(/^\/api\/courses\/([^/]+)\/media\/upload-intents$/);
  if (mediaUploadIntentMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await createMediaUploadIntent(user, mediaUploadIntentMatch[1], await readBody(request)));
  }
  const mediaLinkMatch = pathname.match(/^\/api\/courses\/([^/]+)\/media\/links$/);
  if (mediaLinkMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await createMediaLink(user, mediaLinkMatch[1], await readBody(request)));
  }
  const courseMediaMatch = pathname.match(/^\/api\/courses\/([^/]+)\/media$/);
  if (courseMediaMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await listCourseMedia(user, courseMediaMatch[1], {
      chapterId: url.searchParams.get('chapterId'), courseSessionId: url.searchParams.get('courseSessionId'),
    }));
  }
  const localMediaUploadMatch = pathname.match(/^\/api\/media\/local-upload\/([^/]+)$/);
  if (localMediaUploadMatch && method === 'PUT') {
    const claims = verifyLocalStorageToken(localMediaUploadMatch[1], 'PUT');
    if (!claims) throw new HttpError(403, '本地上传授权无效或已过期', 'LOCAL_UPLOAD_FORBIDDEN');
    const target = localStoragePath(claims.key);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.${newId()}.upload`;
    const hash = createHash('sha256');
    let size = 0;
    try {
      await pipeline(request, async function* (source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > config.mediaMaxBytes) throw new HttpError(413, '文件大小超过限制', 'FILE_TOO_LARGE');
          hash.update(chunk);
          yield chunk;
        }
      }, fs.createWriteStream(temporary));
    } catch (error) {
      fs.rmSync(temporary, { force: true });
      throw error;
    }
    const checksum = hash.digest('hex');
    if (claims.checksumSha256 && checksum !== claims.checksumSha256) {
      fs.rmSync(temporary, { force: true });
      throw new HttpError(422, '文件 SHA-256 校验失败', 'UPLOAD_CHECKSUM_MISMATCH');
    }
    fs.rmSync(target, { force: true });
    fs.renameSync(temporary, target);
    fs.writeFileSync(localStorageMetadataPath(claims.key), JSON.stringify({ mime: claims.contentType || 'application/octet-stream', checksumSha256: checksum }));
    return sendJson(response, 200, { status: 'uploaded', sizeBytes: size, checksumSha256: checksum });
  }
  const localMediaDownloadMatch = pathname.match(/^\/api\/media\/local-download\/([^/]+)$/);
  if (localMediaDownloadMatch && (method === 'GET' || method === 'HEAD')) {
    const claims = verifyLocalStorageToken(localMediaDownloadMatch[1], 'GET');
    if (!claims) throw new HttpError(403, '本地读取授权无效或已过期', 'LOCAL_DOWNLOAD_FORBIDDEN');
    const target = localStoragePath(claims.key);
    if (!fs.existsSync(target)) throw new HttpError(404, '本地文件不存在', 'LOCAL_FILE_NOT_FOUND');
    if (method === 'HEAD') {
      response.writeHead(200, { 'Content-Length': fs.statSync(target).size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' });
      response.end();
      return;
    }
    sendFileRange(response, target, { mime: claims.contentType || 'application/octet-stream', name: path.basename(target), disposition: 'inline', range: request.headers.range || '' });
    return;
  }

  const mediaMatch = pathname.match(/^\/api\/media\/([^/]+)(?:\/(complete|publish|unpublish|playback|progress))?$/);
  if (mediaMatch) {
    const [, mediaId, action] = mediaMatch;
    if (action === 'complete' && method === 'POST') {
      checkOrigin(request);
      const { user } = await requireUser(request);
      return sendJson(response, 200, await completeMediaUpload(user, mediaId, await readBody(request)));
    }
    if (action === 'publish' && method === 'POST') {
      checkOrigin(request);
      const { user } = await requireUser(request);
      return sendJson(response, 200, await publishMedia(user, mediaId, await readBody(request)));
    }
    if (action === 'unpublish' && method === 'POST') {
      checkOrigin(request);
      const { user } = await requireUser(request);
      return sendJson(response, 200, await unpublishMedia(user, mediaId));
    }
    if (action === 'playback' && method === 'GET') {
      const { user } = await requireUser(request);
      return sendJson(response, 200, await playbackMedia(user, mediaId));
    }
    if (action === 'progress' && method === 'PUT') {
      checkOrigin(request);
      const { user } = await requireUser(request);
      return sendJson(response, 200, await saveMediaProgress(user, mediaId, await readBody(request)));
    }
    if (action === 'progress' && method === 'GET') {
      const { user } = await requireUser(request);
      return sendJson(response, 200, await listMediaProgress(user, mediaId, url.searchParams.get('classId')));
    }
  }

  const preclassMatch = pathname.match(/^\/api\/courses\/([^/]+)\/sessions\/([^/]+)\/preclass(?:\/(config|response|summary))?$/);
  if (preclassMatch) {
    const [, courseId, sessionId, action] = preclassMatch;
    if (!action && method === 'GET') {
      const { user } = await requireUser(request);
      return sendJson(response, 200, await getPreclass(user, courseId, sessionId));
    }
    if (action === 'config' && method === 'PUT') {
      checkOrigin(request);
      const { user } = await requireUser(request);
      return sendJson(response, 200, await configurePreclass(user, courseId, sessionId, await readBody(request)));
    }
    if (action === 'response' && method === 'PUT') {
      checkOrigin(request);
      const { user } = await requireUser(request);
      return sendJson(response, 200, await savePreclassResponse(user, courseId, sessionId, await readBody(request)));
    }
    if (action === 'summary' && method === 'GET') {
      const { user } = await requireUser(request);
      return sendJson(response, 200, await preclassSummary(user, courseId, sessionId));
    }
  }

  if (pathname === '/api/remedial-tasks' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await listRemedialTasks(user, url.searchParams.get('courseSessionId') || ''));
  }
  const remedialResourcesMatch = pathname.match(/^\/api\/remedial-tasks\/([^/]+)\/resources$/);
  if (remedialResourcesMatch && method === 'PUT') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await bindRemedialResources(user, remedialResourcesMatch[1], await readBody(request)));
  }
  const remedialReviewMatch = pathname.match(/^\/api\/remedial-tasks\/([^/]+)\/review$/);
  if (remedialReviewMatch && method === 'PATCH') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await reviewRemedialCompletion(user, remedialReviewMatch[1], await readBody(request)));
  }
  const remedialCompletionMatch = pathname.match(/^\/api\/remedial-tasks\/([^/]+)\/completions$/);
  if (remedialCompletionMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await completeRemedialTask(user, remedialCompletionMatch[1], await readBody(request), request.headers['idempotency-key'] || ''));
  }

  const fieldworkCollectionMatch = pathname.match(/^\/api\/courses\/([^/]+)\/chapters\/([^/]+)\/fieldwork-routes$/);
  if (fieldworkCollectionMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await listFieldworkRoutes(user, fieldworkCollectionMatch[1], fieldworkCollectionMatch[2]));
  }
  if (fieldworkCollectionMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await createFieldworkRoute(user, fieldworkCollectionMatch[1], fieldworkCollectionMatch[2], await readBody(request)));
  }
  const fieldworkRouteMatch = pathname.match(/^\/api\/fieldwork-routes\/([^/]+)(?:\/(publish|selections|map-playback|my-submissions|submissions))?$/);
  if (fieldworkRouteMatch) {
    const [, routeId, action] = fieldworkRouteMatch;
    if (!action && method === 'PATCH') {
      checkOrigin(request);
      const { user } = await requireUser(request);
      return sendJson(response, 200, await updateFieldworkRoute(user, routeId, await readBody(request)));
    }
    if (action === 'publish' && method === 'POST') {
      checkOrigin(request);
      const { user } = await requireUser(request);
      return sendJson(response, 200, await publishFieldworkRoute(user, routeId, await readBody(request)));
    }
    if (action === 'selections' && method === 'GET') {
      const { user } = await requireUser(request);
      return sendJson(response, 200, await getFieldworkSelection(user, routeId), { 'Cache-Control': 'private, no-store' });
    }
    if (action === 'map-playback' && method === 'GET') {
      const { user } = await requireUser(request);
      return sendJson(response, 200, await playbackFieldworkMap(user, routeId), { 'Cache-Control': 'private, no-store' });
    }
    if (action === 'selections' && method === 'PUT') {
      checkOrigin(request);
      const { user } = await requireUser(request);
      const body = await readBody(request);
      return sendJson(response, 200, await setFieldworkSelection(user, routeId, body.pointIds));
    }
    if (action === 'my-submissions' && method === 'GET') {
      const { user } = await requireUser(request);
      return sendJson(response, 200, await listMyFieldworkSubmissions(user, routeId), { 'Cache-Control': 'private, no-store' });
    }
    if (action === 'submissions' && method === 'GET') {
      const { user } = await requireUser(request);
      return sendJson(response, 200, await listFieldworkSubmissions(user, routeId, {
        classId: url.searchParams.get('classId'), pointId: url.searchParams.get('pointId'),
      }));
    }
  }
  const fieldworkPointSubmissionMatch = pathname.match(/^\/api\/fieldwork-points\/([^/]+)\/submissions$/);
  if (fieldworkPointSubmissionMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await submitFieldwork(user, fieldworkPointSubmissionMatch[1], await readBody(request), request.headers['idempotency-key'] || ''));
  }
  const fieldworkSubmissionReviewMatch = pathname.match(/^\/api\/fieldwork-submissions\/([^/]+)\/review$/);
  if (fieldworkSubmissionReviewMatch && method === 'PATCH') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await reviewFieldworkSubmission(user, fieldworkSubmissionReviewMatch[1], await readBody(request)));
  }

  const scoreImportCollectionMatch = pathname.match(/^\/api\/exams\/([^/]+)\/score-imports$/);
  if (scoreImportCollectionMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 201, await createScoreImportBatch(user, scoreImportCollectionMatch[1], body.fileId, request.headers['idempotency-key'] || body.idempotencyKey || ''));
  }
  const scoreImportMatch = pathname.match(/^\/api\/score-imports\/([^/]+)(?:\/(confirm))?$/);
  if (scoreImportMatch) {
    const [, batchId, action] = scoreImportMatch;
    if (!action && method === 'GET') {
      const { user } = await requireUser(request);
      return sendJson(response, 200, await getScoreImportBatch(user, batchId));
    }
    if (action === 'confirm' && method === 'POST') {
      checkOrigin(request);
      const { user } = await requireUser(request);
      await readBody(request);
      return sendJson(response, 200, await confirmScoreImport(user, batchId));
    }
  }
  const examLearningSummaryMatch = pathname.match(/^\/api\/courses\/([^/]+)\/exams\/([^/]+)\/learning-summary$/);
  if (examLearningSummaryMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await examLearningSummary(user, examLearningSummaryMatch[1], examLearningSummaryMatch[2]));
  }
  const examResultsMatch = pathname.match(/^\/api\/exams\/([^/]+)\/results$/);
  if (examResultsMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await listExamResults(user, examResultsMatch[1]));
  }
  if (examResultsMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    await readBody(request);
    return sendJson(response, 200, await publishExamResults(user, examResultsMatch[1]));
  }
  const examScoreCorrectionMatch = pathname.match(/^\/api\/exams\/([^/]+)\/scores\/([^/]+)$/);
  if (examScoreCorrectionMatch && method === 'PATCH') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await correctExamScore(user, examScoreCorrectionMatch[1], examScoreCorrectionMatch[2], await readBody(request)));
  }
  const myExamResultMatch = pathname.match(/^\/api\/me\/exams\/([^/]+)\/result$/);
  if (myExamResultMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await listExamResults(user, myExamResultMatch[1], { studentOnly: true }));
  }
  if (pathname === '/api/me/attendance' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await studentAttendanceHistory(user) });
  }

  if (pathname === '/api/attendance/roll-call' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, { items: await rollCall(user, body.className) });
  }

  if (pathname === '/api/attendance/checkins' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await startAttendanceCheckin(user, await readBody(request)));
  }
  if (pathname === '/api/attendance/checkins/teacher' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await teacherAttendanceCheckinView(user, {
      courseId: url.searchParams.get('courseId'), courseSessionId: url.searchParams.get('sessionId'), classId: url.searchParams.get('classId'),
    }));
  }
  if (pathname === '/api/attendance/checkins/active' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await studentActiveAttendanceCheckins(user) });
  }
  if (pathname === '/api/attendance/checkins/sign' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await submitAttendanceCheckin(user, (await readBody(request)).code));
  }
  const checkinQrMatch = pathname.match(/^\/api\/attendance\/checkins\/([^/]+)\/qr\.svg$/);
  if (checkinQrMatch && method === 'GET') {
    const { user } = await requireUser(request);
    const result = await attendanceCheckinQr(user, checkinQrMatch[1], requestBaseUrl(request));
    response.writeHead(200, {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Content-Length': Buffer.byteLength(result.svg),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(result.svg);
    return;
  }
  const checkinCloseMatch = pathname.match(/^\/api\/attendance\/checkins\/([^/]+)\/close$/);
  if (checkinCloseMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await closeAttendanceCheckin(user, checkinCloseMatch[1]));
  }

  if (pathname === '/api/submissions' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 201, await submitAssignment(user, body.assignmentId, body.content));
  }

  const courseQuestionsMatch = pathname.match(/^\/api\/courses\/([^/]+)\/questions$/);
  if (courseQuestionsMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await listCourseQuestions(user, courseQuestionsMatch[1], {
      classId: url.searchParams.get('classId') || '', status: url.searchParams.get('status') || '', cursor: url.searchParams.get('cursor') || '', limit: url.searchParams.get('limit') || 50,
    }));
  }
  if (courseQuestionsMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await createCourseQuestion(user, courseQuestionsMatch[1], await readBody(request)));
  }
  if (pathname === '/api/me/questions' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await listMyQuestions(user, {
      classId: url.searchParams.get('classId') || '', status: url.searchParams.get('status') || '', cursor: url.searchParams.get('cursor') || '', limit: url.searchParams.get('limit') || 50,
    }));
  }
  const questionAnswersMatch = pathname.match(/^\/api\/questions\/([^/]+)\/answers$/);
  if (questionAnswersMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await listAnswers(user, questionAnswersMatch[1]) });
  }
  if (questionAnswersMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 201, await createAnswer(user, questionAnswersMatch[1], body.content, request.headers['idempotency-key'] || ''));
  }
  const questionDetailMatch = pathname.match(/^\/api\/questions\/([^/]+)$/);
  if (questionDetailMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await getQuestion(user, questionDetailMatch[1]));
  }
  const answerRevisionsMatch = pathname.match(/^\/api\/answers\/([^/]+)\/revisions$/);
  if (answerRevisionsMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await listAnswerRevisions(user, answerRevisionsMatch[1]) });
  }
  const answerMatch = pathname.match(/^\/api\/answers\/([^/]+)$/);
  if (answerMatch && method === 'PATCH') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, await updateAnswer(user, answerMatch[1], body.content));
  }

  const courseReviewPlansMatch = pathname.match(/^\/api\/courses\/([^/]+)\/review-plans(?:\/ensure)?$/);
  if (courseReviewPlansMatch && (method === 'GET' || method === 'POST')) {
    if (method === 'POST') checkOrigin(request);
    const { user } = await requireUser(request);
    const courseId = courseReviewPlansMatch[1];
    if (method === 'GET') return sendJson(response, 200, await listCourseReviewPlans(user, courseId));
    return sendJson(response, 200, await ensureCourseReviewPlans(user, courseId));
  }

  const learningAnalysisMatch = pathname.match(/^\/api\/courses\/([^/]+)\/students\/([^/]+)\/learning-analysis$/);
  if (learningAnalysisMatch && (method === 'GET' || method === 'POST')) {
    if (method === 'POST') checkOrigin(request);
    const { user } = await requireUser(request);
    const courseId = decodeURIComponent(learningAnalysisMatch[1]);
    const studentId = decodeURIComponent(learningAnalysisMatch[2]);
    if (method === 'GET') return sendJson(response, 200, await studentLearningAnalysis(user, courseId, studentId));
    await readBody(request);
    return sendJson(response, 200, await generateStudentLearningAnalysis(user, courseId, studentId));
  }

  if (pathname === '/api/calendar' && method === 'GET') {
    const { user } = await requireUser(request);
    const from = url.searchParams.get('from') || '2000-01-01';
    const to = url.searchParams.get('to') || '2100-01-01';
    return sendJson(response, 200, { items: await calendarEvents(user, from, to) });
  }

  const courseMembersMatch = pathname.match(/^\/api\/courses\/([^/]+)\/members$/);
  if (courseMembersMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await courseMembers(user, courseMembersMatch[1]) });
  }
  if (courseMembersMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, { items: await addCourseMember(user, courseMembersMatch[1], await readBody(request)) });
  }
  const courseMemberMatch = pathname.match(/^\/api\/courses\/([^/]+)\/members\/([^/]+)$/);
  if (courseMemberMatch && method === 'DELETE') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await removeCourseMember(user, courseMemberMatch[1], courseMemberMatch[2]));
  }
  const classMembersMatch = pathname.match(/^\/api\/classes\/([^/]+)\/members$/);
  if (classMembersMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await classMembers(user, classMembersMatch[1]) });
  }

  const groupClassMatch = pathname.match(/^\/api\/teaching-groups\/([^/]+)\/classes\/([^/]+)$/);
  if (groupClassMatch && (method === 'POST' || method === 'DELETE')) {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await setTeachingGroupClass(user, groupClassMatch[1], groupClassMatch[2], method === 'POST'));
  }

  const sessionLearningStatusMatch = pathname.match(/^\/api\/courses\/([^/]+)\/sessions\/([^/]+)\/learning-status$/);
  if (sessionLearningStatusMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await sessionLearningStatus(user, sessionLearningStatusMatch[1], sessionLearningStatusMatch[2]));
  }

  const sessionAttendanceMatch = pathname.match(/^\/api\/courses\/([^/]+)\/sessions\/([^/]+)\/attendance$/);
  if (sessionAttendanceMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await listSessionAttendance(user, sessionAttendanceMatch[1], sessionAttendanceMatch[2], url.searchParams.get('classId')));
  }
  if (sessionAttendanceMatch && method === 'PUT') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await saveSessionAttendance(user, sessionAttendanceMatch[1], sessionAttendanceMatch[2], await readBody(request)));
  }
  const attendanceCorrectionMatch = pathname.match(/^\/api\/attendance\/([^/]+)$/);
  if (attendanceCorrectionMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, await attendanceDetail(user, attendanceCorrectionMatch[1]));
  }
  if (attendanceCorrectionMatch && method === 'PATCH') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await correctAttendance(user, attendanceCorrectionMatch[1], await readBody(request)));
  }
  if (pathname === '/api/attendance' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await saveAttendance(user, await readBody(request)));
  }

  const submissionRevisionsMatch = pathname.match(/^\/api\/submissions\/([^/]+)\/revisions$/);
  if (submissionRevisionsMatch && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await listSubmissionRevisions(user, submissionRevisionsMatch[1]) });
  }
  const submissionFinalizeMatch = pathname.match(/^\/api\/submissions\/([^/]+)\/finalize$/);
  if (submissionFinalizeMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    const body = await readBody(request);
    return sendJson(response, 200, await finalizeSubmission(user, submissionFinalizeMatch[1], body));
  }

  const remedialAttachmentMatch = pathname.match(/^\/api\/remedial-completions\/([^/]+)\/attachments\/([^/]+)\/download$/);
  if (remedialAttachmentMatch && method === 'GET') {
    const { user } = await requireUser(request);
    sendAuthorizedFileDownload(response, await getRemedialCompletionFile(user, remedialAttachmentMatch[1], remedialAttachmentMatch[2]));
    return;
  }
  const fieldworkAttachmentMatch = pathname.match(/^\/api\/fieldwork-submissions\/([^/]+)\/attachments\/([^/]+)\/download$/);
  if (fieldworkAttachmentMatch && method === 'GET') {
    const { user } = await requireUser(request);
    sendAuthorizedFileDownload(response, await getFieldworkSubmissionFile(user, fieldworkAttachmentMatch[1], fieldworkAttachmentMatch[2]));
    return;
  }

  if (pathname === '/api/files/upload-intents' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await createFileUploadIntent(user, await readBody(request)));
  }
  const fileCompleteMatch = pathname.match(/^\/api\/files\/([^/]+)\/complete$/);
  if (fileCompleteMatch && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await completeFileUpload(user, fileCompleteMatch[1], await readBody(request)));
  }

  if (pathname === '/api/files' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { items: await listFiles(user, url.searchParams.get('entityType'), url.searchParams.get('entityId')) });
  }
  if (pathname === '/api/files' && method === 'POST') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 201, await createFile(user, await readBody(request)));
  }
  const fileMatch = pathname.match(/^\/api\/files\/([^/]+)$/);
  if (fileMatch && method === 'DELETE') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await deleteFile(user, fileMatch[1]));
  }
  const fileDownloadMatch = pathname.match(/^\/api\/files\/([^/]+)\/download$/);
  if (fileDownloadMatch && method === 'GET') {
    const { user } = await requireUser(request);
    const download = await getFileDownload(user, fileDownloadMatch[1]);
    if (download.url) {
      response.writeHead(302, { Location: download.url, 'Cache-Control': 'private, no-store' });
      response.end();
      return;
    }
    sendFileRange(response, download.path, {
      mime: download.file.mime || 'application/octet-stream',
      name: download.file.name,
      disposition: 'attachment',
      range: request.headers.range || '',
    });
    return;
  }

  if (pathname === '/api/notifications' && method === 'GET') {
    const { user } = await requireUser(request);
    const url = new URL(request.url, 'http://localhost');
    const [items, count] = await Promise.all([
      listNotifications(user, {
        limit: Number(url.searchParams.get('limit')) || 50,
        beforeSeq: Number(url.searchParams.get('before')) || 0,
      }),
      unreadCount(user),
    ]);
    return sendJson(response, 200, { items, unreadCount: count });
  }

  if (pathname === '/api/notifications/unread-count' && method === 'GET') {
    const { user } = await requireUser(request);
    return sendJson(response, 200, { unreadCount: await unreadCount(user) });
  }

  if (pathname === '/api/notifications/read-all' && method === 'PATCH') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, { ...(await markAllRead(user)), unreadCount: 0 });
  }

  const notificationMatch = pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (notificationMatch && method === 'PATCH') {
    checkOrigin(request);
    const { user } = await requireUser(request);
    return sendJson(response, 200, await markRead(user, notificationMatch[1]));
  }

  throw new HttpError(404, '接口不存在', 'NOT_FOUND');
}

function isPublicApiPath(pathname) {
  return pathname === '/api/health' || pathname === '/api/ready' || pathname.startsWith('/api/auth/')
    || pathname.startsWith('/api/media/local-upload/') || pathname.startsWith('/api/media/local-download/');
}

const server = createServer(async (request, response) => {
  const startedAt = performance.now();
  let failed = false;
  let isApi = false;
  let isNotificationStream = false;
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  response.setHeader('Content-Security-Policy', contentSecurityPolicy(objectStorageEndpointOrigin()));
  try {
    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    isApi = url.pathname.startsWith('/api/');
    isNotificationStream = isApi && url.pathname === '/api/notifications/stream' && request.method === 'GET';
    if (isNotificationStream) {
      // The stream owns its headers, lifecycle and errors; never run the JSON API finally path.
      await handleNotificationStream(request, response, url);
      return;
    }
    if (isApi) {
      if (isPublicApiPath(url.pathname)) {
        await handleApi(request, response, url);
      } else {
        const token = requestSessionToken(request, url);
        const user = await sessionUser(token);
        if (user) {
          await withDatabaseContext({ tenantId: user.tenantId, userId: user.id, accountType: user.accountType },
            () => handleApi(request, response, url));
        } else {
          await handleApi(request, response, url);
        }
      }
    } else await serveStatic(request, response);
  } catch (error) {
    failed = true;
    const databaseConstraintErrors = {
      '23503': { status: 409, code: 'RELATION_CONFLICT', message: '关联数据不存在或不符合归属约束' },
      '23505': { status: 409, code: 'DUPLICATE_RESOURCE', message: '数据已存在，请刷新后重试' },
      '23502': { status: 422, code: 'DATA_VALIDATION', message: '缺少必需的数据字段' },
      '23514': { status: 422, code: 'DATA_VALIDATION', message: '数据未通过业务约束校验' },
    };
    const databaseError = databaseConstraintErrors[error.code];
    const status = error instanceof HttpError ? error.status : (databaseError?.status || 500);
    if (status >= 500) console.error(error);
    sendJson(response, status, {
      error: error instanceof HttpError ? error.message : (databaseError?.message || '服务器内部错误'),
      code: error instanceof HttpError ? (error.code || 'INTERNAL_ERROR') : (databaseError?.code || 'INTERNAL_ERROR'),
    }, error.retryAfterSeconds ? { 'Retry-After': String(error.retryAfterSeconds) } : {});
  } finally {
    if (isApi && !isNotificationStream) recordApiRequest(performance.now() - startedAt, failed);
  }
});

server.listen(config.port, config.host, () => {
  console.log(`新思智教全栈服务已启动：http://${config.host}:${config.port}`);
  console.log('数据库：PostgreSQL');
  console.log(`静态目录：${config.staticRoot}`);
});

let jobRunning = false;
const jobTimer = setInterval(async () => {
  if (jobRunning) return;
  jobRunning = true;
  try {
    await withDatabaseContext({ bypassRls: true }, async () => {
      await runDueNotifications();
      await runDuePreclassDigests();
    });
  } catch (error) { console.error('通知任务失败：', error.message); }
  finally { jobRunning = false; }
}, 30_000);
jobTimer.unref();

const authRateLimitCleanupTimer = setInterval(() => {
  Promise.all([pruneAuthRateLimits(), prunePasswordResetTokens()]).catch((error) => console.error('认证限流记录清理失败：', error.message));
}, 6 * 60 * 60 * 1000);
authRateLimitCleanupTimer.unref();

function shutdown() {
  clearInterval(jobTimer);
  clearInterval(authRateLimitCleanupTimer);
  for (const connections of notificationConnections.values()) {
    for (const response of connections) if (!response.destroyed) response.end();
  }
  server.close(() => {
    (async () => {
      await stopNotificationListener();
      await closeDb();
    })().catch((error) => { console.error(error); process.exitCode = 1; });
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
