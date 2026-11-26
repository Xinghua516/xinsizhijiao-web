import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { config, projectRoot } from '../server/config.mjs';
import { MailError, assertMailConfigured, sendMail } from '../server/services/mail.mjs';
import { adminOperations, healthSummary, readinessSummary, recordApiRequest } from '../server/services/ops.mjs';
import { backupPostgres } from '../scripts/backup-postgres.mjs';
import { parseRestoreArguments, restorePostgres } from '../scripts/restore-postgres.mjs';
import { runLoadTest } from '../scripts/load-test.mjs';

const silentLogger = { log() {} };
const mailMessage = { to: 'teacher@example.edu.cn', subject: '测试邮件', text: '测试正文' };

function useMailConfig(t, values) {
  const previous = {
    mailProvider: config.mailProvider,
    mailWebhookUrl: config.mailWebhookUrl,
    mailWebhookToken: config.mailWebhookToken,
    mailFrom: config.mailFrom,
  };
  Object.assign(config, values);
  t.after(() => Object.assign(config, previous));
}

function assertMailError(status, code) {
  return (error) => {
    assert.ok(error instanceof MailError);
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    return true;
  };
}

async function temporaryDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xszj-ops-mail-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('mail console 仅在开发环境模拟投递，disabled 明确返回 503', async (t) => {
  useMailConfig(t, { mailProvider: 'console' });
  t.mock.method(console, 'log', () => {});
  assert.doesNotThrow(() => assertMailConfigured({ production: false }));
  const result = await sendMail(mailMessage, {
    production: false,
    fetcher: async () => { throw new Error('console 不应发起网络请求'); },
  });
  assert.deepEqual(result, { provider: 'console', delivered: false, simulated: true });

  config.mailProvider = 'disabled';
  await assert.rejects(sendMail(mailMessage, { production: false }), assertMailError(503, 'MAIL_DISABLED'));
  await assert.rejects(sendMail(mailMessage, { production: true }), assertMailError(503, 'MAIL_DISABLED'));
  assert.throws(() => assertMailConfigured({ production: true }), assertMailError(503, 'MAIL_DISABLED'));
});

test('mail 生产环境拒绝 console、HTTP 和含凭据的 webhook', async (t) => {
  useMailConfig(t, { mailProvider: 'console', mailWebhookUrl: '' });
  assert.throws(() => assertMailConfigured({ production: true }), assertMailError(503, 'MAIL_NOT_CONFIGURED'));

  config.mailProvider = 'webhook';
  for (const endpoint of ['http://mail.example.edu.cn/hook', 'https://user:password@mail.example.edu.cn/hook']) {
    config.mailWebhookUrl = endpoint;
    assert.throws(() => assertMailConfigured({ production: true }), assertMailError(503, 'MAIL_NOT_CONFIGURED'));
  }
  config.mailProvider = 'smtp';
  assert.throws(() => assertMailConfigured({ production: false }), assertMailError(503, 'MAIL_NOT_CONFIGURED'));
});

test('mail HTTPS webhook 使用 Bearer、10 秒超时并禁止重定向', async (t) => {
  useMailConfig(t, {
    mailProvider: 'webhook',
    mailWebhookUrl: 'https://mail.example.edu.cn/hook',
    mailWebhookToken: 'webhook-secret',
    mailFrom: 'noreply@example.edu.cn',
  });
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (milliseconds) => {
    assert.equal(milliseconds, 10_000);
    return timeout(milliseconds);
  });
  let request;
  const result = await sendMail(mailMessage, {
    production: true,
    fetcher: async (url, options) => {
      request = { url, options };
      return new Response(null, { status: 204 });
    },
  });
  assert.deepEqual(result, { provider: 'webhook', delivered: true });
  assert.equal(request.url, 'https://mail.example.edu.cn/hook');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.headers.Authorization, 'Bearer webhook-secret');
  assert.ok(request.options.signal instanceof AbortSignal);
  assert.equal(request.options.signal.aborted, false);
  assert.deepEqual(JSON.parse(request.options.body), {
    from: 'noreply@example.edu.cn', to: mailMessage.to, subject: mailMessage.subject,
    text: mailMessage.text, html: '',
  });
});

