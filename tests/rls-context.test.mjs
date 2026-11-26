import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { config, projectRoot } from '../server/config.mjs';

const schema = 'xszj_rls_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA ${schema}`);
config.dbSchema = schema;
config.nodeEnv = 'test';
config.sessionSecret = randomUUID() + randomUUID();

const { all, closeDb, get, migrate, run, transaction, withDatabaseContext } = await import('../server/db.mjs');
const { hashPassword } = await import('../server/auth.mjs');
const { notify } = await import('../server/services/notifications.mjs');
const { rlsCommand, rlsStatus, setRlsEnabled } = await import('../scripts/rls.mjs');

const tenantA = 'rls-tenant-a';
const tenantB = 'rls-tenant-b';
const teacherA = { id: 'rls-teacher-a', tenantId: tenantA, accountType: 'teacher', email: 'a@rls.test', password: hashPassword('RlsTest123') };
const teacherB = { id: 'rls-teacher-b', tenantId: tenantB, accountType: 'teacher', email: 'b@rls.test', password: hashPassword('RlsTest123') };
const courseA = 'rls-course-a';
const courseB = 'rls-course-b';
let child;
let serverUrl = '';
const controllers = new Set();

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function startServer() {
  const port = await freePort();
  serverUrl = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), DB_SCHEMA: schema,
    DB_HOST: config.dbHost, DB_PORT: String(config.dbPort), DB_NAME: config.dbName,
    DB_USER: config.dbUser, DB_PASSWORD: config.dbPassword, DB_SSL_MODE: config.dbSslMode || '',
    SESSION_SECRET: config.sessionSecret, OBJECT_STORAGE_DRIVER: 'local', OBJECT_STORAGE_ENDPOINT: '',
    OBJECT_STORAGE_BUCKET: '', OBJECT_STORAGE_ACCESS_KEY: '', OBJECT_STORAGE_SECRET_KEY: '',
  };
  if (config.databaseUrl) env.DATABASE_URL = config.databaseUrl;
  else delete env.DATABASE_URL;
  child = spawn(process.execPath, ['server/index.mjs'], { cwd: projectRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (child.exitCode !== null) throw new Error('RLS 隔离服务启动失败：' + output);
    try {
      const response = await fetch(serverUrl + '/api/health');
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('RLS 隔离服务启动超时：' + output);
}

async function stopServer() {
  for (const controller of controllers) controller.abort();
  controllers.clear();
  if (!child || child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
  await exited;
  clearTimeout(timeout);
}

async function login(email) {
  const response = await fetch(serverUrl + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'RlsTest123', tenantId: email.startsWith('a@') ? tenantA : tenantB }),
  });
  assert.equal(response.status, 200);
  return response.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
}

async function readNotification(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const deadline = Date.now() + 7000;
  while (Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const boundary = buffer.indexOf('\n\n');
    if (boundary >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      if (block.includes('event: notification')) {
        const data = block.split('\n').find((line) => line.startsWith('data: '));
        await reader.cancel().catch(() => {});
        return JSON.parse(data.slice(6));
      }
    }
  }
  await reader.cancel().catch(() => {});
  throw new Error('RLS SSE 通知读取超时：' + buffer);
}

test.after(async () => {
  await stopServer();
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await setup.end();
});

await migrate();
await run('INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0), (?, ?, ?, 0)', tenantA, '租户甲', tenantA, tenantB, '租户乙', tenantB);
await run(`INSERT INTO users(id, tenant_id, email, name, password_hash, account_type) VALUES
  (?, ?, ?, '教师甲', ?, 'teacher'), (?, ?, ?, '教师乙', ?, 'teacher')`,
teacherA.id, tenantA, teacherA.email, teacherA.password, teacherB.id, tenantB, teacherB.email, teacherB.password);
await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?), (?, ?, ?, ?)',
  courseA, tenantA, teacherA.id, '甲课程', courseB, tenantB, teacherB.id, '乙课程');

async function enableEvidence(t, findings = []) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xszj-rls-evidence-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const backupFile = path.join(directory, 'backup.sql');
  const preflightFile = path.join(directory, 'preflight.json');
  await fs.writeFile(backupFile, '-- evidence backup\n');
  await fs.writeFile(preflightFile, JSON.stringify({
    mode: 'READ_ONLY', appliedMigrations: ['032'], pendingMigrations: [], unknownAppliedMigrations: [],
    migrationNameMismatches: [], unvalidatedForeignKeys: [], findings,
  }));
  return { backupFile, preflightFile };
}

test('032 安装策略但默认不启用 RLS', async () => {
  const status = await rlsStatus();
  assert.ok(status.tables >= 70);
  assert.equal(status.withPolicy, status.tables);
  assert.equal(status.enabled, 0);
  assert.equal(status.forced, 0);
  assert.deepEqual(status.missingPolicy, []);
});

