import test from 'node:test';
import assert from 'node:assert/strict';
import { contentSecurityPolicy } from '../server/services/security-headers.mjs';

function directives(policy) {
  return Object.fromEntries(policy.split(';').map((directive) => {
    const [name, ...sources] = directive.trim().split(/\s+/);
    return [name, sources];
  }));
}

test('CSP 将对象存储精确 origin 加入连接、图片和媒体来源', () => {
  const origin = 'https://storage.example.edu.cn:9443';
  const parsed = directives(contentSecurityPolicy(origin));
  assert.deepEqual(parsed['connect-src'], ["'self'", 'https://*.workbuddy.cn', 'https://*.workbuddy.host', origin]);
  assert.deepEqual(parsed['img-src'], ["'self'", 'data:', 'blob:', origin]);
  assert.deepEqual(parsed['media-src'], ["'self'", origin, 'https:']);
  assert.deepEqual(parsed['frame-src'], ["'self'", 'https://sjjx.moocpeople.cn', 'https://app-m8as8gqitm9i.cxiagents.com']);
  assert.ok(!contentSecurityPolicy(origin).includes(`${origin}/`));
  assert.ok(!contentSecurityPolicy(origin).includes('storage.example.edu.cn*'));
});

test('CSP 未配置对象存储 endpoint 时不添加额外来源', () => {
  const parsed = directives(contentSecurityPolicy(''));
  assert.deepEqual(parsed['connect-src'], ["'self'", 'https://*.workbuddy.cn', 'https://*.workbuddy.host']);
  assert.deepEqual(parsed['img-src'], ["'self'", 'data:', 'blob:']);
  assert.deepEqual(parsed['media-src'], ["'self'", 'https:']);
});

test('CSP 保持现有默认策略并拒绝非精确或不安全的 origin', () => {
  for (const value of [
    'https://*.example.edu.cn',
    'https://storage.example.edu.cn/bucket',
    'https://storage.example.edu.cn?query=1',
    'https://user:password@storage.example.edu.cn',
    'javascript:alert(1)',
    'not a url',
  ]) {
    assert.equal(contentSecurityPolicy(value), contentSecurityPolicy(''));
  }
  const parsed = directives(contentSecurityPolicy('https://storage.example.edu.cn'));
  assert.deepEqual(parsed['default-src'], ["'self'"]);
  assert.deepEqual(parsed['script-src'], ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net']);
  assert.deepEqual(parsed['style-src'], ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(parsed['font-src'], ["'self'", 'data:']);
  assert.deepEqual(parsed['object-src'], ["'none'"]);
  assert.deepEqual(parsed['base-uri'], ["'self'"]);
  assert.deepEqual(parsed['frame-ancestors'], ["'none'"]);
});
