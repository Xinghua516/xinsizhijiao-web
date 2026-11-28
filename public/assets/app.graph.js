const knowledgeGraphInstances = new Map();
let knowledgeGraphSequence = 0;

const KG_FOLDER_COLORS = ['#b02a24', '#257de0', '#e07a22', '#6a4ce2', '#089974', '#c48600', '#4f7f8c', '#8f5b3c'];
const KG_MIN_SCALE = 0.25;
const KG_MAX_SCALE = 4;

function kgHash(value) {
  let hash = 0;
  for (const char of String(value)) hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0;
  return Math.abs(hash);
}

function kgChineseNumber(value) {
  const digits = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (/^\d+$/.test(value)) return Number(value);
  if (value === '十') return 10;
  if (value.includes('十')) {
    const [tens, ones] = value.split('十');
    return (digits[tens] || 1) * 10 + (digits[ones] || 0);
  }
  return Number(value.split('').reduce((sum, char) => sum * 10 + (digits[char] || 0), 0)) || 0;
}

function kgNoteMatchesChapter(note, chapterIndex) {
  if (chapterIndex === undefined || chapterIndex === null || chapterIndex < 0) return true;
  const folder = String(note.folder || '');
  const match = folder.match(/第([一二三四五六七八九十百零\d]+)章/);
  if (match && kgChineseNumber(match[1]) === Number(chapterIndex) + 1) return true;
  const chapter = (typeof KB !== 'undefined' && KB?.chapters?.[chapterIndex]) || null;
  if (!chapter) return false;
  const title = String(chapter.title || '').replace(/^第[^章]*章\s*/, '');
  return title.length >= 4 && (String(note.content_md || '').includes(title) || String(note.title || '').includes(title));
}

function kgFolderColor(folder, folders) {
  const index = Math.max(0, folders.indexOf(folder));
  return KG_FOLDER_COLORS[index % KG_FOLDER_COLORS.length];
}