test('RLS 启用要求备份与无阻断的只读预检证据', async (t) => {
  await assert.rejects(() => rlsCommand(['enable', '--yes']), /--backup-file.*--preflight-file/);
  const blocked = await enableEvidence(t, [{ severity: 'blocker', check: 'cross-tenant fixture' }]);
  await assert.rejects(() => setRlsEnabled(true, blocked), /cross-tenant fixture/);
  assert.equal((await rlsStatus()).enabled, 0);
  const pending = await enableEvidence(t);
  await fs.writeFile(pending.preflightFile, JSON.stringify({
    mode: 'READ_ONLY', appliedMigrations: ['031'], pendingMigrations: ['032'], unknownAppliedMigrations: [],
    migrationNameMismatches: [], unvalidatedForeignKeys: [], findings: [],
  }));
  await assert.rejects(() => setRlsEnabled(true, pending), /待迁移|尚未包含迁移 032/);
  assert.equal((await rlsStatus()).enabled, 0);
});

test('RLS 按请求上下文隔离读写并允许显式服务旁路', async (t) => {
  const evidence = await enableEvidence(t);
  await setRlsEnabled(true, evidence);
  const status = await rlsStatus();
  assert.equal(status.enabled, status.tables);
  assert.equal(status.forced, status.tables);
  assert.deepEqual(await all('SELECT id FROM courses ORDER BY id'), []);
  const rowsA = await withDatabaseContext({ tenantId: tenantA, userId: teacherA.id, accountType: 'teacher' },
    () => all('SELECT id FROM courses ORDER BY id'));
  assert.deepEqual(rowsA.map((row) => row.id), [courseA]);
  const rowsB = await withDatabaseContext({ tenantId: tenantB, userId: teacherB.id, accountType: 'teacher' },
    () => all('SELECT id FROM courses ORDER BY id'));
  assert.deepEqual(rowsB.map((row) => row.id), [courseB]);
  assert.equal((await withDatabaseContext({ bypassRls: true }, () => all('SELECT id FROM courses'))).length, 2);
  await assert.rejects(() => withDatabaseContext({ tenantId: tenantA, userId: teacherA.id, accountType: 'teacher' },
    () => run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)', 'rls-forged', tenantB, teacherB.id, '伪造乙租户课程')),
  (error) => error.code === '42501');
});

test('事务复用请求连接并保持租户上下文', async () => {
  const id = 'rls-transaction-course';
  await withDatabaseContext({ tenantId: tenantA, userId: teacherA.id, accountType: 'teacher' }, async () => {
    await transaction(async () => {
      await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)', id, tenantA, teacherA.id, '事务课程');
    });
    assert.equal((await get('SELECT id FROM courses WHERE id = ?', id)).id, id);
  });
  assert.deepEqual(await all('SELECT id FROM courses WHERE id = ?', id), []);
});

test('HTTP bootstrap 与 SSE 在 RLS 启用后使用正确租户上下文', async () => {
  await run("INSERT INTO tenants(id, name, slug, is_demo) VALUES ('demo', 'RLS 测试占位', 'demo', 0) ON CONFLICT DO NOTHING");
  await startServer();
  const cookieA = await login(teacherA.email);
  const cookieB = await login(teacherB.email);
  const bootstrapA = await fetch(serverUrl + '/api/bootstrap', { headers: { Cookie: cookieA } });
  assert.equal(bootstrapA.status, 200);
  const payloadA = await bootstrapA.json();
  assert.ok(payloadA.courses.some((course) => course.id === courseA));
  assert.ok(!payloadA.courses.some((course) => course.id === courseB));
  const bootstrapB = await fetch(serverUrl + '/api/bootstrap', { headers: { Cookie: cookieB } });
  const payloadB = await bootstrapB.json();
  assert.ok(payloadB.courses.some((course) => course.id === courseB));
  assert.ok(!payloadB.courses.some((course) => course.id === courseA));

  const controller = new AbortController();
  controllers.add(controller);
  const stream = await fetch(serverUrl + '/api/notifications/stream', { headers: { Cookie: cookieA, Origin: serverUrl }, signal: controller.signal });
  assert.equal(stream.status, 200);
  const created = await withDatabaseContext({ tenantId: tenantA, userId: teacherA.id, accountType: 'teacher' },
    () => notify({ tenantId: tenantA, userId: teacherA.id, title: 'RLS 实时通知', dedupeKey: 'rls-stream' }));
  const event = await readNotification(stream);
  assert.equal(event.id, created.notification.id);
  controller.abort();
  controllers.delete(controller);
});
