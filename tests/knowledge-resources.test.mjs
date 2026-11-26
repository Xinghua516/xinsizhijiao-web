import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { once } from 'node:events';
import pg from 'pg';
import { config, projectRoot } from '../server/config.mjs';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xszj-knowledge-resources-'));
const schema = 'xszj_knowledge_test_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA ${schema}`);

config.dbSchema = schema;
config.nodeEnv = 'test';
config.uploadDir = path.join(tempDir, 'uploads');
config.mediaLocalDir = path.join(tempDir, 'media');
config.knowledgeResourceRoot = path.join(tempDir, 'resources');
config.knowledgeCatalogPath = path.join(tempDir, 'knowledge', 'catalog.json');
config.knowledgeSearchIndexPath = path.join(tempDir, 'knowledge', 'index.json');
config.objectStorageDriver = 'local';
config.objectStorageEndpoint = '';
config.objectStorageBucket = '';
config.objectStorageAccessKey = '';
config.objectStorageSecretKey = '';
config.mediaMaxBytes = 32 * 1024 * 1024;
config.sessionSecret = randomUUID() + randomUUID();
for (const directory of [config.uploadDir, config.mediaLocalDir, config.knowledgeResourceRoot, path.dirname(config.knowledgeCatalogPath)]) {
  fs.mkdirSync(directory, { recursive: true });
}

const { closeDb, all, get, migrate, run } = await import('../server/db.mjs');
const { createSession } = await import('../server/auth.mjs');
const {
  createFile, createFileUploadIntent, completeFileUpload, getFile, getFileDownload,
} = await import('../server/services/files.mjs');
const {
  deleteKnowledgeResource, getPublishedKnowledgeResource, getPublishedKnowledgeResourceFile,
  importKnowledgeResource, listKnowledgeResources, setKnowledgeResourceStatus,
} = await import('../server/services/knowledge-resources.mjs');
const {
  clearPublicKnowledgeCache, publicKnowledgeLibrary, publishedKnowledgePassage,
} = await import('../server/services/kb-files.mjs');
const {
  createPlaybackUrl, headObject, localStorageMetadataPath, localStorageObjectMetadata,
  localStoragePath, verifyLocalStorageToken,
} = await import('../server/services/object-storage.mjs');
const { knowledgeSearch } = await import('../server/services/platform.mjs');

const adminA = { id: 'admin-a', tenantId: 'tenant-a', accountType: 'admin' };
const adminB = { id: 'admin-b', tenantId: 'tenant-b', accountType: 'admin' };
const studentA = { id: 'student-a', tenantId: 'tenant-a', accountType: 'student' };
const studentB = { id: 'student-b', tenantId: 'tenant-b', accountType: 'student' };
const teacherA = { id: 'teacher-a', tenantId: 'tenant-a', accountType: 'teacher' };
let child;
let serverUrl = '';
let readyLocalFile;
const checksum = (value) => createHash('sha256').update(value).digest('hex');

async function expectCode(callback, code) {
  await assert.rejects(callback, (error) => {
    assert.equal(error.code, code, error.stack);
    return true;
  });
}

function emptyPair() {
  const generation = checksum('empty');
  const catalog = {
    schemaVersion: 1, generation, generatedAt: new Date().toISOString(), visibility: 'authenticated_all_users',
    policy: { publishedSourceTypes: ['courseware', 'textbook', 'syllabus'], excludedSourceTypes: ['question', 'teaching_reference'] },
    counts: { documents: 0, passages: 0 }, documents: [],
  };
  const index = { schemaVersion: 1, generation, meta: { chapters: 0, slides: 0, documents: 0, passages: 0 }, chapters: [], passages: [] };
  fs.writeFileSync(config.knowledgeCatalogPath, JSON.stringify(catalog));
  fs.writeFileSync(config.knowledgeSearchIndexPath, JSON.stringify(index));
  clearPublicKnowledgeCache();
}

function assertConsistentPair() {
  const catalog = JSON.parse(fs.readFileSync(config.knowledgeCatalogPath, 'utf8'));
  const index = JSON.parse(fs.readFileSync(config.knowledgeSearchIndexPath, 'utf8'));
  assert.equal(catalog.generation, index.generation);
  assert.ok(catalog.generation);
  return { catalog, index };
}