test('mail webhook 超时和投递失败返回稳定的 502 且不泄露配置', async (t) => {
  useMailConfig(t, {
    mailProvider: 'webhook',
    mailWebhookUrl: 'https://mail.example.edu.cn/hook',
    mailWebhookToken: 'webhook-secret',
  });
  await assert.rejects(sendMail(mailMessage, {
    production: true,
    fetcher: async () => { throw new Error('connect failed: webhook-secret'); },
  }), (error) => {
    assertMailError(502, 'MAIL_DELIVERY_FAILED')(error);
    assert.ok(!error.message.includes('webhook-secret'));
    assert.ok(error.message.includes('超时'));
    return true;
  });
  await assert.rejects(sendMail(mailMessage, {
    production: true,
    fetcher: async () => new Response('webhook-secret', { status: 500 }),
  }), (error) => {
    assertMailError(502, 'MAIL_DELIVERY_FAILED')(error);
    assert.ok(!error.message.includes('webhook-secret'));
    assert.ok(error.message.includes('HTTP 500'));
    return true;
  });
});

test('mail 校验收件人、主题和正文', async (t) => {
  useMailConfig(t, { mailProvider: 'disabled' });
  await assert.rejects(sendMail({ ...mailMessage, to: 'bad\r\naddress' }), assertMailError(400, 'MAIL_INVALID'));
  await assert.rejects(sendMail({ ...mailMessage, subject: '' }), assertMailError(400, 'MAIL_INVALID'));
  await assert.rejects(sendMail({ ...mailMessage, text: '', html: '' }), assertMailError(400, 'MAIL_INVALID'));
});

test('ops 健康指标包含可用连接池和有限请求统计', () => {
  const before = healthSummary();
  recordApiRequest(12.5, true);
  recordApiRequest(Number.NaN);
  recordApiRequest(Number.POSITIVE_INFINITY);
  recordApiRequest(-1, 'truthy-but-not-boolean');
  const after = healthSummary();
  assert.equal(after.status, 'ok');
  assert.equal(after.service, 'xinsizhijiao-api');
  assert.ok(Number.isFinite(after.uptimeSeconds));
  for (const key of ['total', 'idle', 'waiting', 'max']) {
    assert.equal(typeof after.database[key], 'number');
    assert.ok(Number.isFinite(after.database[key]));
    assert.ok(after.database[key] >= 0);
  }
  assert.ok(after.database.max >= 2);
  assert.equal(after.requests.total - before.requests.total, 4);
  assert.equal(after.requests.errors - before.requests.errors, 1);
  assert.ok(Number.isFinite(after.requests.averageMs));
  assert.equal(after.notifications.channel, 'xszj_notifications');
  assert.equal(after.notifications.pollFallbackMs, 2000);
  assert.ok(['stopped', 'connecting', 'connected', 'reconnecting'].includes(after.notifications.status));
});

test('ops 就绪检查核对数据库与完整迁移集合', async () => {
  const versions = (await fs.readdir(path.join(projectRoot, 'server', 'migrations')))
    .filter((file) => file.endsWith('.sql'))
    .map((file) => file.split('_')[0])
    .sort();
  const result = await readinessSummary({
    query: async (sql) => {
      if (sql === 'SELECT 1 AS ok') return { ok: 1 };
      if (sql.includes('to_regclass')) return { exists: true };
      throw new Error('unexpected query');
    },
    list: async () => versions.map((version) => ({ version })),
  });
  assert.deepEqual(result, { status: 'ready', database: 'postgresql', migrations: versions });
});

test('ops 就绪失败返回 503 且不泄露数据库错误', async () => {
  await assert.rejects(readinessSummary({
    query: async () => { throw new Error('password=db-secret host=internal'); },
    list: async () => [],
  }), (error) => {
    assert.equal(error.status, 503);
    assert.equal(error.code, 'NOT_READY');
    assert.ok(!error.message.includes('db-secret'));
    assert.ok(!error.message.includes('internal'));
    return true;
  });
  await assert.rejects(readinessSummary({
    query: async (sql) => sql.includes('to_regclass') ? { exists: false } : { ok: 1 },
    list: async () => [],
  }), (error) => error.status === 503 && error.code === 'NOT_READY');
});

