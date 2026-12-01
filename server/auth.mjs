import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { config } from './config.mjs';
import { all, get, newId, now, run, transaction } from './db.mjs';
import { assertMailConfigured, MailError, sendMail } from './services/mail.mjs';
import { notify } from './services/notifications.mjs';

export class HttpError extends Error {
  constructor(status, message, code = 'BAD_REQUEST') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const STUDENT_ACTIVATION_TTL_MS = 10 * 60 * 1000;
const PASSWORD_RESET_SUCCESS_MESSAGE = '如果该邮箱对应的账号可用，重置链接已发送，请查收邮件';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored) return false;
  const [scheme, salt, expected] = String(stored).split('$');
  if (scheme !== 'scrypt' || !salt || !expected) return false;
  const actual = scryptSync(String(password), salt, 64);
  const expectedBuffer = Buffer.from(expected, 'hex');
  return actual.length === expectedBuffer.length && timingSafeEqual(actual, expectedBuffer);
}

export async function publicUser(row) {
  if (!row) return null;
  const accountType = row.account_type;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    accountType,
    status: row.status,
    email: row.email,
    name: row.name,
    dept: row.dept,
    // Older frontend clients still read this single-item display field.
    roles: [accountType],
  };
}

export async function findUserByEmail(tenantId, email) {
  const normalized = String(email || '').trim().toLowerCase();
  const direct = await get('SELECT * FROM users WHERE tenant_id = ? AND lower(email) = lower(?)', tenantId, normalized);
  if (direct) return direct;
  return await get(`SELECT u.* FROM user_email_aliases a
    JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
    WHERE a.tenant_id = ? AND a.email = ?`, tenantId, normalized);
}

const SESSION_TOUCH_INTERVAL_MS = 30 * 1000;

export async function createSession(userId, meta = {}) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const current = now();
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600 * 1000).toISOString();
  const account = await get("SELECT tenant_id FROM users WHERE id = ? AND status = 'active'", userId);
  if (!account) throw new HttpError(401, '账号不可用', 'UNAUTHORIZED');
  const clientIp = String(meta.clientIp || '').slice(0, 120);
  const userAgent = String(meta.userAgent || '').slice(0, 512);
  await run('INSERT INTO sessions(id, tenant_id, user_id, token_hash, expires_at, last_seen_at, client_ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    newId(), account.tenant_id, userId, tokenHash, expiresAt, current, clientIp, userAgent);
  return { token, expiresAt };
}

export async function sessionUser(token) {
  if (!token) return null;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const current = now();
  const staleBefore = new Date(Date.now() - SESSION_TOUCH_INTERVAL_MS).toISOString();
  const row = await get(`WITH touched AS (
      UPDATE sessions SET last_seen_at = ?
      WHERE token_hash = ? AND expires_at > ? AND last_seen_at < ?
      RETURNING id
    )
    SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'`,
  current, tokenHash, current, staleBefore, tokenHash, current);
  return row ? await publicUser(row) : null;
}

export async function destroySession(token) {
  if (!token) return;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  await run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
}

function authSubjectHash(scope, subject) {
  return createHmac('sha256', config.sessionSecret).update(scope + '\0' + subject).digest('hex');
}

async function consumeRateLimit(tenantId, scope, subject, maximum, windowMs) {
  if (!subject) return null;
  const timestamp = new Date();
  const currentTime = timestamp.toISOString();
  const cutoff = new Date(timestamp.getTime() - windowMs).toISOString();
  const sql = 'INSERT INTO auth_rate_limits(tenant_id, scope, subject_hash, window_started_at, attempts, updated_at) ' +
    'VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT (tenant_id, scope, subject_hash) DO UPDATE SET ' +
    'attempts = CASE WHEN auth_rate_limits.window_started_at <= ? THEN 1 ELSE auth_rate_limits.attempts + 1 END, ' +
    'window_started_at = CASE WHEN auth_rate_limits.window_started_at <= ? THEN ? ELSE auth_rate_limits.window_started_at END, ' +
    'updated_at = ? RETURNING attempts, window_started_at';
  const row = await get(sql, tenantId, scope, authSubjectHash(scope, subject), currentTime, currentTime,
    cutoff, cutoff, currentTime, currentTime);
  const attempts = Number(row.attempts);
  if (attempts <= maximum) return null;
  const windowStartedAt = new Date(row.window_started_at).getTime();
  return Math.max(1, Math.ceil((windowStartedAt + windowMs - timestamp.getTime()) / 1000));
}

