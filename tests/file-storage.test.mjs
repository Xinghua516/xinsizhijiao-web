import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import pg from 'pg';
import { config } from '../server/config.mjs';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xszj-file-storage-'));
const schema = 'xszj_file_storage_test_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA ${schema}`);

config.dbSchema = schema;
config.nodeEnv = 'test';
config.uploadDir = path.join(tempDir, 'legacy-uploads');
config.mediaLocalDir = path.join(tempDir, 'media');
config.objectStorageDriver = 'local';
config.objectStorageEndpoint = '';
config.objectStorageBucket = '';
config.objectStorageAccessKey = '';
config.objectStorageSecretKey = '';
config.sessionSecret = randomUUID() + randomUUID();
for (const directory of [config.uploadDir, config.mediaLocalDir]) fs.mkdirSync(directory, { recursive: true });

const { closeDb, get, migrate, run } = await import('../server/db.mjs');
const { createFile, createFileUploadIntent, completeFileUpload, deleteFile, filePath, getFile, getFileDownload, readFileBuffer } = await import('../server/services/files.mjs');
const {
  deleteObject, localStorageMetadataPath, localStorageObjectMetadata,
  localStoragePath, putObject, verifyLocalStorageToken,
} = await import('../server/services/object-storage.mjs');

const tenantId = 'file-storage-tenant';
const user = { id: 'file-storage-admin', tenantId, accountType: 'admin' };
const checksum = (value) => createHash('sha256').update(value).digest('hex');
const s3ConfigKeys = [
  'nodeEnv', 'objectStorageDriver', 'objectStorageEndpoint', 'objectStorageRegion', 'objectStorageBucket',
  'objectStorageAccessKey', 'objectStorageSecretKey',
];

async function expectCode(callback, status, code) {
  await assert.rejects(callback, (error) => {
    assert.equal(error.status, status, error.stack);
    assert.equal(error.code, code, error.stack);
    return true;
  });
}

async function withConfig(values, callback) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, config[key]]));
  Object.assign(config, values);
  try { return await callback(); }
  finally { Object.assign(config, previous); }
}

function filesBelow(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) return filesBelow(target);
    return entry.isFile() ? [target] : [];
  });
}

function objectKey(url) {
  return new URL(String(url)).pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent).join('/');
}

function awsEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

function assertS3PutSignature(urlText, options, body) {
  const url = new URL(String(urlText));
  const match = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/([^,]+), SignedHeaders=([^,]+), Signature=([a-f0-9]{64})$/.exec(options.headers.Authorization);
  assert.ok(match, 'PUT 必须携带 AWS Signature V4 Authorization');
  const [, accessKey, scope, signedHeaders, suppliedSignature] = match;
  assert.equal(accessKey, 'test-access');
  const [date, region, service, terminator] = scope.split('/');
  assert.equal(region, 'us-east-1');
  assert.equal(service, 's3');
  assert.equal(terminator, 'aws4_request');
  assert.match(options.headers['x-amz-date'], new RegExp(`^${date}T`));

  const headerMap = Object.fromEntries(Object.entries(options.headers).map(([name, value]) => [name.toLowerCase(), String(value).trim()]));
  headerMap.host = url.host;
  const names = signedHeaders.split(';');
  assert.deepEqual(names, [...names].sort());
  for (const name of names) assert.ok(Object.hasOwn(headerMap, name), `缺少签名头 ${name}`);
  const canonicalHeaders = names.map((name) => `${name}:${headerMap[name]}\n`).join('');
  const canonicalUri = url.pathname.split('/').map((segment) => awsEncode(decodeURIComponent(segment))).join('/');
  const payloadHash = options.headers['x-amz-content-sha256'];
  assert.equal(payloadHash, checksum(body));
  const canonicalRequest = ['PUT', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', options.headers['x-amz-date'], scope, checksum(canonicalRequest)].join('\n');
  const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
  const dateKey = hmac('AWS4test-secret', date);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, service);
  const signingKey = hmac(serviceKey, terminator);
  const expectedSignature = hmac(signingKey, stringToSign).toString('hex');
  assert.ok(timingSafeEqual(Buffer.from(suppliedSignature, 'hex'), Buffer.from(expectedSignature, 'hex')), 'AWS PUT 签名必须可按规范重算');
  assert.ok(signedHeaders.includes('content-type'));
}

