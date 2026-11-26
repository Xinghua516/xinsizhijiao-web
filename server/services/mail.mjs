import { config, isProduction } from '../config.mjs';

export class MailError extends Error {
  constructor(status, message, code = 'MAIL_ERROR') {
    super(message);
    this.name = 'MailError';
    this.status = status;
    this.code = code;
  }
}

const WEBHOOK_TIMEOUT_MS = 10_000;

function resolveProvider(production = isProduction) {
  const provider = String(config.mailProvider || (production ? 'disabled' : 'console')).trim().toLowerCase();
  if (!['console', 'webhook', 'disabled'].includes(provider)) {
    throw new MailError(503, 'MAIL_PROVIDER 必须是 console、webhook 或 disabled', 'MAIL_NOT_CONFIGURED');
  }
  if (provider === 'disabled') {
    throw new MailError(503, '邮件服务已停用，无法发送邮件', 'MAIL_DISABLED');
  }
  if (production && provider === 'console') {
    throw new MailError(503, '生产环境禁止使用 console 邮件提供方，请配置 HTTPS webhook', 'MAIL_NOT_CONFIGURED');
  }
  if (provider === 'webhook') {
    const endpoint = String(config.mailWebhookUrl || '').trim();
    let url;
    try { url = new URL(endpoint); } catch {
      throw new MailError(503, 'MAIL_WEBHOOK_URL 未配置或不是合法 URL', 'MAIL_NOT_CONFIGURED');
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new MailError(503, 'MAIL_WEBHOOK_URL 必须是不含凭据、查询参数或片段的有效 HTTP(S) 地址', 'MAIL_NOT_CONFIGURED');
    }
    if (production && url.protocol !== 'https:') {
      throw new MailError(503, '生产环境的 MAIL_WEBHOOK_URL 必须使用 HTTPS', 'MAIL_NOT_CONFIGURED');
    }
    return { provider, endpoint: url.toString() };
  }
  return { provider, endpoint: '' };
}

export function assertMailConfigured({ production = isProduction } = {}) {
  resolveProvider(production);
}

export async function sendMail({ to, subject, text, html } = {}, { production = isProduction, fetcher = fetch } = {}) {
  const recipient = typeof to === 'string' ? to.trim() : '';
  const mailSubject = typeof subject === 'string' ? subject.trim() : '';
  const bodyText = text == null ? '' : String(text);
  const bodyHtml = html == null ? '' : String(html);
  if (!recipient || recipient.length > 254 || /[\r\n]/.test(recipient)) {
    throw new MailError(400, '邮件收件人格式不正确', 'MAIL_INVALID');
  }
  if (!mailSubject || mailSubject.length > 200 || /[\r\n]/.test(mailSubject)) {
    throw new MailError(400, '邮件主题格式不正确', 'MAIL_INVALID');
  }
  if (!bodyText.trim() && !bodyHtml.trim()) {
    throw new MailError(400, '邮件正文不能为空', 'MAIL_INVALID');
  }

  const { provider, endpoint } = resolveProvider(production);
  const from = String(config.mailFrom || '').trim();
  if (provider === 'console') {
    console.log('[邮件控制台] 开发环境仅打印邮件，不执行实际投递。');
    console.log(`发件人：${from || '未配置'}\n收件人：${recipient}\n主题：${mailSubject}\n正文：\n${bodyText || bodyHtml}`);
    return { provider, delivered: false, simulated: true };
  }

  const headers = { 'Content-Type': 'application/json' };
  if (config.mailWebhookToken) headers.Authorization = `Bearer ${config.mailWebhookToken}`;
  let response;
  try {
    response = await fetcher(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ from, to: recipient, subject: mailSubject, text: bodyText, html: bodyHtml }),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      redirect: 'error',
    });
  } catch {
    throw new MailError(502, '邮件 webhook 暂时无法连接或超时，请稍后重试', 'MAIL_DELIVERY_FAILED');
  }
  try { await response.body?.cancel(); } catch { /* A failed cleanup must not change the delivery result. */ }
  if (!response.ok) {
    throw new MailError(502, `邮件 webhook 投递失败（HTTP ${response.status}）`, 'MAIL_DELIVERY_FAILED');
  }
  return { provider, delivered: true };
}