export async function consumeAuthRateLimits(tenantId, limits) {
  let retryAfterSeconds = 0;
  await transaction(async () => {
    for (const [scope, subject, maximum, windowMs] of limits) {
      const retryAfter = await consumeRateLimit(tenantId, scope, subject, maximum, windowMs);
      if (retryAfter) retryAfterSeconds = Math.max(retryAfterSeconds, retryAfter);
    }
  });
  if (retryAfterSeconds) {
    const error = new HttpError(429, '请求过于频繁，请稍后重试', 'RATE_LIMITED');
    error.retryAfterSeconds = retryAfterSeconds;
    throw error;
  }
}

export async function pruneAuthRateLimits() {
  const result = await run("DELETE FROM auth_rate_limits WHERE updated_at < now() - interval '24 hours'");
  return result.changes;
}

const DUMMY_PASSWORD_HASH = hashPassword(randomBytes(32).toString('hex'));

export async function loginUser(email, password, tenantId = 'default', options = {}) {
  if (tenantId && typeof tenantId === 'object') {
    options = tenantId;
    tenantId = options.tenantId || 'default';
  }
  const authOptions = options && typeof options === 'object' ? options : {};
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (normalizedEmail.length > 254 || String(password || '').length > 1024) throw new HttpError(401, '邮箱或密码错误');
  if (!await get('SELECT id FROM tenants WHERE id = ?', tenantId)) throw new HttpError(401, '邮箱或密码错误');
  const limits = [['login_email', normalizedEmail, 10, LOGIN_WINDOW_MS]];
  if (authOptions.clientAddress) limits.push(['login_ip', authOptions.clientAddress, 120, LOGIN_WINDOW_MS]);
  await consumeAuthRateLimits(tenantId, limits);
  const row = await findUserByEmail(tenantId, normalizedEmail);
  if (row && row.status === 'active' && !row.password_hash) {
    throw new HttpError(403, '账号尚未激活，请使用管理员发放的激活码设置密码', 'ACCOUNT_ACTIVATION_REQUIRED');
  }
  const passwordMatches = verifyPassword(password || '', row?.password_hash || DUMMY_PASSWORD_HASH);
  if (!row || row.status !== 'active' || !passwordMatches) throw new HttpError(401, '邮箱或密码错误');
  const user = await publicUser(row);
  await run('DELETE FROM auth_rate_limits WHERE tenant_id = ? AND scope = ? AND subject_hash = ?',
    tenantId, 'login_email', authSubjectHash('login_email', normalizedEmail));
  return user;
}

function oneTimeTokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function passwordResetSuccess() {
  return { ok: true, message: PASSWORD_RESET_SUCCESS_MESSAGE };
}

function asHttpMailError(error) {
  if (error instanceof MailError) return new HttpError(error.status, error.message, error.code);
  return error;
}

export async function requestPasswordReset(email, tenantId = 'default') {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const normalizedTenantId = String(tenantId || 'default').trim() || 'default';
  if (!normalizedEmail || normalizedEmail.length > 254 || !/^\S+@\S+\.\S+$/.test(normalizedEmail)) {
    throw new HttpError(400, '邮箱格式不正确');
  }
  try {
    // Validate before looking up the account so unavailable mail has the same 503 semantics for every address.
    assertMailConfigured();
  } catch (error) {
    throw asHttpMailError(error);
  }

  const token = randomBytes(32).toString('base64url');
  const timestamp = now();
  const account = await transaction(async () => {
    const row = await get(`SELECT id, tenant_id, email FROM users
      WHERE tenant_id = ? AND lower(email) = lower(?) AND status = 'active' AND password_hash IS NOT NULL FOR UPDATE`, normalizedTenantId, normalizedEmail);
    if (!row) return null;
    await run("DELETE FROM password_reset_tokens WHERE tenant_id = ? AND user_id = ? AND purpose = 'reset'", row.tenant_id, row.id);
    await run(`INSERT INTO password_reset_tokens(id, tenant_id, user_id, token_hash, expires_at, consumed_at, created_at, purpose)
      VALUES (?, ?, ?, ?, ?, NULL, ?, 'reset')`, newId(), row.tenant_id, row.id, oneTimeTokenHash(token),
    new Date(new Date(timestamp).getTime() + PASSWORD_RESET_TTL_MS).toISOString(), timestamp);
    return row;
  });
  if (!account) return passwordResetSuccess();

  const baseUrl = String(config.appBaseUrl || '').trim().replace(/\/+$/, '');
  const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const text = `您请求重置新思智教账号密码。\n\n请在 30 分钟内打开以下链接并设置新密码：\n${resetUrl}\n\n如果不是您本人操作，请忽略本邮件。`;
  const escapedUrl = resetUrl.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const html = `<p>您请求重置新思智教账号密码。</p><p>请在 30 分钟内<a href="${escapedUrl}">设置新密码</a>。</p><p>如果不是您本人操作，请忽略本邮件。</p>`;
  try {
    await sendMail({ to: account.email, subject: '新思智教密码重置', text, html });
  } catch (error) {
    throw asHttpMailError(error);
  }
  return passwordResetSuccess();
}

