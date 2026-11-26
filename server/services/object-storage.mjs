import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { config } from '../config.mjs';

const AWS_ALGORITHM = 'AWS4-HMAC-SHA256';
const encoder = new TextEncoder();
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const hmac = (key, value, encoding) => createHmac('sha256', key).update(value).digest(encoding);
const awsEncode = (value) => encodeURIComponent(String(value)).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);

function storageConfig() {
  const endpoint = String(config.objectStorageEndpoint || '').trim();
  if (!endpoint || !config.objectStorageBucket || !config.objectStorageAccessKey || !config.objectStorageSecretKey) return null;
  let parsed;
  try { parsed = new URL(endpoint); } catch { return null; }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  if (config.nodeEnv === 'production' && parsed.protocol !== 'https:') return null;
  return {
    endpoint: parsed,
    bucket: String(config.objectStorageBucket),
    region: String(config.objectStorageRegion || 'us-east-1'),
    accessKey: String(config.objectStorageAccessKey),
    secretKey: String(config.objectStorageSecretKey),
  };
}

export function objectStorageBackend() {
  const storage = storageConfig();
  if (config.nodeEnv === 'production') return storage ? 's3' : null;
  if (String(config.objectStorageDriver || '').trim().toLowerCase() === 'local') return 'local';
  return storage ? 's3' : 'local';
}

export function objectStorageReady() {
  if (objectStorageBackend() === 's3') return true;
  return objectStorageBackend() === 'local' && Boolean(String(config.mediaLocalDir || '').trim());
}

const localMimeTypes = {
  '.bin': 'application/octet-stream',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
};

export function localStoragePath(key) {
  const root = path.resolve(String(config.mediaLocalDir || ''));
  if (!root || !String(config.mediaLocalDir || '').trim()) throw new Error('本地媒体目录未配置');
  if (typeof key !== 'string' || !key || key.includes('\0') || key.includes('\\') || key.includes(':') || path.isAbsolute(key)) {
    throw new Error('本地存储 key 无效');
  }
  const segments = key.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) throw new Error('本地存储 key 无效');
  const target = path.resolve(root, key);
  const relative = path.relative(root, target);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('本地存储路径越界');

  try {
    const rootStat = fs.lstatSync(root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('本地存储根目录无效');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let current = root;
  for (const segment of segments) {
    current = path.join(current, segment);
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) throw new Error('本地存储路径不能包含符号链接');
      if (current !== target && !stat.isDirectory()) throw new Error('本地存储路径无效');
    } catch (error) {
      if (error.code === 'ENOENT') break;
      throw error;
    }
  }
  return target;
}

export function localStorageMetadataPath(key) {
  const target = localStoragePath(key);
  const metadataKey = path.relative(path.resolve(String(config.mediaLocalDir)), target).split(path.sep).join('/');
  return localStoragePath(`${metadataKey}.xszj-meta.json`);
}

function localStorageTokenSecret() {
  const secret = String(config.sessionSecret || config.objectStorageSecretKey || '');
  if (!secret) throw new Error('本地存储签名密钥未配置');
  return secret;
}

function localStorageToken(key, method, expires, contentType = '', checksumSha256 = '') {
  localStoragePath(key);
  if (!['GET', 'PUT'].includes(method) || (contentType && !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(contentType))
    || (checksumSha256 && !/^[0-9a-f]{64}$/.test(checksumSha256))) throw new Error('本地存储签名参数无效');
  const payload = Buffer.from(JSON.stringify({ v: 1, method, key, expires, contentType, checksumSha256 })).toString('base64url');
  const signature = createHmac('sha256', localStorageTokenSecret())
    .update(`local-storage-v1\n${method}\n${key}\n${expires}\n${contentType}\n${checksumSha256}`).digest('base64url');
  return `${expires}.${payload}.${signature}`;
}