test('ops 就绪检查拒绝待迁移和未知迁移', async () => {
  for (const versions of [[], ['999']]) {
    await assert.rejects(readinessSummary({
      query: async (sql) => sql.includes('to_regclass') ? { exists: true } : { ok: 1 },
      list: async () => versions.map((version) => ({ version })),
    }), (error) => error.status === 503 && error.code === 'NOT_READY');
  }
});

test('ops 管理员指标按租户统计且只返回计数', async () => {
  const calls = [];
  const result = await adminOperations({ accountType: 'admin', tenantId: 'tenant-a' }, {
    query: async (sql, tenantId) => {
      calls.push({ sql, tenantId });
      if (sql.includes('notification_jobs') && sql.includes("status = 'failed'")) return { count: 2, last_error: 'job-secret' };
      if (sql.includes('notification_jobs')) return { count: 3 };
      if (sql.includes('preclass_digest_jobs')) return { count: 4, last_error: 'digest-secret' };
      if (sql.includes('ai_requests')) return { count: 5, error: 'api-key-secret', result_json: 'private' };
      if (sql.includes('audit_logs')) return { count: 6, detail_json: 'private' };
      throw new Error('unexpected query');
    },
    notificationStreams: { connections: 7, maxConnections: 100, maxPerUser: 2 },
  });
  assert.equal(calls.length, 5);
  assert.ok(calls.every((call) => call.sql.includes('tenant_id = ?') && call.tenantId === 'tenant-a'));
  assert.deepEqual(result.jobs, { failed: 2, pending: 3, failedPreclassDigests: 4 });
  assert.deepEqual(result.ai, { errors: 5 });
  assert.deepEqual(result.audit, { records: 6 });
  assert.deepEqual(result.notifications.streams, { connections: 7, maxConnections: 100, maxPerUser: 2 });
  const serialized = JSON.stringify(result);
  for (const secret of ['job-secret', 'digest-secret', 'api-key-secret', 'private']) {
    assert.ok(!serialized.includes(secret));
  }
});

test('ops 非管理员不能读取运维指标', async () => {
  let queried = false;
  await assert.rejects(adminOperations({ accountType: 'teacher', tenantId: 'tenant-a' }, {
    query: async () => { queried = true; return { count: 0 }; },
  }), (error) => error.status === 403 && error.code === 'FORBIDDEN');
  assert.equal(queried, false);
});

test('backup 调用 pg_dump、校验角色并在 backups 目录生成文件', async (t) => {
  const root = await temporaryDirectory(t);
  const backupDir = path.join(root, 'backups');
  let command;
  let closed = false;
  const result = await backupPostgres({
    connectionSettings: () => ({ args: ['--dbname', 'qa'], database: 'qa', env: { PGPASSWORD: 'db-secret' } }),
    queryRole: async () => ({ name: 'backup_role', is_superuser: false }),
    closeDb: async () => { closed = true; },
    backupDir,
    now: () => new Date(2026, 10, 26, 12, 34, 56),
    logger: silentLogger,
    runCommand: async (name, args, env) => {
      command = { name, args, env };
      const output = args.find((argument) => argument.startsWith('--file=')).slice('--file='.length);
      await fs.writeFile(output, '-- PostgreSQL database dump\n');
    },
  });
  assert.equal(command.name, 'pg_dump');
  assert.ok(command.args.includes('--format=plain'));
  assert.ok(command.args.includes('--no-owner'));
  assert.ok(command.args.includes('--no-privileges'));
  assert.equal(path.dirname(result.file), backupDir);
  assert.equal(path.basename(result.file), '20261126-123456.sql');
  assert.equal(result.database, 'qa');
  assert.equal(result.role, 'backup_role');
  assert.equal(result.isSuperuser, false);
  assert.ok(result.bytes > 0);
  assert.equal(closed, true);
});

