/* ================= 每日要闻 · 教师/学生共用垂直模块 ================= */
const DAILY_NEWS_TABS = Object.freeze([
  { id: 'all', name: '全部' },
  { id: 'politics', name: '时政' },
  { id: 'youth', name: '青年学习' },
  { id: 'campus', name: '大学生活' },
]);
const dailyNewsState = {
  status: 'idle', items: [], category: 'all', keyword: '', error: '', loadedAt: '',
  role: '', readIds: new Set(), materialUrls: new Set(), pending: new Set(),
};
let dailyNewsRequest = 0;

function dailyNewsWorkspaceRole() {
  const accountType = state.user?.accountType || state.role;
  return accountType === 'teacher' || accountType === 'student' ? accountType : '';
}

function dailyNewsCategoryName(category) {
  return DAILY_NEWS_TABS.find((tab) => tab.id === category)?.name || '每日要闻';
}

function dailyNewsDateKey(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function dailyNewsGroupLabel(key) {
  if (!key) return '发布时间待核验';
  const date = new Date(`${key}T00:00:00Z`);
  const weekday = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', weekday: 'long' }).format(date);
  return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日 ${weekday}`;
}

function dailyNewsTime(value, precision = 'minute') {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '时间待核验';
  if (precision === 'date') {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(date).replaceAll('/', '-');
  }
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date);
}

function dailyNewsSafeUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.toString() : '';
  } catch { return ''; }
}

function dailyNewsUrlKey(value) {
  const safe = dailyNewsSafeUrl(value);
  if (!safe) return '';
  const url = new URL(safe);
  url.hash = '';
  return url.toString().replace(/\/$/, '').toLowerCase();
}

function dailyNewsSanitizeItems(items) {
  const seen = new Set();
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (!item || !String(item.title || '').trim() || !DAILY_NEWS_TABS.some((tab) => tab.id === item.category)) return false;
    if (Number.isNaN(Date.parse(item.publishedAt || item.published_at || ''))) return false;
    const titleKey = String(item.title).replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
    const key = dailyNewsUrlKey(item.url) || `title:${titleKey}`;
    const titleId = `title:${titleKey}`;
    if (seen.has(key) || seen.has(titleId)) return false;
    seen.add(key); seen.add(titleId);
    return true;
  }).map((item) => ({
    ...item,
    title: String(item.title).trim(),
    summary: String(item.summary || item.point || '').trim(),
    sourceName: String(item.sourceName || item.source || '官方网站').trim(),
    chapter: String(item.chapter || '').trim(),
  })).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
    || String(b.id || '').localeCompare(String(a.id || '')));
}

function dailyNewsVisibleItems() {
  const keyword = dailyNewsState.keyword.trim().toLocaleLowerCase('zh-CN');
  return dailyNewsState.items.filter((item) => {
    if (dailyNewsState.category !== 'all' && item.category !== dailyNewsState.category) return false;
    if (!keyword) return true;
    return [item.title, item.summary, item.sourceName, item.chapter, dailyNewsCategoryName(item.category)]
      .some((value) => String(value || '').toLocaleLowerCase('zh-CN').includes(keyword));
  });
}

function dailyNewsGroupedItems(items) {
  const groups = new Map();
  for (const item of items) {
    const key = dailyNewsDateKey(item.publishedAt);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.entries()];
}

function dailyNewsSyncSavedState() {
  dailyNewsState.readIds = new Set((state.data?.news_reads || []).map((row) => String(row.newsId || row.url || '')));
  dailyNewsState.materialUrls = new Set((state.data?.materials || []).map((row) => dailyNewsUrlKey(row.url)).filter(Boolean));
}

function dailyNewsPageStyles() {
  return `<style>
.daily-news-hero{position:relative;overflow:hidden;padding:28px 32px;border-radius:16px;background:#83332c;border:1px solid #7f312b;color:#fff8f2;box-shadow:var(--shadow)}
.daily-news-kicker{font-size:12px;letter-spacing:.08em;color:#f0d2c0;margin-bottom:8px;font-weight:500}.daily-news-hero h2{font-family:var(--serif);font-size:32px;margin:0 0 8px;letter-spacing:0;font-weight:600;line-height:1.25}.daily-news-hero p{margin:0;color:#f0dbd0;line-height:1.7;font-size:14px}.daily-news-updated{margin-top:14px;font-size:12px;color:#e8cfc0}
.daily-news-toolbar{position:sticky;top:0;z-index:15;margin-top:20px;padding:16px 20px;border:1px solid var(--line);border-radius:16px;background:rgba(255,255,255,.96);backdrop-filter:blur(8px);box-shadow:var(--shadow-xs)}.daily-news-tabs{display:flex;gap:8px;flex-wrap:wrap}.daily-news-tab{border:1px solid var(--line);border-radius:8px;padding:7px 14px;background:var(--paper);color:var(--ink-2);cursor:pointer;font:inherit;font-size:13px;font-weight:500;transition:background-color .16s var(--ease),border-color .16s var(--ease),color .16s var(--ease)}.daily-news-tab:hover{border-color:var(--line-strong);color:var(--ink)}.daily-news-tab[aria-pressed="true"]{background:var(--red);border-color:var(--red);color:#fff;font-weight:600}.daily-news-tab:focus-visible,.daily-news-card a:focus-visible,.daily-news-card button:focus-visible,.daily-news-search:focus-visible{outline:2px solid #b5544c;outline-offset:2px}
.daily-news-search-row{display:flex;align-items:end;gap:12px;flex-wrap:wrap;margin-top:14px}.daily-news-search-field{flex:1 1 16rem;min-inline-size:0}.daily-news-search-field label{display:block;font-size:12px;color:var(--ink-3);margin-bottom:6px;font-weight:500}.daily-news-search{inline-size:100%;min-block-size:38px;box-sizing:border-box;border:1px solid var(--line);border-radius:8px;padding:8px 12px;background:#fff;color:var(--ink);font:inherit;font-size:13.5px}.daily-news-count{font-size:13px;color:var(--ink-3);padding-bottom:8px;font-variant-numeric:tabular-nums}.daily-news-results{margin-top:20px}.daily-news-day{margin:24px 0 12px;font-size:24px;font-weight:650;color:var(--ink);display:flex;align-items:center;gap:12px}.daily-news-day:after{content:'';flex:1;block-size:1px;background:var(--line)}.daily-news-list{display:grid;gap:12px}.daily-news-card{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px;padding:20px 24px;border:1px solid var(--line);border-radius:16px;background:#fff;box-shadow:var(--shadow-xs);transition:border-color .16s var(--ease),box-shadow .16s var(--ease)}.daily-news-card:hover{border-color:var(--line-strong);box-shadow:var(--shadow)}.daily-news-meta{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--ink-3)}.daily-news-tag{padding:3px 9px;border-radius:6px;background:var(--red-soft);color:var(--red-deep);font-weight:500}.daily-news-tag.youth{background:#eaf1f8;color:#2f6fb5}.daily-news-tag.campus{background:#e8f3ed;color:#2f7d5b}.daily-news-card h3{margin:10px 0 6px;font-size:18px;font-weight:650;line-height:1.5;color:var(--ink)}.daily-news-summary{margin:0;color:var(--ink-2);line-height:1.7;font-size:13.5px}.daily-news-chapter{margin-top:10px;font-size:12px;color:var(--gold)}.daily-news-actions{display:flex;flex-direction:column;justify-content:space-between;align-items:end;gap:12px;min-inline-size:120px}.daily-news-card a{color:var(--red);text-decoration:none;font-size:13px;font-weight:500;white-space:nowrap}.daily-news-card a:hover{text-decoration:underline}.daily-news-card button{border:1px solid var(--red-line);border-radius:8px;background:var(--red-soft);color:var(--red-deep);padding:7px 12px;cursor:pointer;font:inherit;font-size:12px;font-weight:500;white-space:nowrap}.daily-news-card button:disabled{opacity:.56;cursor:wait}.daily-news-card button.saved{background:#e8f3ed;border-color:#c8dfd1;color:#2f7d5b}.daily-news-action-links{display:flex;flex-direction:column;align-items:end;gap:8px}.daily-news-card button.daily-news-local{background:var(--red);border-color:var(--red);color:#fff}.daily-news-card button.daily-news-local:hover{background:var(--red-deep);border-color:var(--red-deep)}.daily-news-local-meta{color:var(--ink-3);font-size:13px;margin-bottom:12px}.daily-news-local-content{color:var(--ink-2);font-size:14px;line-height:1.85}.daily-news-local-content p{margin:0 0 12px}.daily-news-state{padding:40px 24px;text-align:center;border:1px dashed var(--line-strong);border-radius:16px;color:var(--ink-3);background:#fff}.daily-news-state strong{display:block;color:var(--ink);font-size:15px;margin-bottom:8px}.daily-news-state p{margin:0;line-height:1.7;font-size:13px}.daily-news-state .btn{margin-top:16px}.daily-news-state.error{border-style:solid;border-color:var(--red-line);background:var(--red-soft)}.daily-news-state.denied{border-style:solid;border-color:var(--gold-line);background:var(--gold-soft)}
@container page (inline-size < 43rem){.daily-news-hero{padding:20px}.daily-news-card{grid-template-columns:minmax(0,1fr);gap:14px;padding:16px}.daily-news-actions{flex-direction:row;align-items:center;min-inline-size:0}.daily-news-action-links{flex-direction:row;align-items:center}.daily-news-search-row{align-items:stretch}.daily-news-count{padding:0}}
</style>`;
}

function dailyNewsArticleCard(item) {
  const id = String(item.id || '');
  const pending = dailyNewsState.pending.has(id);
  const safeUrl = dailyNewsSafeUrl(item.url);
  const isSaved = dailyNewsState.role === 'student'
    ? dailyNewsState.readIds.has(id) : dailyNewsState.materialUrls.has(dailyNewsUrlKey(item.url));
  const saveLabel = dailyNewsState.role === 'student' ? '记录阅读' : '收藏到备课素材';
  const savedLabel = dailyNewsState.role === 'student' ? '已记录阅读' : '已收藏';
  const saveAction = dailyNewsState.role === 'student' ? 'dailyNewsRecordRead' : 'dailyNewsSaveMaterial';
  const button = `<button type="button" class="${isSaved ? 'saved' : ''}" onclick="${saveAction}('${esc(id)}')" ${isSaved || pending ? 'disabled' : ''}>${isSaved ? savedLabel : pending ? '保存中…' : saveLabel}</button>`;
  const localButton = item.hasContent
    ? `<button type="button" class="daily-news-local" onclick="dailyNewsOpenArticle('${esc(id)}')">查看全文</button>`
    : '';
  const sourceLink = safeUrl
    ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">原文 ↗</a>`
    : '<span class="small muted">原文链接不可用</span>';
  return `<article class="daily-news-card">
    <div><div class="daily-news-meta"><span class="daily-news-tag ${esc(item.category)}">${esc(dailyNewsCategoryName(item.category))}</span><time datetime="${esc(item.publishedAt)}"${item.publishedPrecision === 'date' ? ' title="来源仅提供发布日期"' : ''}>${esc(dailyNewsTime(item.publishedAt, item.publishedPrecision))}</time><span>${esc(item.sourceName)}</span></div>
      <h3>${esc(item.title)}</h3><p class="daily-news-summary">${esc(item.summary || '本地正文尚未抓取，请稍后刷新。')}</p>
      ${item.chapter ? `<div class="daily-news-chapter">关联章节：${esc(item.chapter)}</div>` : ''}</div>
    <div class="daily-news-actions"><div class="daily-news-action-links">${localButton}${sourceLink}</div>${button}</div>
  </article>`;
}

async function dailyNewsOpenArticle(id) {
  const item = dailyNewsState.items.find((entry) => String(entry.id) === String(id));
  if (!item) return toast('要闻不存在，请刷新后重试');
  if (!item.hasContent) return toast('本地正文尚未抓取，请稍后刷新或查看原文');
  openDrawer('要闻正文', '<div class="empty" role="status" style="padding:28px">正在读取本地正文…</div>', '<button class="btn btn-ghost" onclick="closeDrawer()">关闭</button>');
  try {
    const article = await api(`/api/news/${encodeURIComponent(id)}`);
    const content = String(article.content || '').trim();
    if (!content) {
      openDrawer(article.title || item.title, '<div class="empty" role="status" style="padding:28px">本文暂无可用的本地正文。</div>', `<button class="btn btn-ghost" onclick="closeDrawer()">关闭</button>`);
      return;
    }
    const paragraphs = content.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    openDrawer(article.title || item.title, `
      <div class="daily-news-local-meta">${esc(article.sourceName || item.sourceName)} · ${esc(dailyNewsTime(article.publishedAt, article.publishedPrecision))}</div>
      <div class="daily-news-local-content">${paragraphs.map((line) => `<p>${esc(line)}</p>`).join('')}</div>
      ${dailyNewsSafeUrl(article.url) ? `<a class="btn btn-ghost btn-sm mt16" href="${esc(dailyNewsSafeUrl(article.url))}" target="_blank" rel="noopener noreferrer">查看原文出处 ↗</a>` : ''}`,
    `<button class="btn btn-ghost" onclick="closeDrawer()">关闭</button>`);
  } catch (error) {
    openDrawer(item.title, `<div class="auth-error" role="alert">${esc(error.message || '本地正文读取失败')}</div>`, '<button class="btn btn-ghost" onclick="closeDrawer()">关闭</button>');
  }
}

function dailyNewsRenderResults() {
  const root = $('#dailyNewsResults');
  if (!root) return;
  const items = dailyNewsVisibleItems();
  const count = $('#dailyNewsCount');
  if (count) count.textContent = `共 ${items.length} 条`;
  DAILY_NEWS_TABS.forEach((tab) => {
    const button = document.querySelector(`[data-daily-category="${tab.id}"]`);
    button?.setAttribute('aria-pressed', String(dailyNewsState.category === tab.id));
  });
  if (dailyNewsState.status === 'loading') {
    root.innerHTML = '<div class="daily-news-state" role="status" aria-live="polite"><strong>正在加载每日要闻</strong><p>正在从权威官方网站读取最新内容，请稍候。</p></div>';
    return;
  }
  if (dailyNewsState.status === 'denied') {
    root.innerHTML = '<div class="daily-news-state denied" role="alert"><strong>无权限查看每日要闻</strong><p>当前账号无权访问该模块，请联系管理员确认账号权限。</p></div>';
    return;
  }
  if (dailyNewsState.status === 'error') {
    root.innerHTML = `<div class="daily-news-state error" role="alert"><strong>每日要闻加载失败</strong><p>${esc(dailyNewsState.error || '无法连接新闻服务，请稍后重试。')}</p><button type="button" class="btn btn-primary" onclick="dailyNewsLoad(true)">重新加载</button></div>`;
    return;
  }
  if (!items.length) {
    const filtered = dailyNewsState.category !== 'all' || dailyNewsState.keyword.trim();
    root.innerHTML = `<div class="daily-news-state" role="status"><strong>${filtered ? '没有匹配的要闻' : '暂无每日要闻'}</strong><p>${filtered ? '请尝试其他分类或缩短关键词。' : '当前暂无 72 小时内的采集内容，请稍后刷新。'}</p>${filtered ? '<button type="button" class="btn btn-ghost" onclick="dailyNewsClearFilters()">清除筛选</button>' : ''}</div>`;
    return;
  }
  root.innerHTML = dailyNewsGroupedItems(items).map(([key, group]) => `<section aria-label="${esc(dailyNewsGroupLabel(key))}"><h2 class="daily-news-day">${esc(dailyNewsGroupLabel(key))}</h2><div class="daily-news-list">${group.map(dailyNewsArticleCard).join('')}</div></section>`).join('');
}

function dailyNewsPage() {
  const role = dailyNewsWorkspaceRole();
  if (!role) return `${head('每日要闻')}<div class="daily-news-state denied" role="alert"><strong>无权限查看每日要闻</strong><p>仅教师和学生账号可访问，当前账号未开通此模块权限。</p></div>`;
  const action = role === 'student' ? '阅读后可将要闻写入个人学习记录' : '收藏后可直接进入我的备课素材库';
  return `${dailyNewsPageStyles()}${head('每日要闻', '权威来源 · 近 72 小时 · 按发布时间倒序', '<button type="button" class="btn btn-ghost" onclick="dailyNewsLoad(true)">刷新要闻</button>')}
    <section class="daily-news-hero" aria-label="每日要闻介绍"><div class="daily-news-kicker">DAILY BRIEFING · 课程时事素材</div><h2>把权威资讯，带进每一堂课</h2><p>汇集时政、青年学习与大学生活资讯。内容仅来自官方机构网站，按实际发布时间排列；${action}。</p><div class="daily-news-updated">采集窗口：近 72 小时 · 时区：北京时间（UTC+8）${dailyNewsState.loadedAt ? ` · 更新于 ${esc(dailyNewsTime(dailyNewsState.loadedAt))}` : ''}</div></section>
    <section class="daily-news-toolbar" aria-label="要闻筛选"><div class="daily-news-tabs" role="group" aria-label="新闻分类">${DAILY_NEWS_TABS.map((tab) => `<button type="button" class="daily-news-tab" data-daily-category="${tab.id}" aria-pressed="${dailyNewsState.category === tab.id}" onclick="dailyNewsSetCategory('${tab.id}')">${tab.name}</button>`).join('')}</div>
      <div class="daily-news-search-row"><div class="daily-news-search-field"><label for="dailyNewsKeyword">关键词搜索</label><input id="dailyNewsKeyword" class="daily-news-search" type="search" value="${esc(dailyNewsState.keyword)}" placeholder="搜索标题、摘要、来源或章节" autocomplete="off"></div><span id="dailyNewsCount" class="daily-news-count" aria-live="polite">共 0 条</span></div></section>
    <div id="dailyNewsResults" class="daily-news-results" aria-live="polite"></div>`;
}

async function dailyNewsLoad(force = false) {
  const role = dailyNewsWorkspaceRole();
  dailyNewsState.role = role;
  if (!role) { dailyNewsState.status = 'denied'; dailyNewsRenderResults(); return; }
  if (!force && dailyNewsState.status === 'ready') { dailyNewsSyncSavedState(); dailyNewsRenderResults(); return; }
  const request = ++dailyNewsRequest;
  dailyNewsState.status = 'loading'; dailyNewsState.error = '';
  dailyNewsRenderResults();
  try {
    const payload = await api('/api/news?limit=300');
    if (request !== dailyNewsRequest) return;
    dailyNewsState.items = dailyNewsSanitizeItems(payload.items);
    dailyNewsState.status = 'ready';
    dailyNewsState.loadedAt = new Date().toISOString();
  } catch (error) {
    if (request !== dailyNewsRequest) return;
    dailyNewsState.items = [];
    dailyNewsState.status = error.status === 401 || error.status === 403 ? 'denied' : 'error';
    dailyNewsState.error = error.status === 401 ? '登录状态已失效，请重新登录。' : (error.message || '无法连接新闻服务，请稍后重试。');
  }
  dailyNewsSyncSavedState(); dailyNewsRenderResults();
}

function dailyNewsSetCategory(category) {
  if (!DAILY_NEWS_TABS.some((tab) => tab.id === category)) return;
  dailyNewsState.category = category; dailyNewsRenderResults();
}

function dailyNewsSearch(value) {
  dailyNewsState.keyword = String(value || ''); dailyNewsRenderResults();
}

function dailyNewsClearFilters() {
  dailyNewsState.category = 'all'; dailyNewsState.keyword = '';
  const input = $('#dailyNewsKeyword'); if (input) input.value = '';
  dailyNewsRenderResults();
}

function dailyNewsItemById(id) {
  return dailyNewsState.items.find((item) => String(item.id) === String(id));
}

async function dailyNewsSaveMaterial(id) {
  if (dailyNewsWorkspaceRole() !== 'teacher') { toast('无权限：仅教师可收藏备课素材'); return; }
  const item = dailyNewsItemById(id);
  if (!item || dailyNewsState.pending.has(String(id))) return;
  const urlKey = dailyNewsUrlKey(item.url);
  if (dailyNewsState.materialUrls.has(urlKey)) { toast('该要闻已在备课素材库中'); return; }
  dailyNewsState.pending.add(String(id)); dailyNewsRenderResults();
  try {
    const row = await addMaterialRow({
      title: item.title, chapter: item.chapter || '未分类', url: item.url, source: item.sourceName,
      adopted: false, course_id: (state.data?.courses || [])[0]?.id || undefined,
      angle: `${dailyNewsCategoryName(item.category)}｜发布时间：${item.publishedAt}`,
      content: item.summary || '官方网站未提供公开摘要，请打开原文查看。',
    });
    (state.data.materials || (state.data.materials = [])).unshift(row);
    dailyNewsState.materialUrls.add(urlKey);
    toast('已收藏到备课素材');
  } catch (error) {
    toast(error.status === 403 ? '无权限：当前账号不能写入备课素材' : `收藏失败：${error.message || '请重试'}`);
  } finally {
    dailyNewsState.pending.delete(String(id)); dailyNewsRenderResults();
  }
}

async function dailyNewsRecordRead(id) {
  if (dailyNewsWorkspaceRole() !== 'student') { toast('无权限：仅学生可记录个人阅读'); return; }
  const item = dailyNewsItemById(id);
  if (!item || dailyNewsState.pending.has(String(id))) return;
  if (dailyNewsState.readIds.has(String(id))) { toast('该要闻已写入阅读记录'); return; }
  dailyNewsState.pending.add(String(id)); dailyNewsRenderResults();
  try {
    const courseId = state.courseId || (state.data?.courses || [])[0]?.id;
    if (!courseId) throw new Error('尚未加入课程，暂时无法写入学习记录');
    const record = await api(`/api/news/${encodeURIComponent(item.id)}/read`, {
      method: 'POST', body: JSON.stringify({ courseId }),
    });
    dailyNewsState.readIds.add(String(item.id));
    (state.data.news_reads || (state.data.news_reads = [])).unshift(record);
    toast('阅读记录已保存');
  } catch (error) {
    toast(error.status === 403 ? '无权限：当前账号不能写入学习记录' : `记录失败：${error.message || '请重试'}`);
  } finally {
    dailyNewsState.pending.delete(String(id)); dailyNewsRenderResults();
  }
}

PAGES_T['t-daily'] = dailyNewsPage;
PAGES_S['s-daily'] = dailyNewsPage;
AFTER['t-daily'] = () => dailyNewsLoad();
AFTER['s-daily'] = () => dailyNewsLoad();

document.addEventListener('input', (event) => {
  if (event.target?.id === 'dailyNewsKeyword') dailyNewsSearch(event.target.value);
});