function passages(documentId, text = '隔离知识原件发布测试') {
  return [{ id: `${documentId}-passage-1`, documentId, text, ch: 1, code: 'CH-ISOLATED', title: '隔离测试章节', chapter: '隔离测试章节', slide: 1, locator: '第 1 页' }];
}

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
    UPLOAD_DIR: config.uploadDir, MEDIA_LOCAL_DIR: config.mediaLocalDir,
    KNOWLEDGE_RESOURCE_ROOT: config.knowledgeResourceRoot,
    KNOWLEDGE_CATALOG_PATH: config.knowledgeCatalogPath,
    KNOWLEDGE_SEARCH_INDEX_PATH: config.knowledgeSearchIndexPath,
    OBJECT_STORAGE_DRIVER: 'local', OBJECT_STORAGE_ENDPOINT: '', OBJECT_STORAGE_BUCKET: '',
    OBJECT_STORAGE_ACCESS_KEY: '', OBJECT_STORAGE_SECRET_KEY: '',
    MEDIA_MAX_BYTES: String(config.mediaMaxBytes), SESSION_SECRET: config.sessionSecret,
  };
  if (config.databaseUrl) env.DATABASE_URL = config.databaseUrl;
  else delete env.DATABASE_URL;
  child = spawn(process.execPath, ['server/index.mjs'], { cwd: projectRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error('隔离服务启动失败：' + output);
    try {
      const response = await fetch(serverUrl + '/api/knowledge/resources');
      if (response.status < 500) return;
    } catch { /* Wait for the listening socket. */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('隔离服务启动超时：' + output);
}

async function stopServer() {
  if (!child || child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
  await exited;
  clearTimeout(timeout);
}

test.after(async () => {
  await stopServer();
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await setup.end();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

await migrate();
for (const tenantId of ['tenant-a', 'tenant-b', 'demo']) {
  await run('INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0)', tenantId, tenantId, tenantId);
}
for (const user of [adminA, adminB, studentA, studentB, teacherA]) {
  await run('INSERT INTO users(id, tenant_id, email, name, account_type) VALUES (?, ?, ?, ?, ?)',
    user.id, user.tenantId, `${user.id}@example.test`, user.id, user.accountType);
}
emptyPair();
await startServer();

test('隔离 PostgreSQL 知识原件与大文件存储后端', async (t) => {
  await t.test('local 大文件上传、pending/quarantined/ready、下载 Range 与 checksum', async () => {
    const content = Buffer.alloc(13 * 1024 * 1024 + 17, 0x61);
    const digest = checksum(content);
    const intent = await createFileUploadIntent(studentA, {
      fileName: '公共知识原件.txt', mimeType: 'text/plain', sizeBytes: content.length, checksumSha256: digest,
    });
    assert.equal(intent.status, 'pending');
    assert.equal(intent.storageBackend, 'local');
    assert.equal((await getFile(studentA, intent.fileId)).status, 'pending');
    await expectCode(() => getFileDownload(studentA, intent.fileId), 'FILE_NOT_READY');

    const uploaded = await fetch(serverUrl + intent.upload.url, {
      method: intent.upload.method, headers: intent.upload.headers, body: content,
    });
    assert.equal(uploaded.status, 200);
    assert.deepEqual(await uploaded.json(), { status: 'uploaded', sizeBytes: content.length, checksumSha256: digest });
    await expectCode(() => completeFileUpload(adminB, intent.fileId), 'FILE_NOT_FOUND');
    await expectCode(() => completeFileUpload(teacherA, intent.fileId), 'FILE_NOT_FOUND');

    const ready = await completeFileUpload(studentA, intent.fileId, { sizeBytes: content.length, checksumSha256: digest });
    assert.equal(ready.status, 'ready');
    assert.equal(ready.checksum_sha256, digest);
    assert.equal(Number(ready.size), content.length);
    assert.equal((await completeFileUpload(studentA, intent.fileId)).id, ready.id);
    readyLocalFile = ready;

    const download = await getFileDownload(studentA, ready.id);
    assert.equal(download.acceptRanges, 'bytes');
    assert.equal(download.sizeBytes, content.length);
    assert.equal(download.mime, 'text/plain');
    assert.equal(download.checksumSha256, digest);
    const token = download.url.split('/').pop();
    const claims = verifyLocalStorageToken(token, 'GET');
    assert.equal(claims.key, ready.storage_key);
    assert.equal(claims.contentType, 'text/plain');
    assert.equal(claims.checksumSha256, digest);
    assert.equal(verifyLocalStorageToken(token, 'PUT'), null);

    const head = await fetch(serverUrl + download.url, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), String(content.length));
    assert.equal(head.headers.get('accept-ranges'), 'bytes');
    const range = await fetch(serverUrl + download.url, { headers: { Range: 'bytes=1024-2047' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), `bytes 1024-2047/${content.length}`);
    assert.equal(range.headers.get('content-type'), 'text/plain');
    assert.equal(Buffer.from(await range.arrayBuffer()).length, 1024);
    const invalidRange = await fetch(serverUrl + download.url, { headers: { Range: `bytes=${content.length}-` } });
    assert.equal(invalidRange.status, 416);
    assert.equal(invalidRange.headers.get('content-range'), `bytes */${content.length}`);

    const tampered = download.url.slice(0, -1) + (download.url.endsWith('A') ? 'B' : 'A');
    assert.equal((await fetch(serverUrl + tampered)).status, 403);
    const objectHead = await headObject(ready.storage_key, 'local');
    assert.equal(objectHead.checksumSha256Hex, digest);
    assert.equal(objectHead.sizeBytes, content.length);
    assert.equal(localStorageObjectMetadata(ready.storage_key).checksumSha256, digest);
  });

  await t.test('local 路径遍历、绝对路径、Windows 路径与目录联接符号链接均被拒绝', async () => {
    for (const key of ['../escape.txt', '/etc/passwd', 'C:\\escape.txt', 'media//file.txt', 'media/./file.txt', 'media\\file.txt']) {
      assert.throws(() => localStoragePath(key));
      assert.equal(createPlaybackUrl(key, 'local'), null);
    }
    const outside = path.join(tempDir, 'outside');
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside');
    const junction = path.join(config.mediaLocalDir, 'outside-link');
    fs.symlinkSync(outside, junction, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => localStoragePath('outside-link/secret.txt'), /符号链接/);
    assert.throws(() => localStorageMetadataPath('outside-link/secret.txt'), /符号链接/);
    assert.equal(createPlaybackUrl('outside-link/secret.txt', 'local'), null);
    assert.equal(verifyLocalStorageToken('1.invalid.invalid', 'GET'), null);
  });

  await t.test('上传 checksum、大小、MIME 失败会隔离且不能完成或下载', async () => {
    const intended = Buffer.from('intended checksum');
    const badIntent = await createFileUploadIntent(studentA, {
      fileName: 'bad-checksum.txt', mimeType: 'text/plain', sizeBytes: intended.length, checksumSha256: checksum(intended),
    });
    const rejected = await fetch(serverUrl + badIntent.upload.url, {
      method: 'PUT', headers: badIntent.upload.headers, body: Buffer.from('tampered checksum'),
    });
    assert.equal(rejected.status, 422);
    assert.equal(fs.existsSync(localStoragePath((await getFile(studentA, badIntent.fileId)).storage_key)), false);
    await expectCode(() => completeFileUpload(studentA, badIntent.fileId), 'UPLOAD_NOT_COMPLETE');

    const sizeIntent = await createFileUploadIntent(studentA, { fileName: 'size.txt', mimeType: 'text/plain', sizeBytes: 4 });
    const sizeRow = await getFile(studentA, sizeIntent.fileId);
    fs.writeFileSync(localStoragePath(sizeRow.storage_key), '12345');
    fs.writeFileSync(localStorageMetadataPath(sizeRow.storage_key), JSON.stringify({ mime: 'text/plain' }));
    await expectCode(() => completeFileUpload(studentA, sizeIntent.fileId), 'UPLOAD_SIZE_MISMATCH');
    assert.equal((await getFile(studentA, sizeIntent.fileId)).status, 'quarantined');
    await expectCode(() => completeFileUpload(studentA, sizeIntent.fileId), 'UPLOAD_INTENT_CLOSED');
    await expectCode(() => getFileDownload(studentA, sizeIntent.fileId), 'FILE_NOT_READY');

    const mimeIntent = await createFileUploadIntent(studentA, { fileName: 'mime.txt', mimeType: 'text/plain', sizeBytes: 4 });
    const mimeRow = await getFile(studentA, mimeIntent.fileId);
    fs.writeFileSync(localStoragePath(mimeRow.storage_key), 'test');
    fs.writeFileSync(localStorageMetadataPath(mimeRow.storage_key), JSON.stringify({ mime: 'image/png' }));
    await expectCode(() => completeFileUpload(studentA, mimeIntent.fileId), 'UPLOAD_MIME_MISMATCH');
    assert.equal((await getFile(studentA, mimeIntent.fileId)).status, 'quarantined');

    const checksumIntent = await createFileUploadIntent(studentA, {
      fileName: 'checksum.txt', mimeType: 'text/plain', sizeBytes: 4, checksumSha256: checksum('right'),
    });
    const checksumRow = await getFile(studentA, checksumIntent.fileId);
    fs.writeFileSync(localStoragePath(checksumRow.storage_key), 'evil');
    fs.writeFileSync(localStorageMetadataPath(checksumRow.storage_key), JSON.stringify({ mime: 'text/plain', checksumSha256: checksum('evil') }));
    await expectCode(() => completeFileUpload(studentA, checksumIntent.fileId), 'UPLOAD_CHECKSUM_MISMATCH');
    assert.equal((await getFile(studentA, checksumIntent.fileId)).status, 'quarantined');
  });

  await t.test('S3 上传完成支持 HEAD checksum 和缺失 checksum 时流式 GET 校验', async () => {
    const keys = ['objectStorageDriver', 'objectStorageEndpoint', 'objectStorageRegion', 'objectStorageBucket', 'objectStorageAccessKey', 'objectStorageSecretKey'];
    const before = Object.fromEntries(keys.map((key) => [key, config[key]]));
    const originalFetch = globalThis.fetch;
    const objects = new Map();
    let omitChecksum = false;
    Object.assign(config, {
      objectStorageDriver: 's3', objectStorageEndpoint: 'https://objects.example.test', objectStorageRegion: 'us-east-1',
      objectStorageBucket: 'learning', objectStorageAccessKey: 'test-access', objectStorageSecretKey: 'test-secret',
    });
    globalThis.fetch = async (url, options = {}) => {
      const method = options.method || 'GET';
      const key = new URL(url).pathname.split('/').filter(Boolean).slice(1).join('/');
      if (method === 'HEAD') {
        const object = objects.get(key);
        if (!object) return new Response(null, { status: 404 });
        const headers = { 'content-length': String(object.content.length), 'content-type': object.mime };
        if (!omitChecksum) headers['x-amz-checksum-sha256'] = Buffer.from(object.digest, 'hex').toString('base64');
        return new Response(null, { status: 200, headers });
      }
      if (method === 'GET') {
        const object = objects.get(key);
        return object ? new Response(object.content, { status: 200, headers: { 'content-type': object.mime } }) : new Response(null, { status: 404 });
      }
      if (method === 'PUT') {
        const content = Buffer.from(await new Response(options.body).arrayBuffer());
        objects.set(key, { content, digest: checksum(content), mime: options.headers['content-type'] || 'application/octet-stream' });
        return new Response(null, { status: 200 });
      }
      if (method === 'DELETE') {
        objects.delete(key);
        return new Response(null, { status: 204 });
      }
      throw new Error('unexpected S3 method ' + method);
    };
    try {
      for (const fallback of [false, true]) {
        omitChecksum = fallback;
        const content = Buffer.from(`S3 object ${fallback}`);
        const digest = checksum(content);
        const intent = await createFileUploadIntent(studentA, {
          fileName: 's3.txt', mimeType: 'text/plain', sizeBytes: content.length, checksumSha256: digest,
        });
        assert.equal(intent.storageBackend, 's3');
        assert.match(intent.upload.url, /^https:\/\/objects\.example\.test\//);
        assert.match(intent.upload.url, /X-Amz-Signature=/);
        const row = await getFile(studentA, intent.fileId);
        objects.set(row.storage_key, { content, digest, mime: 'text/plain' });
        const ready = await completeFileUpload(studentA, intent.fileId);
        assert.equal(ready.status, 'ready');
        assert.equal(ready.checksum_sha256, digest);
        const download = await getFileDownload(studentA, ready.id);
        assert.equal(download.backend, 's3');
        assert.match(download.url, /X-Amz-Signature=/);
      }
    } finally {
      globalThis.fetch = originalFetch;
      Object.assign(config, before);
    }
  });

  await t.test('导入校验、越权与失败原子性不改变目录/索引', async () => {
    assert.ok(readyLocalFile);
    const before = fs.readFileSync(config.knowledgeCatalogPath, 'utf8') + fs.readFileSync(config.knowledgeSearchIndexPath, 'utf8');
    const base = { fileId: readyLocalFile.id, kind: 'courseware', title: '校验失败资源', documentId: 'validation-resource', passages: passages('validation-resource') };
    await expectCode(() => importKnowledgeResource(adminA, null), 'VALIDATION_ERROR');
    await expectCode(() => createFileUploadIntent(studentA, null), 'VALIDATION_ERROR');
    await expectCode(() => importKnowledgeResource(teacherA, base), 'FORBIDDEN');
    await expectCode(() => importKnowledgeResource(adminB, base), 'KNOWLEDGE_FILE_NOT_READY');
    await expectCode(() => importKnowledgeResource(adminA, { ...base, kind: 'question' }), 'INVALID_KNOWLEDGE_KIND');
    await expectCode(() => importKnowledgeResource(adminA, { ...base, publishNow: 'false' }), 'VALIDATION_ERROR');
    await expectCode(() => importKnowledgeResource(adminA, { ...base, passages: [{ ...passages(base.documentId)[0], text: '' }] }), 'INVALID_KNOWLEDGE_PASSAGE');
    await expectCode(() => importKnowledgeResource(adminA, { ...base, passages: [{ ...passages(base.documentId)[0], documentId: 'other' }] }), 'INVALID_KNOWLEDGE_PASSAGE');
    await expectCode(() => importKnowledgeResource(adminA, { ...base, passages: [passages(base.documentId)[0], passages(base.documentId)[0]] }), 'INVALID_KNOWLEDGE_PASSAGE');
    await expectCode(() => importKnowledgeResource(adminA, { ...base, passages: [{ ...passages(base.documentId)[0], ch: -1 }] }), 'INVALID_KNOWLEDGE_PASSAGES');

    const pending = await createFileUploadIntent(studentA, { fileName: 'pending.txt', mimeType: 'text/plain', sizeBytes: 1 });
    await expectCode(() => importKnowledgeResource(adminA, { ...base, fileId: pending.fileId }), 'KNOWLEDGE_FILE_NOT_READY');

    await run("UPDATE files SET checksum_sha256 = ? WHERE id = ?", '0'.repeat(64), readyLocalFile.id);
    await expectCode(() => importKnowledgeResource(adminA, base), 'KNOWLEDGE_CHECKSUM_MISMATCH');
    assert.equal(fs.readFileSync(config.knowledgeCatalogPath, 'utf8') + fs.readFileSync(config.knowledgeSearchIndexPath, 'utf8'), before);
    assert.equal(fs.existsSync(path.join(config.knowledgeResourceRoot, 'managed', adminA.tenantId, `${base.documentId}.txt`)), false);
    await run('UPDATE files SET checksum_sha256 = ? WHERE id = ?', readyLocalFile.checksum_sha256, readyLocalFile.id);

    await run("UPDATE files SET mime = 'image/png' WHERE id = ?", readyLocalFile.id);
    await expectCode(() => importKnowledgeResource(adminA, base), 'KNOWLEDGE_MIME_MISMATCH');
    await run("UPDATE files SET mime = 'text/plain' WHERE id = ?", readyLocalFile.id);
    const fakePdf = await createFile(adminA, { name: 'fake.pdf', mime: 'application/pdf', dataBase64: Buffer.from('not a pdf').toString('base64') });
    await expectCode(() => importKnowledgeResource(adminA, { ...base, documentId: 'fake-pdf-resource', passages: passages('fake-pdf-resource'), fileId: fakePdf.id }), 'KNOWLEDGE_MIME_MISMATCH');
    await run('UPDATE files SET size = ? WHERE id = ?', Number(readyLocalFile.size) + 1, readyLocalFile.id);
    await expectCode(() => importKnowledgeResource(adminA, base), 'KNOWLEDGE_SOURCE_SIZE_MISMATCH');
    await run('UPDATE files SET size = ? WHERE id = ?', Number(readyLocalFile.size), readyLocalFile.id);
    assert.equal(fs.readFileSync(config.knowledgeCatalogPath, 'utf8') + fs.readFileSync(config.knowledgeSearchIndexPath, 'utf8'), before);
  });

  await t.test('S3 ready 原件复制、SHA256、大小和 MIME 校验后导入', async () => {
    const keys = ['objectStorageDriver', 'objectStorageEndpoint', 'objectStorageRegion', 'objectStorageBucket', 'objectStorageAccessKey', 'objectStorageSecretKey'];
    const before = Object.fromEntries(keys.map((key) => [key, config[key]]));
    const originalFetch = globalThis.fetch;
    const content = Buffer.from('%PDF-1.4\nisolated S3 knowledge source\n');
    const digest = checksum(content);
    let signedReads = 0;
    Object.assign(config, {
      objectStorageDriver: 's3', objectStorageEndpoint: 'https://objects.example.test', objectStorageRegion: 'us-east-1',
      objectStorageBucket: 'learning', objectStorageAccessKey: 'test-access', objectStorageSecretKey: 'test-secret',
    });
    globalThis.fetch = async (url, options = {}) => {
      const method = options.method || 'GET';
      if (method === 'PUT') return new Response(null, { status: 200 });
      if (method === 'DELETE') return new Response(null, { status: 204 });
      if (method === 'HEAD') {
        return new Response(null, { status: 200, headers: {
          'content-length': String(content.length), 'content-type': 'application/pdf',
          'x-amz-checksum-sha256': Buffer.from(digest, 'hex').toString('base64'),
        } });
      }
      signedReads += 1;
      assert.match(url, /X-Amz-Signature=/);
      return new Response(content, { status: 200, headers: { 'content-type': 'application/pdf' } });
    };
    try {
      const intent = await createFileUploadIntent(adminA, {
        fileName: 's3-source.pdf', mimeType: 'application/pdf', sizeBytes: content.length, checksumSha256: digest,
      });
      const ready = await completeFileUpload(adminA, intent.fileId);
      const documentId = 's3-import-resource';
      const draft = await importKnowledgeResource(adminA, {
        fileId: ready.id, kind: 'textbook', title: 'S3 导入原件', documentId, passages: passages(documentId, 'S3 导入原件校验'), publishNow: true,
      });
      assert.equal(draft.status, 'published');
      assert.equal(draft.checksumSha256, digest);
      assert.equal(draft.sizeBytes, content.length);
      assert.equal(draft.mediaType, 'application/pdf');
      assert.equal(draft.sourceStorageBackend, 's3');
      assert.ok(signedReads >= 1);
      assert.equal(checksum(fs.readFileSync(path.resolve(config.knowledgeResourceRoot, draft.sourceFile))), digest);
      assert.ok(getPublishedKnowledgeResource(studentA, documentId));
      await setKnowledgeResourceStatus(adminA, documentId, 'withdrawn');
      await deleteKnowledgeResource(adminA, documentId);
    } finally {
      globalThis.fetch = originalFetch;
      Object.assign(config, before);
    }
  });

  await t.test('草稿→发布→公开检索→撤回→删除，状态机/租户权限与审计正确', async () => {
    const documentId = 'lifecycle-resource';
    const draft = await importKnowledgeResource(adminA, {
      fileId: readyLocalFile.id, kind: 'courseware', title: '隔离生命周期原件', documentId,
      passages: passages(documentId), chapters: [{ code: 'CH-ISOLATED', title: '隔离测试章节', slideCount: 1 }],
    });
    assert.equal(draft.status, 'draft');
    assert.equal(draft.checksumSha256, readyLocalFile.checksum_sha256);
    assert.equal(draft.sizeBytes, Number(readyLocalFile.size));
    assert.equal(draft.mediaType, 'text/plain');
    assert.equal(publicKnowledgeLibrary().documents.size, 0);
    assert.equal(getPublishedKnowledgeResource(studentA, documentId), null);
    assert.deepEqual(await knowledgeSearch(studentA, '隔离知识原件发布测试'), []);
    assert.ok((await listKnowledgeResources(adminA, 'draft')).items.some((item) => item.id === documentId));
    await expectCode(() => setKnowledgeResourceStatus(adminB, documentId, 'published'), 'KNOWLEDGE_RESOURCE_NOT_FOUND');
    await expectCode(() => deleteKnowledgeResource(adminB, documentId), 'KNOWLEDGE_RESOURCE_NOT_FOUND');

    const managedFile = path.resolve(config.knowledgeResourceRoot, draft.sourceFile);
    const original = fs.readFileSync(managedFile);
    fs.appendFileSync(managedFile, 'tampered');
    await expectCode(() => setKnowledgeResourceStatus(adminA, documentId, 'published'), 'KNOWLEDGE_SOURCE_STALE');
    assert.equal(getPublishedKnowledgeResource(studentA, documentId), null);
    fs.writeFileSync(managedFile, original);

    const published = await setKnowledgeResourceStatus(adminA, documentId, 'published');
    assert.equal(published.status, 'published');
    const library = publicKnowledgeLibrary();
    assert.ok(library.documents.has(documentId));
    assert.equal(library.passages.length, 1);
    assert.equal(library.passages[0].resourceDownloadUrl, `/api/knowledge/resources/${documentId}/download`);
    assert.equal(publishedKnowledgePassage(`${documentId}-passage-1`).documentId, documentId);
    assert.ok((await knowledgeSearch(studentA, '隔离知识原件发布测试')).some((item) => item.documentId === documentId));
    assert.ok((await knowledgeSearch(studentB, '隔离知识原件发布测试')).some((item) => item.documentId === documentId));
    assert.equal(getPublishedKnowledgeResource(studentB, documentId).id, documentId);
    assert.equal(getPublishedKnowledgeResourceFile(studentB, documentId).document.id, documentId);
    const session = await createSession(studentB.id);
    const cookie = `xszj_session=${encodeURIComponent(session.token)}`;
    const resourceUrl = `${serverUrl}/api/knowledge/resources/${documentId}/download`;
    const resourceHead = await fetch(resourceUrl, { method: 'HEAD', headers: { Cookie: cookie } });
    assert.equal(resourceHead.status, 200);
    assert.match(resourceHead.headers.get('content-type'), /^text\/plain(?:;|$)/);
    assert.match(resourceHead.headers.get('content-disposition'), /filename\*=UTF-8''[^;]+\.txt/);
    const resourceRange = await fetch(resourceUrl, { headers: { Cookie: cookie, Range: 'bytes=0-4' } });
    assert.equal(resourceRange.status, 206);
    assert.match(resourceRange.headers.get('content-type'), /^text\/plain(?:;|$)/);
    assert.deepEqual(Buffer.from(await resourceRange.arrayBuffer()), Buffer.from('aaaaa'));
    await expectCode(() => importKnowledgeResource(adminA, {
      fileId: readyLocalFile.id, kind: 'courseware', title: '覆盖已发布', documentId, passages: passages(documentId),
    }), 'KNOWLEDGE_RESOURCE_PUBLISHED');
    await expectCode(() => deleteKnowledgeResource(adminA, documentId), 'KNOWLEDGE_RESOURCE_PUBLISHED');
    await expectCode(() => setKnowledgeResourceStatus(adminA, documentId, 'archived'), 'KNOWLEDGE_STATUS_TRANSITION_INVALID');

    assert.equal((await setKnowledgeResourceStatus(adminA, documentId, 'withdrawn')).status, 'withdrawn');
    assert.equal(getPublishedKnowledgeResource(studentA, documentId), null);
    assert.equal(publishedKnowledgePassage(`${documentId}-passage-1`), null);
    assert.deepEqual(await knowledgeSearch(studentA, '隔离知识原件发布测试'), []);
    assert.throws(() => getPublishedKnowledgeResourceFile(studentA, documentId), (error) => error.code === 'KNOWLEDGE_RESOURCE_NOT_FOUND');
    await deleteKnowledgeResource(adminA, documentId);
    assert.equal(fs.existsSync(managedFile), false);
    assert.equal(publicKnowledgeLibrary().managementDocuments.has(documentId), false);
    assert.equal(publicKnowledgeLibrary().passages.length, 0);
    const actions = await all("SELECT action FROM audit_logs WHERE tenant_id = ? AND entity_id = ? ORDER BY created_at", adminA.tenantId, documentId);
    assert.deepEqual(actions.map((row) => row.action), ['import', 'publish', 'withdraw', 'delete']);
    assertConsistentPair();
  });

  await t.test('withdrawn/archived 可恢复发布，draft 状态转换受约束', async () => {
    const file = await createFile(adminA, { name: 'state.txt', mime: 'text/plain', dataBase64: Buffer.from('state source').toString('base64') });
    const documentId = 'state-resource';
    await importKnowledgeResource(adminA, { fileId: file.id, kind: 'syllabus', title: '状态机资源', documentId, passages: passages(documentId, '状态机资源片段') });
    await expectCode(() => setKnowledgeResourceStatus(adminA, documentId, 'withdrawn'), 'KNOWLEDGE_STATUS_TRANSITION_INVALID');
    await setKnowledgeResourceStatus(adminA, documentId, 'archived');
    assert.ok((await listKnowledgeResources(adminA, 'archived')).items.some((item) => item.id === documentId));
    assert.equal(getPublishedKnowledgeResource(studentA, documentId), null);
    await setKnowledgeResourceStatus(adminA, documentId, 'published');
    assert.ok(getPublishedKnowledgeResource(studentA, documentId));
    await setKnowledgeResourceStatus(adminA, documentId, 'withdrawn');
    await setKnowledgeResourceStatus(adminA, documentId, 'published');
    await setKnowledgeResourceStatus(adminA, documentId, 'withdrawn');
    await deleteKnowledgeResource(adminA, documentId);
  });

  await t.test('兼容旧 published catalog，未发布缺失原件不拖垮公开检索且删除不误删旧原件', async () => {
    const source = path.join(config.knowledgeResourceRoot, 'legacy', 'source.pdf');
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, '%PDF-1.4\nlegacy published source\n');
    const digest = checksum(fs.readFileSync(source));
    const generation = checksum('legacy-with-draft');
    const catalog = {
      schemaVersion: 1, generation, visibility: 'authenticated_all_users', counts: { documents: 1, passages: 1 },
      documents: [
        { id: 'legacy-published', title: '旧发布资源', kind: 'textbook', version: digest, checksumSha256: digest,
          sourceFile: 'legacy/source.pdf', mediaType: '.pdf', sizeBytes: fs.statSync(source).size, passageCount: 1, visibility: 'authenticated_all_users' },
        { id: 'legacy-draft', tenantId: 'tenant-a', title: '缺失原件草稿', kind: 'courseware', version: digest, checksumSha256: digest,
          sourceFile: 'managed/tenant-a/missing.pdf', mediaType: 'application/pdf', sizeBytes: 10, passageCount: 1, visibility: 'authenticated_all_users', status: 'draft' },
      ],
    };
    const index = { schemaVersion: 1, generation, chapters: [{ code: 'CH-LEGACY', title: '旧章节', slideCount: 1 }], passages: [
      { id: 'legacy-passage', documentId: 'legacy-published', sourceType: 'textbook', text: '旧目录公开片段', code: 'CH-LEGACY' },
      { id: 'draft-passage', documentId: 'legacy-draft', sourceType: 'courseware', text: '不得公开的草稿片段', code: 'CH-DRAFT' },
    ] };
    fs.writeFileSync(config.knowledgeCatalogPath, JSON.stringify(catalog));
    fs.writeFileSync(config.knowledgeSearchIndexPath, JSON.stringify(index));
    clearPublicKnowledgeCache();
    const library = publicKnowledgeLibrary();
    assert.equal(library.documents.size, 1);
    assert.equal(library.managementDocuments.size, 2);
    assert.equal(library.documents.get('legacy-published').status, 'published');
    assert.deepEqual(library.passages.map((item) => item.id), ['legacy-passage']);
    assert.deepEqual(library.chapters.map((item) => item.code), ['CH-LEGACY']);
    const legacySession = await createSession(studentB.id);
    const legacyCookie = `xszj_session=${encodeURIComponent(legacySession.token)}`;
    const legacyHead = await fetch(`${serverUrl}/api/knowledge/resources/legacy-published/download?disposition=inline`, { method: 'HEAD', headers: { Cookie: legacyCookie } });
    assert.equal(legacyHead.status, 200);
    assert.equal(legacyHead.headers.get('content-type'), 'application/pdf');
    assert.match(legacyHead.headers.get('content-disposition'), /inline; filename\*=UTF-8''[^;]+\.pdf/);
    await assert.rejects(() => setKnowledgeResourceStatus(adminA, 'legacy-published', 'withdrawn'),
      (error) => error.status === 403 && error.code === 'KNOWLEDGE_RESOURCE_READ_ONLY');
    await assert.rejects(() => deleteKnowledgeResource(adminB, 'legacy-published'),
      (error) => error.status === 403 && error.code === 'KNOWLEDGE_RESOURCE_READ_ONLY');
    assert.equal(fs.existsSync(source), true, '官方共享旧目录条目只读且不能删除原始课件');
    assert.ok((await listKnowledgeResources(adminB)).items.some((item) => item.id === 'legacy-published'));
    await deleteKnowledgeResource(adminA, 'legacy-draft');
    assert.equal(publicKnowledgeLibrary().documents.size, 1, '官方共享旧目录仍保持公开，租户草稿删除后不得公开');
  });

  await t.test('PostgreSQL advisory lock 串行化并发目录/索引生成', async () => {
    emptyPair();
    const files = await Promise.all(['concurrent-a', 'concurrent-b'].map(async (documentId) => {
      const file = await createFile(adminA, { name: `${documentId}.txt`, mime: 'text/plain', dataBase64: Buffer.from(documentId).toString('base64') });
      return { fileId: file.id, kind: 'courseware', title: documentId, documentId, passages: passages(documentId, `${documentId} 并发片段`) };
    }));
    await Promise.all(files.map((payload) => importKnowledgeResource(adminA, payload)));
    const { catalog, index } = assertConsistentPair();
    assert.equal(catalog.documents.length, 2);
    assert.equal(index.passages.length, 2);
    assert.equal(new Set(catalog.documents.map((item) => item.id)).size, 2);
    for (const payload of files) await deleteKnowledgeResource(adminA, payload.documentId);
    assertConsistentPair();
  });
});