test('backup 在 pg_dump 失败或空输出时清理半成品', async (t) => {
  for (const mode of ['failure', 'empty']) {
    const root = await temporaryDirectory(t);
    const backupDir = path.join(root, 'backups');
    await assert.rejects(backupPostgres({
      connectionSettings: () => ({ args: [], database: 'qa', env: {} }),
      queryRole: async () => ({ name: 'backup_role', is_superuser: false }),
      closeDb: async () => {},
      backupDir,
      now: () => new Date(2026, 10, 26, 12, 34, 56),
      logger: silentLogger,
      runCommand: async (_name, args) => {
        const output = args.find((argument) => argument.startsWith('--file=')).slice('--file='.length);
        await fs.writeFile(output, mode === 'empty' ? '' : 'partial');
        if (mode === 'failure') throw new Error('pg_dump failed');
      },
    }), /pg_dump failed|未生成有效备份内容/);
    assert.deepEqual(await fs.readdir(backupDir), []);
  }
});

test('backup 角色缺失时不会启动 pg_dump', async (t) => {
  const root = await temporaryDirectory(t);
  let executed = false;
  let closed = false;
  await assert.rejects(backupPostgres({
    connectionSettings: () => ({ args: [], database: 'qa', env: {} }),
    queryRole: async () => null,
    closeDb: async () => { closed = true; },
    backupDir: path.join(root, 'backups'),
    logger: silentLogger,
    runCommand: async () => { executed = true; },
  }), /无法读取当前数据库角色/);
  assert.equal(executed, false);
  assert.equal(closed, true);
});

test('restore 参数必须同时包含 --yes 和 --file', () => {
  assert.throws(() => parseRestoreArguments([]), /必须同时显式提供/);
  assert.throws(() => parseRestoreArguments(['--yes']), /必须同时显式提供/);
  assert.throws(() => parseRestoreArguments(['--file', 'backup.sql']), /必须同时显式提供/);
  assert.throws(() => parseRestoreArguments(['--yes', '--file']), /必须提供备份文件路径/);
  assert.throws(() => parseRestoreArguments(['--yes', '--file=']), /必须提供备份文件路径/);
  assert.throws(() => parseRestoreArguments(['--yes', '--file', 'a.sql', '--file=b.sql']), /只能提供一次/);
  assert.throws(() => parseRestoreArguments(['--yes', '--file', 'a.sql', '--force']), /不支持的参数/);
  assert.equal(parseRestoreArguments(['--yes', '--file', 'backup.sql']), path.resolve(process.cwd(), 'backup.sql'));
});

test('restore 拒绝不存在、目录或空备份文件且不调用 psql', async (t) => {
  const root = await temporaryDirectory(t);
  let executed = false;
  const dependencies = {
    connectionSettings: () => ({ args: [], database: 'qa', env: {} }),
    runCommand: async () => { executed = true; },
    logger: silentLogger,
  };
  await assert.rejects(restorePostgres(['--yes', '--file', path.join(root, 'missing.sql')], dependencies), /备份文件不存在/);
  await assert.rejects(restorePostgres(['--yes', '--file', root], dependencies), /不是普通文件/);
  const empty = path.join(root, 'empty.sql');
  await fs.writeFile(empty, '');
  await assert.rejects(restorePostgres(['--yes', '--file', empty], dependencies), /备份文件为空/);
  assert.equal(executed, false);
});

test('restore 核对 current_database 后以单事务执行', async (t) => {
  const root = await temporaryDirectory(t);
  const file = path.join(root, 'backup.sql');
  await fs.writeFile(file, 'SELECT 1;\n');
  const calls = [];
  const result = await restorePostgres(['--yes', '--file', file], {
    connectionSettings: () => ({ args: ['--dbname', 'qa'], database: 'qa', env: {} }),
    logger: silentLogger,
    runCommand: async (name, args) => {
      calls.push({ name, args });
      if (calls.length === 1) return JSON.stringify({ database: 'qa', role: 'restore_role', isSuperuser: false });
      return '';
    },
  });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].args.some((argument) => argument.startsWith('--command=') && argument.includes('current_database()')));
  assert.ok(calls[1].args.includes('--single-transaction'));
  assert.ok(calls[1].args.includes('--set=ON_ERROR_STOP=1'));
  assert.ok(calls[1].args.includes(`--file=${file}`));
  assert.deepEqual(result, { file, database: 'qa', role: 'restore_role', bytes: 10 });
});

