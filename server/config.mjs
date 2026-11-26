import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDir = path.dirname(fileURLToPath(import.meta.url));
export const projectRoot = path.resolve(serverDir, '..');

const envFile = path.join(projectRoot, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index < 1) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}

function readSecretFile(file) {
  if (!file) return '';
  const resolved = path.isAbsolute(file) ? file : path.join(projectRoot, file);
  try {
    if (!fs.existsSync(resolved)) return '';
    const stat = fs.statSync(resolved);
    if (process.platform !== 'win32' && (stat.mode & 0o077)) {
      console.warn(`[AI] 密钥文件权限过宽：${resolved}，建议执行 chmod 600`);
    }
    return fs.readFileSync(resolved, 'utf8').trim();
  } catch (error) {
    console.warn(`[AI] 无法读取密钥文件 ${resolved}：${error.message}`);
    return '';
  }
}

const nodeEnv = process.env.NODE_ENV || 'development';
const minimaxKeyFile = process.env.MINIMAX_API_KEY_FILE || (nodeEnv === 'production' ? '' : '.secrets/minimax.key');
const minimaxEffort = ['low', 'medium', 'high', 'xhigh', 'max'].includes(process.env.MINIMAX_EFFORT)
  ? process.env.MINIMAX_EFFORT
  : 'medium';
const minimaxBaseUrl = process.env.MINIMAX_BASE_URL || 'https://api.minimax.cn/anthropic';
const minimaxApiHost = (() => {
  const configured = String(process.env.MINIMAX_API_HOST || '').trim();
  if (configured) return configured.replace(/\/+$/, '');
  try {
    return new URL(minimaxBaseUrl).origin;
  } catch {
    return 'https://api.minimax.cn';
  }
})();
const MINIMAX_TEXT_MODELS = Object.freeze([
  'MiniMax-M3.1-Flash',
  'MiniMax-M3',
  'MiniMax-M2.7',
  'MiniMax-M2.7-highspeed',
]);

export const config = {
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 4173),
  publicAppUrl: String(process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, ''),
  nodeEnv,
  databaseUrl: process.env.DATABASE_URL || '',
  dbHost: process.env.DB_HOST || '127.0.0.1',
  dbPort: Number(process.env.DB_PORT || 5432),
  dbName: process.env.DB_NAME || 'xinsizhijiao',
  dbUser: process.env.DB_USER || 'xszj_app',
  dbPassword: process.env.DB_PASSWORD || '',
  dbSslMode: process.env.DB_SSL_MODE || ((process.env.NODE_ENV || 'development') === 'production' ? 'verify-full' : ''),
  dbSslCaFile: process.env.DB_SSL_CA_FILE || '',
  dbPoolMax: Math.min(100, Math.max(2, Number(process.env.DB_POOL_MAX || 20) || 20)),
  dbSchema: process.env.DB_SCHEMA || 'public',
  uploadDir: path.resolve(projectRoot, process.env.UPLOAD_DIR || 'data/uploads'),
  mediaLocalDir: path.resolve(projectRoot, process.env.MEDIA_LOCAL_DIR || 'data/media'),
  objectStorageDriver: process.env.OBJECT_STORAGE_DRIVER || ((process.env.OBJECT_STORAGE_ENDPOINT && process.env.OBJECT_STORAGE_BUCKET) ? 's3' : (process.env.NODE_ENV === 'production' ? 's3' : 'local')),
  knowledgeResourceRoot: path.resolve(projectRoot, process.env.KNOWLEDGE_RESOURCE_ROOT || '.'),
  knowledgeCatalogPath: path.resolve(projectRoot, process.env.KNOWLEDGE_CATALOG_PATH || 'data/knowledge/public-catalog.json'),
  knowledgeSearchIndexPath: path.resolve(projectRoot, process.env.KNOWLEDGE_SEARCH_INDEX_PATH || 'data/knowledge/public-search-index.json'),
  objectStorageEndpoint: process.env.OBJECT_STORAGE_ENDPOINT || '',
  objectStorageRegion: process.env.OBJECT_STORAGE_REGION || 'us-east-1',
  objectStorageBucket: process.env.OBJECT_STORAGE_BUCKET || '',
  objectStorageAccessKey: process.env.OBJECT_STORAGE_ACCESS_KEY || '',
  objectStorageSecretKey: process.env.OBJECT_STORAGE_SECRET_KEY || '',
  objectStorageUploadTtlSeconds: Number(process.env.OBJECT_STORAGE_UPLOAD_TTL_SECONDS || 600),
  objectStoragePlaybackTtlSeconds: Number(process.env.OBJECT_STORAGE_PLAYBACK_TTL_SECONDS || 300),
  mediaMaxBytes: Math.max(1, Number(process.env.MEDIA_MAX_BYTES || 2147483648)),
  tenantStorageQuotaBytes: Math.max(1, Number(process.env.TENANT_STORAGE_QUOTA_BYTES || 10 * 1024 * 1024 * 1024)),
  sessionSecret: process.env.SESSION_SECRET || 'xinsizhijiao-local-development-secret',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 168),
  appBaseUrl: process.env.APP_BASE_URL || `http://${process.env.HOST || '127.0.0.1'}:${process.env.PORT || 4173}`,
  mailProvider: process.env.MAIL_PROVIDER || (process.env.NODE_ENV === 'production' ? 'disabled' : 'console'),
  mailWebhookUrl: process.env.MAIL_WEBHOOK_URL || '',
  mailWebhookToken: process.env.MAIL_WEBHOOK_TOKEN || '',
  mailFrom: process.env.MAIL_FROM || 'noreply@xszj.edu.cn',
  demoShareCode: process.env.DEMO_SHARECODE || '',
  defaultTenantId: process.env.DEFAULT_TENANT_ID || (process.env.NODE_ENV === 'production' ? 'default' : 'demo'),
  adminSqlWriteEnabled: process.env.ADMIN_SQL_WRITE_ENABLED ? process.env.ADMIN_SQL_WRITE_ENABLED === 'true' : process.env.NODE_ENV !== 'production',
  aiProvider: process.env.AI_PROVIDER || 'auto',
  aiBaseUrl: process.env.AI_BASE_URL || 'https://api.openai.com/v1',
  aiApiKey: process.env.AI_API_KEY || readSecretFile(process.env.AI_API_KEY_FILE || ''),
  aiModel: process.env.AI_MODEL || 'gpt-4o-mini',
  aiMaxTokens: Math.min(32768, Math.max(256, Number(process.env.AI_MAX_TOKENS || 8192) || 8192)),
  aiTimeoutMs: Math.min(300000, Math.max(5000, Number(process.env.AI_TIMEOUT_MS || 120000) || 120000)),
  minimaxBaseUrl,
  minimaxApiHost,
  minimaxSearchUrl: process.env.MINIMAX_SEARCH_URL || `${minimaxApiHost}/v1/coding_plan/search`,
  minimaxApiKey: process.env.MINIMAX_API_KEY || readSecretFile(minimaxKeyFile),
  minimaxModel: process.env.MINIMAX_MODEL || 'MiniMax-M3.1-Flash',
  minimaxModels: MINIMAX_TEXT_MODELS,
  minimaxEffort,
  qoderAiEndpoint: process.env.QODER_AI_ENDPOINT || '',
  qoderAiApiKey: process.env.QODER_AI_API_KEY || '',
  qoderAiModel: process.env.QODER_AI_MODEL || 'default',
  staticRoot: path.resolve(projectRoot, process.env.STATIC_ROOT || (process.env.NODE_ENV === 'production' ? 'dist' : 'public')),
};

export const isProduction = config.nodeEnv === 'production';