async function createAuditFailureTrigger(action) {
  await run(`CREATE FUNCTION storage_test_reject_${action}_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'forced ${action} audit failure';
    END;
  $$`);
  await run(`CREATE TRIGGER storage_test_reject_${action}_audit
    BEFORE INSERT ON audit_logs FOR EACH ROW
    WHEN (NEW.action = '${action}') EXECUTE FUNCTION storage_test_reject_${action}_audit()`);
}

async function dropAuditFailureTrigger(action) {
  await run(`DROP TRIGGER IF EXISTS storage_test_reject_${action}_audit ON audit_logs`);
  await run(`DROP FUNCTION IF EXISTS storage_test_reject_${action}_audit()`);
}

test.after(async () => {
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await setup.end();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

assert.equal((await get('SELECT current_schema() AS schema')).schema, schema, '测试必须只使用随机隔离 schema');
await migrate();
await run('INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0)', tenantId, tenantId, tenantId);
await run('INSERT INTO users(id, tenant_id, email, name, account_type) VALUES (?, ?, ?, ?, ?)',
  user.id, tenantId, 'file-storage-admin@example.test', user.id, user.accountType);

test('local 兼容上传写入 media key，下载、filePath、元数据和删除完整可用', async () => {
  const content = Buffer.from('常规附件 local 内容\u0000\u0001', 'utf8');
  const digest = checksum(content);
  const row = await createFile(user, { name: '附件.txt', mime: 'text/plain', dataBase64: content.toString('base64') });
  assert.equal(row.storage_backend, 'local');
  assert.equal(row.status, 'ready');
  assert.equal(row.checksum_sha256, digest);
  assert.equal(Number(row.size), content.length);
  assert.match(row.storage_key, /^media\/file-storage-tenant\/\d{4}\/\d{2}\/[a-f0-9-]+\.txt$/);
  assert.deepEqual(filesBelow(config.uploadDir), [], '兼容入口不得再写 UPLOAD_DIR');

  const target = localStoragePath(row.storage_key);
  assert.equal(path.resolve(target).startsWith(path.resolve(config.mediaLocalDir) + path.sep), true);
  assert.deepEqual(fs.readFileSync(filePath(row)), content);
  assert.deepEqual(fs.readFileSync(target), content);
  const metadata = localStorageObjectMetadata(row.storage_key);
  assert.equal(metadata.exists, true);
  assert.equal(metadata.contentType, 'text/plain');
  assert.equal(metadata.checksumSha256Hex, digest);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input), 'https://files.example.test');
    const match = /^\/api\/media\/local-download\/([^/]+)$/.exec(url.pathname);
    assert.ok(match);
    assert.equal(options.method || 'GET', 'GET');
    const claims = verifyLocalStorageToken(match[1], 'GET');
    assert.ok(claims);
    assert.equal(claims.key, row.storage_key);
    assert.equal(claims.contentType, 'text/plain');
    assert.equal(claims.checksumSha256, digest);
    return new Response(fs.readFileSync(localStoragePath(claims.key)), { headers: { 'content-type': claims.contentType } });
  };
  let download;
  try {
    download = await getFileDownload(user, row.id);
    const response = await fetch(download.url);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), content);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(download.backend, 'local');
  assert.equal(download.sizeBytes, content.length);
  assert.equal(download.mime, 'text/plain');
  assert.equal(download.checksumSha256, digest);

  assert.deepEqual(await deleteFile(user, row.id), { ok: true });
  assert.equal(await get('SELECT id FROM files WHERE id = ? AND tenant_id = ?', row.id, tenantId), null);
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.existsSync(localStorageMetadataPath(row.storage_key)), false);
  assert.equal(filesBelow(config.mediaLocalDir).length, 0);
  assert.ok(await get("SELECT id FROM audit_logs WHERE tenant_id = ? AND entity_id = ? AND action = 'delete'", tenantId, row.id));
});

