/* ================= 新思智教 · 后端 API 适配层 ================= */
/* 保留原有 Auth / Profiles / DB / askLLM 接口形状；业务数据统一来自本地后端。 */


let TENANT_ID = 'default';
let tabSessionToken = (() => { try { return sessionStorage.getItem('xszj_tab_session') || ''; } catch { return ''; } })();
function getTabSessionToken() { return tabSessionToken; }
function setTabSessionToken(token) {
  tabSessionToken = String(token || '');
  try {
    if (tabSessionToken) sessionStorage.setItem('xszj_tab_session', tabSessionToken);
    else sessionStorage.removeItem('xszj_tab_session');
  } catch {}
}
function tabSessionSignedOut() { try { return sessionStorage.getItem('xszj_tab_signed_out') === '1'; } catch { return false; } }
function setTabSessionSignedOut(value) { try { value ? sessionStorage.setItem('xszj_tab_signed_out', '1') : sessionStorage.removeItem('xszj_tab_signed_out'); } catch {} }
function persistTabSession(data) {
  if (data?.sessionToken) setTabSessionToken(data.sessionToken);
  setTabSessionSignedOut(false);
}
function withTabSession(url) {
  if (!tabSessionToken) return url;
  try {
    const target = new URL(url, location.href);
    if (target.origin !== location.origin || !target.pathname.startsWith('/api/')) return url;
    target.searchParams.set('sessionToken', tabSessionToken);
    return target.pathname + target.search + target.hash;
  } catch { return url; }
}

async function api(path, { timeoutMs = 15000, ...options } = {}) {
  const headers = { ...(options.headers || {}) };
  if (tabSessionToken) headers['X-Session-Token'] = tabSessionToken;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  let response, data;
  try {
    response = await fetch(path, { credentials: 'same-origin', ...options, headers, signal });
    data = await response.json();
  } catch (error) {
    if (deadline.aborted) throw new Error('请求超时，请检查网络后重试');
    if (options.signal?.aborted) throw error;
    if (!response) throw new Error('无法连接课程平台，请检查网络后重试');
    if (response.ok) throw new Error('课程平台返回了无效响应，请重试');
    data = {};
  }
  if (!response.ok) {
    const error = new Error(data?.error || `请求失败（${response.status}）`);
    error.status = response.status;
    error.code = data?.code;
    if (response.status === 401 && !path.startsWith('/api/auth/') && !state.loading && state.auth) {
      startFreshSession('登录已失效，请重新登录。');
    }
    throw error;
  }
  return data;
}

/* ---------------- 会话与身份 ---------------- */
const Auth = {
  async config() {
    const data = await api('/api/auth/config');
    TENANT_ID = data.tenantId;
    return data;
  },
  async session() {
    if (!tabSessionToken) {
      if (tabSessionSignedOut()) return null;
      try {
        const data = await api('/api/auth/tab-session', { method: 'POST', body: '{}' });
        persistTabSession(data);
        return data.user ? { user: data.user } : null;
      } catch (error) {
        if (error.status === 401) return null;
        throw error;
      }
    }
    try {
      const data = await api('/api/auth/session');
      return data.user ? { user: data.user } : null;
    } catch (error) {
      if (error.status === 401) {
        setTabSessionToken('');
        setTabSessionSignedOut(true);
        return null;
      }
      throw error;
    }
  },
  async signIn(email, password, tenantId = TENANT_ID) {
    const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password, tenantId }) });
    persistTabSession(data);
    return { user: data.user };
  },
  async activate({ tenantId = TENANT_ID, studentNo, activationCode, password }) {
    const data = await api('/api/auth/activate', {
      method: 'POST',
      body: JSON.stringify({ tenantId, studentNo, activationCode, password }),
    });
    persistTabSession(data);
    return data;
  },
  async signOut() {
    try {
      return await api('/api/auth/logout', { method: 'POST', body: '{}' });
    } finally {
      setTabSessionToken('');
      setTabSessionSignedOut(true);
    }
  },
  async requestPasswordReset(email, tenantId = TENANT_ID) {
    return api('/api/auth/password-reset/request', {
      method: 'POST',
      body: JSON.stringify({ email, ...(tenantId ? { tenantId } : {}) }),
    });
  },
  async confirmPasswordReset(token, password) {
    return api('/api/auth/password-reset/confirm', { method: 'POST', body: JSON.stringify({ token, password }) });
  },
};