function kgTextPreview(value, limit = 1200) {
  const text = String(value || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

async function refreshKnowledgeGraphData(options = {}) {
  const courseId = typeof knowledgeCourseId === 'function' ? knowledgeCourseId() : '';
  const data = await api(`/api/knowledge/graph?courseId=${encodeURIComponent(courseId)}`);
  state.knowledge = { ...(state.knowledge || {}), ...data, courseId };
  for (const instance of knowledgeGraphInstances.values()) instance.setData(data);
  updateKnowledgeGraphStats(data);
  return data;
}

function syncKnowledgeGraphInstances() {
  if (!state.knowledge) return;
  for (const instance of knowledgeGraphInstances.values()) instance.setData(state.knowledge);
}

function applyKnowledgeGraphFilters(filters = {}) {
  for (const instance of knowledgeGraphInstances.values()) {
    instance.exitAiMode({ apply: false });
    if (Object.hasOwn(filters, 'folder')) { instance.folderSelect.value = filters.folder || '__all__'; instance.folderSelect.tomselect?.setValue(instance.folderSelect.value, true); }
    if (Object.hasOwn(filters, 'tag')) { instance.tagSelect.value = filters.tag || '__all__'; instance.tagSelect.tomselect?.setValue(instance.tagSelect.value, true); }
    if (Object.hasOwn(filters, 'query')) instance.search.value = filters.query || '';
    instance.applyFilters();
  }
}

function cleanupKnowledgeGraphInstances() {
  for (const [key, instance] of knowledgeGraphInstances) {
    if (!instance.container?.isConnected) {
      instance.destroy();
      knowledgeGraphInstances.delete(key);
    }
  }
}

function updateKnowledgeGraphStats(data = state.knowledge || { notes: [], links: [] }) {
  const notes = data.notes || [];
  const links = data.links || [];
  $$('[data-kg-note-count]').forEach(el => { el.textContent = notes.length; });
  $$('[data-kg-link-count]').forEach(el => { el.textContent = links.length; });
}

class KnowledgeNetwork {
  constructor(container, options = {}) {
    this.container = typeof container === 'string' ? document.getElementById(container) : container;
    this.options = options;
    this.id = this.container.id || `knowledge-network-${++knowledgeGraphSequence}`;
    this.container.id = this.id;
    this.nodes = [];
    this.links = [];
    this.folders = [];
    this.tags = [];
    this.positions = new Map();
    this.selectedId = '';
    this.hoverId = '';
    this.dragNode = null;
    this.pointer = null;
    this.alpha = 1;
    this.scale = 1;
    this.panX = 0;
    this.panY = 0;
    this.width = 0;
    this.height = 0;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.hasPosition = false;
    this.userNavigated = false;
    this.destroyed = false;
    this.focusIds = null;
    this.aiMode = false;
    this.aiRunning = false;
    this.renderShell();
    this.bindControls();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.stage);
    this.refreshTimer = setInterval(() => {
      if (!document.hidden && this.isVisible()) this.refresh(true);
    }, 20000);
    this.setData(state.knowledge || { notes: [], links: [], folders: [], tags: [] });
    this.resize();
    this.fitView();
    this.frame = requestAnimationFrame(time => this.tick(time));
    if (!(state.knowledge?.notes || []).length) this.refresh(true);
  }

  renderShell() {
    this.container.innerHTML = `<div class="kg-network-shell">
      <div class="kg-network-toolbar">
        <div class="kg-network-search-box">
          <input class="kg-network-search" type="search" placeholder="搜索标题、正文或标签" aria-label="搜索知识网络">
          <button class="kg-network-ai-submit" type="button" title="执行 AI 检索" aria-label="执行 AI 检索" hidden>${ico('search')}</button>
        </div>
        <button class="btn btn-ghost btn-sm kg-network-ai-toggle" type="button" aria-pressed="false" title="启用 AI 检索" aria-label="启用 AI 检索">${ico('spark')}<span>AI检索</span></button>
        <select class="kg-network-folder" data-tom-skip="true" aria-label="按文件夹筛选"><option value="__all__">全部文件夹</option></select>
        <select class="kg-network-tag" data-tom-skip="true" aria-label="按标签筛选"><option value="__all__">全部标签</option></select>
        <button class="btn btn-ghost btn-sm kg-network-refresh" type="button" title="刷新" aria-label="刷新">${ico('refresh')}刷新</button>
        <button class="btn btn-ghost btn-sm kg-network-fit" type="button" title="适应视图" aria-label="适应视图">${ico('target')}适应视图</button>
        <output class="kg-network-zoom" aria-label="当前缩放比例">100%</output>
      </div>
      <div class="kg-network-stage">
        <canvas class="kg-network-canvas" aria-label="实时知识网络，可拖拽节点、平移和缩放"></canvas>
        <div class="kg-network-empty">暂无知识笔记，保存笔记后会实时进入网络。</div>
        <div class="kg-network-ai-status" hidden role="status" aria-live="polite"></div>
        <div class="kg-network-stats"><span data-kg-note-count>0</span> 个节点 · <span data-kg-link-count>0</span> 条关系</div>
        <div class="kg-network-hint">拖拽节点 · 拖拽空白平移 · 滚轮缩放 · 点击查看笔记</div>
        <div class="kg-network-detail" hidden></div>
      </div>
    </div>`;
    this.canvas = this.container.querySelector('canvas');
    this.context = this.canvas.getContext('2d');
    this.stage = this.container.querySelector('.kg-network-stage');
    this.search = this.container.querySelector('.kg-network-search');
    this.aiButton = this.container.querySelector('.kg-network-ai-toggle');
    this.aiSubmitButton = this.container.querySelector('.kg-network-ai-submit');
    this.aiStatus = this.container.querySelector('.kg-network-ai-status');
    this.folderSelect = this.container.querySelector('.kg-network-folder');
    this.tagSelect = this.container.querySelector('.kg-network-tag');
    this.empty = this.container.querySelector('.kg-network-empty');
    this.detail = this.container.querySelector('.kg-network-detail');
    this.zoom = this.container.querySelector('.kg-network-zoom');
  }

  bindControls() {
    this.search.addEventListener('input', () => {
      if (this.aiMode) {
        this.setAiStatus('输入问题后按 Enter，让 AI 在当前课程知识点中定位。', 'idle');
        return;
      }
      this.applyFilters();
    });
    this.search.addEventListener('keydown', event => {
      if (event.key === 'Enter' && this.aiMode) {
        event.preventDefault();
        this.runAiSearch();
      }
    });
    this.aiButton.addEventListener('click', () => this.toggleAiMode());
    this.aiSubmitButton.addEventListener('click', () => {
      if (!this.search.value.trim()) {
        this.setAiStatus('请先输入要检索的问题。', 'empty');
        this.search.focus();
        return;
      }
      this.runAiSearch();
    });
    this.folderSelect.addEventListener('change', () => {
      this.exitAiMode({ apply: false });
      this.applyFilters();
    });
    this.tagSelect.addEventListener('change', () => {
      this.exitAiMode({ apply: false });
      this.applyFilters();
    });
    this.container.querySelector('.kg-network-refresh').addEventListener('click', () => this.refresh(false));
    this.container.querySelector('.kg-network-fit').addEventListener('click', () => this.fitView());
    this.canvas.addEventListener('pointerdown', event => this.onPointerDown(event));
    this.canvas.addEventListener('pointermove', event => this.onPointerMove(event));
    this.canvas.addEventListener('pointerup', event => this.onPointerUp(event));
    this.canvas.addEventListener('pointercancel', event => this.onPointerUp(event));
    this.canvas.addEventListener('pointerleave', () => { if (!this.dragNode) this.hoverId = ''; });
    this.canvas.addEventListener('wheel', event => this.onWheel(event), { passive: false });
    this.canvas.addEventListener('dblclick', () => this.fitView());
  }

  isVisible() {
    return Boolean(this.container.offsetWidth || this.container.offsetHeight || this.container.getClientRects().length);
  }

  setData(data) {
    const previous = new Map(this.nodes.map(node => [node.id, node]));
    const notes = Array.isArray(data.notes) ? data.notes : [];
    this.folders = typeof sortKnowledgeFolders === 'function'
      ? sortKnowledgeFolders([...new Set(notes.map(note => note.folder || '未分类'))])
      : [...new Set(notes.map(note => note.folder || '未分类'))];
    this.tags = [...new Set(notes.flatMap(note => Array.isArray(note.tags) ? note.tags : []))];
    this.populateSelect(this.folderSelect, this.folders, '全部文件夹');
    this.populateSelect(this.tagSelect, this.tags, '全部标签');
    const degrees = new Map();
    for (const link of data.links || []) {
      degrees.set(link.source_id, (degrees.get(link.source_id) || 0) + 1);
      degrees.set(link.target_id, (degrees.get(link.target_id) || 0) + 1);
    }
    this.nodes = notes.map((note, index) => {
      const old = previous.get(note.id) || this.positions.get(note.id);
      const angle = (kgHash(note.id) % 360) * Math.PI / 180;
      const radius = 90 + (kgHash(note.title) % 140);
      return {
        ...note,
        degree: degrees.get(note.id) || 0,
        color: kgFolderColor(note.folder || '未分类', this.folders),
        x: old?.x ?? Math.cos(angle) * radius,
        y: old?.y ?? Math.sin(angle) * radius,
        vx: old?.vx ?? 0,
        vy: old?.vy ?? 0,
        index,
      };
    });
    this.positions = new Map(this.nodes.map(node => [node.id, node]));
    const ids = new Set(this.nodes.map(node => node.id));
    this.links = (data.links || []).filter(link => ids.has(link.source_id) && ids.has(link.target_id));
    this.alpha = 1;
    this.applyFilters();
    updateKnowledgeGraphStats({ notes, links: this.links });
    if (this.width && !this.userNavigated) this.fitView();
  }

  populateSelect(select, values, allLabel) {
    const current = select.value;
    select.innerHTML = `<option value="__all__">${esc(allLabel)}</option>${values.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join('')}`;
    select.value = current && current !== '__all__' && values.includes(current) ? current : '__all__';
    if (typeof enhanceSelects === 'function') enhanceSelects(select);
    if (select.tomselect) {
      select.tomselect.removeOption('');
      select.tomselect.setValue(select.value || '__all__', true);
    }
  }

  applyFilters() {
    const query = this.aiMode ? '' : this.search.value.trim().toLowerCase();
    const rawFolder = this.folderSelect.value;
    const rawTag = this.tagSelect.value;
    const folder = rawFolder === '__all__' ? '' : rawFolder;
    const tag = rawTag === '__all__' ? '' : rawTag;
    const chapter = this.options.chapterIndex;
    const filtering = Boolean(query || folder || tag || (chapter !== undefined && chapter >= 0) || this.focusIds);
    this.visibleNodes = this.nodes.filter(note => {
      if (this.focusIds && !this.focusIds.has(note.id)) return false;
      if (folder && note.folder !== folder) return false;
      if (tag && !(note.tags || []).includes(tag)) return false;
      if (!kgNoteMatchesChapter(note, chapter)) return false;
      if (!query) return true;
      return `${note.title} ${note.content_md || ''} ${(note.tags || []).join(' ')}`.toLowerCase().includes(query);
    });
    this.visibleIds = new Set(this.visibleNodes.map(note => note.id));
    this.visibleLinks = this.links.filter(link => this.visibleIds.has(link.source_id) && this.visibleIds.has(link.target_id));
    this.empty.hidden = this.visibleNodes.length > 0;
    this.empty.textContent = this.focusIds
      ? 'AI 未定位到匹配知识点，请调整问题后重试。'
      : filtering ? '没有匹配的知识点，请调整关键词或筛选条件。' : '暂无知识笔记，保存笔记后会实时进入网络。';
    this.canvas.style.opacity = this.visibleNodes.length ? '1' : '.25';
    const noteCount = this.container.querySelector('[data-kg-note-count]');
    const linkCount = this.container.querySelector('[data-kg-link-count]');
    if (noteCount) noteCount.textContent = this.visibleNodes.length;
    if (linkCount) linkCount.textContent = this.visibleLinks.length;
    if (this.selectedId && !this.visibleIds.has(this.selectedId)) this.clearSelection();
    if (this.focusIds) {
      for (const node of this.visibleNodes) { node.vx = 0; node.vy = 0; }
    }
    if (this.width && filtering) this.fitView(this.focusIds ? 1.4 : KG_MAX_SCALE);
    this.alpha = this.focusIds ? 0 : 1;
  }

  setFocus(ids) {
    this.focusIds = ids && ids.length ? new Set(ids.map(String)) : null;
    const nodes = this.focusIds ? this.nodes.filter(node => this.focusIds.has(node.id)) : [];
    if (nodes.length) {
      const radius = nodes.length === 1 ? 0 : Math.min(170, 110 + nodes.length * 8);
      nodes.forEach((node, index) => {
        const angle = -Math.PI / 2 + (index * Math.PI * 2) / nodes.length;
        node.x = Math.cos(angle) * radius;
        node.y = Math.sin(angle) * radius;
        node.vx = 0;
        node.vy = 0;
      });
    }
    this.applyFilters();
  }

  setAiStatus(message, kind = 'idle') {
    if (!this.aiStatus) return;
    this.aiStatus.hidden = false;
    this.aiStatus.className = `kg-network-ai-status is-${kind}`;
    this.aiStatus.textContent = message;
  }

  hideAiStatus() {
    if (!this.aiStatus) return;
    this.aiStatus.hidden = true;
    this.aiStatus.textContent = '';
    this.aiStatus.className = 'kg-network-ai-status';
  }

  applyAiModeUi() {
    if (!this.aiButton) return;
    this.aiButton.classList.toggle('is-active', this.aiMode);
    this.aiButton.setAttribute('aria-pressed', String(this.aiMode));
    this.aiButton.title = this.aiMode ? '关闭 AI 检索，恢复匹配搜索' : '启用 AI 检索';
    this.aiButton.setAttribute('aria-label', this.aiButton.title);
    this.aiSubmitButton.hidden = !this.aiMode;
    this.search.placeholder = this.aiMode ? '输入问题，点击搜索或按 Enter 让 AI 定位知识点' : '搜索标题、正文或标签';
    this.search.setAttribute('aria-label', this.aiMode ? 'AI 检索知识网络' : '搜索知识网络');
  }

  exitAiMode({ apply = true } = {}) {
    this.focusIds = null;
    if (this.aiMode) {
      this.aiMode = false;
      this.search.value = '';
      this.applyAiModeUi();
    }
    this.hideAiStatus();
    if (apply) this.applyFilters();
  }

  toggleAiMode() {
    if (this.aiRunning) return;
    this.aiMode = !this.aiMode;
    this.applyAiModeUi();
    if (!this.aiMode) {
      this.search.value = '';
      this.focusIds = null;
      this.hideAiStatus();
      this.applyFilters();
      this.search.focus();
      return;
    }
    this.search.focus();
    this.setAiStatus('AI 检索已开启：输入问题后按 Enter，AI 会定位相关知识点。', 'idle');
    if (this.search.value.trim()) this.runAiSearch();
  }

  async runAiSearch() {
    const query = this.search.value.trim();
    if (!query) {
      this.setAiStatus('请先输入要检索的问题。', 'empty');
      this.search.focus();
      return;
    }
    if (this.aiRunning) return;
    this.aiRunning = true;
    if (this.aiButton) this.aiButton.disabled = true;
    if (this.aiSubmitButton) this.aiSubmitButton.disabled = true;
    this.setAiStatus('AI 正在检索并定位知识点…', 'loading');
    try {
      const data = await api('/api/knowledge/ai-search', {
        method: 'POST',
        body: JSON.stringify({ query, courseId: currentCourse()?.id || '' }),
        timeoutMs: 120000,
      });
      const ids = (Array.isArray(data.items) ? data.items : []).map(item => String(item.id)).filter(Boolean);
      this.folderSelect.value = '__all__';
      this.tagSelect.value = '__all__';
      this.folderSelect.tomselect?.setValue('__all__', true);
      this.tagSelect.tomselect?.setValue('__all__', true);
      if (!ids.length) {
        this.focusIds = null;
        this.clearSelection();
        this.applyFilters();
        this.setAiStatus(`AI 未定位到匹配知识点。${data.summary || ''}`, 'empty');
        return;
      }
      this.setFocus(ids);
      this.selectNode(ids[0]);
      const keywords = (Array.isArray(data.keywords) ? data.keywords : []).filter(Boolean).slice(0, 4);
      this.setAiStatus(`AI 定位到 ${ids.length} 个知识点${keywords.length ? ` · 关键词：${keywords.join(' · ')}` : ''}${data.summary ? ` · ${data.summary}` : ''}`, 'success');
    } catch (error) {
      this.focusIds = null;
      this.clearSelection();
      this.applyFilters();
      this.setAiStatus(`AI 检索失败：${error.message || '请稍后重试'}`, 'error');
    } finally {
      this.aiRunning = false;
      if (this.aiButton) this.aiButton.disabled = false;
      if (this.aiSubmitButton) this.aiSubmitButton.disabled = false;
    }
  }

  setChapter(index) {
    this.options.chapterIndex = index;
    this.applyFilters();
    this.fitView();
  }

  resize() {
    const rect = this.stage.getBoundingClientRect();
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    if (!this.hasPosition) {
      this.panX = this.width / 2;
      this.panY = this.height / 2;
      this.hasPosition = true;
    }
    this.context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  worldToScreen(node) {
    return { x: node.x * this.scale + this.panX, y: node.y * this.scale + this.panY };
  }

  screenToWorld(x, y) {
    return { x: (x - this.panX) / this.scale, y: (y - this.panY) / this.scale };
  }

  pointerPosition(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  hitNode(x, y) {
    let hit = null;
    let distance = 18;
    for (const node of this.visibleNodes || []) {
      const point = this.worldToScreen(node);
      const current = Math.hypot(point.x - x, point.y - y);
      if (current < distance) { hit = node; distance = current; }
    }
    return hit;
  }

  onPointerDown(event) {
    this.userNavigated = true;
    const point = this.pointerPosition(event);
    this.pointer = { ...point, startX: point.x, startY: point.y, moved: false };
    this.dragNode = this.hitNode(point.x, point.y);
    if (this.dragNode) {
      this.dragNode.fx = this.dragNode.x;
      this.dragNode.fy = this.dragNode.y;
    }
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.style.cursor = this.dragNode ? 'grabbing' : 'move';
  }

  onPointerMove(event) {
    const point = this.pointerPosition(event);
    if (!this.pointer) {
      const hit = this.hitNode(point.x, point.y);
      this.hoverId = hit?.id || '';
      this.canvas.style.cursor = hit ? 'pointer' : 'grab';
      return;
    }
    if (Math.hypot(point.x - this.pointer.startX, point.y - this.pointer.startY) > 4) this.pointer.moved = true;
    if (this.dragNode) {
      const world = this.screenToWorld(point.x, point.y);
      this.dragNode.fx = world.x;
      this.dragNode.fy = world.y;
      this.dragNode.x = world.x;
      this.dragNode.y = world.y;
      this.alpha = 0.4;
    } else {
      this.panX += point.x - this.pointer.x;
      this.panY += point.y - this.pointer.y;
    }
    this.pointer.x = point.x;
    this.pointer.y = point.y;
  }

  onPointerUp(event) {
    if (this.pointer && !this.pointer.moved) {
      const point = this.pointerPosition(event);
      const hit = this.hitNode(point.x, point.y);
      if (hit) this.selectNode(hit.id);
    }
    if (this.dragNode) {
      delete this.dragNode.fx;
      delete this.dragNode.fy;
    }
    this.dragNode = null;
    this.pointer = null;
    this.canvas.style.cursor = 'grab';
  }

  onWheel(event) {
    event.preventDefault();
    this.userNavigated = true;
    const point = this.pointerPosition(event);
    const before = this.screenToWorld(point.x, point.y);
    this.scale = Math.max(KG_MIN_SCALE, Math.min(KG_MAX_SCALE, this.scale * (event.deltaY > 0 ? 0.9 : 1.1)));
    const after = this.screenToWorld(point.x, point.y);
    this.panX += (before.x - after.x) * this.scale;
    this.panY += (before.y - after.y) * this.scale;
    this.updateZoom();
  }

  updateZoom() {
    if (this.zoom) this.zoom.textContent = `${Math.round(this.scale * 100)}%`;
  }

  tick(time) {
    if (this.destroyed) return;
    this.simulate(time);
    this.draw();
    this.frame = requestAnimationFrame(next => this.tick(next));
  }

  simulate(time) {
    const nodes = this.visibleNodes || [];
    if (!nodes.length) return;
    const delta = Math.min(32, time - (this.lastTime || time - 16));
    this.lastTime = time;
    if (this.alpha > 0.005) {
      for (let i = 0; i < nodes.length; i += 1) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j += 1) {
          const b = nodes[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let distanceSquared = dx * dx + dy * dy;
          if (distanceSquared < 1) { dx = 1; dy = 1; distanceSquared = 2; }
          const force = 950 / distanceSquared;
          const fx = dx * force;
          const fy = dy * force;
          a.vx += fx;
          a.vy += fy;
          b.vx -= fx;
          b.vy -= fy;
        }
      }
      const byId = new Map(nodes.map(node => [node.id, node]));
      for (const link of this.visibleLinks || []) {
        const a = byId.get(link.source_id);
        const b = byId.get(link.target_id);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.max(1, Math.hypot(dx, dy));
        const force = (distance - 92) * 0.006;
        const fx = dx / distance * force;
        const fy = dy / distance * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
      for (const node of nodes) {
        node.vx += -node.x * 0.0008;
        node.vy += -node.y * 0.0008;
        if (node.fx !== undefined) { node.x = node.fx; node.y = node.fy; node.vx = 0; node.vy = 0; }
        else {
          node.vx *= 0.88;
          node.vy *= 0.88;
          node.x += node.vx * delta * 0.06;
          node.y += node.vy * delta * 0.06;
        }
      }
      this.alpha *= 0.985;
    }
  }

  draw() {
    const ctx = this.context;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = '#fbfaf7';
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.fillStyle = '#e8e3da';
    for (let x = 18; x < this.width; x += 26) {
      for (let y = 18; y < this.height; y += 26) {
        ctx.beginPath();
        ctx.arc(x, y, 0.65, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const byId = new Map((this.visibleNodes || []).map(node => [node.id, node]));
    for (const link of this.visibleLinks || []) {
      const a = byId.get(link.source_id);
      const b = byId.get(link.target_id);
      if (!a || !b) continue;
      const pa = this.worldToScreen(a);
      const pb = this.worldToScreen(b);
      const highlighted = this.selectedId && (link.source_id === this.selectedId || link.target_id === this.selectedId);
      ctx.strokeStyle = highlighted ? 'rgba(176,31,36,.48)' : 'rgba(117,109,98,.24)';
      ctx.lineWidth = highlighted ? 1.8 : 1;
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }
    for (const node of this.visibleNodes || []) {
      const point = this.worldToScreen(node);
      if (point.x < -80 || point.y < -80 || point.x > this.width + 80 || point.y > this.height + 80) continue;
      const radius = 7 + Math.min(7, node.degree * 1.5);
      const selected = node.id === this.selectedId;
      const hovered = node.id === this.hoverId;
      if (selected || hovered) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, radius + 6, 0, Math.PI * 2);
        ctx.fillStyle = selected ? 'rgba(176,31,36,.14)' : 'rgba(47,111,181,.10)';
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = node.color;
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
      if (selected || hovered || this.scale > 1.25 || (this.visibleNodes || []).length <= 24) {
        const label = node.title.length > 12 ? `${node.title.slice(0, 12)}…` : node.title;
        ctx.font = `${selected ? 600 : 500} 12px "Inter", "PingFang SC", "Microsoft YaHei", sans-serif`;
        const metrics = ctx.measureText(label);
        const boxW = metrics.width + 14;
        const boxH = 22;
        const boxX = point.x - boxW / 2;
        const boxY = point.y + radius + 6;
        ctx.fillStyle = selected ? 'rgba(38,34,31,.92)' : 'rgba(255,255,255,.94)';
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') ctx.roundRect(boxX, boxY, boxW, boxH, 6);
        else ctx.rect(boxX, boxY, boxW, boxH);
        ctx.fill();
        ctx.strokeStyle = selected ? 'rgba(38,34,31,.92)' : 'rgba(232,226,217,.9)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = selected ? '#faf8f4' : '#26221f';
        ctx.textAlign = 'center';
        ctx.fillText(label, point.x, boxY + 15);
      }
    }
  }

  fitView(maxScale = KG_MAX_SCALE) {
    const nodes = this.visibleNodes || [];
    if (!nodes.length) return;
    const minX = Math.min(...nodes.map(node => node.x));
    const maxX = Math.max(...nodes.map(node => node.x));
    const minY = Math.min(...nodes.map(node => node.y));
    const maxY = Math.max(...nodes.map(node => node.y));
    const rangeX = Math.max(120, maxX - minX);
    const rangeY = Math.max(120, maxY - minY);
    const limit = Math.max(KG_MIN_SCALE, Math.min(KG_MAX_SCALE, Number(maxScale) || KG_MAX_SCALE));
    this.scale = Math.max(KG_MIN_SCALE, Math.min(limit, Math.min((this.width - 100) / rangeX, (this.height - 100) / rangeY)));
    this.panX = this.width / 2 - (minX + maxX) / 2 * this.scale;
    this.panY = this.height / 2 - (minY + maxY) / 2 * this.scale;
    this.updateZoom();
  }

  selectNode(id) {
    this.selectedId = id;
    const note = this.nodes.find(item => item.id === id);
    if (!note) return;
    const related = this.links.filter(link => link.source_id === id || link.target_id === id);
    const relatedIds = related.map(link => link.source_id === id ? link.target_id : link.source_id);
    const names = relatedIds.map(relatedId => this.nodes.find(item => item.id === relatedId)?.title).filter(Boolean);
    this.detail.hidden = false;
    this.detail.innerHTML = `<div class="kg-network-detail-head"><b>${esc(note.title)}</b><button class="modal-x" type="button" aria-label="关闭详情">${ico('close')}</button></div>
      <div class="kg-network-detail-meta">${esc(note.folder || '未分类')} · ${(note.tags || []).map(tag => `<span class="tag gray">${esc(tag)}</span>`).join(' ')}</div>
      <div class="kg-network-detail-content">${esc(kgTextPreview(note.content_md))}</div>
      <div class="kg-network-detail-links">${names.length ? `关联：${names.slice(0, 8).map(name => esc(name)).join('、')}` : '暂无双向链接'}</div>
      <div class="kg-network-detail-actions"><button class="btn btn-ghost btn-sm kg-network-open" type="button">打开笔记</button><button class="btn btn-primary btn-sm kg-network-explain" type="button">${ico('spark')}AI 解读</button></div>
      <div class="kg-network-ai"></div>`;
    this.detail.querySelector('.modal-x').addEventListener('click', () => this.clearSelection());
    this.detail.querySelector('.kg-network-open').addEventListener('click', () => this.options.onOpen?.(id));
    this.detail.querySelector('.kg-network-explain').addEventListener('click', () => analyzeKnowledgeNode(id, this.detail.querySelector('.kg-network-ai')));
  }

  clearSelection() {
    this.selectedId = '';
    this.detail.hidden = true;
    this.detail.innerHTML = '';
  }

  async refresh(silent) {
    try {
      await refreshKnowledgeGraphData();
      if (!silent) toast('知识网络已从数据库刷新');
    } catch (error) {
      if (!silent) toast('刷新失败：' + (error.message || '请重试'));
    }
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    clearInterval(this.refreshTimer);
    this.resizeObserver.disconnect();
  }
}

function mountKnowledgeNetwork(container, options = {}) {
  const element = typeof container === 'string' ? document.getElementById(container) : container;
  if (!element) return null;
  const key = element.id || `knowledge-network-${++knowledgeGraphSequence}`;
  const existing = knowledgeGraphInstances.get(key);
  if (existing) {
    if (existing.container !== element || !element.isConnected) {
      existing.destroy();
      knowledgeGraphInstances.delete(key);
    } else {
      existing.options = { ...existing.options, ...options };
      if (options.chapterIndex !== undefined) existing.setChapter(options.chapterIndex);
      return existing;
    }
  }
  const instance = new KnowledgeNetwork(element, options);
  knowledgeGraphInstances.set(key, instance);
  return instance;
}

function openKnowledgeNoteWorkspace(noteId){
  const page=state.role==='student'?'s-knowledge':'t-knowledge';
  state.knowledge??={};state.knowledge.selectedId=noteId;
  closeModal();closeDrawer();
  if(state.page===page){
    selectKnowledgeNote(noteId).catch(error=>toast('打开知识点失败：'+(error.message||'请重试')));
  }else navigateTo(page);
}

function openLiveKnowledgeGraph(containerId) {
  mountKnowledgeNetwork(containerId, {
    chapterIndex: -1,
    onOpen: openKnowledgeNoteWorkspace,
  });
}

async function showKnowledgeNoteDetail(noteId) {
  openDrawer('知识笔记', '<div class="empty" style="padding:40px">正在加载知识笔记…</div>');
  try {
    const note = await api(`/api/knowledge/notes/${encodeURIComponent(noteId)}`);
    const linked = [...(note.outgoing || []), ...(note.backlinks || [])];
    const linkedNames = linked.map(link => link.target_title || link.source_title).filter(Boolean);
    const attachments = note.attachments || [];
    const canOpenWorkspace = state.role === 'teacher' || state.role === 'admin';
    openDrawer(note.title, `<div class="kg-note-detail-meta">${esc(note.folder || '未分类')} · ${(note.tags || []).map(tag => `<span class="tag gray">${esc(tag)}</span>`).join(' ')}</div>
      <div class="kg-note-detail-content">${typeof renderMarkdown === 'function' ? renderMarkdown(note.content_md) : esc(note.content_md)}</div>
      ${linkedNames.length ? `<div class="drawer-section"><h3>双向链接</h3><p>${linkedNames.map(esc).join('、')}</p></div>` : ''}
      ${attachments.length ? `<div class="drawer-section"><h3>附件</h3>${attachments.map(file => `<a href="${Files.downloadUrl(file.id)}" target="_blank">${esc(file.name)}</a>`).join('<br>')}</div>` : ''}
      <div class="kg-network-ai mt16"></div>`,
      `<button class="btn btn-ghost" onclick="analyzeKnowledgeNode('${String(noteId).replace(/'/g, "\\'")}',document.querySelector('.kg-network-ai'))">${ico('spark')}AI 解读</button>${canOpenWorkspace?`<button class="btn btn-primary" onclick="openKnowledgeNoteWorkspace(${kbJsArg(noteId)})">打开知识库</button>`:''}`);
  } catch (error) {
    openDrawer('知识笔记', `<div class="auth-error">${esc(error.message || '加载失败')}</div>`);
  }
}

async function analyzeKnowledgeNode(noteId, box) {
  if (!box) return;
  box.innerHTML = '<div class="small muted">正在基于笔记与课程课件分析…</div>';
  try {
    const result = await api('/api/ai/analyze', { method: 'POST', body: JSON.stringify({ noteId }) });
    box.innerHTML = `<div class="kb-analysis-card"><div class="kb-section-label">AI 解读 · ${esc(result.provider || '')}</div>${result.summary ? `<p>${esc(result.summary)}</p>` : ''}${(result.keyPoints || []).length ? `<div class="kb-section-label">关键要点</div><ul>${result.keyPoints.map(point => `<li>${esc(point)}</li>`).join('')}</ul>` : ''}${(result.questions || []).length ? `<div class="kb-section-label">思考问题</div><ul>${result.questions.map(question => `<li>${esc(question)}</li>`).join('')}</ul>` : ''}</div>`;
  } catch (error) {
    box.innerHTML = `<div class="auth-error">${esc(error.message || 'AI 解读失败')}</div>`;
  }
}