test('租户存储配额拒绝超限文件并允许调整后上传', async () => {
  await run(`INSERT INTO app_meta(tenant_id, key, value_json) VALUES (?, 'storageQuotaBytes', ?)
    ON CONFLICT (tenant_id, key) DO UPDATE SET value_json = excluded.value_json`, tenantId, JSON.stringify(5));
  try {
    await expectCode(() => createFile(user, { name: 'over-quota.txt', mime: 'text/plain', dataBase64: Buffer.from('123456').toString('base64') }),
      413, 'STORAGE_QUOTA_EXCEEDED');
    await expectCode(() => createFileUploadIntent(user, { fileName: 'over-quota.txt', mimeType: 'text/plain', sizeBytes: 6 }),
      413, 'STORAGE_QUOTA_EXCEEDED');
    assert.equal((await get('SELECT COUNT(*)::int AS count FROM files WHERE tenant_id = ?', tenantId)).count, 0);
    await run(`UPDATE app_meta SET value_json = ? WHERE tenant_id = ? AND key = 'storageQuotaBytes'`, JSON.stringify(100), tenantId);
    const row = await createFile(user, { name: 'within-quota.txt', mime: 'text/plain', dataBase64: Buffer.from('12345').toString('base64') });
    assert.equal(row.status, 'ready');
    await deleteFile(user, row.id);
  } finally {
    await run("DELETE FROM app_meta WHERE tenant_id = ? AND key = 'storageQuotaBytes'", tenantId);
  }
});

