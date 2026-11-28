/* ================= 新思智教 · Obsidian 式课程知识库 ================= */

function knowledgeCanEdit(){
  return state.role==='teacher'||state.role==='admin';
}

function knowledgeCourseId(){
  return currentCourse()?.id||'';
}
let knowledgeNoteSearchTimer=null;
let knowledgeNoteSearchRequest=0;

function kbJsArg(value){
  return JSON.stringify(value==null?'':String(value))
    .replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function knowledgePageShell(){
  const canEdit=knowledgeCanEdit();
  const title=state.role==='student'?'知识点详情':'课程知识库';
  return `${head(title,'',`
    ${state.role==='student'?'<button class="btn btn-ghost" onclick="navigateTo(\'s-progress\')">返回知识图谱</button>':''}
    <button class="btn btn-ghost" onclick="showKnowledgeResources()">${ico('book')}知识原件</button>
    <button class="btn btn-ghost" onclick="showKnowledgeVersionsSources()">${ico('refresh')}版本/来源</button>
    ${canEdit?`<button class="btn btn-ghost" onclick="showImportKnowledgeDocument()">${ico('download')}导入课件片段</button>
    <button class="btn btn-primary" onclick="newKnowledgeNote()">${ico('plus')}新建知识点</button>`:''}`)}
  <div class="kb-layout">
    <aside class="kb-pane kb-nav-pane">
      <div class="kb-pane-title">知识库</div>
      <input class="kb-search" id="kbSearch" aria-label="搜索知识点标题或正文" placeholder="搜索标题或正文" oninput="if(!event.isComposing)searchKnowledgeNotes(this.value)" oncompositionend="searchKnowledgeNotes(this.value)">
      <div id="kbFolders"></div>
      <div id="kbTags"></div>
    </aside>
    <section class="kb-pane kb-editor-pane" id="kbEditorPane"></section>
  </div>`;
}
PAGES_T['t-knowledge']=knowledgePageShell;
PAGES_S['s-knowledge']=knowledgePageShell;
AFTER['t-knowledge']=()=>loadKnowledge();
AFTER['s-knowledge']=()=>loadKnowledge();

function knowledgeLastReadKey(){
  return `xszj:knowledge:last-read:${state.role}:${state.courseId||'default'}`;
}
function readKnowledgeLastReadId(){
  try{return localStorage.getItem(knowledgeLastReadKey())||'';}catch{return '';}
}
function rememberKnowledgeLastReadId(id){
  try{if(id)localStorage.setItem(knowledgeLastReadKey(),String(id));}catch{}
}

async function loadKnowledge(force=false){
  const courseId=knowledgeCourseId();
  const sameCourse=String(state.knowledge?.courseId||'')===String(courseId);
  if(!state.knowledge?.notes||force||!sameCourse){
    const previous=state.knowledge||{};
    const graph=await api(`/api/knowledge/graph?courseId=${encodeURIComponent(courseId)}`);
    const provider=state.aiProvider;
    const lastReadId=readKnowledgeLastReadId();
    const selectedCandidate=sameCourse?previous.selectedId:null;
    const selectedId=graph.notes.some(note=>note.id===selectedCandidate)?selectedCandidate:(graph.notes.some(note=>note.id===lastReadId)?lastReadId:null);
    state.knowledge={...graph,courseId,folder:sameCourse?(previous.folder||''):'',tag:sameCourse?(previous.tag||''):'',selectedId,current:null,editing:false,provider};
    syncKnowledgeGraphInstances();
  }
  renderKnowledgeWorkspace();
  if(state.knowledge.selectedId)await selectKnowledgeNote(state.knowledge.selectedId,false);
  else renderKnowledgeEditor(null);
}

function knowledgeChapterNumber(value){
  const text=String(value||'');
  if(/^\d+$/.test(text))return Number(text);
  const digits={'零':0,'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
  if(text==='十')return 10;
  if(text.startsWith('十'))return 10+(digits[text[1]]||0);
  if(text.includes('十')){
    const [left,right]=text.split('十');
    return (digits[left]||0)*10+(digits[right]||0);
  }
  return digits[text];
}
function knowledgeFolderRank(folder){
  const name=String(folder||'').trim();
  if(!name)return 9999;
  if(name==='未分类')return -1;
  const chapters=(state.data?.meta?.courseChapters||[]).map(chapter=>typeof chapter==='string'?chapter:String(chapter?.title||''));
  const compact=value=>String(value||'').replace(/\s+/g,'');
  const exact=chapters.findIndex(title=>title&&compact(title)===compact(name));
  if(exact>=0)return exact;
  const prefix=chapters.findIndex(title=>title&&(compact(title).startsWith(compact(name))||compact(name).startsWith(compact(title))));
  if(prefix>=0)return prefix;
  if(/^(导论|绪论)/.test(name))return 0;
  const matched=/^第([一二三四五六七八九十百零\d]+)章/.exec(name);
  const number=matched?knowledgeChapterNumber(matched[1]):NaN;
  return Number.isFinite(number)?number:1000;
}
function sortKnowledgeFolders(folders){
  const seen=new Set();
  return [...(folders||[])].filter(folder=>folder&&!seen.has(folder)&&seen.add(folder))
    .sort((a,b)=>knowledgeFolderRank(a)-knowledgeFolderRank(b)||String(a).localeCompare(String(b),'zh-CN',{numeric:true}));
}
function renderKnowledgeWorkspace(){
  const kb=state.knowledge||{notes:[],links:[],folders:[],tags:[]};
  const folders=$('#kbFolders');
  if(folders)folders.innerHTML=`<div class="kb-section-label">文件夹</div><button class="kb-filter ${!kb.folder?'on':''}" onclick="filterKnowledgeFolder('')">全部</button>${sortKnowledgeFolders(kb.folders).map(folder=>`<button class="kb-filter ${kb.folder===folder?'on':''}" onclick="filterKnowledgeFolder('${esc(folder).replace(/'/g,"\\'")}')">${esc(folder)}</button>`).join('')}`;
  const tags=$('#kbTags');
  if(tags)tags.innerHTML=`<div class="kb-section-label">标签</div><div class="kb-tag-row">${kb.tags.map(tag=>`<button class="tag gray ${kb.tag===tag?'on':''}" onclick="filterKnowledgeTag('${esc(tag).replace(/'/g,"\\'")}')">${esc(tag)}</button>`).join('')}</div>`;
}

function ensureKnowledgeSelection(notes){
  if(notes.some(note=>note.id===state.knowledge.selectedId))return;
  state.knowledge.selectedId=null;
  state.knowledge.current=null;
  state.knowledge.editing=false;
  renderKnowledgeEditor(null);
}

async function loadKnowledgeNotes({ folder = '', tag = '', query = '' } = {}) {
  if (!state.knowledge) return;
  clearTimeout(knowledgeNoteSearchTimer);
  const request = ++knowledgeNoteSearchRequest;
  const courseId = knowledgeCourseId();
  const params = new URLSearchParams({ courseId });
  try {
    let data;
    if (query) {
      params.set('q', query);
      data = await api(`/api/knowledge/notes?${params}`);
    } else if (folder) {
      params.set('folder', folder);
      data = await api(`/api/knowledge/notes?${params}`);
    } else if (tag) {
      params.set('tag', tag);
      data = await api(`/api/knowledge/notes?${params}`);
    } else {
      data = await api(`/api/knowledge/graph?courseId=${encodeURIComponent(courseId)}`);
    }
    if (request !== knowledgeNoteSearchRequest || String(state.knowledge?.courseId || '') !== String(courseId)) return;
    state.knowledge.notes = data.notes || data.items || [];
    if (Array.isArray(data.folders)) state.knowledge.folders = data.folders;
    if (Array.isArray(data.tags)) state.knowledge.tags = data.tags;
    state.knowledge.folder = folder;
    state.knowledge.tag = tag;
    ensureKnowledgeSelection(state.knowledge.notes);
    if (typeof applyKnowledgeGraphFilters === 'function') applyKnowledgeGraphFilters({ folder, tag, query });
    renderKnowledgeWorkspace();
  } catch (error) {
    if (request !== knowledgeNoteSearchRequest) return;
    toast('知识库筛选失败：' + (error.message || '请重试'));
  }
}
async function filterKnowledgeFolder(folder){
  const search = $('#kbSearch');
  if (search) search.value = '';
  await loadKnowledgeNotes({ folder, query: '' });
}
async function filterKnowledgeTag(tag){
  const search = $('#kbSearch');
  if (search) search.value = '';
  await loadKnowledgeNotes({ tag, query: '' });
}
function searchKnowledgeNotes(query){
  const value = String(query || '').trim();
  clearTimeout(knowledgeNoteSearchTimer);
  knowledgeNoteSearchTimer = setTimeout(() => {
    loadKnowledgeNotes({ query: value });
  }, 220);
}

