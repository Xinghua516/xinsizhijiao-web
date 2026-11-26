import { once } from 'node:events';

const role = process.argv[2];
const baseUrl = process.argv[3];
const email = process.argv[4];
const password = process.env.LINKAGE_ROLE_PASSWORD;
const tenantId = process.argv[5];
let cookie = '';
let streamController;
let streamReading;
const events = [];
const pending = new Map();
let sequence = 0;

function send(message) {
  process.send?.(message);
}

async function parseResponse(response) {
  const text = await response.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* Keep text responses such as CSV. */ }
  return { status: response.status, body, headers: Object.fromEntries(response.headers) };
}

async function request({ method = 'GET', path, body, bodyBase64, headers = {}, absolute = false }) {
  const payload = bodyBase64 !== undefined
    ? Buffer.from(bodyBase64, 'base64')
    : body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  const response = await fetch(new URL(absolute ? path : baseUrl + path, baseUrl), {
    method,
    headers: {
      ...(cookie && !absolute ? { Cookie: cookie } : {}),
      ...(body !== undefined && bodyBase64 === undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: payload,
  });
  return parseResponse(response);
}

async function startStream() {
  streamController = new AbortController();
  const response = await fetch(baseUrl + '/api/notifications/stream', {
    headers: { Cookie: cookie, Origin: baseUrl },
    signal: streamController.signal,
  });
  if (!response.ok) throw new Error(`SSE 连接失败：${response.status}`);
  send({ type: 'stream-ready', role });
  streamReading = (async () => {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          if (!block.includes('event: notification')) continue;
          const data = block.split('\n').find((line) => line.startsWith('data: '));
          if (!data) continue;
          try {
            const row = JSON.parse(data.slice(6));
            events.push(row);
            if (events.length > 500) events.shift();
            send({ type: 'notification', role, row });
          } catch { /* Ignore malformed heartbeat frames. */ }
        }
      }
    } catch (error) {
      if (!streamController.signal.aborted) send({ type: 'stream-error', role, message: error.message });
    }
  })();
}

async function command(message) {
  if (message.command === 'request') return request(message.options);
  if (message.command === 'events') return events;
  if (message.command === 'stop') {
    streamController?.abort();
    await streamReading?.catch(() => {});
    return { stopped: true };
  }
  throw new Error('未知角色进程命令');
}

process.on('message', async (message) => {
  const id = message.id;
  try {
    let result;
    if (message.command === 'login') {
      const response = await fetch(baseUrl + '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ email, password, tenantId }),
      });
      result = await parseResponse(response);
      const setCookie = response.headers.get('set-cookie');
      cookie = setCookie ? setCookie.split(';', 1)[0] : '';
      if (response.ok && cookie) await startStream();
    } else {
      result = await command(message);
    }
    pending.get(id)?.(result);
    pending.delete(id);
    send({ type: 'result', id, result });
  } catch (error) {
    const result = { error: error.message };
    pending.get(id)?.(result);
    pending.delete(id);
    send({ type: 'result', id, result });
  }
});

const login = await new Promise((resolve) => {
  const id = ++sequence;
  pending.set(id, resolve);
  send({ type: 'ready', role, pid: process.pid, id });
});
if (login.error) {
  send({ type: 'fatal', role, message: login.error });
  process.exit(1);
}
send({ type: 'logged-in', role, pid: process.pid });
await once(process, 'disconnect');
