function exactHttpOrigin(value) {
  const origin = String(value || '').trim();
  if (!origin || origin.includes('*')) return '';
  try {
    const parsed = new URL(origin);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) return '';
    return origin;
  } catch {
    return '';
  }
}

export function contentSecurityPolicy(objectStorageOrigin = '') {
  const storageOrigin = exactHttpOrigin(objectStorageOrigin);
  const storageSources = storageOrigin ? ` ${storageOrigin}` : '';
  return `default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.workbuddy.cn https://*.workbuddy.host${storageSources}; img-src 'self' data: blob:${storageSources}; font-src 'self' data:; media-src 'self'${storageSources} https:; frame-src 'self' https://sjjx.moocpeople.cn https://app-m8as8gqitm9i.cxiagents.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`;
}