export async function resetPassword(token, password) {
  const normalizedToken = typeof token === 'string' ? token.trim() : '';
  if (!normalizedToken || normalizedToken.length > 256) throw new HttpError(400, '重置令牌无效或已过期');
  if (typeof password !== 'string' || password.length < 8 || password.length > 1024) {
    throw new HttpError(400, '密码长度必须为 8 至 1024 个字符');
  }
  const timestamp = now();
  return await transaction(async () => {
    const candidate = await get(`SELECT tenant_id, user_id FROM password_reset_tokens
      WHERE token_hash = ? AND purpose = 'reset' AND consumed_at IS NULL AND expires_at > ?`, oneTimeTokenHash(normalizedToken), timestamp);
    if (!candidate) throw new HttpError(400, '重置令牌无效或已过期');

    // Lock the user before the token, matching requestPasswordReset and avoiding lock-order deadlocks.
    const account = await get(`SELECT id FROM users
      WHERE id = ? AND tenant_id = ? AND status = 'active' FOR UPDATE`, candidate.user_id, candidate.tenant_id);
    if (!account) throw new HttpError(400, '重置令牌无效或已过期');
    // The conditional update makes consumption atomic when the same token is submitted concurrently.
    const reset = await get(`UPDATE password_reset_tokens SET consumed_at = ?
      WHERE token_hash = ? AND tenant_id = ? AND user_id = ? AND purpose = 'reset' AND consumed_at IS NULL AND expires_at > ?
      RETURNING tenant_id, user_id`, timestamp, oneTimeTokenHash(normalizedToken), candidate.tenant_id, candidate.user_id, timestamp);
    if (!reset) throw new HttpError(400, '重置令牌无效或已过期');

    await run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
      hashPassword(password), timestamp, account.id, reset.tenant_id);
    await run('DELETE FROM sessions WHERE tenant_id = ? AND user_id = ?', reset.tenant_id, account.id);
    await run("DELETE FROM password_reset_tokens WHERE tenant_id = ? AND user_id = ? AND purpose = 'reset'", reset.tenant_id, account.id);
    return { ok: true };
  });
}

function invalidStudentActivation() {
  return new HttpError(400, '激活码无效、已过期或账号不可用', 'ACTIVATION_CODE_INVALID');
}