/* ---------------- 管理接口 ---------------- */
const Admin = {
  async users() {
    const data = await api('/api/admin/users');
    return data.users || [];
  },
  async createStudentActivation(studentUserId) {
    return api(`/api/admin/users/${encodeURIComponent(studentUserId)}/activation`, {
      method: 'POST',
      body: '{}',
    });
  },
};

/* ---------------- 用户档案 ---------------- */
const Profiles = {
  async get() {
    const data = await api('/api/profile');
    return data.user || null;
  },
  async save(profile) {
    const data = await api('/api/profile', { method: 'PUT', body: JSON.stringify(profile) });
    return data.user || null;
  },
};

/* ---------------- 业务数据 ---------------- */
const DB = {
  async loadAll() {
    const data = await api('/api/bootstrap');
    applyPlatformData(data);
    return data;
  },
  async add(table, row) {
    return api(`/api/data/${encodeURIComponent(table)}`, { method: 'POST', body: JSON.stringify(row) });
  },
  async update(table, id, patch) {
    return api(`/api/data/${encodeURIComponent(table)}/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },
  async remove(table, id) {
    return api(`/api/data/${encodeURIComponent(table)}/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
};

const Files = {
  async upload(file, entityType = '', entityId = '') {
    if (!file) throw new Error('请选择文件');
    if (!Number.isFinite(file.size) || file.size <= 0) throw new Error('文件内容为空，请重新选择');
    if (file.size > 8 * 1024 * 1024) throw new Error('文件大小不能超过 8MB');
    const checksumSha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())))
      .map((value) => value.toString(16).padStart(2, '0')).join('');
    const intent = await Files.createUploadIntent(file, checksumSha256, entityType, entityId);
    const response = await fetch(intent.upload.url, { method: intent.upload.method, headers: intent.upload.headers, body: file });
    if (!response.ok) throw new Error('文件直传失败（HTTP '+response.status+'）');
    return Files.completeUpload(intent.fileId, { sizeBytes: file.size, checksumSha256 });
  },
  async createUploadIntent(file, checksumSha256 = '', entityType = '', entityId = '') {
    if (!file) throw new Error('请选择文件');
    if (!Number.isFinite(file.size) || file.size <= 0) throw new Error('文件内容为空，请重新选择');
    return api('/api/files/upload-intents', {
      method: 'POST',
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        ...(checksumSha256 ? { checksumSha256 } : {}),
        entityType: entityType || '',
        entityId: entityId || '',
      }),
    });
  },
  async completeUpload(fileId, { sizeBytes, checksumSha256 = '' } = {}) {
    if (!fileId) throw new Error('上传响应缺少文件 ID');
    if (!Number.isFinite(Number(sizeBytes)) || Number(sizeBytes) < 0) throw new Error('请提供有效的文件大小');
    return api(`/api/files/${encodeURIComponent(fileId)}/complete`, {
      method: 'POST',
      body: JSON.stringify({ sizeBytes: Number(sizeBytes), ...(checksumSha256 ? { checksumSha256 } : {}) }),
    });
  },
  async list(entityType = '', entityId = '') {
    const params = new URLSearchParams({ entityType, entityId });
    return (await api(`/api/files?${params}`)).items || [];
  },
  remove(id) { return api(`/api/files/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
  downloadUrl(id) { return `/api/files/${encodeURIComponent(id)}/download`; },
};

/* ---------------- 平台主数据与知识库缓存 ---------------- */
let COURSE_CHAPTERS = [];
let PAPER_TYPES = [];
let AUTHORITY_SOURCES = [];
let DEBATE_TOPICS = [];
let PREVIEW_QUESTIONS = [];
let SUGGESTED_QUESTIONS = [];
let SOURCE_URL = {};
let KB = null;
const aiSessions = {};

function applyPlatformData(data) {
  COURSE_CHAPTERS = data.meta?.courseChapters || [];
  PAPER_TYPES = data.meta?.paperTypes || [];
  AUTHORITY_SOURCES = data.meta?.authoritySources || [];
  DEBATE_TOPICS = data.meta?.debateTopics || [];
  PREVIEW_QUESTIONS = (data.meta?.previewQuestions || []).map(group => ({
    ...group,
    items: (group.items || []).map(item => ({ ...item, selected: false })),
  }));
  SUGGESTED_QUESTIONS = data.meta?.suggestedQuestions || [];
  SOURCE_URL = Object.fromEntries(AUTHORITY_SOURCES.map((source) => [source.key, source.url]));
  KB = data.knowledge || null;
  window.KNOWLEDGE_BASE = KB;
}

async function initModel() {
  try {
    const provider = await api('/api/ai/provider');
    state.aiProvider = provider;
    return provider.provider === 'demo' ? 'demo-ai' : 'backend-ai';
  } catch (error) {
    return null;
  }
}

async function askLLMResult(systemPrompt, messages, onDelta, purpose = 'qa') {
  const data = await api('/api/ai/chat', {
    method: 'POST',
    body: JSON.stringify({ purpose, systemPrompt, messages, sessionId: aiSessions[purpose] || null, model: state.chatModel || '' }),
    timeoutMs: 150000,
  });
  aiSessions[purpose] = data.sessionId;
  if (onDelta && data.content) onDelta(data.content);
  return data;
}

async function askLLM(systemPrompt, messages, onDelta, purpose = 'qa') {
  return (await askLLMResult(systemPrompt, messages, onDelta, purpose)).content;
}

async function startChatSession(kind = 'qa') {
  const data = await api('/api/chat/sessions', { method: 'POST', body: JSON.stringify({ kind, title: kind === 'debate' ? '反驳式问答' : '新会话' }) });
  aiSessions[kind] = data.id;
  return data;
}

/* ---------------- 时政新闻与学习主题 ---------------- */
async function fetchNewsBrief() {
  const data = await api('/api/news?limit=20');
  return data.items || [];
}

async function fetchStudyTopics(topN = 8) {
  const data = await api(`/api/knowledge/topics?limit=${encodeURIComponent(topN)}`);
  return data.items || [];
}

function sourceSearchUrl(key, kw) {
  const source = AUTHORITY_SOURCES.find((item) => item.key === key) || AUTHORITY_SOURCES[0];
  if (!source) return '';
  const query = encodeURIComponent(String(kw || '').trim());
  return (source.search || source.url).replace('{kw}', query);
}

/* ---------------- 智能组卷 ---------------- */
const PAPER_CN_NO = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
function renumberPaperTypes(types) {
  return types.map((type, index) => ({ ...type, no: PAPER_CN_NO[index] || String(index + 1) }));
}
function numberedPaperTypes(counts) {
  return renumberPaperTypes(PAPER_TYPES.filter((type) => (Number(counts?.[type.key]) || 0) > 0));
}

function normalizeCourseChapter(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  const flat = (text) => text.replace(/\s/g, '');
  const exact = COURSE_CHAPTERS.find((chapter) => flat(value) === flat(chapter) || (flat(chapter).includes(flat(value)) && flat(value).length >= 4));
  if (exact) return exact;
  const rules = [
    [/高质量发展|新发展理念|新发展格局|新质生产力|创新|经济思想|经济/, '第六章 推动高质量发展'],
    [/科技|教育|人才|自立自强|教育强国|科技强国|人才强国/, '第七章 社会主义现代化建设的教育、科技、人才战略'],
    [/全过程人民民主|民主|统一战线/, '第八章 发展全过程人民民主'],
    [/法治|依法治国|法律|宪法/, '第九章 全面依法治国'],
    [/文化|意识形态|社会主义核心价值观|传统文化/, '第十章 建设社会主义文化强国'],
    [/民生|社会保障|社会治理|共治共享|人民生活/, '第十一章 以保障和改善民生为重点加强社会建设'],
    [/生态|绿色|美丽中国|环境|碳达峰|碳中和/, '第十二章 建设社会主义生态文明'],
    [/国家安全|安全观|祖国统一|国家主权/, '第十三章 维护和塑造国家安全'],
    [/国防|军队|强军|军事/, '第十四章 建设巩固国防和强大人民军队'],
    [/一国两制|香港|澳门|台湾|祖国完全统一/, '第十五章 坚持“一国两制”和推进祖国完全统一'],
    [/外交|人类命运共同体|一带一路|国际/, '第十六章 中国特色大国外交和推动构建人类命运共同体'],
    [/全面从严治党|党的建设|反腐败|自我革命|政治建设/, '第十七章 全面从严治党'],
    [/改革开放|三中全会|对外开放/, '第五章 全面深化改革开放'],
    [/党的领导|党中央|两个维护|两个确立/, '第三章 坚持党的全面领导'],
    [/共同富裕|人民为中心|人民至上|人民立场|美好生活|公平正义|效率与公平/, '第四章 坚持以人民为中心'],
    [/中国式现代化|中国梦|现代化|民族伟大复兴/, '第二章 以中国式现代化全面推进中华民族伟大复兴'],
    [/新时代|中国特色社会主义|思想旗帜/, '第一章 新时代坚持和发展中国特色社会主义'],
  ];
  for (const [pattern, title] of rules) if (pattern.test(value)) return title;
  return value;
}

async function generatePaper(course, term, counts, ratio, courseId = '') {
  const data = await api('/api/ai/paper', { method: 'POST', body: JSON.stringify({ course, term, counts, ratio, courseId }) });
  return data.data;
}

/* ---------------- 课件知识库检索增强 ---------------- */
function retrieveKB(query, topK) {
  if (!KB || !KB.passages || !query) return [];
  const value = String(query).replace(/[，。？！、；：""''（）()《》\s]/g, '');
  if (value.length < 2) return [];
  const stops = ['什么', '怎么', '为何', '如何', '哪些', '这个', '那个', '我们', '你们', '他们', '是否', '可以', '一个', '就是', '通过', '进行', '以及', '但是', '因为', '所以', '关于', '对于', '请问', '老师', '同学', '一下', '是不是', '为什么'];
  const terms = new Set();
  for (let length = 4; length >= 2; length -= 1) {
    for (let index = 0; index <= value.length - length; index += 1) {
      const term = value.slice(index, index + length);
      if (!stops.some((stop) => term.includes(stop))) terms.add(term);
    }
  }
  return KB.passages.map((passage) => {
    let score = 0;
    for (const term of terms) {
      const index = passage.text.indexOf(term);
      if (index >= 0) score += term.length * (4 - Math.min(index / 40, 3));
      if (passage.title?.includes(term)) score += term.length * 2;
      if (passage.section?.includes(term)) score += term.length * 2;
      if (passage.documentTitle?.includes(term)) score += term.length * 2;
    }
    return { passage, score };
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score).slice(0, topK || 4).map((item) => item.passage);
}

function kbLocator(passage) {
  return passage.locator || (passage.slide ? `第${passage.slide}页` : '来源片段');
}
function kbSourceLabel(passage) {
  return `${passage.code ? `${passage.code}章·` : ''}${passage.documentTitle || passage.title}·${kbLocator(passage)}`;
}
function safeKnowledgeDownloadUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw, window.location.origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== window.location.origin) return '';
    return raw;
  } catch {
    return '';
  }
}
function kbResourceDownloadUrl(passage) {
  return safeKnowledgeDownloadUrl(passage?.resourceDownloadUrl);
}
function withKB(basePrompt, query, topK) {
  const hits = retrieveKB(query, topK || 4);
  if (!hits.length) return basePrompt;
  const context = hits.map((passage, index) => `【依据${index + 1}·${passage.documentTitle || passage.title}·${kbLocator(passage)}】${passage.text}`).join('\n');
  return `${basePrompt}\n\n【课程资料参考依据】\n${context}\n请以上述课程资料依据为准组织回答，自然融入、不要逐条罗列“依据1/2”。`;
}
function kbSources(query, topK = 3) {
  return retrieveKB(query, topK).map(kbSourceLabel);
}

const SYSTEM_QA = '你是高校马克思主义学院课程教学智能体“新思助教”。回答须准确、正面、简洁，紧扣《习近平新时代中国特色社会主义思想概论》课程内容。涉及重要论述时注明出处但不得编造原文；不涉及具体政策数字时不要杜撰。若问题超出课程范围，说明情况并建议学生咨询老师。用中文回答，不输出 HTML 标签。';
const SYSTEM_DEBATE = '你是思政课“反驳式问答”思辨助教。针对学生的观点，用苏格拉底式追问引导其完善论证，每次回应2-4句话：先肯定合理之处，再提出一个基于理论或事实的反驳角度，最后抛出一个追问。立场须符合主流价值观，语言平和、有启发性。用中文回答，不输出HTML标签。';

/* ---------------- 文本转义 ---------------- */
function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