export function verifyLocalStorageToken(token, method) {
  try {
    if (typeof token !== 'string' || token.length > 8192 || !['GET', 'PUT'].includes(method)) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [expiresText, payloadText, signatureText] = parts;
    const expires = Number(expiresText);
    if (!/^\d+$/.test(expiresText) || !Number.isSafeInteger(expires) || expires <= Math.floor(Date.now() / 1000)
      || !/^[A-Za-z0-9_-]+$/.test(signatureText) || !/^[A-Za-z0-9_-]+$/.test(payloadText)) return null;
    const supplied = Buffer.from(signatureText, 'base64url');
    if (supplied.toString('base64url') !== signatureText) return null;
    const payload = JSON.parse(Buffer.from(payloadText, 'base64url').toString('utf8'));
    if (payload.v !== 1 || payload.method !== method || payload.expires !== expires || typeof payload.key !== 'string') return null;
    if ((payload.contentType !== undefined && typeof payload.contentType !== 'string')
      || (payload.checksumSha256 !== undefined && typeof payload.checksumSha256 !== 'string')
      || (payload.contentType && !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(payload.contentType))
      || (payload.checksumSha256 && !/^[0-9a-f]{64}$/.test(payload.checksumSha256))) return null;
    const canonical = createHmac('sha256', localStorageTokenSecret())
      .update(`local-storage-v1\n${payload.method}\n${payload.key}\n${payload.expires}\n${payload.contentType || ''}\n${payload.checksumSha256 || ''}`).digest();
    if (supplied.length !== canonical.length || !timingSafeEqual(supplied, canonical)) return null;
    localStoragePath(payload.key);
    return { key: payload.key, method, expires, expiresAt: new Date(expires * 1000).toISOString(), contentType: payload.contentType || '', checksumSha256: payload.checksumSha256 || '' };
  } catch {
    return null;
  }
}

function localUrl(method, key, expires, contentType = '', checksumSha256 = '') {
  return `/api/media/${method === 'PUT' ? 'local-upload' : 'local-download'}/${localStorageToken(key, method, expires, contentType, checksumSha256)}`;
}

function normalizeMime(value) {
  return String(value || '').split(';', 1)[0].trim().toLowerCase();
}

function readLocalMetadata(key) {
  try {
    const metadataPath = localStorageMetadataPath(key);
    const before = fs.lstatSync(metadataPath);
    if (before.isSymbolicLink() || !before.isFile() || before.size > 4096) return {};
    const handle = fs.openSync(metadataPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const stat = fs.fstatSync(handle);
      if (!stat.isFile() || stat.size > 4096 || stat.dev !== before.dev || stat.ino !== before.ino) return {};
      const metadata = JSON.parse(fs.readFileSync(handle, 'utf8'));
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
      const mime = normalizeMime(metadata.mime);
      return {
        ...(/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(mime) ? { mime } : {}),
        ...(/^[0-9a-f]{64}$/.test(metadata.checksumSha256 || '') ? { checksumSha256: metadata.checksumSha256 } : {}),
      };
    } finally {
      fs.closeSync(handle);
    }
  } catch {
    return {};
  }
}

/** Small synchronous metadata read used to bind MIME/checksum into download tokens. */
export function localStorageObjectMetadata(key) {
  const target = localStoragePath(key);
  const metadata = readLocalMetadata(key);
  let handle;
  try {
    const before = fs.lstatSync(target);
    if (before.isSymbolicLink() || !before.isFile()) return { configured: true, exists: false, unavailable: true };
    handle = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const stat = fs.fstatSync(handle);
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino) return { configured: true, exists: false, unavailable: true };
    return {
      configured: true,
      exists: true,
      sizeBytes: stat.size,
      contentType: metadata.mime || localMimeTypes[path.extname(target).toLowerCase()] || 'application/octet-stream',
      checksumSha256: metadata.checksumSha256 || '',
      checksumSha256Hex: metadata.checksumSha256 || '',
      acceptRanges: 'bytes',
    };
  } catch (error) {
    if (error.code === 'ENOENT') return { configured: true, exists: false };
    throw error;
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
  }
}