export async function activateStudentAccount({ tenantId, studentNo, activationCode, password } = {}, options = {}) {
  const normalizedTenantId = String(tenantId || 'default').trim() || 'default';
  const identifier = typeof studentNo === 'string' ? studentNo.trim() : '';
  const normalizedCode = typeof activationCode === 'string' ? activationCode.trim() : '';
  if (!identifier || identifier.length > 254 || !/^\d{8}$/.test(normalizedCode)) throw invalidStudentActivation();
  if (typeof password !== 'string' || password.length < 8 || password.length > 1024) {
    throw new HttpError(400, '密码长度必须为 8 至 1024 个字符', 'VALIDATION_ERROR');
  }
  const limits = [['login_email', identifier.toLowerCase(), 10, LOGIN_WINDOW_MS]];
  if (options.clientAddress) limits.push(['login_ip', options.clientAddress, 120, LOGIN_WINDOW_MS]);
  await consumeAuthRateLimits(normalizedTenantId, limits);

  const timestamp = now();
  const user = await transaction(async () => {
    // The login identifier accepts either an exact canonical student number or a case-insensitive email.
    // Reject ambiguous matches instead of activating an arbitrary account.
    const matches = await all(`SELECT u.* FROM users u
      WHERE u.tenant_id = ? AND u.account_type = 'student' AND (
        u.student_no = ? OR lower(u.email) = lower(?)
      ) ORDER BY u.id LIMIT 2`, normalizedTenantId, identifier, identifier);
    if (matches.length !== 1) throw invalidStudentActivation();

    // Every activation writer locks the user first, matching code issuance and reset flows.
    const account = await get(`SELECT * FROM users
      WHERE id = ? AND tenant_id = ? AND account_type = 'student' FOR UPDATE`, matches[0].id, normalizedTenantId);
    if (!account || account.status !== 'active' || account.password_hash !== null) throw invalidStudentActivation();
    const candidate = await get(`SELECT id FROM password_reset_tokens
      WHERE tenant_id = ? AND user_id = ? AND token_hash = ? AND purpose = 'activation'
        AND consumed_at IS NULL AND expires_at > ?`, normalizedTenantId, account.id, oneTimeTokenHash(normalizedCode), timestamp);
    if (!candidate) throw invalidStudentActivation();

    // Conditional consumption protects the one-time guarantee in addition to the user lock.
    const consumed = await get(`UPDATE password_reset_tokens SET consumed_at = ?
      WHERE id = ? AND tenant_id = ? AND user_id = ? AND purpose = 'activation'
        AND consumed_at IS NULL AND expires_at > ? RETURNING id`,
    timestamp, candidate.id, normalizedTenantId, account.id, timestamp);
    if (!consumed) throw invalidStudentActivation();

    const updated = await get(`UPDATE users SET password_hash = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ? AND account_type = 'student' AND password_hash IS NULL
      RETURNING *`, hashPassword(password), timestamp, account.id, normalizedTenantId);
    if (!updated) throw invalidStudentActivation();
    await run('DELETE FROM sessions WHERE tenant_id = ? AND user_id = ?', normalizedTenantId, account.id);
    return await publicUser(updated);
  });
  await run("DELETE FROM auth_rate_limits WHERE tenant_id = ? AND scope = 'login_email' AND subject_hash = ?",
    normalizedTenantId, authSubjectHash('login_email', identifier.toLowerCase()));
  return user;
}

export async function prunePasswordResetTokens() {
  await run("DELETE FROM password_reset_tokens WHERE expires_at < now() - interval '1 day'");
}

export async function demoUser() {
  const row = await get("SELECT * FROM users WHERE tenant_id = 'demo' AND email = 'teacher@xszj.edu.cn'");
  if (!row) throw new HttpError(503, '演示数据尚未初始化，请先运行 npm run db:seed');
  return await publicUser(row);
}

export async function updateProfile(user, patch) {
  const allowed = {};
  if (typeof patch.name === 'string' && patch.name.trim()) allowed.name = patch.name.trim().slice(0, 80);
  if (typeof patch.dept === 'string') allowed.dept = patch.dept.trim().slice(0, 120);
  if (typeof patch.email === 'string' && /^\S+@\S+\.\S+$/.test(patch.email.trim())) allowed.email = patch.email.trim().toLowerCase();
  if (!Object.keys(allowed).length) return user;
  await run('UPDATE users SET name = ?, dept = ?, email = ?, updated_at = ? WHERE id = ?',
    allowed.name ?? user.name, allowed.dept ?? user.dept, allowed.email ?? user.email, now(), user.id);
  return await publicUser(await get('SELECT * FROM users WHERE id = ?', user.id));
}

async function accessRequestUser(user, adminOnly = false) {
  if (!user?.id || !user?.tenantId || !['student', 'teacher', 'admin'].includes(user.accountType)) {
    throw new HttpError(401, '请先登录', 'UNAUTHORIZED');
  }
  if (adminOnly && user.accountType !== 'admin') {
    throw new HttpError(403, '当前账号没有执行此操作的权限', 'FORBIDDEN');
  }
  const row = await get('SELECT id, tenant_id, status FROM users WHERE id = ? AND tenant_id = ?', user.id, user.tenantId);
  if (!row || row.status !== 'active') throw new HttpError(401, '账号不可用', 'UNAUTHORIZED');
  return row;
}