test('restore 数据库身份不匹配或无法解析时取消', async (t) => {
  const root = await temporaryDirectory(t);
  const file = path.join(root, 'backup.sql');
  await fs.writeFile(file, 'SELECT 1;\n');
  for (const output of [
    JSON.stringify({ database: 'production', role: 'restore_role', isSuperuser: false }),
    'not-json',
    JSON.stringify({ database: 'qa', role: '', isSuperuser: false }),
  ]) {
    let calls = 0;
    await assert.rejects(restorePostgres(['--yes', '--file', file], {
      connectionSettings: () => ({ args: [], database: 'qa', env: {} }),
      logger: silentLogger,
      runCommand: async () => { calls += 1; return output; },
    }), /目标数据库不匹配|无法确认目标数据库身份/);
    assert.equal(calls, 1);
  }
});

function loadEnvironment(overrides = {}) {
  return {
    BASE_URL: 'http://127.0.0.1:4173',
    EMAIL: 'teacher@example.edu.cn',
    PASSWORD: 'load-test-secret',
    TENANT_ID: 'demo',
    CONCURRENCY: '2',
    DURATION_SECONDS: '30',
    ...overrides,
  };
}

function captureLogger() {
  const lines = [];
  return { lines, logger: { log: (line) => lines.push(String(line)) } };
}

test('load-test 在发起请求前校验参数且不内置密码', async () => {
  let calls = 0;
  const fetcher = async () => { calls += 1; throw new Error('should not fetch'); };
  await assert.rejects(runLoadTest({ env: loadEnvironment({ PASSWORD: '' }), fetcher }), /PASSWORD 必须显式配置/);
  await assert.rejects(runLoadTest({ env: loadEnvironment({ CONCURRENCY: '1.5' }), fetcher }), /CONCURRENCY 必须是整数/);
  await assert.rejects(runLoadTest({ env: loadEnvironment({ LOGIN_CONCURRENCY: '1.5' }), fetcher }), /LOGIN_CONCURRENCY 必须是整数/);
  await assert.rejects(runLoadTest({ env: loadEnvironment({ DURATION_SECONDS: '0' }), fetcher }), /DURATION_SECONDS/);
  await assert.rejects(runLoadTest({ env: loadEnvironment({ BASE_URL: 'https://user:password@example.edu.cn' }), fetcher }), /不含凭据/);
  assert.equal(calls, 0);
});