async function localHeadObject(key) {
  let target;
  try { target = localStoragePath(key); } catch { return { configured: true, exists: false, unavailable: true }; }
  let handle;
  try {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || !stat.isFile()) return { configured: true, exists: false, unavailable: true };
    handle = await fs.promises.open(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) return { configured: true, exists: false, unavailable: true };
    const metadata = readLocalMetadata(key);
    const contentType = metadata.mime || localMimeTypes[path.extname(target).toLowerCase()] || 'application/octet-stream';
    const hash = createHash('sha256');
    for await (const chunk of handle.createReadStream()) hash.update(chunk);
    const checksum = hash.digest();
    const checksumSha256Hex = checksum.toString('hex');
    return {
      configured: true,
      exists: true,
      sizeBytes: opened.size,
      size: opened.size,
      contentType,
      etag: checksumSha256Hex,
      checksumSha256: checksum.toString('base64'),
      checksumSha256Hex,
      acceptRanges: 'bytes',
    };
  } catch (error) {
    if (error.code === 'ENOENT') return { configured: true, exists: false };
    return { configured: true, exists: false, unavailable: true };
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function localDeleteObject(key) {
  let targets;
  try { targets = [localStoragePath(key), localStorageMetadataPath(key)]; } catch { return false; }
  let deleted = false;
  for (const target of targets) {
    try {
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink() || !stat.isFile()) return false;
      await fs.promises.unlink(target);
      deleted = true;
    } catch (error) {
      if (error.code !== 'ENOENT') return false;
    }
  }
  return deleted || !targets.some((target) => fs.existsSync(target));
}

function objectContentType(value) {
  const mime = String(value || 'application/octet-stream').trim();
  if (!mime || /[\u0000-\u001f\u007f]/.test(mime) || !/^[^\s/;]+\/[^\s;]+(?:\s*;[^\r\n]*)?$/.test(mime)) {
    throw new TypeError('对象存储 MIME 类型无效');
  }
  return mime;
}

function objectChecksum(value) {
  const checksum = String(value || '').trim().toLowerCase();
  if (checksum && !/^[a-f0-9]{64}$/.test(checksum)) throw new TypeError('checksumSha256 必须是 64 位 SHA-256 十六进制');
  return checksum;
}

function binaryChunk(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === 'string') return Buffer.from(value);
  throw new TypeError('对象存储内容必须是 Buffer、二进制数据、字符串或字节流');
}

