import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Reuse the application's .env loader without opening a database connection.
import '../server/config.mjs';

const DEFAULT_TENANT_ID = 'demo';
const ENDPOINTS = ['/api/bootstrap', '/api/dashboard'];
const protectedSecrets = new Set();

class RequestFailure extends Error {}

function requiredEnvironment(env, name, maximum) {
  const value = String(env[name] || '').trim();
  if (!value) throw new Error(`${name} 必须显式配置，压测脚本不内置账号密码`);
  if (value.length > maximum) throw new Error(`${name} 长度不能超过 ${maximum}`);
  return value;
}

function numericEnvironment(env, name, fallback, minimum, maximum) {
  const raw = env[name];
  const value = raw == null || String(raw).trim() === '' ? fallback : Number(raw);
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`${name} 必须是 ${minimum} 至 ${maximum} 之间的数字`);
  }
  return value;
}

function baseUrl(env = process.env) {
  const raw = String(env.BASE_URL || 'http://127.0.0.1:4173').trim();
  let url;
  try { url = new URL(raw); } catch {
    throw new Error('BASE_URL 不是合法的 HTTP(S) 地址');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('BASE_URL 必须是不含凭据、查询参数或片段的有效 HTTP(S) 地址');
  }
  return url.toString().replace(/\/+$/, '');
}

function responseCookie(response) {
  const headers = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie') || ''];
  for (const header of headers) {
    const match = header.match(/(?:^|,\s*)xszj_session=([^;,\s]+)/);
    if (match) return `xszj_session=${match[1]}`;
  }
  return '';
}

function requestSignal(timeoutMs, cancellation) {
  return AbortSignal.any([AbortSignal.timeout(timeoutMs), cancellation]);
}

function percentile(sortedValues, fraction) {
  if (!sortedValues.length) return 0;
  const index = Math.max(0, Math.ceil(sortedValues.length * fraction) - 1);
  return sortedValues[index];
}

function redact(text, secrets = protectedSecrets) {
  let output = String(text || '未知错误');
  for (const secret of secrets) {
    if (secret) output = output.split(secret).join('[已隐藏]');
  }
  return output;
}