async function selectKnowledgeNote(id){
  const note=await api(`/api/knowledge/notes/${encodeURIComponent(id)}`);
  state.knowledge.selectedId=id;
  state.knowledge.current=note;
  state.knowledge.editing=false;
  rememberKnowledgeLastReadId(id);
  renderKnowledgeEditor(note);
}

function knowledgeInlineMarkdown(value){
  return esc(value)
    .replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')
    .replace(/\[\[([^\]]+)\]\]/g,'<span class="kb-wiki">[[$1]]</span>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}
function renderMarkdown(markdown){
  const lines=String(markdown||'').split(/\r?\n/);
  let html='',inUl=false,inOl=false,inQuote=false,inCode=false,codeLines=[];
  const closeUl=()=>{if(inUl){html+='</ul>';inUl=false;}};
  const closeOl=()=>{if(inOl){html+='</ol>';inOl=false;}};
  const closeQuote=()=>{if(inQuote){html+='</blockquote>';inQuote=false;}};
  const closeBlocks=()=>{closeUl();closeOl();closeQuote();};
  for(const raw of lines){
    const trimmed=String(raw||'').trim();
    if(inCode){
      if(/^```/.test(trimmed)){html+=`<pre><code>${esc(codeLines.join('\n'))}</code></pre>`;inCode=false;codeLines=[];}
      else codeLines.push(raw);
      continue;
    }
    if(/^```/.test(trimmed)){closeBlocks();inCode=true;codeLines=[];continue;}
    if(/^>\s?/.test(raw)){
      closeUl();closeOl();
      if(!inQuote){html+='<blockquote>';inQuote=true;}
      html+=`<p>${knowledgeInlineMarkdown(raw.replace(/^>\s?/,''))}</p>`;
      continue;
    }
    closeQuote();
    if(/^###\s+/.test(raw)){closeUl();closeOl();html+=`<h3>${knowledgeInlineMarkdown(raw.replace(/^###\s+/,''))}</h3>`;continue;}
    if(/^##\s+/.test(raw)){closeUl();closeOl();html+=`<h2>${knowledgeInlineMarkdown(raw.replace(/^##\s+/,''))}</h2>`;continue;}
    if(/^#\s+/.test(raw)){closeUl();closeOl();html+=`<h1>${knowledgeInlineMarkdown(raw.replace(/^#\s+/,''))}</h1>`;continue;}
    if(/^\d+[.)]\s+/.test(raw)){closeUl();if(!inOl){html+='<ol>';inOl=true;}html+=`<li>${knowledgeInlineMarkdown(raw.replace(/^\d+[.)]\s+/,''))}</li>`;continue;}
    if(/^[-*]\s+/.test(raw)){closeOl();if(!inUl){html+='<ul>';inUl=true;}html+=`<li>${knowledgeInlineMarkdown(raw.replace(/^[-*]\s+/,''))}</li>`;continue;}
    closeUl();closeOl();
    if(!raw.trim()){html+='<div class="kb-paragraph-gap"></div>';continue;}
    html+=`<p>${knowledgeInlineMarkdown(raw)}</p>`;
  }
  if(inCode)html+=`<pre><code>${esc(codeLines.join('\n'))}</code></pre>`;
  closeBlocks();
  return html;
}

function updateKnowledgePreview(value){
  const preview=$('#kbLivePreview');
  if(preview)preview.innerHTML=renderMarkdown(value);
}

const KNOWLEDGE_SOURCE_TYPE_LABELS={
  document:'课程文档',passage:'课程片段',material:'素材',question:'问题',assignment:'实践任务'
};

function knowledgeDateTime(value){
  return value?String(value).replace('T',' ').slice(0,16):'';
}

function knowledgeFileSize(bytes){
  const size=Number(bytes)||0;
  if(size<1024)return `${size} B`;
  if(size<1024*1024)return `${(size/1024).toFixed(1)} KB`;
  return `${(size/1024/1024).toFixed(1)} MB`;
}

function renderKnowledgeAnalysis(analysis,label='AI 分析',provider=''){
  if(!analysis||typeof analysis!=='object')return '';
  const keyPoints=Array.isArray(analysis.keyPoints)?analysis.keyPoints:[];
  const questions=Array.isArray(analysis.questions)?analysis.questions:[];
  const related=Array.isArray(analysis.related)?analysis.related:[];
  return `<div class="kb-analysis-card">
    <div class="kb-section-label">${esc(label)}${provider?` · ${esc(provider)}`:''}</div>
    ${analysis.summary?`<p>${esc(analysis.summary)}</p>`:''}
    ${keyPoints.length?`<div class="kb-section-label">关键要点</div><ul>${keyPoints.map(point=>`<li>${esc(point)}</li>`).join('')}</ul>`:''}
    ${questions.length?`<div class="kb-section-label">思考题</div><ul>${questions.map(question=>`<li>${esc(question)}</li>`).join('')}</ul>`:''}
    ${related.length?`<div class="kb-section-label">关联概念</div><div class="pill-row">${related.map(item=>`<span class="tag gray">${esc(item)}</span>`).join('')}</div>`:''}
  </div>`;
}

function renderKnowledgeRevisionSection(note,canEdit){
  const revisions=(Array.isArray(note.revisions)?note.revisions:[]).slice(0,20);
  return `<div class="kb-section-label">版本历史 · 最近 20 条</div>
    ${revisions.length?revisions.map(revision=>`<div class="kb-link-row" style="display:flex;align-items:center;gap:10px">
      <div style="flex:1;min-width:0"><b>版本 ${esc(revision.revision)}</b><div class="small muted">${esc(knowledgeDateTime(revision.created_at))}${revision.created_by?` · ${esc(revision.created_by)}`:''}</div></div>
      ${canEdit&&note.id?`<button class="btn btn-ghost btn-sm" onclick="restoreKnowledgeRevision(${kbJsArg(revision.id)})">恢复</button>`:''}
    </div>`).join(''):'<div class="small muted">暂无版本历史</div>'}`;
}

function renderKnowledgeSourceSection(note,canEdit){
  const sources=Array.isArray(note.sources)?note.sources:[];
  const sourceOptions=Object.entries(KNOWLEDGE_SOURCE_TYPE_LABELS).map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
  return `<div class="kb-section-label">来源</div>
    ${sources.length?sources.map(source=>`<div class="kb-link-row" style="display:flex;align-items:center;gap:10px">
      <div style="flex:1;min-width:0"><b>${esc(KNOWLEDGE_SOURCE_TYPE_LABELS[source.source_type]||source.source_type)}</b><div>${esc(source.label||'未命名来源')}</div><div class="small muted">ID: ${esc(source.source_id)}</div></div>
      ${canEdit&&note.id?`<button class="btn btn-ghost btn-sm" onclick="removeKnowledgeSource(${kbJsArg(source.source_id)})">删除</button>`:''}
    </div>`).join(''):'<div class="small muted">暂无来源</div>'}
    ${canEdit&&note.id?`<button type="button" class="inline-disclosure-toggle mt8" aria-expanded="false" aria-controls="kbAddSourceDisclosure" onclick="showAddKnowledgeSource(this)">${ico('plus')}添加来源</button>
      <div id="kbAddSourceDisclosure" class="inline-disclosure" hidden>
        <div class="inline-disclosure-body">
          <div class="auth-field"><label for="kbSourceType">来源类型</label><select id="kbSourceType">${sourceOptions}</select></div>
          <div class="auth-field"><label for="kbSourceId">来源 ID</label><input id="kbSourceId" placeholder="文档、片段、素材、问题或任务 ID"></div>
          <div class="auth-field"><label for="kbSourceLabel">显示名称</label><input id="kbSourceLabel" placeholder="例如：第三章课件 · 实践与认识"></div>
          <div id="kbSourceError" class="auth-error" role="alert"></div>
          <div class="pill-row"><button type="button" class="btn btn-ghost btn-sm" onclick="toggleInlineDisclosure('kbAddSourceDisclosure',this.closest('.inline-disclosure').querySelector('.inline-disclosure-toggle'))">取消</button><button id="kbSourceSubmit" type="button" class="btn btn-primary btn-sm" onclick="addKnowledgeSource()">添加来源</button></div>
        </div>
      </div>`:''}`;
}

function renderKnowledgeAttachmentSection(note,canEdit){
  const attachments=Array.isArray(note.attachments)?note.attachments:[];
  return `<div class="kb-section-label">附件</div>
    ${attachments.length?attachments.map(file=>`<div class="kb-link-row" style="display:flex;align-items:center;gap:10px">
      <div style="flex:1;min-width:0"><b>${esc(file.name)}</b><div class="small muted">${esc(knowledgeFileSize(file.size))} · ${esc(knowledgeDateTime(file.created_at))}</div></div>
      <a class="btn btn-ghost btn-sm" href="${esc(`/api/files/${encodeURIComponent(file.id)}/download`)}" download="${esc(file.name)}">${ico('download')}下载</a>
      ${canEdit?`<button class="btn btn-ghost btn-sm" onclick="deleteKnowledgeAttachment(${kbJsArg(file.id)})">删除</button>`:''}
    </div>`).join(''):'<div class="small muted">暂无附件</div>'}
    ${canEdit&&note.id?`<div class="pill-row mt8">
      <input id="kbAttachmentFile" type="file" class="kb-attachment-file" aria-label="选择附件">
      <button id="kbUploadAttachmentBtn" class="btn btn-ghost btn-sm" onclick="uploadKnowledgeAttachment()">上传附件</button>
    </div><div class="small muted mt8">单个文件不能超过 8MB</div><div id="kbAttachmentStatus" class="small mt8" role="status"></div>`:''}`;
}

function knowledgeSetStatus(id,message,isError=false){
  const box=$(id);if(!box)return;
  box.className=isError?'auth-error':'small muted mt8';
  box.textContent=message;
}

function toggleKnowledgeNetworkDisclosure(details){
  const scroll=details?.closest?.('.kb-editor-scroll');
  if(scroll)scroll.classList.toggle('is-network-open',Boolean(details.open));
  if(!details?.open)return;
  const host=details.querySelector('#kbInlineGraph');
  if(host){
    const instance=mountKnowledgeNetwork(host,{chapterIndex:-1,onOpen:openKnowledgeNoteWorkspace});
    updateKnowledgeGraphStats(state.knowledge);
    if(instance)setTimeout(()=>{instance.resize();instance.fitView();},60);
  }
}
function closeKnowledgeNetworkPanel(){
  const details=$('#kbEditorPane .kb-network-disclosure');
  if(details?.open)details.open=false;
}
function renderKnowledgeEditor(note){
  const pane=$('#kbEditorPane');if(!pane)return;
  const networkOnly=!note||(!note.id&&state.knowledge?.editing!==true);
  pane.classList.toggle('is-network-only',networkOnly);
  if(networkOnly){
    pane.innerHTML=`<div class="kb-editor-scroll kb-network-only-scroll"><div id="kbInlineGraph" class="kg-network-host kg-canvas" aria-label="课程知识网络"></div></div>`;
    const graphHost=$('#kbInlineGraph');
    if(graphHost){
      mountKnowledgeNetwork(graphHost,{chapterIndex:-1,onOpen:openKnowledgeNoteWorkspace});
      updateKnowledgeGraphStats(state.knowledge);
    }
    return;
  }
  const canEdit=knowledgeCanEdit();
  const editing=canEdit&&state.knowledge?.editing===true;
  const hasNote=Boolean(note.id);
  const materials=state.data.materials||[];
  const renderedContent=renderMarkdown(note.content_md);
  const contentHasHeading=/<h[1-3][\s>]/i.test(renderedContent);
  const headMeta=`<div><div class="kb-editor-title">${esc(note.title||'未命名知识点')}</div><div class="kb-editor-meta">${esc(note.folder||'未分类')} · 更新于 ${esc(note.updated_at?.slice(0,10)||'')}</div></div>`;
  const headMetaOnly=`<div class="kb-editor-meta">${esc(note.folder||'未分类')} · 更新于 ${esc(note.updated_at?.slice(0,10)||'')}</div>`;
  const headActions=`<div class="head-actions">
        ${canEdit&&hasNote?`<button class="btn btn-ghost btn-sm" onclick="analyzeKnowledgeNote()">${ico('spark')}AI 分析</button>`:''}
        ${canEdit&&hasNote&&!editing?`<button class="btn btn-ghost btn-sm" onclick="editKnowledgeNote()">${ico('edit')}编辑</button>`:''}
        ${editing?`<button class="btn btn-ghost btn-sm" onclick="cancelKnowledgeEdit()">取消</button><button class="btn btn-primary btn-sm" onclick="saveKnowledgeNote()">${ico('check')}保存</button>`:''}
        ${canEdit&&hasNote&&!editing?`<button class="btn btn-ghost btn-sm" onclick="deleteKnowledgeNote()">${ico('close')}删除</button>`:''}
      </div>`;
  const head=!contentHasHeading||canEdit?`<div class="kb-editor-head">${contentHasHeading?headMetaOnly:headMeta}${headActions}</div>`:'';
  pane.innerHTML=`
    <div class="kb-editor-scroll">
    <details class="kb-network-disclosure" ontoggle="toggleKnowledgeNetworkDisclosure(this)">
      <summary><span>知识网络</span>${ico('chevron','kb-network-chevron')}</summary>
      <div id="kbInlineGraph" class="kg-network-host kg-canvas" aria-label="课程知识网络"></div>
    </details>
    ${head}
    <div id="kbNoteContent" class="kb-note-content">
    ${editing?`<div class="kb-edit-fields"><input id="kbTitle" value="${esc(note.title)}" placeholder="知识点标题"><input id="kbFolder" value="${esc(note.folder)}" placeholder="文件夹"><input id="kbTags" value="${esc((note.tags||[]).join('，'))}" placeholder="标签，用逗号分隔"></div>`:''}
    <div class="kb-editor-body">
      ${editing?`<textarea id="kbContent" oninput="updateKnowledgePreview(this.value)" placeholder="输入 Markdown，使用 [[知识点标题]] 建立双向链接">${esc(note.content_md)}</textarea><div id="kbLivePreview" class="kb-preview"><div class="kb-preview-label">实时预览</div>${renderedContent}</div>`:`<div class="kb-preview only"><div class="kb-preview-label">知识点内容</div>${renderedContent}</div>`}
    </div>
    <div class="kb-related-grid">
      <div><div class="kb-section-label">双向链接</div>${(note.backlinks||[]).length?note.backlinks.map(link=>`<button class="kb-link-row" onclick="selectKnowledgeNote(${kbJsArg(link.source_id)})">← ${esc(link.source_title)}</button>`).join(''):'<div class="small muted">暂无反向链接</div>'}${(note.outgoing||[]).length?note.outgoing.map(link=>`<button class="kb-link-row" onclick="selectKnowledgeNote(${kbJsArg(link.target_id)})">→ ${esc(link.target_title)}</button>`).join(''):''}</div>
      <div id="kbRelatedMaterials"><div class="kb-section-label">关联材料</div>${(note.materials||[]).length?note.materials.map(material=>`<div class="kb-link-row">${esc(material.title)}</div>`).join(''):'<div class="small muted">暂无关联材料</div>'}${canEdit&&hasNote?`<select id="kbMaterial" class="kb-search"><option value="">选择素材关联</option>${materials.map(material=>`<option value="${esc(material.id)}">${esc(material.title)}</option>`).join('')}</select><button class="btn btn-ghost btn-sm mt8" onclick="attachKnowledgeMaterial()">关联素材</button>`:''}</div>
    </div>
    <div id="kbAttachments" class="mt16">${renderKnowledgeAttachmentSection(note,canEdit)}</div>
    <div id="kbAnalysis" class="kb-analysis">${renderKnowledgeAnalysis(note.latestAnalysis,'已保存的 AI 分析')}</div>
    <div id="kbVersionsSourcesDisclosure" class="inline-disclosure mt16" hidden>
      <div class="inline-disclosure-body">
        <button type="button" class="inline-disclosure-toggle" aria-expanded="true" aria-controls="kbVersionsSourcesDisclosure" onclick="toggleInlineDisclosure('kbVersionsSourcesDisclosure',this)">${ico('refresh')}版本/来源</button>
        <div class="kb-related-grid mt8">
          <div id="kbRevisions">${renderKnowledgeRevisionSection(note,canEdit)}</div>
          <div id="kbSources">${renderKnowledgeSourceSection(note,canEdit)}</div>
        </div>
        <div id="kbVersionsSourcesError" class="auth-error" role="alert"></div>
      </div>
    </div>
    </div>
    </div>`;
}

function editKnowledgeNote(){
  if(!knowledgeCanEdit()||!state.knowledge?.current?.id)return;
  state.knowledge.editing=true;
  renderKnowledgeEditor(state.knowledge.current);
  requestAnimationFrame(()=>$('#kbTitle')?.focus());
}

function cancelKnowledgeEdit(){
  state.knowledge.editing=false;
  if(state.knowledge.selectedId){
    selectKnowledgeNote(state.knowledge.selectedId,false).catch(error=>toast('取消编辑失败：'+(error.message||'请重试')));
    return;
  }
  state.knowledge.current=null;
  renderKnowledgeEditor(null);
}

function newKnowledgeNote(){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可修改知识库');return;}
  state.knowledge.selectedId=null;
  state.knowledge.editing=true;
  state.knowledge.current={id:'',title:'',folder:'未分类',tags:[],content_md:'',backlinks:[],outgoing:[],materials:[],sources:[],attachments:[],revisions:[],latestAnalysis:null,updated_at:''};
  renderKnowledgeEditor(state.knowledge.current);
  requestAnimationFrame(()=>$('#kbTitle')?.focus());
}
async function saveKnowledgeNote(){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可修改知识库');return;}
  const payload={title:$('#kbTitle')?.value.trim(),folder:$('#kbFolder')?.value.trim()||'未分类',tags:($('#kbTags')?.value||'').split(/[,，]/).map(x=>x.trim()).filter(Boolean),content:$('#kbContent')?.value||''};
  if(!payload.title){toast('请填写知识点标题');return;}
  const id=state.knowledge.selectedId;
  try{
    const note=id?await api(`/api/knowledge/notes/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(payload)}):await api('/api/knowledge/notes',{method:'POST',body:JSON.stringify(payload)});
    await loadKnowledge(true);await selectKnowledgeNote(note.id);toast('知识点已保存');
  }catch(e){toast('保存失败：'+(e.message||'请重试'));}
}
async function deleteKnowledgeNote(){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可修改知识库');return;}
  const id=state.knowledge.selectedId;if(!id)return;
  if(!await appConfirm({title:'删除知识点',message:'删除后，与此知识点关联的双向链接也会移除。确定删除吗？',confirmText:'删除知识点',danger:true}))return;
  try{
    await api(`/api/knowledge/notes/${encodeURIComponent(id)}`,{method:'DELETE'});
    await loadKnowledge(true);toast('知识点已删除');
  }catch(e){toast('删除失败：'+(e.message||'请重试'));}
}
async function attachKnowledgeMaterial(){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可修改知识库');return;}
  const noteId=state.knowledge.selectedId;
  const materialId=$('#kbMaterial')?.value;if(!materialId){toast('请选择素材');return;}if(!noteId)return;
  try{
    const note=await api(`/api/knowledge/notes/${encodeURIComponent(noteId)}/materials/${encodeURIComponent(materialId)}`,{method:'POST'});
    if(state.knowledge.selectedId===noteId){
      state.knowledge.current={...state.knowledge.current,...note};
      const box=$('#kbRelatedMaterials');
      if(box)box.innerHTML=`<div class="kb-section-label">关联材料</div>${(note.materials||[]).map(material=>`<div class="kb-link-row">${esc(material.title)}</div>`).join('')}<select id="kbMaterial" class="kb-search"><option value="">选择素材关联</option>${(state.data.materials||[]).map(material=>`<option value="${esc(material.id)}">${esc(material.title)}</option>`).join('')}</select><button class="btn btn-ghost btn-sm mt8" onclick="attachKnowledgeMaterial()">关联素材</button>`;
    }
    toast('素材已关联');
  }catch(e){toast('素材关联失败：'+(e.message||'请重试'));}
}
async function analyzeKnowledgeNote(){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可发起 AI 分析');return;}
  const noteId=state.knowledge.selectedId;if(!noteId){toast('请先保存知识点');return;}
  closeKnowledgeNetworkPanel();
  const box=$('#kbAnalysis');if(box)box.innerHTML='<div class="small muted">AI 正在分析知识点…</div>';
  try{
    const result=await api('/api/ai/analyze',{method:'POST',body:JSON.stringify({noteId})});
    if(state.knowledge.selectedId===noteId){
      state.knowledge.current.latestAnalysis=result;
      if(box)box.innerHTML=renderKnowledgeAnalysis(result,'本次 AI 分析',result.provider);
    }
  }catch(e){
    if(box)box.innerHTML=`<div class="auth-error">${esc(e.message||'AI 分析失败')}</div>`;
    toast('AI 分析失败：'+(e.message||'请重试'));
  }
}

function showImportKnowledgeDocument(){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可导入课件');return;}
  const courses=state.data.courses||[];
  if(!courses.length){toast('暂无可导入的课程');return;}
  const currentCourse=state.knowledge.current?.course_id||'';
  const options=courses.map(course=>`<option value="${esc(course.id)}" ${course.id===currentCourse?'selected':''}>${esc(course.name||course.title||course.id)}</option>`).join('');
  openModal('导入课件片段',`
    <div class="auth-tip">粘贴课件片段 JSON，保存后可在知识点来源中按文档或片段 ID 关联。</div>
    <div class="auth-field"><label for="kbImportCourse">课程</label><select id="kbImportCourse">${options}</select></div>
    <div class="auth-field"><label for="kbImportTitle">课件标题</label><input id="kbImportTitle" placeholder="例如：马克思主义基本原理 · 第三章"></div>
    <div class="auth-field"><label for="kbImportSource">来源</label><input id="kbImportSource" placeholder="例如：课程教材、教师课件"></div>
    <div class="auth-field"><label for="kbImportVersion">版本</label><input id="kbImportVersion" placeholder="例如：2026 秋季版"></div>
    <div class="auth-field"><label for="kbImportPassages">课件片段 passages JSON</label><textarea id="kbImportPassages" rows="9" placeholder='[{"chapter":"第三章","title":"实践与认识","slide":12,"text":"课件正文…"}]'></textarea></div>
    <div id="kbImportError" class="auth-error" role="alert"></div>`,
    `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button id="kbImportSubmit" class="btn btn-primary" onclick="importKnowledgeDocument()">导入并刷新</button>`,{size:'lg'});
}

async function importKnowledgeDocument(){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可导入课件');return;}
  const courseId=$('#kbImportCourse')?.value;
  const title=$('#kbImportTitle')?.value.trim();
  const source=$('#kbImportSource')?.value.trim()||'';
  const version=$('#kbImportVersion')?.value.trim()||'';
  const passagesText=$('#kbImportPassages')?.value||'';
  const fail=message=>knowledgeSetStatus('#kbImportError',message,true);
  if(!courseId){fail('请选择课程');return;}
  if(!title){fail('请填写课件标题');return;}
  let passages;
  try{passages=JSON.parse(passagesText);}catch(e){fail('passages JSON 格式不正确：'+(e.message||'请检查'));return;}
  if(!Array.isArray(passages)){fail('passages 必须是 JSON 数组');return;}
  for(let index=0;index<passages.length;index++){
    const passage=passages[index];
    if(!passage||typeof passage!=='object'||Array.isArray(passage)||!String(passage.text||'').trim()){
      fail(`第 ${index+1} 个课件片段必须包含非空 text 字段`);return;
    }
  }
  const button=$('#kbImportSubmit');if(button){button.disabled=true;button.textContent='导入中…';}
  try{
    const document=await api('/api/knowledge/documents',{method:'POST',body:JSON.stringify({courseId,title,source,version,passages})});
    closeModal();
    try{
      await loadKnowledge(true);
      if(state.knowledge.selectedId)await selectKnowledgeNote(state.knowledge.selectedId,false);
    }catch(e){toast('课件已导入，但知识点刷新失败：'+(e.message||'请重试'));}
    try{
      const data=await api('/api/knowledge/documents');
      state.knowledge.documents=data.items||[];
    }catch(e){/* 导入已成功，文档列表刷新失败不阻断提示 */}
    toast(`课件“${document.title||title}”已导入`);
  }catch(e){
    fail(e.message||'导入失败，请重试');
    if(button){button.disabled=false;button.textContent='导入并刷新';}
  }
}

async function showKnowledgeVersionsSources(trigger){
  const note=state.knowledge.current;
  const noteId=state.knowledge.selectedId;
  if(!noteId){toast('请先选择或保存一个知识点');return;}
  const panel=$('#kbVersionsSourcesDisclosure');
  if(!panel)return;
  const disclosureTrigger=trigger||panel.querySelector(':scope > .inline-disclosure-body > .inline-disclosure-toggle');
  if(disclosureTrigger?.getAttribute('aria-expanded')!=='true')toggleInlineDisclosure('kbVersionsSourcesDisclosure',disclosureTrigger);
  const canEdit=knowledgeCanEdit();
  knowledgeSetStatus('#kbVersionsSourcesError','正在加载版本历史…');
  try{
    const data=await api(`/api/knowledge/notes/${encodeURIComponent(noteId)}/revisions`);
    if(state.knowledge.selectedId!==noteId)return;
    note.revisions=(data.items||[]).slice(0,20);
    const editorRevisions=$('#kbRevisions');if(editorRevisions)editorRevisions.innerHTML=renderKnowledgeRevisionSection(note,canEdit);
    const error=$('#kbVersionsSourcesError');if(error)error.textContent='';
  }catch(e){knowledgeSetStatus('#kbVersionsSourcesError',e.message||'版本历史加载失败',true);}
}

function showAddKnowledgeSource(trigger){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可添加来源');return;}
  const noteId=state.knowledge.selectedId;if(!noteId){toast('请先保存知识点');return;}
  const versionsPanel=$('#kbVersionsSourcesDisclosure');
  if(versionsPanel?.hidden){
    const versionsTrigger=versionsPanel.querySelector(':scope > .inline-disclosure-body > .inline-disclosure-toggle');
    toggleInlineDisclosure('kbVersionsSourcesDisclosure',versionsTrigger);
  }
  const panel=$('#kbAddSourceDisclosure');
  if(!panel)return;
  panel.hidden=false;
  const addTrigger=trigger||panel.parentElement.querySelector('.inline-disclosure-toggle');
  addTrigger?.setAttribute('aria-expanded','true');
  knowledgeSetStatus('#kbSourceError','');
  setTimeout(()=>$('#kbSourceType')?.focus(),0);
}

async function addKnowledgeSource(){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可添加来源');return;}
  const noteId=state.knowledge.selectedId;if(!noteId)return;
  const sourceType=$('#kbSourceType')?.value;
  const sourceId=$('#kbSourceId')?.value.trim();
  const label=$('#kbSourceLabel')?.value.trim()||'';
  const fail=message=>knowledgeSetStatus('#kbSourceError',message,true);
  if(!Object.prototype.hasOwnProperty.call(KNOWLEDGE_SOURCE_TYPE_LABELS,sourceType)){fail('请选择有效的来源类型');return;}
  if(!sourceId){fail('请填写来源 ID');return;}
  const button=$('#kbSourceSubmit');if(button)button.disabled=true;
  try{
    const note=await api(`/api/knowledge/notes/${encodeURIComponent(noteId)}/sources`,{method:'POST',body:JSON.stringify({sourceType,sourceId,label})});
    if(state.knowledge.selectedId===noteId){
      state.knowledge.current={...state.knowledge.current,...note};
      const box=$('#kbSources');if(box)box.innerHTML=renderKnowledgeSourceSection(state.knowledge.current,true);
    }
    toast('来源已添加');
  }catch(e){
    fail(e.message||'来源添加失败');
    if(button)button.disabled=false;
  }
}

async function removeKnowledgeSource(sourceId){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可删除来源');return;}
  const noteId=state.knowledge.selectedId;if(!noteId||!sourceId)return;
  const source=(state.knowledge.current?.sources||[]).find(item=>String(item.source_id)===String(sourceId));
  if(!await appConfirm({title:'移除知识来源',message:'确定移除来源“'+(source?.label||sourceId)+'”吗？',confirmText:'移除来源',danger:true}))return;
  try{
    const note=await api(`/api/knowledge/notes/${encodeURIComponent(noteId)}/sources/${encodeURIComponent(sourceId)}`,{method:'DELETE'});
    if(state.knowledge.selectedId===noteId){
      state.knowledge.current={...state.knowledge.current,...note};
      const box=$('#kbSources');if(box)box.innerHTML=renderKnowledgeSourceSection(state.knowledge.current,true);
    }
    toast('来源已删除');
  }catch(e){toast('来源删除失败：'+(e.message||'请重试'));}
}

async function restoreKnowledgeRevision(revisionId){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可恢复版本');return;}
  const noteId=state.knowledge.selectedId;if(!noteId||!revisionId)return;
  const revision=(state.knowledge.current?.revisions||[]).find(item=>item.id===revisionId);
  if(!await appConfirm({title:'恢复知识点版本',message:'恢复到版本 '+(revision?.revision||'')+' 后，当前编辑内容将被覆盖。确定恢复吗？',confirmText:'恢复版本',danger:true}))return;
  try{
    const note=await api(`/api/knowledge/notes/${encodeURIComponent(noteId)}/revisions/${encodeURIComponent(revisionId)}/restore`,{method:'POST'});
    if(state.knowledge.selectedId===noteId){
      state.knowledge.current=note;
      const item=state.knowledge.notes.find(note=>note.id===noteId);
      if(item)Object.assign(item,{title:note.title,folder:note.folder,tags:note.tags,updated_at:note.updated_at});
      renderKnowledgeEditor(note);
      try{await refreshKnowledgeGraphData();}catch(e){}
    }
    toast('版本已恢复');
  }catch(e){toast('版本恢复失败：'+(e.message||'请重试'));}
}

async function refreshKnowledgeAttachments(noteId){
  const params=new URLSearchParams({entityType:'knowledge_note',entityId:noteId});
  const data=await api(`/api/files?${params}`);
  if(state.knowledge.selectedId===noteId){
    state.knowledge.current.attachments=data.items||[];
    const box=$('#kbAttachments');if(box)box.innerHTML=renderKnowledgeAttachmentSection(state.knowledge.current,knowledgeCanEdit());
  }
}

async function uploadKnowledgeAttachment(){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可上传附件');return;}
  const noteId=state.knowledge.selectedId;if(!noteId){toast('请先保存知识点');return;}
  const input=$('#kbAttachmentFile');
  const file=input?.files?.[0];
  if(!file){knowledgeSetStatus('#kbAttachmentStatus','请先选择文件',true);return;}
  if(!file.size){knowledgeSetStatus('#kbAttachmentStatus','文件内容为空，请重新选择',true);return;}
  if(file.size>8*1024*1024){knowledgeSetStatus('#kbAttachmentStatus','文件大小不能超过 8MB',true);toast('文件大小不能超过 8MB');return;}
  const button=$('#kbUploadAttachmentBtn');if(button)button.disabled=true;
  knowledgeSetStatus('#kbAttachmentStatus','正在读取并上传附件…');
  try{
    const dataBase64=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>{
        const result=String(reader.result||'');
        const comma=result.indexOf(',');
        resolve(comma>=0?result.slice(comma+1):result);
      };
      reader.onerror=()=>reject(new Error('文件读取失败，请重试'));
      reader.onabort=()=>reject(new Error('文件读取已取消'));
      reader.readAsDataURL(file);
    });
    if(!dataBase64)throw new Error('文件内容为空，请重新选择');
    await api('/api/files',{method:'POST',body:JSON.stringify({name:file.name,mime:file.type||'application/octet-stream',dataBase64,entityType:'knowledge_note',entityId:noteId})});
    if(input)input.value='';
    let refreshed=true;
    try{await refreshKnowledgeAttachments(noteId);}catch(e){refreshed=false;toast('附件已上传，但列表刷新失败：'+(e.message||'请重试'));}
    knowledgeSetStatus('#kbAttachmentStatus',refreshed?'附件上传成功':'附件已上传，但列表刷新失败',!refreshed);
    toast('附件上传成功');
  }catch(e){
    knowledgeSetStatus('#kbAttachmentStatus',e.message||'附件上传失败，请重试',true);
    toast('附件上传失败：'+(e.message||'请重试'));
  }finally{if(button&&button.isConnected)button.disabled=false;}
}

async function deleteKnowledgeAttachment(fileId){
  if(!knowledgeCanEdit()){toast('仅教师或管理员可删除附件');return;}
  const noteId=state.knowledge.selectedId;if(!noteId||!fileId)return;
  const file=(state.knowledge.current?.attachments||[]).find(item=>item.id===fileId);
  if(!await appConfirm({title:'删除知识附件',message:'确定删除附件“'+(file?.name||fileId)+'”吗？',confirmText:'删除附件',danger:true}))return;
  try{
    await api(`/api/files/${encodeURIComponent(fileId)}`,{method:'DELETE'});
    try{await refreshKnowledgeAttachments(noteId);}catch(e){toast('附件已删除，但列表刷新失败：'+(e.message||'请重试'));}
    toast('附件已删除');
  }catch(e){toast('附件删除失败：'+(e.message||'请重试'));}
}

function showKnowledgeGraph(){
  openModal('实时知识网络','<div id="kbGraphModal" class="kg-network-host"></div>','',{size:'xl'});
  setTimeout(()=>openLiveKnowledgeGraph('kbGraphModal'),0);
}

/* ---------------- 知识原件：发布可见、管理员直传与管理 ---------------- */
const KNOWLEDGE_RESOURCE_STATUS_LABELS={draft:'草稿',published:'已发布',withdrawn:'已撤回',archived:'已归档'};
const KNOWLEDGE_RESOURCE_KIND_LABELS={courseware:'课件',textbook:'教材',syllabus:'课程标准'};
let knowledgeResourceList={items:[],status:'',loading:false,error:''};
let knowledgeResourceListRequest=0;
let knowledgeResourceUpload=null;

function knowledgeResourceIsAdmin(){return state.auth&&state.role==='admin';}
function knowledgeResourceId(resource){return resource?.id||resource?.resourceId||'';}
function knowledgeResourceStatus(resource){return resource?.status||'draft';}
function knowledgeResourceFileName(resource){return resource?.originalFileName||resource?.fileName||resource?.file_name||resource?.name||'知识原件';}
function knowledgeResourceUrl(resource,disposition='attachment'){
  const id=knowledgeResourceId(resource);
  if(disposition==='inline'){
    return safeKnowledgeDownloadUrl(resource?.resourceInlineUrl||resource?.inlineDownloadUrl)||(id?`/api/knowledge/resources/${encodeURIComponent(id)}/download?disposition=inline`:'');
  }
  return safeKnowledgeDownloadUrl(resource?.resourceDownloadUrl||resource?.downloadUrl)||(id?`/api/knowledge/resources/${encodeURIComponent(id)}/download?disposition=attachment`:'');
}
function knowledgeResourceDownloadLink(resource,disposition='attachment'){
  const url=knowledgeResourceUrl(resource,disposition);if(!url)return '';
  const name=knowledgeResourceFileName(resource);
  return `<a class="btn btn-ghost btn-sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer" ${disposition==='attachment'?`download="${esc(name)}"`:''}>${ico(disposition==='inline'?'eye':'download')}${disposition==='inline'?'查看原件':'下载原件'}</a>`;
}
function knowledgeResourceItems(data){
  const items=Array.isArray(data)?data:Array.isArray(data?.items)?data.items:Array.isArray(data?.resources)?data.resources:[];
  return items.filter(item=>item&&typeof item==='object'&&!Array.isArray(item));
}
function renderKnowledgeResourceList(){
  const list=knowledgeResourceList,isAdmin=knowledgeResourceIsAdmin();
  const filter=isAdmin?`<select id="kbResourceStatusFilter" class="kb-search" aria-label="按状态筛选知识原件" onchange="selectKnowledgeResourceStatus(this.value)">
    <option value="">全部状态</option>${Object.entries(KNOWLEDGE_RESOURCE_STATUS_LABELS).map(([value,label])=>`<option value="${value}" ${list.status===value?'selected':''}>${label}</option>`).join('')}</select>`:'';
  const itemsHtml=list.loading
    ?'<div class="empty" style="padding:28px" role="status">正在加载知识原件…</div>'
    :list.items.length?list.items.map(resource=>{
      const id=knowledgeResourceId(resource),status=knowledgeResourceStatus(resource),published=status==='published',official=resource.tenantId===undefined;
      return `<div class="list-row">
        <div class="lr-main"><div class="lr-title">${esc(resource.title||'未命名知识原件')}</div>
        <div class="lr-sub">${esc(KNOWLEDGE_RESOURCE_KIND_LABELS[resource.kind]||resource.kind||'未分类')} · 版本 ${esc(resource.version||'—')} · ${esc(knowledgeFileSize(resource.sizeBytes??resource.size_bytes??resource.fileSize))} · ${esc(knowledgeDateTime(resource.updated_at||resource.updatedAt))}</div>
        <div class="small muted">${esc(knowledgeResourceFileName(resource))} · ${Array.isArray(resource.passages)?resource.passages.length:Number(resource.passageCount)||0} 条片段${official?' · 官方共享，只读':''}</div></div>
        <div class="pill-row"><span class="tag ${published?'green':status==='withdrawn'?'gray':'gold'}">${esc(KNOWLEDGE_RESOURCE_STATUS_LABELS[status]||status)}</span>
        ${official?'<span class="tag gray">官方共享·只读</span>':''}
        ${published?knowledgeResourceDownloadLink(resource,'inline'):''}
        ${published?knowledgeResourceDownloadLink(resource,'attachment'):''}
        ${isAdmin&&!official?(status==='published'?`<button class="btn btn-ghost btn-sm" onclick="setKnowledgeResourcePublication(${kbJsArg(id)},'withdraw')">撤回</button>`:`<button class="btn btn-ghost btn-sm" onclick="setKnowledgeResourcePublication(${kbJsArg(id)},'publish')">发布</button>`):''}
        ${isAdmin&&!official&&status!=='published'?`<button class="btn btn-danger btn-sm" onclick="deleteKnowledgeResource(${kbJsArg(id)})">删除</button>`:''}</div>
      </div>`;
    }).join(''):`<div class="empty" style="padding:28px">暂无${isAdmin?'知识原件':'已发布知识原件'}</div>`;
  const body=`
    <div class="auth-tip">${isAdmin?'可上传知识原件、维护 passages 与章节，并控制草稿、发布和撤回。':'这里展示已发布的知识原件，所有登录用户均可查看和下载。'}</div>
    ${filter?`<div class="pill-row mb8">${filter}</div>`:''}
    ${list.error?`<div class="auth-error" role="alert">${esc(list.error)} <button type="button" class="btn btn-ghost btn-sm" onclick="loadKnowledgeResources()">重新加载</button></div>`:''}
    <div id="kbResourceListBody">${itemsHtml}</div>`;
  const root=$('#modalRoot'),modal=root?.querySelector('.modal');
  if(!modal)return;
  const content=modal.querySelector('.modal-body'),foot=modal.querySelector('.modal-foot');
  content.innerHTML=body;
  foot.innerHTML=`${isAdmin?'<button type="button" class="btn btn-primary" onclick="showKnowledgeResourceUpload()">'+ico('plus')+'上传原件</button>':''}<button type="button" class="btn btn-ghost" onclick="closeModal()">关闭</button>`;
}
async function loadKnowledgeResources(errorMessage=''){
  const request=++knowledgeResourceListRequest,isAdmin=knowledgeResourceIsAdmin();
  knowledgeResourceList.loading=true;knowledgeResourceList.error='';
  renderKnowledgeResourceList();
  const status=isAdmin?knowledgeResourceList.status:'published';
  try{
    const data=await api('/api/knowledge/resources'+(status?`?status=${encodeURIComponent(status)}`:''));
    if(request!==knowledgeResourceListRequest)return;
    knowledgeResourceList.items=knowledgeResourceItems(data);knowledgeResourceList.loading=false;knowledgeResourceList.error=errorMessage;
  }catch(error){
    if(request!==knowledgeResourceListRequest)return;
    knowledgeResourceList.loading=false;knowledgeResourceList.items=[];knowledgeResourceList.error=errorMessage||('知识原件加载失败：'+(error.message||'请重试'));
  }
  renderKnowledgeResourceList();
}
async function showKnowledgeResources(errorMessage=''){
  if(!state.auth)return;
  if(!knowledgeResourceIsAdmin())knowledgeResourceList.status='';
  openModal('知识原件','<div class="empty" style="padding:28px" role="status">正在加载知识原件…</div>','<button type="button" class="btn btn-ghost" onclick="closeModal()">关闭</button>',{size:'xl'});
  await loadKnowledgeResources(errorMessage);
}
function selectKnowledgeResourceStatus(status){
  if(!knowledgeResourceIsAdmin())return;
  knowledgeResourceList.status=status;
  loadKnowledgeResources();
}
async function setKnowledgeResourcePublication(id,action){
  if(!knowledgeResourceIsAdmin()){toast('仅管理员可管理知识原件');return;}
  if(!id||!['publish','withdraw'].includes(action))return;
  const resource=knowledgeResourceList.items.find(item=>String(knowledgeResourceId(item))===String(id));
  if(resource?.tenantId===undefined){toast('官方共享知识资源只读');return;}
  if(action==='withdraw'&&!await appConfirm({title:'撤回知识原件',message:'撤回后，学生将不能查看或下载“'+(resource?.title||id)+'”。确定撤回吗？',confirmText:'撤回原件'})){
    await showKnowledgeResources();return;
  }
  try{
    await api(`/api/knowledge/resources/${encodeURIComponent(id)}/${action}`,{method:'POST',body:'{}'});
    await NotificationStream.refreshWorkspace();
    await showKnowledgeResources();
    toast(action==='publish'?'知识原件已发布':'知识原件已撤回');
  }catch(error){await showKnowledgeResources((action==='publish'?'发布':'撤回')+'失败：'+(error.message||'请重试'));}
}
async function deleteKnowledgeResource(id){
  if(!knowledgeResourceIsAdmin()){toast('仅管理员可删除知识原件');return;}
  if(!id)return;
  const resource=knowledgeResourceList.items.find(item=>String(knowledgeResourceId(item))===String(id));
  if(resource?.tenantId===undefined){toast('官方共享知识资源只读');return;}
  if(!await appConfirm({title:'删除知识原件',message:'删除后，关联的 passages 与下载入口也会移除。确定删除“'+(resource?.title||id)+'”吗？',confirmText:'删除原件',danger:true})){
    await showKnowledgeResources();return;
  }
  try{
    await api(`/api/knowledge/resources/${encodeURIComponent(id)}`,{method:'DELETE'});
    await NotificationStream.refreshWorkspace();
    await showKnowledgeResources();toast('知识原件已删除');
  }catch(error){await showKnowledgeResources('删除失败：'+(error.message||'请重试'));}
}

function showKnowledgeResourceUpload(){
  if(!knowledgeResourceIsAdmin()){toast('仅管理员可上传知识原件');return;}
  knowledgeResourceUpload=null;
  openModal('上传知识原件',`
    <form id="kbResourceUploadForm" onsubmit="event.preventDefault();startKnowledgeResourceUpload()">
      <div class="auth-tip">原件将直传至文件服务，上传并确认完成后才会保存知识资源。passages 用于检索与 AI 依据，至少需要一条包含 text 的片段。</div>
      <div class="auth-field"><label for="kbResourceFile">知识原件</label><input id="kbResourceFile" type="file" required onchange="updateKnowledgeResourceFile(this)"><div id="kbResourceFileInfo" class="small muted mt8" role="status"></div></div>
      <div class="auth-field"><label for="kbResourceTitle">标题</label><input id="kbResourceTitle" required placeholder="例如：习近平新时代中国特色社会主义思想概论课件"></div>
      <div class="auth-field"><label for="kbResourceKind">类型</label><select id="kbResourceKind" required>${Object.entries(KNOWLEDGE_RESOURCE_KIND_LABELS).map(([value,label])=>`<option value="${value}">${label}（${value}）</option>`).join('')}</select></div>
      <div class="auth-field"><label for="kbResourceVersion">版本</label><input id="kbResourceVersion" required placeholder="例如：2026 秋季版"></div>
      <div class="auth-field"><label for="kbResourcePassages">passages JSON</label><textarea id="kbResourcePassages" rows="8" required placeholder='[{"chapter":"第三章","title":"实践与认识","slide":12,"text":"课件正文…"}]'></textarea></div>
      <div class="auth-field"><label for="kbResourceChapters">章节 JSON（可选）</label><textarea id="kbResourceChapters" rows="3" placeholder='[{"code":"第三章","title":"实践与认识","slideCount":12}]'></textarea></div>
      <label class="check-row"><input id="kbResourcePublishNow" type="checkbox"> 上传完成后直接发布</label>
      <div id="kbResourceUploadError" class="auth-error" role="alert"></div>
    </form>`,
    '<button type="button" class="btn btn-ghost" onclick="showKnowledgeResources()">返回列表</button><button id="kbResourceUploadSubmit" type="submit" form="kbResourceUploadForm" class="btn btn-primary">开始直传</button>',{size:'lg'});
}
function updateKnowledgeResourceFile(input){
  const file=input?.files?.[0],info=$('#kbResourceFileInfo');if(!info)return;
  if(!file){info.textContent='';return;}
  info.textContent=`已选择：${file.name}（${knowledgeFileSize(file.size)}）`;
  const title=$('#kbResourceTitle');
  if(title&&!title.value.trim())title.value=file.name.replace(/\.[^.]+$/,'');
}
async function startKnowledgeResourceUpload(){
  if(!knowledgeResourceIsAdmin()){toast('仅管理员可上传知识原件');return;}
  const input=$('#kbResourceFile'),file=input?.files?.[0],errorBox=$('#kbResourceUploadError');
  const fail=message=>{if(errorBox)errorBox.textContent=message;};
  if(!file){fail('请选择知识原件');return;}
  if(!Number.isFinite(file.size)||file.size<=0){fail('文件内容为空，请重新选择');return;}
  const title=$('#kbResourceTitle')?.value.trim()||'',kind=$('#kbResourceKind')?.value.trim()||'',version=$('#kbResourceVersion')?.value.trim()||'';
  if(!title){fail('请填写标题');return;}if(!kind){fail('请填写类型');return;}if(!version){fail('请填写版本');return;}
  let passages;
  try{passages=JSON.parse($('#kbResourcePassages')?.value||'');}catch(error){fail('passages JSON 格式不正确：'+(error.message||'请检查'));return;}
  if(!Array.isArray(passages)||!passages.length){fail('passages 必须是非空 JSON 数组');return;}
  for(let index=0;index<passages.length;index++){
    const passage=passages[index];
    if(!passage||typeof passage!=='object'||Array.isArray(passage)||!String(passage.text||'').trim()){fail(`第 ${index+1} 个 passage 必须是包含非空 text 的对象`);return;}
  }
  let chapters=[];
  const chaptersText=$('#kbResourceChapters')?.value.trim()||'';
  if(chaptersText){
    try{chapters=JSON.parse(chaptersText);}catch(error){fail('章节 JSON 格式不正确：'+(error.message||'请检查'));return;}
    if(!Array.isArray(chapters)){fail('章节 JSON 必须是数组');return;}
    for(let index=0;index<chapters.length;index++){
      const chapter=chapters[index];
      if(!chapter||typeof chapter!=='object'||Array.isArray(chapter)||!String(chapter.code||'').trim()){fail(`第 ${index+1} 个章节必须是包含 code 的对象`);return;}
    }
  }
  knowledgeResourceUpload={file,title,kind,version,passages,chapters,publishNow:$('#kbResourcePublishNow')?.checked===true,phase:'intent',message:'',progress:0,uploaded:false,fileId:'',intent:null,busy:false,error:''};
  openModal('上传知识原件','<div role="status">正在准备直传…</div>','');
  await uploadKnowledgeResource();
}
function uploadKnowledgeFileDirect(file,upload,onProgress){
  return new Promise((resolve,reject)=>{
    if(!upload?.url)throw new Error('上传凭证缺少目标地址');
    const method=String(upload.method||'PUT').toUpperCase();
    if(!['PUT','POST'].includes(method))throw new Error('上传凭证中的请求方法不受支持');
    let target;try{target=new URL(upload.url,window.location.href);}catch{throw new Error('上传凭证中的目标地址无效');}
    if(!['http:','https:'].includes(target.protocol))throw new Error('上传凭证中的目标地址无效');
    const xhr=new XMLHttpRequest();
    xhr.open(method,target.href,true);xhr.withCredentials=false;xhr.timeout=300000;
    for(const [name,value] of Object.entries(upload.headers||{}))xhr.setRequestHeader(name,String(value));
    xhr.upload.onprogress=event=>{if(event.lengthComputable)onProgress?.(Math.min(100,Math.round(event.loaded/event.total*100)));};
    xhr.onload=()=>{
      if(xhr.status>=200&&xhr.status<300){resolve();return;}
      let message='文件服务拒绝上传';let data;
      try{data=JSON.parse(xhr.responseText);}catch{}
      if(data?.error||data?.message)message=data.error||data.message;
      const error=new Error(message);error.status=xhr.status;reject(error);
    };
    xhr.onerror=()=>reject(new Error('无法连接文件服务，请检查网络后重试'));
    xhr.ontimeout=()=>reject(new Error('上传超时，请重试'));
    xhr.onabort=()=>reject(new Error('上传已取消'));
    xhr.send(file);
  });
}
const KNOWLEDGE_RESOURCE_UPLOAD_STEPS={intent:'申请上传凭证',upload:'上传原件',complete:'确认文件接收',create:'保存知识资源'};
function renderKnowledgeResourceUploadProgress(){
  const job=knowledgeResourceUpload,root=$('#modalRoot'),modal=root?.querySelector('.modal');if(!job||!modal)return;
  const steps=Object.entries(KNOWLEDGE_RESOURCE_UPLOAD_STEPS),current=steps.findIndex(([key])=>key===job.phase);
  const stageHtml=steps.map(([key,label],index)=>{
    const done=index<current||(key==='upload'&&job.uploaded&&current>index),failed=key===job.phase&&job.error,active=key===job.phase&&!job.error;
    return `<div class="list-row"><span class="lr-mark ${failed?'red':done?'':''}">${done?ico('check'):index+1}</span><div class="lr-main"><div class="lr-title">${esc(label)}</div><div class="lr-sub">${esc(failed?'失败':done?'已完成':active?(job.message||'处理中…'):'等待上一步完成')}</div></div></div>`;
  }).join('');
  modal.querySelector('.modal-body').innerHTML=`
    <div class="auth-tip">正在处理“${esc(job.title)}”。只有文件服务确认接收且知识资源保存成功后，才会显示成功。</div>
    <div id="kbResourceUploadStatus" role="status" aria-live="polite">${stageHtml}
      ${job.phase==='upload'?`<progress max="100" value="${job.progress}" style="width:100%"></progress><div class="small muted mt8">上传进度：${job.progress}%</div>`:''}
    </div>
    ${job.error?`<div class="auth-error" role="alert">${esc(job.error)}</div>`:''}
    <div class="small muted mt8">文件：${esc(job.file.name)} · ${esc(knowledgeFileSize(job.file.size))}<br>类型：${esc(job.kind)} · 版本：${esc(job.version)} · ${job.publishNow?'保存后直接发布':'保存为草稿'}</div>`;
  modal.querySelector('.modal-foot').innerHTML=job.error
    ?`<button type="button" class="btn btn-ghost" onclick="showKnowledgeResources()">返回列表</button><button id="kbResourceUploadRetry" type="button" class="btn btn-primary" onclick="uploadKnowledgeResource(true)">${job.phase==='create'?'重试保存':'重试上传'}</button>`
    :`<button type="button" class="btn btn-primary" disabled>${job.busy?'处理中…':'请稍候'}</button>`;
  if(job.error)setTimeout(()=>$('#kbResourceUploadRetry')?.focus(),0);
}
async function uploadKnowledgeResource(retry=false){
  const job=knowledgeResourceUpload;if(!job||job.busy)return;
  if(!knowledgeResourceIsAdmin()){job.error='当前账号已无权上传知识原件';renderKnowledgeResourceUploadProgress();return;}
  if(!retry&&job.phase!=='intent')return;
  job.busy=true;job.error='';
  try{
    if(job.phase==='intent'){
      job.message='正在向平台申请上传凭证…';renderKnowledgeResourceUploadProgress();
      job.intent=await Files.createUploadIntent(job.file);
      if(!job.intent?.fileId||!job.intent?.upload?.url)throw new Error('平台返回的上传凭证不完整');
      const maxBytes=Number(job.intent.maxBytes);
      if(Number.isFinite(maxBytes)&&maxBytes>0&&job.file.size>maxBytes)throw new Error(`文件超过服务端允许的 ${knowledgeFileSize(maxBytes)} 上限`);
      job.fileId=job.intent.fileId;job.phase='upload';job.progress=0;
    }
    if(job.phase==='upload'){
      job.message='正在直传原件…';renderKnowledgeResourceUploadProgress();
      await uploadKnowledgeFileDirect(job.file,job.intent.upload,progress=>{
        job.progress=progress;
        const bar=$('#kbResourceUploadStatus progress'),label=$('#kbResourceUploadStatus .small.muted');
        if(bar)bar.value=progress;if(label)label.textContent=`上传进度：${progress}%`;
      });
      job.uploaded=true;job.phase='complete';
    }
    if(job.phase==='complete'){
      job.message='正在确认文件服务已完整接收…';renderKnowledgeResourceUploadProgress();
      await Files.completeUpload(job.fileId,{sizeBytes:job.file.size});
      job.phase='create';
    }
    if(job.phase==='create'){
      job.message='正在保存标题、passages 与章节…';renderKnowledgeResourceUploadProgress();
      const data=await api('/api/knowledge/resources',{method:'POST',body:JSON.stringify({
        fileId:job.fileId,title:job.title,kind:job.kind,version:job.version,passages:job.passages,
        ...(job.chapters.length?{chapters:job.chapters}:{}),publishNow:job.publishNow,
      })});
      const resource=data?.resource||data;
      job.busy=false;knowledgeResourceUpload=null;
      closeModal();
      const published=resource?.status==='published'||(!resource?.status&&job.publishNow);
      toast(published?'知识原件已上传并发布':'知识原件已上传并保存为草稿');
      try{state.data=await DB.loadAll();await loadKnowledge(true);}catch(error){toast('知识原件已保存，但知识库刷新失败：'+(error.message||'请重试'));}
    }
  }catch(error){
    const failedPhase=job.phase;
    const expired=(failedPhase==='upload'&&[401,403,410].includes(Number(error.status)))
      ||(failedPhase==='complete'&&(Number(error.status)===410||['UPLOAD_INTENT_EXPIRED','UPLOAD_INTENT_CLOSED'].includes(error.code)));
    if(expired){job.phase='intent';job.fileId='';job.intent=null;job.uploaded=false;job.progress=0;}
    job.busy=false;job.error=(failedPhase==='upload'?'原件上传失败：':failedPhase==='create'?'知识资源保存失败：':'知识原件处理失败：')+(error.message||'请重试')+(expired?' 上传凭证已失效，重试时将重新申请。':'');
    renderKnowledgeResourceUploadProgress();
  }
}