async function writeLocalTemporary(target, body) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  const hash = createHash('sha256');
  let sizeBytes = 0;
  let handle;
  try {
    handle = await fs.promises.open(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0));
    if (body && typeof body === 'object' && typeof body[Symbol.asyncIterator] === 'function'
      && !(body instanceof ArrayBuffer) && !ArrayBuffer.isView(body)) {
      for await (const value of body) {
        const chunk = binaryChunk(value);
        let offset = 0;
        while (offset < chunk.length) {
          const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset, null);
          if (!bytesWritten) throw new Error('写入本地对象失败');
          offset += bytesWritten;
        }
        hash.update(chunk);
        sizeBytes += chunk.length;
      }
    } else {
      const chunk = binaryChunk(await (body instanceof Blob ? body.arrayBuffer() : body));
      await handle.writeFile(chunk);
      hash.update(chunk);
      sizeBytes = chunk.length;
    }
    await handle.sync();
    await handle.close();
    handle = undefined;
    return { temporary, sizeBytes, checksumSha256: hash.digest('hex') };
  } catch (error) {
    await fs.promises.rm(temporary, { force: true }).catch(() => {});
    throw error;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function localPutObject(key, body, mime, checksumSha256) {
  if (typeof key !== 'string' || !key || /[\u0000-\u001f\u007f]/.test(key)) throw new TypeError('对象存储 key 无效');
  const target = localStoragePath(key);
  const metadataPath = localStorageMetadataPath(key);
  const contentType = objectContentType(mime);
  const expectedChecksum = objectChecksum(checksumSha256);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // Recheck after creating directories so an existing symlink component is never followed.
  localStoragePath(key);
  let objectTemporary = '';
  let metadataTemporary = '';
  const installed = [];
  try {
    const written = await writeLocalTemporary(target, body);
    objectTemporary = written.temporary;
    if (expectedChecksum && written.checksumSha256 !== expectedChecksum) {
      const error = new TypeError('对象内容 SHA-256 校验失败');
      error.code = 'UPLOAD_CHECKSUM_MISMATCH';
      throw error;
    }
    const metadata = await writeLocalTemporary(metadataPath, JSON.stringify({ mime: contentType, checksumSha256: written.checksumSha256 }));
    metadataTemporary = metadata.temporary;
    localStoragePath(key);
    localStorageMetadataPath(key);
    fs.renameSync(objectTemporary, target);
    installed.push(target);
    objectTemporary = '';
    fs.renameSync(metadataTemporary, metadataPath);
    installed.push(metadataPath);
    metadataTemporary = '';
    return { key, backend: 'local', sizeBytes: written.sizeBytes, checksumSha256: written.checksumSha256 };
  } catch (error) {
    for (const installedPath of installed.reverse()) await fs.promises.rm(installedPath, { force: true }).catch(() => {});
    throw error;
  } finally {
    await fs.promises.rm(objectTemporary, { force: true }).catch(() => {});
    await fs.promises.rm(metadataTemporary, { force: true }).catch(() => {});
  }
}

/** Server-side PUT used by compatibility uploads; no database state is changed here. */
export async function putObject(key, body, mime, checksumSha256 = '') {
  const backend = objectStorageBackend();
  if (backend === 'local') return localPutObject(key, body, mime, checksumSha256);
  const storage = storageConfig();
  if (backend !== 's3' || !storage) {
    const error = new Error('文件对象存储未配置');
    error.code = 'FILE_STORAGE_NOT_CONFIGURED';
    throw error;
  }
  if (typeof key !== 'string' || !key || /[\u0000-\u001f\u007f]/.test(key)) throw new TypeError('对象存储 key 无效');
  const contentType = objectContentType(mime);
  const checksum = objectChecksum(checksumSha256);
  const binaryBody = body instanceof ArrayBuffer || ArrayBuffer.isView(body) || typeof body === 'string';
  const bodyHash = binaryBody ? sha256(body) : 'UNSIGNED-PAYLOAD';
  const headers = { 'content-type': contentType };
  if (checksum) headers['x-amz-checksum-sha256'] = Buffer.from(checksum, 'hex').toString('base64');
  const url = objectUrl(storage, key);
  const response = await fetch(url, {
    method: 'PUT',
    headers: authorizationHeader('PUT', url, storage, bodyHash, headers),
    body: body instanceof Readable ? Readable.toWeb(body) : body,
    signal: AbortSignal.timeout(900000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    const error = new Error(`对象存储 PUT 失败（HTTP ${response.status}）`);
    error.code = 'OBJECT_STORAGE_PUT_FAILED';
    error.status = response.status;
    throw error;
  }
  await response.body?.cancel().catch(() => {});
  return { key, backend: 's3', etag: (response.headers.get('etag') || '').replace(/^"|"$/g, '') };
}

export async function promoteObject(stagingKey, finalKey, mime, checksumSha256 = '') {
  const backend = objectStorageBackend();
  if (backend === 'local') {
    const source = localStoragePath(stagingKey);
    const stat = fs.lstatSync(source);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('待提升对象无效');
    return putObject(finalKey, fs.createReadStream(source), mime, checksumSha256);
  }
  if (backend !== 's3') throw new Error('文件对象存储未配置');
  const sourceUrl = createPlaybackUrl(stagingKey, 's3');
  if (!sourceUrl) throw new Error('待提升对象签名不可用');
  const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(120000) });
  if (!response.ok || !response.body) throw new Error('待提升对象读取失败');
  try {
    return await putObject(finalKey, response.body, mime, checksumSha256);
  } finally {
    await response.body?.cancel().catch(() => {});
  }
}

function objectUrl(storage, key) {
  const url = new URL(storage.endpoint);
  const prefix = url.pathname.replace(/\/+$/, '');
  const encodedKey = String(key).split('/').map(awsEncode).join('/');
  url.pathname = `${prefix}/${awsEncode(storage.bucket)}/${encodedKey}`.replace(/\/+/g, '/');
  return url;
}

function uriEncodePath(pathname) {
  return pathname.split('/').map((segment) => {
    try { return awsEncode(decodeURIComponent(segment)); } catch { return awsEncode(segment); }
  }).join('/');
}

function canonicalQuery(parameters) {
  return [...parameters.entries()]
    .map(([key, value]) => [awsEncode(key), awsEncode(value)])
    .sort(([aKey, aValue], [bKey, bValue]) => aKey.localeCompare(bKey) || aValue.localeCompare(bValue))
    .map(([key, value]) => `${key}=${value}`).join('&');
}

function signingKey(secret, date, region) {
  const dateKey = hmac(`AWS4${secret}`, date);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, 's3');
  return hmac(serviceKey, 'aws4_request');
}