test('load-test 并发登录并轮询 bootstrap/dashboard，输出指标且不泄露凭据', async () => {
  const controller = new AbortController();
  const { lines, logger } = captureLogger();
  let activeLogins = 0;
  let maximumActiveLogins = 0;
  let startedLogins = 0;
  let releaseLogins;
  const allLoginsStarted = new Promise((resolve) => { releaseLogins = resolve; });
  let bootstrapCount = 0;
  let dashboardCount = 0;
  const result = await runLoadTest({
    env: loadEnvironment(),
    signal: controller.signal,
    logger,
    fetcher: async (url, options) => {
      if (url.endsWith('/api/auth/login')) {
        activeLogins += 1;
        maximumActiveLogins = Math.max(maximumActiveLogins, activeLogins);
        startedLogins += 1;
        if (startedLogins === 2) releaseLogins();
        await allLoginsStarted;
        activeLogins -= 1;
        return new Response(JSON.stringify({ user: { accountType: 'teacher' } }), {
          status: 200,
          headers: { 'set-cookie': 'xszj_session=session-secret; Path=/; HttpOnly' },
        });
      }
      assert.equal(options.headers.Cookie, 'xszj_session=session-secret');
      if (url.endsWith('/api/bootstrap')) bootstrapCount += 1;
      else if (url.endsWith('/api/dashboard')) dashboardCount += 1;
      else throw new Error('unexpected endpoint');
      if (bootstrapCount + dashboardCount >= 4) controller.abort();
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(maximumActiveLogins, 2);
  assert.equal(result.loginCount, 2);
  assert.ok(bootstrapCount > 0 && dashboardCount > 0);
  assert.equal(result.requestCount, 6);
  assert.equal(result.errorCount, 0);
  assert.equal(result.errorRate, 0);
  assert.ok(result.rps > 0);
  for (const key of ['p50Ms', 'p95Ms', 'p99Ms']) assert.ok(Number.isFinite(result[key]) && result[key] >= 0);
  assert.equal(result.cancelled, true);
  const output = lines.join('\n');
  for (const label of ['RPS', 'P50', 'P95', 'P99', '错误率']) assert.ok(output.includes(label));
  for (const secret of ['load-test-secret', 'session-secret', 'teacher@example.edu.cn']) assert.ok(!output.includes(secret));
});

test('load-test 登录并发与请求并发解耦且共享会话池', async () => {
  const controller = new AbortController();
  const { logger } = captureLogger();
  let activeLogins = 0;
  let maximumActiveLogins = 0;
  let startedLogins = 0;
  let releaseLogins;
  const allLoginsStarted = new Promise((resolve) => { releaseLogins = resolve; });
  let activeRequests = 0;
  let maximumActiveRequests = 0;
  let requestTotal = 0;
  const result = await runLoadTest({
    env: loadEnvironment({ CONCURRENCY: '4', LOGIN_CONCURRENCY: '2' }),
    signal: controller.signal,
    logger,
    fetcher: async (url) => {
      if (url.endsWith('/api/auth/login')) {
        activeLogins += 1;
        maximumActiveLogins = Math.max(maximumActiveLogins, activeLogins);
        startedLogins += 1;
        if (startedLogins === 2) releaseLogins();
        await allLoginsStarted;
        activeLogins -= 1;
        return new Response(JSON.stringify({ user: { accountType: 'teacher' } }), {
          status: 200,
          headers: { 'set-cookie': 'xszj_session=session-secret; Path=/; HttpOnly' },
        });
      }
      activeRequests += 1;
      maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
      requestTotal += 1;
      await Promise.resolve();
      activeRequests -= 1;
      if (requestTotal >= 8) controller.abort();
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(maximumActiveLogins, 2);
  assert.equal(maximumActiveRequests, 4);
  assert.equal(result.loginConcurrency, 2);
  assert.equal(result.loginCount, 2);
  assert.equal(result.requestCount, 10);
  assert.equal(result.errorCount, 0);
  assert.equal(result.cancelled, true);
});

test('load-test 取消进行中请求时输出汇总且不把取消计为服务错误', async () => {
  const controller = new AbortController();
  const { logger } = captureLogger();
  const result = await runLoadTest({
    env: loadEnvironment({ CONCURRENCY: '1' }),
    signal: controller.signal,
    logger,
    fetcher: async (url, options) => {
      if (url.endsWith('/api/auth/login')) {
        return new Response(JSON.stringify({ user: { accountType: 'teacher' } }), {
          status: 200,
          headers: { 'set-cookie': 'xszj_session=session-secret; Path=/; HttpOnly' },
        });
      }
      return await new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
        queueMicrotask(() => controller.abort());
      });
    },
  });
  assert.equal(result.cancelled, true);
  assert.equal(result.cancelledCount, 1);
  assert.equal(result.errorCount, 0);
  assert.equal(result.loginCount, 1);
});

test('load-test 登录失败只报告状态，不读取或输出响应凭据', async () => {
  const { lines, logger } = captureLogger();
  const result = await runLoadTest({
    env: loadEnvironment({ CONCURRENCY: '1' }),
    logger,
    fetcher: async () => new Response('load-test-secret session-secret', { status: 401 }),
  });
  assert.equal(result.loginCount, 0);
  assert.equal(result.requestCount, 1);
  assert.equal(result.errorCount, 1);
  assert.equal(result.errorRate, 100);
  const output = lines.join('\n');
  assert.ok(output.includes('/api/auth/login HTTP 401'));
  assert.ok(!output.includes('load-test-secret'));
  assert.ok(!output.includes('session-secret'));
});