test('直传完成提升为不可变 ready 对象，旧上传链接重放不覆盖正式文件', async () => {
  const content = Buffer.from('staged immutable content');
  const digest = checksum(content);
  const intent = await createFileUploadIntent(user, { fileName: 'staged.txt', mimeType: 'text/plain', sizeBytes: content.length, checksumSha256: digest });
  const token = new URL(intent.upload.url, 'http://localhost').pathname.split('/').at(-1);
  const claims = verifyLocalStorageToken(token, 'PUT');
  assert.ok(claims);
  assert.match(claims.key, /^media\/staging\/file-storage-tenant\//);
  await putObject(claims.key, content, 'text/plain', digest);
  const ready = await completeFileUpload(user, intent.fileId, { sizeBytes: content.length, checksumSha256: digest });
  assert.equal(ready.status, 'ready');
  assert.match(ready.storage_key, /^media\/file-storage-tenant\//);
  assert.doesNotMatch(ready.storage_key, /staging/);
  assert.equal(ready.upload_expires_at, null);
  assert.deepEqual(fs.readFileSync(localStoragePath(ready.storage_key)), content);
  assert.equal(fs.existsSync(localStoragePath(claims.key)), false);

  await putObject(claims.key, Buffer.from('replayed malicious replacement'), 'text/plain');
  const replay = await completeFileUpload(user, intent.fileId, { sizeBytes: content.length, checksumSha256: digest });
  assert.equal(replay.storage_key, ready.storage_key);
  assert.deepEqual(fs.readFileSync(localStoragePath(ready.storage_key)), content);
  assert.deepEqual((await readFileBuffer(user, ready.id)).buffer, content);
  assert.equal(Number((await get("SELECT COUNT(*)::int AS count FROM audit_logs WHERE tenant_id = ? AND entity_id = ? AND action = 'complete_upload'", tenantId, ready.id)).count), 1);
  await deleteObject(claims.key, 'local');
  await deleteFile(user, ready.id);
});

test('putObject 支持服务端字节流、原子替换和实际 SHA-256 元数据', async () => {
  const key = `media/${tenantId}/direct-${randomUUID()}.bin`;
  const first = Buffer.from('direct stream body');
  const firstResult = await putObject(key, Readable.from([first.subarray(0, 5), first.subarray(5)]), 'application/octet-stream', checksum(first));
  assert.equal(firstResult.backend, 'local');
  assert.equal(firstResult.checksumSha256, checksum(first));
  assert.deepEqual(fs.readFileSync(localStoragePath(key)), first);

  const replacement = Buffer.from('replacement');
  const secondResult = await putObject(key, replacement, 'application/octet-stream');
  assert.equal(secondResult.checksumSha256, checksum(replacement));
  assert.deepEqual(fs.readFileSync(localStoragePath(key)), replacement);
  assert.equal(localStorageObjectMetadata(key).checksumSha256Hex, checksum(replacement));
  assert.equal(filesBelow(config.mediaLocalDir).some((target) => target.endsWith('.tmp')), false);
  assert.equal(await deleteObject(key, 'local'), true);
  assert.equal(fs.existsSync(localStorageMetadataPath(key)), false);
});

test('local 数据库事务失败会回滚 DB 行并清理已写对象和元数据', async () => {
  const before = filesBelow(config.mediaLocalDir).length;
  await createAuditFailureTrigger('upload');
  try {
    await assert.rejects(() => createFile(user, {
      name: 'rollback.txt', mime: 'text/plain', dataBase64: Buffer.from('must be rolled back').toString('base64'),
    }), /forced upload audit failure/);
  } finally {
    await dropAuditFailureTrigger('upload');
  }
  assert.equal(await get('SELECT id FROM files WHERE tenant_id = ? AND name = ?', tenantId, 'rollback.txt'), null);
  assert.equal(await get("SELECT id FROM audit_logs WHERE tenant_id = ? AND action = 'upload' AND detail_json::jsonb->>'name' = 'rollback.txt'", tenantId), null);
  assert.equal(filesBelow(config.mediaLocalDir).length, before);
  assert.deepEqual(filesBelow(config.uploadDir), []);
});

test('local 删除事务失败会恢复对象、元数据和 DB 行', async () => {
  const content = Buffer.from('restore after failed delete');
  const row = await createFile(user, { name: 'restore.txt', mime: 'text/plain', dataBase64: content.toString('base64') });
  const target = localStoragePath(row.storage_key);
  const metadataPath = localStorageMetadataPath(row.storage_key);
  await createAuditFailureTrigger('delete');
  try {
    await assert.rejects(() => deleteFile(user, row.id), /forced delete audit failure/);
  } finally {
    await dropAuditFailureTrigger('delete');
  }
  assert.equal((await getFile(user, row.id)).status, 'ready');
  assert.deepEqual(fs.readFileSync(target), content);
  assert.equal(JSON.parse(fs.readFileSync(metadataPath, 'utf8')).checksumSha256, checksum(content));
  assert.equal(filesBelow(config.mediaLocalDir).some((item) => item.includes('.delete-')), false);
  await deleteFile(user, row.id);
});

test('生产环境未配置 S3 时返回 503，且禁止回退 UPLOAD_DIR 或 local', async () => {
  const beforeFiles = filesBelow(config.mediaLocalDir).length;
  const beforeRows = Number((await get('SELECT count(*) AS count FROM files WHERE tenant_id = ?', tenantId)).count);
  await withConfig({
    nodeEnv: 'production', objectStorageDriver: 'local', objectStorageEndpoint: '', objectStorageBucket: '',
    objectStorageAccessKey: '', objectStorageSecretKey: '',
  }, async () => {
    await expectCode(() => createFile(user, {
      name: 'production.txt', mime: 'text/plain', dataBase64: Buffer.from('no fallback').toString('base64'),
    }), 503, 'FILE_STORAGE_NOT_CONFIGURED');
  });
  assert.equal(Number((await get('SELECT count(*) AS count FROM files WHERE tenant_id = ?', tenantId)).count), beforeRows);
  assert.equal(filesBelow(config.mediaLocalDir).length, beforeFiles);
  assert.deepEqual(filesBelow(config.uploadDir), []);
});

test('S3 兼容上传使用精确 Content-Type、可选 checksum 和可验证 AWS PUT 签名', async () => {
  const originalFetch = globalThis.fetch;
  const objects = new Map();
  const puts = [];
  const deletes = [];
  let failPut = false;
  const previousConfig = Object.fromEntries(s3ConfigKeys.map((key) => [key, config[key]]));
  Object.assign(config, {
    nodeEnv: 'production', objectStorageDriver: 's3', objectStorageEndpoint: 'https://objects.example.test',
    objectStorageRegion: 'us-east-1', objectStorageBucket: 'learning', objectStorageAccessKey: 'test-access',
    objectStorageSecretKey: 'test-secret',
  });
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    const method = options.method || 'GET';
    const key = objectKey(url);
    if (method === 'PUT') {
      const content = Buffer.from(options.body);
      puts.push({ url: url.toString(), options, content, key });
      if (failPut) return new Response(null, { status: 503 });
      objects.set(key, { content, mime: options.headers['content-type'] });
      return new Response(null, { status: 200, headers: { etag: `"${checksum(content)}"` } });
    }
    if (method === 'GET') {
      assert.match(url.search, /X-Amz-Signature=/);
      const object = objects.get(key);
      return object ? new Response(object.content, { headers: { 'content-type': object.mime } }) : new Response(null, { status: 404 });
    }
    if (method === 'DELETE') {
      deletes.push(key);
      const existed = objects.delete(key);
      return new Response(null, { status: existed ? 204 : 404 });
    }
    throw new Error('unexpected storage method ' + method);
  };
  try {
    const content = Buffer.from('S3 compatibility attachment');
    const digest = checksum(content);
    const mime = 'text/plain; charset=utf-8';
    const row = await createFile(user, { name: 's3.txt', mime, dataBase64: content.toString('base64') });
    assert.equal(row.storage_backend, 's3');
    assert.equal(row.status, 'ready');
    assert.equal(row.checksum_sha256, digest);
    assert.equal(row.mime, mime);
    assert.match(row.storage_key, /^file-storage-tenant\/\d{4}\/\d{2}\//);
    assert.equal(puts.length, 1);
    assert.equal(puts[0].options.method, 'PUT');
    assert.equal(puts[0].options.headers['content-type'], mime);
    assert.equal(puts[0].options.headers['x-amz-checksum-sha256'], Buffer.from(digest, 'hex').toString('base64'));
    assert.deepEqual(puts[0].content, content);
    assertS3PutSignature(puts[0].url, puts[0].options, content);
    assert.ok(puts[0].options.headers.Authorization.match(/SignedHeaders=([^,]+)/)[1].split(';').includes('x-amz-checksum-sha256'));
    assert.deepEqual(objects.get(row.storage_key).content, content);
    assert.equal((await get('SELECT storage_backend, status, checksum_sha256 FROM files WHERE id = ?', row.id)).checksum_sha256, digest);

    const secondContent = Buffer.from('without supplied checksum');
    const secondKey = `${tenantId}/direct-no-checksum.bin`;
    await putObject(secondKey, secondContent, 'application/octet-stream');
    assert.equal(Object.hasOwn(puts[1].options.headers, 'x-amz-checksum-sha256'), false);
    assert.doesNotMatch(puts[1].options.headers.Authorization, /x-amz-checksum-sha256/);
    assert.equal(puts[1].options.headers['content-type'], 'application/octet-stream');
    assertS3PutSignature(puts[1].url, puts[1].options, secondContent);
    assert.equal(await deleteObject(secondKey, 's3'), true);

    const download = await getFileDownload(user, row.id);
    assert.equal(download.backend, 's3');
    assert.equal(download.mime, mime);
    assert.equal(download.checksumSha256, digest);
    assert.match(download.url, /^https:\/\/objects\.example\.test\/learning\//);
    const response = await fetch(download.url);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), content);
    assert.deepEqual((await readFileBuffer(user, row.id)).buffer, content);
    assert.throws(() => filePath(row), (error) => error.code === 'OBJECT_STORAGE_FILE');

    await deleteFile(user, row.id);
    assert.equal(objects.has(row.storage_key), false);
    assert.ok(deletes.includes(row.storage_key));
    assert.equal(await get('SELECT id FROM files WHERE id = ? AND tenant_id = ?', row.id, tenantId), null);

    failPut = true;
    const beforeRows = Number((await get('SELECT count(*) AS count FROM files WHERE tenant_id = ?', tenantId)).count);
    await expectCode(() => createFile(user, {
      name: 's3-put-failure.txt', mime: 'text/plain', dataBase64: Buffer.from('failed PUT').toString('base64'),
    }), 502, 'OBJECT_STORAGE_UNAVAILABLE');
    assert.equal(Number((await get('SELECT count(*) AS count FROM files WHERE tenant_id = ?', tenantId)).count), beforeRows);
    assert.equal(await get('SELECT id FROM files WHERE tenant_id = ? AND name = ?', tenantId, 's3-put-failure.txt'), null);
    assert.equal(objects.size, 0);
    assert.equal(filesBelow(config.mediaLocalDir).length, 0);
    assert.deepEqual(filesBelow(config.uploadDir), []);
  } finally {
    globalThis.fetch = originalFetch;
    Object.assign(config, previousConfig);
  }
});