function amzTimestamp(date = new Date()) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

function presignedUrl(method, key, expiresSeconds, contentType = '', checksumSha256 = '') {
  const storage = storageConfig();
  if (!storage) return null;
  const url = objectUrl(storage, key);
  const time = amzTimestamp();
  const date = time.slice(0, 8);
  const scope = `${date}/${storage.region}/s3/aws4_request`;
  const signedHeaders = [contentType ? 'content-type' : '', 'host', checksumSha256 ? 'x-amz-checksum-sha256' : ''].filter(Boolean).sort().join(';');
  const params = new URLSearchParams();
  params.set('X-Amz-Algorithm', AWS_ALGORITHM);
  params.set('X-Amz-Credential', `${storage.accessKey}/${scope}`);
  params.set('X-Amz-Date', time);
  params.set('X-Amz-Expires', String(expiresSeconds));
  params.set('X-Amz-SignedHeaders', signedHeaders);
  const headerMap = { host: url.host };
  if (contentType) headerMap['content-type'] = contentType;
  if (checksumSha256) headerMap['x-amz-checksum-sha256'] = Buffer.from(checksumSha256, 'hex').toString('base64');
  const headers = Object.entries(headerMap).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => `${name}:${value}\n`).join('');
  const request = [method, uriEncodePath(url.pathname), canonicalQuery(params), headers, signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = [AWS_ALGORITHM, time, scope, sha256(request)].join('\n');
  params.set('X-Amz-Signature', hmac(signingKey(storage.secretKey, date, storage.region), stringToSign, 'hex'));
  url.search = canonicalQuery(params);
  return url.toString();
}