async function auditAccessRequest(user, action, request, detail = {}) {
  await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
    VALUES (?, ?, ?, ?, 'access_requests', ?, ?)`, newId(), user.tenantId, user.id, action, request.id,
  JSON.stringify({ kind: request.kind, userId: request.user_id, courseId: request.course_id, ...detail }));
}

async function createAccessRequest(user, kind, courseId, message) {
  const actor = await accessRequestUser(user);
  const pending = await get(`SELECT id FROM access_requests WHERE tenant_id = ? AND user_id = ? AND kind = ? AND course_id IS NOT DISTINCT FROM ? AND status = 'pending'`,
    actor.tenant_id, actor.id, kind, courseId);
  if (pending) throw new HttpError(409, '已有待处理的同类申请');
  const id = newId();
  const timestamp = now();
  return await transaction(async () => {
    await run(`INSERT INTO access_requests(id, tenant_id, user_id, kind, course_id, message, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, actor.tenant_id, actor.id, kind, courseId,
    String(message || '').trim().slice(0, 1000), timestamp, timestamp);
    const request = await get('SELECT * FROM access_requests WHERE id = ? AND tenant_id = ?', id, actor.tenant_id);
    if (request.kind === 'course_enrollment') {
      const course = await get('SELECT name FROM courses WHERE id = ? AND tenant_id = ?', request.course_id, actor.tenant_id);
      const admins = await all("SELECT id FROM users WHERE tenant_id = ? AND account_type = 'admin' AND status = 'active'", actor.tenant_id);
      for (const admin of admins) {
        await notify({
          tenantId: actor.tenant_id, userId: admin.id,
          title: '新的课程加入申请',
          detail: `${user.name || '学生'}申请加入课程「${course?.name || request.course_id}」。`,
          eventType: 'course_enrollment.requested', courseId: request.course_id,
          entityType: 'access_request', entityId: request.id,
          href: '#/admin-console?tab=access-requests', dedupeKey: `access-request:${request.id}:requested`,
        });
      }
    }
    await auditAccessRequest(user, 'access_request_create', request);
    return request;
  });
}

export async function requestTeacherRole() {
  throw new HttpError(410, '教师账号由管理员统一创建，不支持自助申请账号类型', 'ACCOUNT_SELF_SERVICE_DISABLED');
}

export async function requestCourseEnrollment(user, courseId, message) {
  const actor = await accessRequestUser(user);
  if (user.accountType !== 'student') throw new HttpError(403, '只有管理员发放的学生账号可以申请加入课程', 'ACCOUNT_TYPE_MISMATCH');
  const course = await get('SELECT id FROM courses WHERE id = ? AND tenant_id = ?', courseId, actor.tenant_id);
  if (!course) throw new HttpError(404, '课程不存在');
  return await createAccessRequest(user, 'course_enrollment', course.id, message);
}

export async function listMyAccessRequests(user) {
  const actor = await accessRequestUser(user);
  return await all(`SELECT ar.*, c.name AS course_name FROM access_requests ar
    LEFT JOIN courses c ON c.id = ar.course_id AND c.tenant_id = ar.tenant_id
    WHERE ar.tenant_id = ? AND ar.user_id = ? ORDER BY ar.created_at DESC`, actor.tenant_id, actor.id);
}

export async function listAccessRequests(user, status) {
  const actor = await accessRequestUser(user, true);
  const statuses = ['pending', 'approved', 'rejected'];
  if (status !== undefined && status !== null && status !== '' && !statuses.includes(status)) {
    throw new HttpError(400, '申请状态无效');
  }
  const params = [actor.tenant_id];
  let sql = `SELECT ar.*, u.name AS user_name, u.email AS user_email, c.name AS course_name
    FROM access_requests ar
    JOIN users u ON u.id = ar.user_id AND u.tenant_id = ar.tenant_id
    LEFT JOIN courses c ON c.id = ar.course_id AND c.tenant_id = ar.tenant_id
    WHERE ar.tenant_id = ?`;
  if (status) {
    sql += ' AND ar.status = ?';
    params.push(status);
  }
  sql += ' ORDER BY ar.created_at DESC, ar.id DESC';
  return await all(sql, ...params);
}