export async function runLoadTest(options = {}) {
  const env = options.env || process.env;
  const fetcher = options.fetcher || globalThis.fetch;
  const logger = options.logger || console;
  const clock = options.clock || (() => performance.now());
  const cancellation = options.signal || new AbortController().signal;
  const base = baseUrl(env);
  const concurrency = numericEnvironment(env, 'CONCURRENCY', 10, 1, 1000);
  if (!Number.isInteger(concurrency)) throw new Error('CONCURRENCY 必须是整数');
  const requestedLoginConcurrency = numericEnvironment(env, 'LOGIN_CONCURRENCY', concurrency, 1, 1000);
  if (!Number.isInteger(requestedLoginConcurrency)) throw new Error('LOGIN_CONCURRENCY 必须是整数');
  const loginConcurrency = Math.min(concurrency, requestedLoginConcurrency);
  const durationSeconds = numericEnvironment(env, 'DURATION_SECONDS', 30, 1, 86400);
  const email = requiredEnvironment(env, 'EMAIL', 254);
  const password = requiredEnvironment(env, 'PASSWORD', 1024);
  const tenantId = String(env.TENANT_ID || DEFAULT_TENANT_ID).trim();
  if (!tenantId || tenantId.length > 120) throw new Error('TENANT_ID 必须是 1 至 120 个字符');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('EMAIL 必须是合法邮箱地址');
  protectedSecrets.add(password);

  const latencies = [];
  const errorCounts = new Map();
  const endpointCounts = new Map();
  let requestCount = 0;
  let errorCount = 0;
  let cancelledCount = 0;
  let loginCount = 0;
  let sequence = 0;
  let cookieSequence = 0;
  const sessionCookies = [];
  const startedAt = clock();
  const deadline = startedAt + durationSeconds * 1000;

  async function performRequest(endpoint, { method = 'GET', headers = {}, body, timeoutMs = 30_000, validate } = {}) {
    if (cancellation.aborted) return { value: null, failure: '', cancelled: true };
    const requestStartedAt = clock();
    let failure = '';
    let value;
    try {
      const response = await fetcher(`${base}${endpoint}`, {
        method,
        headers: { Accept: 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: requestSignal(timeoutMs, cancellation),
        redirect: 'manual',
      });
      if (!response.ok) {
        try { await response.body?.cancel(); } catch { /* Ignore cleanup failures. */ }
        failure = `${endpoint} HTTP ${response.status}`;
      } else if (validate) value = await validate(response);
      else await response.arrayBuffer();
    } catch (error) {
      if (cancellation.aborted) {
        cancelledCount += 1;
        latencies.push(Math.max(0, clock() - requestStartedAt));
        requestCount += 1;
        endpointCounts.set(endpoint, (endpointCounts.get(endpoint) || 0) + 1);
        return { value: null, failure: '', cancelled: true };
      }
      failure = error instanceof RequestFailure ? error.message : `${endpoint} 网络错误或超时`;
    }
    const latency = Math.max(0, clock() - requestStartedAt);
    latencies.push(latency);
    requestCount += 1;
    endpointCounts.set(endpoint, (endpointCounts.get(endpoint) || 0) + 1);
    if (failure) {
      errorCount += 1;
      errorCounts.set(failure, (errorCounts.get(failure) || 0) + 1);
    }
    return { value, failure, cancelled: false };
  }

  async function loginWorker() {
    const result = await performRequest('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { email, password, tenantId },
      timeoutMs: 15_000,
      validate: async (response) => {
        const cookie = responseCookie(response);
        if (!cookie) throw new RequestFailure('登录响应未包含 xszj_session Cookie，无法继续压测');
        protectedSecrets.add(cookie);
        protectedSecrets.add(cookie.slice(cookie.indexOf('=') + 1));
        let payload;
        try { payload = await response.json(); } catch {
          throw new RequestFailure('登录响应不是合法 JSON');
        }
        if (payload?.user?.accountType !== 'teacher') {
          throw new RequestFailure('登录账号不是教师账号，请检查 EMAIL 和 TENANT_ID');
        }
        return cookie;
      },
    });
    if (!result.value || result.cancelled) return;
    sessionCookies.push(result.value);
    loginCount += 1;
  }

  async function requestWorker() {
    while (!cancellation.aborted && clock() < deadline && sessionCookies.length) {
      const cookie = sessionCookies[cookieSequence++ % sessionCookies.length];
      const endpoint = ENDPOINTS[sequence++ % ENDPOINTS.length];
      await performRequest(endpoint, { headers: { Cookie: cookie } });
    }
  }

  await Promise.all(Array.from({ length: loginConcurrency }, () => loginWorker()));
  await Promise.all(Array.from({ length: concurrency }, () => requestWorker()));
  const elapsedSeconds = Math.max(0, (clock() - startedAt) / 1000);
  latencies.sort((left, right) => left - right);
  const errorRate = requestCount ? (errorCount / requestCount) * 100 : 0;
  const rps = elapsedSeconds > 0 ? requestCount / elapsedSeconds : 0;
  const p50Ms = percentile(latencies, 0.50);
  const p95Ms = percentile(latencies, 0.95);
  const p99Ms = percentile(latencies, 0.99);
  const formatLatency = (value) => `${value.toFixed(2)} ms`;

  logger.log('压测结果：');
  logger.log(`请求数：${requestCount}（含并发登录）`);
  logger.log(`成功登录数：${loginCount}`);
  logger.log(`错误数：${errorCount}`);
  logger.log(`错误率：${errorRate.toFixed(2)}%`);
  logger.log(`P50：${formatLatency(p50Ms)}`);
  logger.log(`P95：${formatLatency(p95Ms)}`);
  logger.log(`P99：${formatLatency(p99Ms)}`);
  logger.log(`RPS：${rps.toFixed(2)}`);
  logger.log(`并发数：${concurrency}；登录并发数：${loginConcurrency}；计划时长：${durationSeconds} 秒；实际时长：${elapsedSeconds.toFixed(2)} 秒`);
  logger.log(`取消的进行中请求：${cancelledCount}`);
  for (const endpoint of ['/api/auth/login', ...ENDPOINTS]) {
    logger.log(`请求分布：${endpoint} × ${endpointCounts.get(endpoint) || 0}`);
  }
  for (const [failure, count] of errorCounts) logger.log(`错误明细：${failure} × ${count}`);

  return {
    requestCount,
    loginCount,
    errorCount,
    errorRate,
    cancelled: cancellation.aborted,
    cancelledCount,
    p50Ms,
    p95Ms,
    p99Ms,
    rps,
    concurrency,
    loginConcurrency,
    durationSeconds,
    elapsedSeconds,
    endpointCounts: Object.fromEntries(endpointCounts),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const controller = new AbortController();
  let cancellationSignal = '';
  const cancel = (signal) => {
    if (controller.signal.aborted) return;
    cancellationSignal = signal;
    controller.abort();
  };
  const onSigint = () => cancel('SIGINT');
  const onSigterm = () => cancel('SIGTERM');
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);
  try {
    const result = await runLoadTest({ signal: controller.signal });
    if (result.cancelled) process.exitCode = cancellationSignal === 'SIGTERM' ? 143 : 130;
  } catch (error) {
    console.error(`压测失败：${redact(error.message)}`);
    process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
  }
}