function authorizationHeader(method, url, storage, bodyHash = 'UNSIGNED-PAYLOAD', extraHeaders = {}) {
  const time = amzTimestamp();
  const date = time.slice(0, 8);
  const scope = `${date}/${storage.region}/s3/aws4_request`;
  const headerMap = {
    host: url.host,
    'x-amz-content-sha256': bodyHash,
    'x-amz-date': time,
    ...Object.fromEntries(Object.entries(extraHeaders).map(([name, value]) => [name.toLowerCase(), String(value).trim()])),
  };
  const sortedHeaders = Object.entries(headerMap).sort(([a], [b]) => a.localeCompare(b));
  const canonicalHeaders = sortedHeaders.map(([name, value]) => `${name}:${value}\n`).join('');
  const signedHeaders = sortedHeaders.map(([name]) => name).join(';');
  const request = [method, uriEncodePath(url.pathname), '', canonicalHeaders, signedHeaders, bodyHash].join('\n');
  const stringToSign = [AWS_ALGORITHM, time, scope, sha256(request)].join('\n');
  const signature = hmac(signingKey(storage.secretKey, date, storage.region), stringToSign, 'hex');
  return {
    ...extraHeaders,
    'x-amz-date': time,
    'x-amz-content-sha256': bodyHash,
    Authorization: `${AWS_ALGORITHM} Credential=${storage.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export function createUploadUrl(key, mimeType, checksumSha256 = '') {
  const ttl = Math.min(900, Math.max(60, Number(config.objectStorageUploadTtlSeconds) || 600));
  if (objectStorageBackend() === 'local') {
    try { return localUrl('PUT', key, Math.floor(Date.now() / 1000) + ttl, normalizeMime(mimeType), String(checksumSha256).toLowerCase()); }
    catch { return null; }
  }
  return presignedUrl('PUT', key, ttl, mimeType, checksumSha256);
}

export function createPlaybackUrl(key, backend = objectStorageBackend()) {
  const ttl = Math.min(900, Math.max(30, Number(config.objectStoragePlaybackTtlSeconds) || 300));
  if (backend === 'local') {
    try {
      const metadata = localStorageObjectMetadata(key);
      return localUrl('GET', key, Math.floor(Date.now() / 1000) + ttl,
        metadata.exists ? metadata.contentType : '', metadata.exists ? metadata.checksumSha256Hex : '');
    } catch { return null; }
  }
  return presignedUrl('GET', key, ttl);
}

export async function headObject(key, backend) {
  // An explicitly selected backend always wins. When no driver was configured,
  // newly supplied S3 settings should also work for callers using the legacy
  // one-argument HEAD API (rather than silently reading the local directory).
  const selectedBackend = backend || (process.env.OBJECT_STORAGE_DRIVER ? objectStorageBackend() : (storageConfig() ? 's3' : objectStorageBackend()));
  if (selectedBackend === 'local') return localHeadObject(key);
  const storage = storageConfig();
  if (!storage) return { configured: false, exists: false };
  const url = objectUrl(storage, key);
  let response;
  try {
    response = await fetch(url, { method: 'HEAD', headers: authorizationHeader('HEAD', url, storage, 'UNSIGNED-PAYLOAD', { 'x-amz-checksum-mode': 'ENABLED' }), signal: AbortSignal.timeout(10_000) });
  } catch {
    return { configured: true, exists: false, unavailable: true };
  }
  if (response.status === 404 || response.status === 410) return { configured: true, exists: false };
  if (!response.ok) return { configured: true, exists: false, unavailable: true };
  const sizeHeader = response.headers.get('content-length');
  const sizeBytes = sizeHeader === null ? NaN : Number(sizeHeader);
  const checksumHeader = response.headers.get('x-amz-checksum-sha256') || '';
  const checksumBuffer = Buffer.from(checksumHeader, 'base64');
  const checksumSha256Hex = checksumBuffer.length === 32 ? checksumBuffer.toString('hex') : '';
  const result = {
    configured: true,
    exists: true,
    sizeBytes,
    contentType: response.headers.get('content-type') || '',
    etag: (response.headers.get('etag') || '').replace(/^"|"$/g, ''),
    checksumSha256: checksumHeader,
    checksumSha256Hex,
    acceptRanges: 'bytes',
  };
  // Some S3-compatible providers omit checksums on HEAD. Stream a GET once at
  // completion time rather than buffering a potentially multi-GB object.
  if (!checksumHeader || !Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    const downloadUrl = createPlaybackUrl(key, 's3');
    if (!downloadUrl) return { configured: true, exists: false, unavailable: true };
    try {
      const download = await fetch(downloadUrl, { signal: AbortSignal.timeout(900000) });
      if (!download.ok || !download.body) return { configured: true, exists: false, unavailable: true };
      const hash = createHash('sha256');
      let streamedSize = 0;
      for await (const chunk of Readable.fromWeb(download.body)) {
        streamedSize += chunk.length;
        hash.update(chunk);
      }
      const digest = hash.digest();
      return {
        ...result,
        sizeBytes: streamedSize,
        checksumSha256: digest.toString('base64'),
        checksumSha256Hex: digest.toString('hex'),
        etag: result.etag || digest.toString('hex'),
      };
    } catch {
      return { configured: true, exists: false, unavailable: true };
    }
  }
  return result;
}

export async function deleteObject(key, backend = objectStorageBackend()) {
  if (backend === 'local') return localDeleteObject(key);
  if (backend !== 's3') return false;
  const storage = storageConfig();
  if (!storage) return false;
  const url = objectUrl(storage, key);
  const response = await fetch(url, { method: 'DELETE', headers: authorizationHeader('DELETE', url, storage), signal: AbortSignal.timeout(10_000) });
  return response.ok || response.status === 404;
}

export function objectStorageEndpointOrigin() {
  const storage = storageConfig();
  return storage?.endpoint.origin || '';
}