export async function reviewAccessRequest(user, id, action) {
  const actor = await accessRequestUser(user, true);
  const normalizedAction = action === 'approve' ? 'approved' : (action === 'reject' ? 'rejected' : action);
  if (!['approved', 'rejected'].includes(normalizedAction)) throw new HttpError(400, '审批操作无效');
  return await transaction(async () => {
    const request = await get('SELECT * FROM access_requests WHERE id = ? AND tenant_id = ?', id, actor.tenant_id);
    if (!request) throw new HttpError(404, '申请不存在');
    if (request.status !== 'pending') throw new HttpError(409, '申请已经处理');
    const target = await get('SELECT id, tenant_id, account_type, student_no FROM users WHERE id = ? AND tenant_id = ? FOR UPDATE', request.user_id, actor.tenant_id);
    if (!target) throw new HttpError(404, '申请用户不存在');

    if (normalizedAction === 'approved' && request.kind === 'teacher_role') {
      throw new HttpError(409, '教师账号由管理员统一创建，请拒绝此旧类型申请并创建独立教师账号', 'ADMIN_ISSUED_ACCOUNT_ONLY');
    }
    if (normalizedAction === 'approved' && request.kind === 'course_enrollment') {
      if (target.account_type !== 'student') throw new HttpError(409, '课程加入审批不能改变账号类型，须由管理员发放学生账号', 'ACCOUNT_TYPE_MISMATCH');
      const studentNo = String(target.student_no || '').trim();
      if (!studentNo) throw new HttpError(409, '请先为该学生账号补充学号再审批入班', 'STUDENT_NUMBER_REQUIRED');
      const course = await get('SELECT id FROM courses WHERE id = ? AND tenant_id = ?', request.course_id, actor.tenant_id);
      if (!course) throw new HttpError(404, '课程不存在');
      await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role, student_no)
        VALUES (?, ?, ?, 'student', ?)
        ON CONFLICT (tenant_id, course_id, user_id) DO UPDATE SET student_no = EXCLUDED.student_no`,
      actor.tenant_id, course.id, target.id, studentNo);
      const classes = await all('SELECT id, course_id FROM classes WHERE course_id = ? AND tenant_id = ?', course.id, actor.tenant_id);
      for (const row of classes) {
        await run(`INSERT INTO class_members(tenant_id, class_id, user_id, student_no, course_id)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (class_id, user_id) DO UPDATE SET student_no = EXCLUDED.student_no`,
        actor.tenant_id, row.id, target.id, studentNo, course.id);
      }
    }

    const timestamp = now();
    await run(`UPDATE access_requests SET status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ? AND status = 'pending'`, normalizedAction, actor.id, timestamp, timestamp, request.id, actor.tenant_id);
    const reviewed = await get('SELECT * FROM access_requests WHERE id = ? AND tenant_id = ?', request.id, actor.tenant_id);
    if (reviewed.kind === 'course_enrollment' && reviewed.user_id !== actor.id) {
      const course = await get('SELECT name FROM courses WHERE id = ? AND tenant_id = ?', reviewed.course_id, actor.tenant_id);
      const approved = normalizedAction === 'approved';
      await notify({
        tenantId: actor.tenant_id, userId: reviewed.user_id,
        title: approved ? '课程加入申请已通过' : '课程加入申请未通过',
        detail: approved
          ? `您已加入课程「${course?.name || reviewed.course_id}」，现在可以进入课程学习。`
          : `您申请加入课程「${course?.name || reviewed.course_id}」的申请未通过，如有疑问请联系管理员。`,
        eventType: `course_enrollment.${normalizedAction}`, courseId: reviewed.course_id,
        entityType: 'access_request', entityId: reviewed.id,
        href: '#/s-home', dedupeKey: `access-request:${reviewed.id}:${normalizedAction}`,
      });
    }
    await auditAccessRequest(user, 'access_request_review', reviewed, {
      action: normalizedAction, reviewedBy: actor.id,
    });
    return reviewed;
  });
}
