import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import vm from 'node:vm';

const workspace = readFileSync(new URL('../public/assets/workspace.css', import.meta.url), 'utf8');
const base = readFileSync(new URL('../public/assets/style.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const fieldwork = readFileSync(new URL('../public/assets/app.learning.fieldwork.js', import.meta.url), 'utf8');
const learning = readFileSync(new URL('../public/assets/app.learning.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/assets/app.js', import.meta.url), 'utf8');
const cloud = readFileSync(new URL('../public/assets/cloud.js', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../public/assets/app.admin.js', import.meta.url), 'utf8');
const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
const notifications = readFileSync(new URL('../public/assets/app.notifications.js', import.meta.url), 'utf8');
const knowledge = readFileSync(new URL('../public/assets/app.knowledge.js', import.meta.url), 'utf8');
const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
const graph = readFileSync(new URL('../public/assets/app.graph.js', import.meta.url), 'utf8');
const contract = readFileSync(new URL('../docs/前后端并行开发对接契约.md', import.meta.url), 'utf8');

test('工作区按容器空间流动布局，不依赖设备宽度断点', () => {
  assert.match(workspace, /\.workspace-frame\{[^}]*grid-template-columns:var\(--sidebar-size\) minmax\(0,1fr\)/);
  assert.match(workspace, /@container workspace \(inline-size < 52rem\)/);
  assert.match(workspace, /@container page \(inline-size >= 43rem\)/);
  assert.doesNotMatch(workspace + base, /^\s*@media\s*\(\s*(?:min|max)-width\s*:/m);
  assert.doesNotMatch(workspace, /(?:min-width|min-inline-size):\s*320px/);
  assert.match(html, /<div id="workspace" class="workspace" hidden>\s*<div class="workspace-frame">/);
  assert.ok(html.includes('<script defer src="assets/vendor/echarts.min.js"></script>'));
  assert.ok(app.includes('function mountWorkspaceChart(id,option)'));
  assert.ok(app.includes('disposeWorkspaceCharts();'));
});

test('交互容器按任务语义分流，操作使用模态且详情抽屉受控', () => {
  assert.match(app, /function openModal\(title,body,foot,options=\{\}\)/);
  assert.ok(app.includes("const size=['sm','lg','xl'].includes(options.size)"));
  assert.ok(app.includes('function toggleInlineDisclosure(id,trigger)'));
  assert.match(base, /\.inline-disclosure\[hidden\]\{display:none\}/);
  assert.match(workspace, /\.modal\.modal-xl\{inline-size:min\(100%,74rem\)\}/);
  assert.ok(notifications.includes("document.querySelector('#modalRoot .modal-body')"));
  assert.doesNotMatch(notifications, /drawerRoot|closeDrawer/);
  assert.ok(app.includes('function animateModalFromOrigin(modal,origin)'));
  assert.ok(teacher.includes("{size:'lg',origin:trigger}"));
  assert.ok(teacher.includes("openModal(esc('实践报告 · '"));
  assert.ok(teacher.includes('mountInlineDisclosure('));
  assert.equal((teacher.match(/openDrawer\(/g) || []).length, 2, '教师端仅保留来源版本与考勤说明两类详情抽屉');
  assert.ok(knowledge.includes("toggleInlineDisclosure('kbVersionsSourcesDisclosure'"));
  assert.ok(knowledge.includes('official=resource.tenantId===undefined'));
  assert.ok(knowledge.includes('官方共享·只读'));
  assert.ok(knowledge.includes("openModal('实时知识网络'"));
  assert.doesNotMatch(knowledge, /onclick="showKnowledgeGraph\(\)"/);
});

test('知识网络打开笔记在当前页面也会切换编辑器', () => {
  assert.ok(graph.includes('function openKnowledgeNoteWorkspace(noteId)'));
  assert.ok(graph.includes('if(state.page===page)'));
  assert.ok(graph.includes('selectKnowledgeNote(noteId).catch'));
  assert.ok(graph.includes('onOpen: openKnowledgeNoteWorkspace'));
  assert.ok(graph.includes('onclick="openKnowledgeNoteWorkspace(${kbJsArg(noteId)})"'));
});

test('学生端课程知识库仅作为知识图谱详情页', () => {
  assert.doesNotMatch(app, /id:'s-knowledge'/);
  assert.ok(app.includes("const HIDDEN_PAGES={student:['s-knowledge']}"));
  assert.ok(app.includes("id:'t-knowledge'"));
  assert.ok(knowledge.includes("PAGES_S['s-knowledge']=knowledgePageShell"));
  assert.ok(knowledge.includes("state.role==='student'?'知识点详情':'课程知识库'"));
  assert.ok(knowledge.includes('返回知识图谱'));
  assert.ok(student.includes('onOpen:id=>openKnowledgeNoteWorkspace(id)'));
  assert.ok(graph.includes("const page=state.role==='student'?'s-knowledge':'t-knowledge'"));
  assert.doesNotMatch(student, /showKnowledgeNoteDetail/);
});

test('知识库 Markdown 支持引用、有序列表与代码块', () => {
  assert.ok(knowledge.includes('function knowledgeInlineMarkdown'));
  assert.ok(knowledge.includes("html+='<blockquote>'"));
  assert.ok(knowledge.includes('^\\d+[.)]'));
  assert.ok(knowledge.includes('<pre><code>'));
  assert.match(base, /\.kb-preview blockquote\{/);
});

test('知识点内容与知识网络互斥展开', () => {
  assert.ok(knowledge.includes('function toggleKnowledgeNetworkDisclosure(details)'));
  assert.match(knowledge, /<\/details>\s*\$\{head\}/);
  assert.ok(knowledge.includes('id="kbNoteContent"'));
  assert.ok(knowledge.includes("scroll.classList.toggle('is-network-open'"));
  assert.ok(knowledge.includes('function closeKnowledgeNetworkPanel()'));
  assert.ok(knowledge.includes('instance.fitView()'));
  assert.ok(knowledge.includes('kb-network-chevron'));
  assert.ok(knowledge.includes('const contentHasHeading=/<h[1-3][\\s>]/i.test(renderedContent)'));
  assert.ok(knowledge.includes('contentHasHeading?headMetaOnly:headMeta'));
  assert.match(workspace, /\.kb-network-disclosure\[open\]>summary \.kb-network-chevron\{transform:rotate\(180deg\)\}/);
  assert.match(workspace, /\.kb-editor-scroll\.is-network-open \.kb-editor-head,\s*\.kb-editor-scroll\.is-network-open \.kb-note-content\{display:none\}/);
  assert.ok(workspace.includes('.kb-network-disclosure::details-content'));
  assert.ok(workspace.includes('.kb-network-disclosure .kg-network-shell{border:0;border-radius:0}'));
  assert.match(workspace, /\.kb-editor-scroll\.is-network-open \.kb-note-content\{display:none\}/);
  assert.doesNotMatch(base, /\.kb-editor-head\{[^}]*border-bottom/);
});

test('全站页面标题固定且只有主内容区滚动', () => {
  assert.ok(app.includes('function wrapPageContent(html)'));
  assert.ok(app.includes('main.innerHTML=wrapPageContent(pages[pageId]())'));
  assert.match(workspace, /\.workspace-frame\{[^}]*block-size:100dvh;[^}]*overflow:hidden/);
  assert.match(workspace, /\.work-area\{[^}]*block-size:100dvh;[^}]*display:flex;[^}]*flex-direction:column;[^}]*overflow:hidden/);
  assert.match(workspace, /\.main\{[^}]*flex:1;[^}]*min-block-size:0;[^}]*display:flex;[^}]*flex-direction:column;[^}]*overflow:hidden/);
  assert.match(workspace, /\.page-scroll\{[^}]*flex:1;[^}]*min-block-size:0;[^}]*overflow-y:auto/);
  assert.match(workspace, /\.page-head\{flex:none;/);
  assert.match(workspace, /\.sidebar-brand\{[^}]*block-size:var\(--topbar-height\)/);
  assert.match(workspace, /\.topbar\{[^}]*block-size:var\(--topbar-height\)/);
  assert.match(workspace, /\.class-dashboard-grid>\s*\.panel>\s*\.panel-body\{[^}]*overflow-y:auto/);
  assert.ok(teacher.includes('id="dashboardRatesChart"'));
  assert.ok(teacher.includes('id="analyticsDimensionsChart"'));
  assert.ok(teacher.includes('id="analyticsTopicsChart"'));
  assert.ok(teacher.includes('id="practiceRubricChart"'));
  assert.ok(teacher.includes('id="calendarProgressChart"'));
});

test('学情分析使用真实出勤率并展示学生报告分析', () => {
  assert.doesNotMatch(teacher, /出勤汇总/);
  assert.ok(teacher.includes("const rows=[['课堂出勤',Number(rates.attendance)||0]"));
  assert.ok(teacher.includes("formatter:'{c}%'"));
  assert.ok(teacher.includes('analytics.reportAnalyses'));
  assert.ok(teacher.includes('class="student-report-analysis"'));
  assert.ok(teacher.includes('<details class="student-report-analysis"><summary>'));
  assert.ok(teacher.includes('student-report-chevron'));
  assert.ok(workspace.includes('.student-report-analysis'));
  assert.match(workspace, /\.student-report-analysis>summary\{[^}]*cursor:pointer/);
  assert.ok(teacher.includes('id="learningAnalysisPanel"'));
  assert.ok(teacher.includes('learningAnalysisOpenStudentPicker'));
  assert.ok(teacher.includes('analysis-student-picker'));
  assert.ok(teacher.includes('analysis-student-option'));
  assert.ok(teacher.includes('function learningAnalysisGenerate()'));
  assert.ok(teacher.includes('/learning-analysis`'));
  assert.ok(teacher.includes('timeoutMs:240000'));
  assert.ok(teacher.includes("errorGenerate:false"));
  assert.ok(teacher.includes("'重新生成'"));
  assert.ok(teacher.includes('analysis-stage-grid'));
  assert.ok(teacher.includes("stageLabels={pre:'课前',in:'课中',post:'课后'}"));
  assert.ok(workspace.includes('.analysis-stage-card'));
  assert.doesNotMatch(teacher, /份本地报告|指标来自考勤、课前任务、作业、补学与提问数据/);
  assert.ok(teacher.includes("learningAnalysisSelect('${esc(report.studentId)}',true)"));
});

test('学情分析 AI 返回异常时自动重试并暴露可重试错误', () => {
  const source = readFileSync(new URL('../server/services/learning-analysis.mjs', import.meta.url), 'utf8');
  assert.match(source, /for \(let attempt = 0; attempt < 2/);
  assert.match(source, /maxTokens: 4200/);
  assert.match(source, /INVALID_ANALYSIS_RESPONSE/);
  assert.match(source, /返回格式异常，请重试生成/);
  assert.match(source, /JSON\.parse\(raw\.replace/);
});

test('知识网络默认匹配搜索并可切换 AI 检索定位关键词', () => {
  assert.ok(graph.includes('class="btn btn-ghost btn-sm kg-network-ai-toggle"'));
  assert.ok(graph.includes('class="kg-network-search-box"'));
  assert.ok(graph.includes('class="kg-network-ai-submit"'));
  assert.ok(graph.includes("this.aiSubmitButton.addEventListener('click'"));
  assert.match(workspace, /\.kg-network-ai-submit\{position:absolute[^}]*inline-size:28px/);
  assert.ok(graph.includes('请先输入要检索的问题'));
  assert.ok(graph.includes('aria-pressed="false"'));
  assert.ok(graph.includes('AI 检索已开启：输入问题后按 Enter'));
  assert.ok(graph.includes("if (event.key === 'Enter' && this.aiMode)"));
  assert.ok(graph.includes("api('/api/knowledge/ai-search'"));
  assert.ok(graph.includes('data.keywords'));
  assert.ok(graph.includes('new Set(ids.map(String))'));
  assert.ok(graph.includes('this.setFocus(ids)'));
  assert.ok(graph.includes('AI 未定位到匹配知识点'));
  assert.ok(knowledge.includes('knowledgeNoteSearchRequest'));
  assert.ok(knowledge.includes('oncompositionend="searchKnowledgeNotes(this.value)"'));
  assert.ok(knowledge.includes("api(`/api/knowledge/graph?courseId="));
  assert.match(workspace, /\.kg-network-ai-toggle\.is-active\{/);
  assert.match(workspace, /\.kg-network-ai-status\{/);
  assert.match(workspace, /\.kg-network-toolbar \.ts-wrapper\.single \.ts-control\{[^}]*align-items:center/);
});

test('AI 资料依据可追溯到原始课程片段', () => {
  const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  assert.ok(student.includes("source.kind==='knowledge'&&source.passageId"));
  assert.ok(student.includes('class="chat-source-btn"'));
  assert.ok(student.includes('learningOpenKnowledgeResource(this.dataset.sourceId'));
  assert.match(workspace, /\.src \.chat-source-btn\{/);
  assert.ok(readFileSync(new URL('../server/services/ai.mjs', import.meta.url), 'utf8').includes('passageId: hit.id'));
});

test('知识网络嵌入笔记主区且缩放范围为25%到400%', () => {
  assert.ok(graph.includes('const KG_MIN_SCALE = 0.25'));
  assert.ok(graph.includes('const KG_MAX_SCALE = 4'));
  assert.doesNotMatch(graph, /Math\.min\(3\.5, this\.scale/);
  assert.ok(graph.includes('class="kg-network-zoom"'));
  assert.ok(graph.includes('existing.container !== element || !element.isConnected'));
  assert.match(knowledge, /class="kb-editor-scroll"[\s\S]*<\/details>\s*\$\{head\}/);
  assert.ok(knowledge.indexOf('id="kbInlineGraph"') < knowledge.indexOf('id="kbAttachments"'));
  assert.ok(knowledge.indexOf('id="kbAttachments"') < knowledge.indexOf('id="kbVersionsSourcesDisclosure"'));
  assert.ok(knowledge.includes("mountKnowledgeNetwork(graphHost,{chapterIndex:-1,onOpen:openKnowledgeNoteWorkspace})"));
});

test('页面头部操作组右对齐且不被弹性空白撑开', () => {
  assert.match(workspace, /\.head-actions\{flex:0 1 auto;justify-content:flex-end;margin-inline-start:auto\}/);
  assert.match(workspace, /\.head-actions\{min-inline-size:0;flex:0 1 auto\}/);
  assert.doesNotMatch(workspace, /\.head-actions\{min-inline-size:0;flex:1 1 auto\}/);
  assert.doesNotMatch(workspace, /\.page-scroll\{[^}]*scrollbar-gutter/);
});

test('主内容块保持自然高度并由页面滚动区承接溢出', () => {
  assert.match(workspace, /\.page-scroll>:not\(\.kb-layout\)\{flex-shrink:0\}/);
  assert.match(workspace, /\.kb-layout\{flex:1;/);
});

test('侧栏课程选择两行排列且课程名两行左对齐不滚动', () => {
  assert.match(workspace, /\.cb-info\{[^}]*grid-template-columns:minmax\(0,1fr\);[^}]*grid-template-rows:auto auto/);
  assert.ok(app.includes('function updateCurrentCourseMarquee()'));
  assert.ok(app.includes("control.classList.remove('is-marquee')"));
  assert.ok(app.includes('item.replaceChildren(text)'));
  assert.match(workspace, /\.cb-marquee-track\{[^}]*animation:cb-course-marquee/);
  assert.match(workspace, /\.attendance-top-grid\{[^}]*grid-template-columns:minmax\(0,3fr\) minmax\(0,2fr\)/);
  assert.match(workspace, /\.attendance-history \.learning-table-wrap\{[^}]*overflow-y:auto/);
  assert.match(workspace, /\.cb-marquee-copy\{[^}]*white-space:nowrap/);
  assert.match(workspace, /@keyframes cb-course-marquee/);
  assert.match(workspace, /\.cb-info \.ts-wrapper\{[^}]*justify-self:stretch/);
  assert.match(workspace, /\.cb-info \.ts-wrapper\.cb-name\{[^}]*overflow:visible/);
  assert.match(workspace, /\.cb-info \.ts-wrapper\.focus \.ts-control\{[^}]*box-shadow:none/);
  assert.match(workspace, /\.cb-info \.ts-control\{[^}]*justify-content:flex-start/);
  assert.match(workspace, /\.cb-info \.ts-control \.item\{[^}]*-webkit-line-clamp:2/);
  assert.match(workspace, /\.cb-info \.ts-control \.item\{[^}]*white-space:normal/);
  assert.match(workspace, /\.cb-info \.ts-control \.item\{[^}]*text-align:start/);
  assert.match(workspace, /\.cb-info \.ts-wrapper\.single \.ts-control\{[^}]*padding-right:38px/);
  assert.match(workspace, /\.learning-course-picker\{white-space:nowrap\}/);
  assert.match(workspace, /\.learning-course-picker \.ts-wrapper\.single \.ts-control\{[^}]*padding-right:40px/);
  assert.ok(html.includes('class="cb-label-row"'));
  assert.ok(html.indexOf('class="cb-label-row"')<html.indexOf('id="currentCourseId"'));
  assert.match(workspace, /\.course-hero-meta\{[^}]*align-self:flex-end/);
  assert.match(workspace, /\.course-hero-meta\{[^}]*margin-inline-start:auto/);
  assert.match(workspace, /\.course-hero-meta span\{[^}]*font-size:var\(--fs-2\)/);
  assert.match(workspace, /\.course-hero-meta strong\{[^}]*font-size:var\(--fs-3\)/);
  assert.match(workspace, /\.nav-group-title:not\(:first-child\)\{[^}]*border-top:1px solid var\(--line-2\)/);
});

test('知识库默认只读并在主动编辑后展示编辑字段', () => {
  assert.ok(knowledge.includes('const editing=canEdit&&state.knowledge?.editing===true;'));
  assert.ok(knowledge.includes('state.knowledge.editing=false;'));
  assert.doesNotMatch(knowledge, /kb-list-pane|kbNoteList|kbListTitle/);
  assert.match(workspace, /\.kb-layout\{grid-template-columns:clamp\(10rem,24cqi,14rem\) minmax\(0,1fr\)/);
  assert.ok(graph.includes('function applyKnowledgeGraphFilters(filters = {})'));
  assert.match(workspace, /\.kg-network-toolbar\{position:absolute;[^}]*inset-block-end:10px/);
  assert.ok(knowledge.includes('kb-network-only-scroll'));
  assert.ok(knowledge.includes("pane.classList.toggle('is-network-only',networkOnly)"));
  assert.doesNotMatch(knowledge, /kb-editor-empty/);
  assert.match(workspace, /\.kb-editor-scroll\.kb-network-only-scroll\{[^}]*block-size:100%/);
  assert.ok(graph.includes('title="刷新" aria-label="刷新"'));
  assert.match(workspace, /\.kg-network-detail\{max-block-size:calc\(100% - 100px\)\}/);
  assert.match(workspace, /\.chat-wrap\{[^}]*border-radius:calc\(var\(--radius-lg\) - 1px\);[^}]*overflow:hidden/);
  assert.match(workspace, /\.panel:has\(>\.chat-wrap\)\{overflow:hidden\}/);
  assert.match(workspace, /@container network \(inline-size < 36rem\)\{\.kg-network-detail\{max-block-size:calc\(100% - 170px\)\}\}/);
  assert.ok(graph.includes('title="适应视图" aria-label="适应视图"'));
  assert.ok(knowledge.includes('function cancelKnowledgeEdit()'));
  assert.ok(knowledge.includes('state.knowledge.editing=true;'));
  assert.ok(knowledge.includes('${editing?`<textarea id="kbContent"'));
  assert.ok(knowledge.includes('${canEdit&&hasNote&&!editing?`<button class="btn btn-ghost btn-sm" onclick="editKnowledgeNote()"'));
  assert.ok(knowledge.includes('function readKnowledgeLastReadId()'));
  assert.ok(knowledge.includes('rememberKnowledgeLastReadId(id);'));
  assert.doesNotMatch(knowledge, /尚未选择知识点/);
  assert.ok(knowledge.includes('<div class="kb-editor-scroll kb-network-only-scroll">'));
  assert.ok(knowledge.includes('state.knowledge.current=null;'));
  assert.doesNotMatch(knowledge, /graph\.notes\[0\]\?\.id/);
});

test('全站下拉、移动操作收纳与组件权重修正', () => {
  assert.ok(html.includes('assets/vendor/tom-select.css'));
  assert.ok(html.includes('assets/vendor/tom-select.js'));
  assert.ok(app.includes('function enhanceSelects(root=document)'));
  assert.ok(app.includes('let enhancingSelects=false;'));
  assert.ok(app.includes('if(!window.TomSelect||enhancingSelects)return;'));
  assert.ok(app.includes('select.dataset.tomSignature=enhancedSelectSignature(select);'));
  assert.ok(app.indexOf('const existing=enhancedSelects.get(select);')<app.indexOf("if(select.closest('.ts-wrapper'))continue;"));
  assert.ok(app.includes("dropdownParent:'body'"));
  assert.ok(app.includes('function enhanceHeadActions()'));
  assert.ok(app.includes("details.className='head-more'"));
  assert.doesNotMatch(html, /查看当前课程详情/);
  assert.doesNotMatch(html + app + teacher, /⌄/);
  assert.match(workspace, /\.learning-tab\.active\{background:var\(--red\);border-color:var\(--red\);color:#fff/);
  assert.match(workspace, /\.nav-group-title\{[^}]*font-size:13px/);
  assert.match(workspace, /\.user-chip\{[^}]*background:var\(--card\)/);
  assert.match(workspace, /\.notification-badge\{[^}]*min-width:22px/);
  assert.match(workspace, /#notificationBtn>svg\{[^}]*inline-size:21px/);
  assert.match(workspace, /\.notification-popups\{[^}]*position:fixed/);
  assert.match(workspace, /@keyframes notification-pop-in/);
  assert.ok(notifications.includes('function showPopup(item)'));
  assert.ok(notifications.includes('setTimeout(()=>dismissPopup(card),8000)'));
  assert.ok(notifications.includes('root.children.length>=3'));
  assert.ok(notifications.includes('showPopup(item)'));
  assert.match(workspace, /\.ts-wrapper\.single \.ts-control::after/);
  assert.match(workspace, /\.ts-wrapper\.single \.ts-control::after\{[^}]*mask:url\("data:image\/svg\+xml/);
  assert.doesNotMatch(workspace, /\.ts-wrapper\.single \.ts-control::after\{[^}]*border-right/);
  assert.match(workspace, /\.learning-course-picker \.ts-control\{[^}]*display:flex;align-items:center/);
  assert.match(workspace, /\.learning-course-picker \.ts-control\{[^}]*background:var\(--red\)/);
  assert.doesNotMatch(workspace, /\.learning-course-picker \.ts-control\{[^}]*background:var\(--ink\)/);
  assert.match(workspace, /\.learning-course-picker \.ts-control \.item\{[^}]*line-height:1\.5/);
  assert.match(workspace, /\.head-actions>\.btn\{min-block-size:40px;border-radius:var\(--control-radius\)\}/);
  assert.match(workspace, /\.ts-dropdown\{[^}]*border-radius:var\(--control-radius\);[^}]*box-shadow:var\(--shadow-lg\)/);
  assert.match(workspace, /\.ts-wrapper\.focus \.ts-control\{border-color:var\(--red\);box-shadow:none\}/);
  assert.match(workspace, /\.ts-control:focus-visible\{outline:none\}/);
  assert.match(workspace, /\.ts-option\{[^}]*border-radius:var\(--radius-sm\);[^}]*font-size:14px/);
  assert.match(workspace, /\.ts-option\.selected\{background:var\(--red\);color:#fff/);
  assert.doesNotMatch(workspace, /--radius-md/);
  assert.match(workspace, /\.card-actions \.btn-sm,\.card-menu>summary\{[^}]*min-block-size:36px;[^}]*border-radius:var\(--control-radius\)/);
  assert.match(workspace, /\.card-menu>summary\{[^}]*list-style:none/);
  assert.match(workspace, /\.voice-status\{flex:0 0 auto/);
  assert.match(workspace, /\.voice-composer\{flex:1 0 auto/);
  assert.match(workspace, /\.voice-record-panel #progressParseBody,\.voice-history\{flex:0 0 auto\}/);
  assert.match(workspace, /\.voice-meter\{[^}]*inline-size:112px/);
  assert.match(workspace, /\.work-crumb\{[^}]*align-items:baseline/);
  assert.doesNotMatch(workspace, /\.sidebar\{inset-block-start:0;block-size:100dvh/);
  assert.ok(teacher.includes('class="voice-composer"'));
  assert.ok(teacher.includes('语音输入'));
  assert.ok(teacher.includes('id="voiceWave"'));
  assert.ok(teacher.includes('id="voiceMeter"'));
  assert.ok(teacher.includes('async function startVoiceMeter()'));
  assert.ok(teacher.includes('getUserMedia({audio:true})'));
  assert.ok(teacher.includes('class="card-menu"'));
  assert.ok(teacher.includes('class="panel clickable course-card"'));
  assert.match(workspace, /\.card-menu\{[^}]*position:relative/);
  assert.match(workspace, /\.card-menu-menu\{[^}]*position:absolute;[^}]*bottom:calc\(100% \+ 6px\)/);
  assert.match(workspace, /\.course-card>\.panel-body\{overflow:visible\}/);
  assert.ok(teacher.includes('class="course-hero-meta"'));
  assert.ok(teacher.includes("barWidth:'61%'"));
  assert.ok(teacher.includes('function handleAttendClassMenuKeydown(event)'));
  assert.ok(admin.includes('class="stat-grid stat-grid-compact"'));
  assert.ok(admin.includes('class="learning-table-wrap"'));
  assert.ok(admin.includes('class="panel-body tight"'));
  assert.doesNotMatch(admin, /admin-service-strip|admin-governance-grid|admin-metric-row|online-chip|admin-stat/);
  const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  assert.ok(student.includes("emptyState({icon:'chart'"));
});

test('课堂签到使用真实限时签到码、实时名单和学生提交入口', () => {
  const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  assert.ok(teacher.includes('function teacherAttendanceCheckinPanel(info,session)'));
  assert.ok(teacher.includes("api('/api/attendance/checkins'"));
  assert.ok(teacher.includes('function loadTeacherAttendanceCheckin(force=false)'));
  assert.ok(student.includes('function studentAttendanceCheckinCard()'));
  assert.ok(student.includes("api('/api/attendance/checkins/sign'"));
  assert.ok(student.includes('state.data.attendanceCheckins'));
  assert.ok(student.includes('rememberStudentCheckinCode(this)'));
  assert.ok(student.includes("item.myStatus==='present'"));
  assert.ok(teacher.includes('teacherRequest=requestToken'));
  assert.ok(notifications.includes("attendance.checkin_received"));
  assert.match(workspace, /\.checkin-code\{[^}]*font-variant-numeric:tabular-nums/);
  assert.match(workspace, /\.checkin-roster\{[^}]*grid-template-columns:repeat\(auto-fit/);
  assert.doesNotMatch(teacher + student, /已生成签到二维码/);
});

test('实用性审计修复不使用假评分、假成功或跨课程混展', () => {
  const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /name="tenant-id"/);
  assert.doesNotMatch(student + teacher, /事件得分|理论认同度|思辨活跃度|时政关注度|价值稳定性/);
  assert.ok(teacher.includes("function teacherCourseRows(key)"));
  assert.ok(teacher.includes('function addRubricDimension()'));
  assert.ok(teacher.includes('function practiceRubric()'));
  assert.ok(student.includes('function chatSessionLogs(kind)'));
  assert.ok(student.includes('function retrySubmissionAttachment(submissionId)'));
  assert.ok(student.includes('DEBATE_ROUND_LIMIT') || student.includes('本轮讨论已完成 5 轮'));
  assert.ok(teacher.includes('attachmentError'));
  assert.ok(teacher.includes('state.calendarError'));
  assert.ok(learning.includes('learningRetryMediaProgress'));
  assert.doesNotMatch(admin, /adminSqlConfirm|INSERT \/ UPDATE \/ DELETE/);
  assert.ok(admin.includes('jobs.delivered'));
  assert.ok(notifications.includes('new URLSearchParams(hashQuery)'));
  assert.ok(notifications.includes('target.chapterId'));
});

test('登录区域填满可用空间并允许内容收缩', () => {
  assert.match(workspace, /#authRoot\{[^}]*inline-size:100%;min-inline-size:0/);
  assert.match(workspace, /body\.auth-mode #authRoot\{display:block;padding:0\}/);
  assert.match(workspace, /@container auth \(inline-size < 47rem\)/);
  assert.doesNotMatch(workspace, /grid-template-columns:minmax\(320px|minmax\(470px|\.auth-card\{width:390px/);
});

test('研学点位表单使用可换行网格且每个坐标都有可读标签', () => {
  assert.match(workspace, /\.learning-point-row\{[^}]*border:1px solid var\(--line\)/);
  assert.match(fieldwork, /role="group" aria-labelledby="fwPointLabel/);
  for (const label of ['点位名称', '横向坐标（0–1）', '纵向坐标（0–1）', '位置说明', '调研要求']) {
    assert.ok(fieldwork.includes(label), `研学表单缺少标签：${label}`);
  }
});

test('课程进度行在窄容器内收缩而非固定名称宽度', () => {
  assert.match(workspace, /.progress-row .pr-name\{flex:0 1 38%;min-inline-size:0/);
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  assert.doesNotMatch(teacher + student, /class="pr-name" style="width:\d+px"/);
});
test('会话检查与业务数据加载完成后才进入角色工作区，失败时可恢复', () => {
  assert.ok(html.includes('id="entryStatus"'));
  assert.ok(html.includes('<script defer src="assets/cloud.js"></script>'));
  assert.ok(app.includes('async function enterApp(session)') && app.includes('await loadWorkspace()'));
  assert.ok(app.includes('const payload=await DB.loadAll()'));
  assert.ok(app.includes('state.loading=false;render()'));
  assert.ok(app.includes('暂时无法进入平台'));
  assert.ok(app.includes('账号由管理员发放'));
  assert.ok(app.includes("submit.disabled=true;submit.textContent='正在登录'"));
});

test('首次访问的 401 进入登录页，平台错误页保留返回登录入口', () => {
  assert.ok(app.includes('error.status===401?null'));
  assert.ok(app.includes('function showLogin()'));
  assert.ok(app.includes('onclick="showLogin()">返回登录'));
  assert.ok(app.includes("if(session){await enterApp(session);return;}"));
});

test('导航受角色菜单约束并同步浏览器历史；未授权路由回退到工作区首页', () => {
  assert.ok(app.includes('function allowedPage(page,role=state.role)'));
  assert.ok(app.includes('function navigateTo(page'));
  assert.ok(app.includes('setPageLocation(page)'));
  assert.ok(app.includes("window.addEventListener('hashchange'"));
  assert.ok(app.includes('page=pageFromLocation();setPageLocation(page,true)'));
  assert.ok(app.includes('if(!allowedPage(state.page))state.page=roleHome[state.role]'));
  assert.ok(html.includes('id="workspacePage"'));
});

test('API 超时、会话过期和网络错误有可恢复处理', () => {
  assert.ok(cloud.includes('AbortSignal.timeout(timeoutMs)'));
  assert.ok(cloud.includes('无法连接课程平台'));
  assert.ok(cloud.includes('response.status === 401'));
  assert.ok(app.includes('function startFreshSession('));
});

test('三类工作区共用的页签支持键盘操作和可访问状态', () => {
  assert.ok(app.includes("$$('.tabs,.admin-tabs,.learning-tabs')"));
  assert.ok(app.includes('tab.tabIndex=selected?0:-1'));
  assert.ok(app.includes("'ArrowLeft','ArrowRight','Home','End'"));
  const learning = readFileSync(new URL('../public/assets/app.learning.js', import.meta.url), 'utf8');
  assert.ok(learning.includes('data-learning-role="${role}"'));
  assert.ok(learning.includes('id="learningContent" role="tabpanel"'));
});

test('认证只允许管理员发放账号后登录，工作区由单一账号类型决定', () => {
  assert.match(app, /function accountTypeFrom\(user=\{\}\)/);
  assert.match(app, /state\.role=accountType/);
  assert.match(app, /账号由管理员发放/);
  assert.doesNotMatch(app, /doRegister|goAuth|setAuthMode|注册账号|创建账号/);
  assert.doesNotMatch(cloud, /sendCode|verifyAndSignUp|tenantId: TENANT_ID, mode/);
  assert.match(contract, /单一账号类型/);
  assert.match(contract, /POST \/api\/admin\/users/);
});

test('管理员账号界面只设置一个账号类型并提供发放入口', () => {
  assert.match(admin, /adminOpenNewUser/);
  assert.match(admin, /api\(["']\/api\/admin\/users["'],\{method:["']POST["']/);
  assert.match(admin, /id=\"adminNewUserType\"/);
  assert.match(admin, /accountType,roles:\[accountType\]/);
  assert.doesNotMatch(admin, /admin-user-role/);
  assert.match(admin, /课程加入申请/);
  assert.match(readFileSync(new URL('../public/assets/workspace.css', import.meta.url), 'utf8'), /\.admin-user-actions\{[^}]*flex-wrap:wrap/);
  assert.ok(admin.includes('id="adminContent"'));
  assert.ok(app.includes("{id:'online',name:'在线状态',icon:'target'"));
  assert.ok(app.includes("data-admin-section"));
  assert.ok(admin.includes('function adminGoSection('));
  assert.ok(admin.includes('function adminSyncNav('));
  assert.ok(admin.includes('async function loadAdminOnline('));
  assert.ok(admin.includes('function adminSetOnlineFilter('));
  assert.ok(admin.includes("api('/api/admin/online')"));
  assert.ok(admin.includes('adminStartOnlineTimer'));
  assert.doesNotMatch(admin, /admin-dock/);
  assert.doesNotMatch(workspace, /\.admin-dock\{/);
  assert.match(workspace, /\.nav-subitem\{/);
  assert.match(workspace, /\.nav-subitem\.active\{/);
  assert.doesNotMatch(workspace, /\.online-chip/);
  assert.ok(admin.includes('function adminCollegeOptions('));
  assert.ok(admin.includes('function openAdminCollegeForm('));
  assert.ok(admin.includes('id="adminNewUserCollege"'));
  assert.ok(admin.includes('id="adminUserCollege"'));
  assert.ok(admin.includes('id="adminNewUserError"'));
  assert.ok(admin.includes("submit.textContent='创建中…'"));
  assert.ok(admin.includes('function adminDeleteUserAccount('));
  assert.ok(admin.includes("method:'DELETE'"));
  assert.ok(admin.includes('永久删除'));
  assert.doesNotMatch(admin, /<span>部门<\/span>/);
});

test('每日要闻已加入师生导航并沿用角色路由约束', () => {
  assert.ok(app.includes("{id:'t-daily',name:'每日要闻',icon:'news'}"));
  assert.ok(app.includes("{id:'s-daily',name:'每日要闻',icon:'news'}"));
  const daily = readFileSync(new URL('../public/assets/app.daily.js', import.meta.url), 'utf8');
  assert.ok(daily.includes("PAGES_T['t-daily']"));
  assert.ok(daily.includes("PAGES_S['s-daily']"));
});

test('学生首次登录无需租户输入并复用完整会话初始化', () => {
  assert.match(cloud, /async activate\(\{\s*tenantId\s*=\s*TENANT_ID,\s*studentNo,\s*activationCode,\s*password\s*\}\)/);
  assert.match(cloud, /api\(["']\/api\/auth\/activate["'],\s*\{[\s\S]*?method:\s*["']POST["']/);
  assert.match(cloud, /JSON\.stringify\(\{\s*tenantId,\s*studentNo,\s*activationCode,\s*password\s*\}\)/);
  assert.doesNotMatch(html, /name="tenant-id"/);
  assert.match(cloud, /let TENANT_ID = 'default'/);
  assert.match(cloud, /async config\(\)[\s\S]*?TENANT_ID = data\.tenantId/);
  assert.match(app, /await Auth\.config\(\)/);
  assert.ok(app.includes('首次登录设置密码'));
  assert.match(app, /async function submitStudentActivation\(/);
  assert.ok(app.includes('const session=await Auth.activate({tenantId,studentNo,activationCode,password})'));
  assert.doesNotMatch(app, /租户 ID|id="loginTenant"|id="studentActivationTenant"|id="passwordResetTenant"/);
  assert.ok(app.includes('Auth.signIn(email,pwd,tenantId)'));
  assert.ok(app.includes("const email=$('#loginEmail').value.trim(),pwd=$('#loginPwd').value,tenantId=TENANT_ID;"));
  assert.ok(app.includes('const tenantId=TENANT_ID;'));
  assert.match(app, /await Auth\.activate\([\s\S]*?await enterApp\(session\)/);
  assert.ok(app.includes("if(e.code==='ACCOUNT_ACTIVATION_REQUIRED')"));
  assert.ok(app.includes('showStudentActivation(email)'));
  assert.ok(app.includes('studentActivationConfirmPassword'));
  assert.ok(app.includes('password.length<8||password.length>1024'));
  assert.ok(app.includes('password!==confirmation'));
  assert.ok(app.includes('请输入 8 位数字激活码'));
  assert.ok(app.includes('if(!email){err.textContent=\'请输入邮箱\';return;}'));
  assert.ok(app.includes('placeholder="首次登录可留空"'));
  assert.ok(app.includes('必须完成激活后才能进入平台'));
  assert.ok(app.includes("authRoot.innerHTML='<div class=\"auth-layout\">"));
  assert.ok(app.includes('设置密码并进入平台'));
  assert.ok(app.includes('event.preventDefault();showPasswordResetRequest()'));
  assert.ok(app.includes("if(session){await enterApp(session);return;}"));
});

test('管理员仅向待激活学生签发一次性激活码，支持安全展示与复制', () => {
  assert.match(cloud, /const Admin\s*=\s*\{/);
  assert.match(cloud, /async createStudentActivation\(studentUserId\)/);
  assert.ok(cloud.includes('encodeURIComponent(studentUserId)}/activation'));
  assert.ok(admin.includes("type==='student'&&user.activationRequired===true"));
  assert.ok(admin.includes('>生成激活码</button>'));
  assert.ok(admin.includes('async function adminCreateStudentActivation(id)'));
  assert.ok(admin.includes('初始密码（留空则首次登录设置）'));
  assert.ok(admin.includes("if(!password&&accountType!=='student')"));
  assert.match(admin, /await appConfirm\(\{[\s\S]*?confirmText:'确认生成'/);
  assert.ok(admin.includes('激活码仅显示一次'));
  assert.ok(admin.includes('10 分钟内有效'));
  assert.ok(admin.includes('签发后旧激活码立即失效'));
  assert.ok(admin.includes('await Admin.createStudentActivation(id)'));
  assert.ok(admin.includes("openModal('学生首次登录激活码'"));
  assert.ok(admin.includes("{size:'sm'}"));
  assert.ok(admin.includes('id="studentActivationCodeDisplay" value="${esc(activationCode)}" readonly'));
  assert.ok(admin.includes('id="studentActivationExpiresAt"'));
  assert.ok(admin.includes('await navigator.clipboard.writeText(code)'));
  assert.ok(admin.includes('自动复制失败，请使用上方只读输入框手动复制'));
  assert.ok(admin.includes('function adminSelectStudentActivationCode()'));
  assert.doesNotMatch(admin, /localStorage|sessionStorage/);
  assert.doesNotMatch(admin, /\b(?:window\.)?(?:prompt|confirm|alert)\s*\(/);
});

test('管理员治理概览展示存储、通知与成绩导出入口', () => {
  assert.ok(admin.includes('class="grid-2"'));
  assert.ok(admin.includes('class="list-row"'));
  assert.ok(admin.includes('storage.failedMedia'));
  assert.ok(admin.includes('storage.limitBytes'));
  assert.ok(admin.includes('platformStorageQuota'));
  assert.ok(admin.includes('storageQuotaBytes'));
  assert.ok(admin.includes('notifications.jobsByStatus'));
  assert.ok(admin.includes('grades.corrections'));
  assert.ok(admin.includes("link.href=withTabSession('/api/admin/exams/'+encodeURIComponent(id)+'/export.csv')"));
});

test('账号会话按标签页隔离，API、通知和下载携带标签页令牌', () => {
  const serverIndex = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  assert.ok(cloud.includes("sessionStorage.getItem('xszj_tab_session')"));
  assert.ok(cloud.includes("headers['X-Session-Token'] = tabSessionToken"));
  assert.ok(cloud.includes("'/api/auth/tab-session'"));
  assert.ok(cloud.includes('function withTabSession(url)'));
  assert.ok(notifications.includes("params.set('sessionToken',tabToken)"));
  assert.ok(app.includes('document.addEventListener(\'click\',appendTabSession,true)'));
  assert.ok(serverIndex.includes("pathname === '/api/auth/tab-session'"));
  assert.ok(serverIndex.includes("request.headers['x-session-token']"));
  assert.ok(serverIndex.includes("return sendJson(response, 200, { user, expiresAt: session.expiresAt, sessionToken: session.token });"));
});

test('补学任务允许教师关联课程知识点/视频，学生可从任务打开资源', () => {
  const remedial = readFileSync(new URL('../public/assets/app.learning.study.js', import.meta.url), 'utf8');
  assert.ok(remedial.includes('learningSearchRemedialKnowledge'));
  assert.ok(remedial.includes('learningSaveRemedialResources'));
  assert.ok(remedial.includes('/resources'));
  assert.ok(remedial.includes('learningPlayMedia'));
  assert.ok(remedial.includes('learningOpenKnowledgeResource'));
  assert.ok(remedial.includes("state.role!=='teacher'"));
});

test('补学任务展示真实课次并以可用路由打开通知目标', () => {
  const remedial = readFileSync(new URL('../public/assets/app.learning.study.js', import.meta.url), 'utf8');
  assert.ok(remedial.includes('function learningRemedialSessionText'));
  assert.ok(remedial.includes('courseSessionStartsAt'));
  assert.ok(remedial.includes('function learningRemedialDueText'));
  assert.ok(remedial.includes('learningRemedialSessionText(item)'));
  assert.ok(notifications.includes("target.hash.slice(2).split('?')"));
  assert.doesNotMatch(notifications, /target.hash.slice(1)/);
  assert.ok(notifications.includes("state.notificationTarget=targetState"));
  assert.ok(notifications.includes("navigateTo(page)"));
  assert.ok(teacher.includes('x.sessionStartsAt||x.startedAt'));
});

test('课程学习内嵌思政智辩情景剧', () => {
  assert.ok(learning.includes("const SCENARIO_DRAMA_URL='https://app-m8as8gqitm9i.cxiagents.com/'"));
  assert.ok(learning.includes("['drama','情景剧']"));
  assert.ok(learning.includes('function learningRenderDrama(role)'));
  assert.ok(learning.includes('class="learning-drama-frame"'));
  assert.ok(learning.includes('title="思政智辩情景剧"'));
  assert.ok(workspace.includes('.learning-drama-frame'));
});

test('章节研学内嵌数字马院官方地图', () => {
  assert.ok(fieldwork.includes("const DIGITAL_MARXISM_MAP_URL='https://sjjx.moocpeople.cn/#/map/footprint'"));
  assert.ok(fieldwork.includes('function learningDigitalMapHtml'));
  assert.ok(fieldwork.includes('<details class="learning-digital-map" open>'));
  assert.ok(fieldwork.includes('src="${DIGITAL_MARXISM_MAP_URL}"'));
  assert.ok(fieldwork.includes('digitalMap=learningDigitalMapHtml(selector)'));
  assert.ok(fieldwork.includes('class="learning-digital-map-tools"'));
  assert.ok(fieldwork.includes('${selector}<a class="btn btn-ghost btn-sm"'));
  assert.ok(fieldwork.includes('onclick="event.stopPropagation()"'));
  assert.doesNotMatch(fieldwork, /learning-digital-map-toolbar/);
  assert.ok(fieldwork.includes('${heading}${digitalMap}'));
  assert.ok(fieldwork.includes('title="数字马院研学地图"'));
  assert.ok(fieldwork.includes('<summary><span>数字马院研学地图</span><span class="learning-digital-map-tools"'));
  assert.doesNotMatch(fieldwork, /官方外部资源|由“新时代实践教育服务平台”提供|创建章节路线|该章节还没有路线|该章节尚无发布给你的研学路线/);
  assert.match(workspace, /\.learning-digital-map-frame\{[^}]*inline-size:100%/);
});

test('教师台当前课程依据真实课次选择，考勤说明使用缩略查看按钮', () => {
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  assert.ok(teacher.includes('function teacherCurrentCourse(now=new Date())'));
  assert.ok(teacher.includes('const current=sessions.find(item=>item.start<=now.valueOf()&&now.valueOf()<item.end)'));
  assert.ok(teacher.includes('const next=sessions.find(item=>item.start>now.valueOf())'));
  assert.ok(teacher.includes('else if(selected?.group_id)'));
  assert.ok(teacher.includes('sessionClasses=classes.filter(item=>classIds.includes(item.id))'));
  assert.ok(teacher.includes('function showAttendanceClassChooser'));
  assert.ok(teacher.includes('function currentAttendanceClasses()'));
  assert.ok(teacher.includes('class="course-class-statuses attendance-class-statuses"'));
  assert.doesNotMatch(teacher, /（合班）|合班授课/);
  assert.ok(teacher.includes("openCurrentCourseAttendance()"));
  assert.ok(app.includes('function currentCourse()'));
  assert.ok(teacher.includes('const course=currentCourse()||{}'));
  assert.ok(teacher.includes('filter(session=>session.course_id===course.id)'));
  assert.ok(teacher.includes('function openAttendanceRemark(id)'));
  assert.match(teacher, /onclick="openAttendanceRemark\('\$\{esc\(x\.id\|\|''\)\}'\)" aria-label="[^"]*考勤说明">查看<\/button>/);
  assert.doesNotMatch(teacher, /<td>\$\{esc\(x\.r\)\}<\/td>/);
  assert.ok(teacher.includes('function mountCalendarProgressChart()'));
  assert.doesNotMatch(teacher, /syncCalendarPanelHeights/);
  assert.ok(teacher.includes('function currentAttendanceSession(info,now=new Date())'));
  assert.ok(teacher.includes('class="panel attendance-primary"'));
  assert.ok(teacher.includes('class="panel attendance-history"'));
  assert.ok(teacher.includes('function attendanceClassPicker()'));
  assert.ok(teacher.includes('class="attend-class-trigger"'));
  assert.ok(teacher.includes('role="listbox"'));
  assert.doesNotMatch(teacher, /<select aria-label="考勤班级"/);
  assert.ok(teacher.includes("onclick=\"goVoiceRecord()\""));
});

test('对话式进度历史使用可复用状态组件', () => {
  assert.ok(teacher.includes('function progressStatusBadge'));
  assert.ok(teacher.includes("const tones={'已完成':'green','下次课':'gold','待补齐':'red'}"));
  assert.ok(teacher.includes('class="progress-history-items"'));
  assert.ok(teacher.includes('${progressStatusBadge(x.status)}'));
  assert.doesNotMatch(teacher, /x\.class\+'：'\+x\.chapter/);
  assert.ok(teacher.includes('function openProgressHistoryItem'));
  assert.ok(teacher.includes('function saveProgressHistoryItem'));
  assert.ok(teacher.includes('function deleteProgressHistoryItem'));
  assert.ok(teacher.includes('progress-history-row'));
  assert.match(workspace, /\.progress-edit-row\{[^}]*grid-template-columns/);
});

test('学习页、研学地图、考勤日历与学情图表完成交互改造', () => {
  assert.ok(html.includes('assets/vendor/leaflet.css'));
  assert.ok(html.includes('assets/vendor/leaflet.js'));
  assert.ok(fieldwork.includes('function learningInitFieldworkMap()'));
  assert.ok(app.includes('function enhanceFileInputs(root=document)'));
  assert.ok(app.includes("input.files=transfer.files"));
  assert.match(workspace, /input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\):not\(\[type="file"\]\),select,textarea\{[^}]*min-height:40px;[^}]*border-radius:var\(--control-radius\)/);
  assert.match(workspace, /\.file-drop-shell\{[^}]*border:1px dashed var\(--line-strong\);[^}]*border-radius:var\(--control-radius\)/);
  assert.match(workspace, /input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\):not\(\[type="file"\]\),select:not\(\[multiple\]\)\{block-size:40px/);
  assert.match(workspace, /\.file-drop-shell\.is-dragover\{[^}]*background:var\(--red-soft\)/);
  assert.ok(fieldwork.includes('L.imageOverlay'));
  assert.ok(fieldwork.includes("marker.on('dragend'"));
  assert.ok(fieldwork.includes('L.polyline'));
  assert.ok(fieldwork.includes('learningRemoveFieldworkPoint(this)'));
  assert.ok(learning.includes("head(role==='teacher'?'课程管理':'课程学习')"));
  assert.ok(learning.includes('state.courseId||learningStore.courseId'));
  assert.ok(fieldwork.includes('aria-label="选择章节"'));
  assert.doesNotMatch(fieldwork, /learning-select-label">章节/);
  assert.ok(teacher.includes('function currentAttendanceSession(info,now=new Date())'));
  assert.ok(teacher.includes('class="attendance-top-grid"'));
  assert.ok(teacher.includes('class="panel attendance-history"'));
  assert.ok(teacher.includes('function calendarEventClassNames(event)'));
  assert.ok(teacher.includes('function groupClassMembers(group)'));
  assert.ok(teacher.includes('function isPastWeekSession(group,member,day,now=new Date())'));
  assert.ok(teacher.includes("member.passed?'is-past'"));
  const weekSection=teacher.slice(teacher.indexOf('function weekScheduleHTML'),teacher.indexOf("PAGES_T['t-calendar']"));
  assert.doesNotMatch(weekSection,/在讲|正在上课|当前无课|wt-status|同堂：/);
  assert.doesNotMatch(teacher, /在讲|当前无课/);
  assert.ok(teacher.includes('group.shared?\'<span class="wt-group-head"><span class="wt-shared">合班</span></span>\':\'\''));
  assert.ok(teacher.includes('class="wt-class-list"'));
  assert.match(workspace, /\.wt-shared\{[^}]*background:var\(--blue-soft\)/);
  assert.ok(teacher.includes('const group=(state.data.teachingGroups||[]).find(item=>item.name===event.title)'));
  assert.match(workspace, /\.wt-cls\.is-past\{[^}]*opacity:\.42/);
  assert.match(workspace, /\.wt-cls\{[^}]*min-block-size:28px;[^}]*font-size:13px;[^}]*font-weight:650/);
  assert.match(workspace, /\.kg-network-toolbar \.ts-wrapper\{[^}]*flex:0 0 clamp\(7rem,16cqi,9rem\)/);
  assert.match(workspace, /\.kg-network-toolbar \.ts-wrapper\.single \.ts-control\{[^}]*align-items:center/);
  assert.match(workspace, /\.week-tbl\{min-inline-size:52rem\}/);
  assert.ok(teacher.includes("const days=['日','一','二','三','四','五','六']"));
  assert.ok(teacher.includes('return [7,1,2,3,4,5,6].map(day=>dateOfWeek(week,day))'));
  assert.ok(!app.includes("'t-class':state.data.dashboard?.attentionCount"));
  assert.ok(teacher.includes('startWeek=Math.max(1,Number(item.startWeek)||1)'));
  assert.ok(teacher.includes('endWeek=Math.max(startWeek,Number(item.endWeek)'));
  assert.ok(readFileSync(new URL('../public/assets/app.learning.study.js', import.meta.url), 'utf8').includes('function learningSessionScope(session)'));
  assert.ok(teacher.includes('id="weekScheduleBox"'));
  assert.ok(teacher.includes("class=\"wt-event ${item.kind==='exam'?'exam':'reminder'}\""));
  assert.match(workspace, /\.week-tbl \.wt-row\{grid-template-columns:64px repeat\(7,minmax\(0,1fr\)\)\}/);
  assert.match(workspace, /\.wt-event\.exam\{[^}]*background:var\(--red-soft\)/);
  assert.doesNotMatch(teacher, /genCalendarEvents|生成提醒事件|教学日历/);
  assert.doesNotMatch(teacher, /calendar-standalone|calendar-layout-grid|cal-event-badges|renderCalendarGrid|switchCalMonth|renderCalEvents/);
  assert.doesNotMatch(workspace, /calendar-standalone|calendar-layout-grid|cal-event-badges/);
  assert.ok(teacher.includes('id="calendarProgressChart"'));
  assert.ok(teacher.indexOf('本周课表')<teacher.indexOf('结课 · 复习 · 考试全景'));
  assert.ok(teacher.indexOf('结课 · 复习 · 考试全景')<teacher.indexOf('班级进度对比'));
  assert.ok(teacher.indexOf('班级进度对比')<teacher.indexOf('AI 复习计划'));
  assert.ok(teacher.includes('/review-plans/ensure'));
  assert.ok(!teacher.includes('结课班级自动生成并推送'));
  assert.ok(teacher.includes('<details class="review-plan-card">'));
  assert.ok(teacher.includes('AI生成</span>'));
  assert.match(workspace, /\.review-plan-card>summary\{[^}]*cursor:pointer/);
  const studentSource = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  const notificationSource = readFileSync(new URL('../public/assets/app.notifications.js', import.meta.url), 'utf8');
  assert.ok(studentSource.includes("AFTER['s-review']=()=>{void loadStudentReviewPlans();};"));
  assert.ok(studentSource.includes('/review-plans`'));
  assert.ok(studentSource.includes('结课复习计划'));
  assert.ok(studentSource.includes('myClasses'));
  assert.ok(studentSource.includes('尚未结课'));
  assert.ok(studentSource.includes('openStudentDebate'));
  assert.ok(notificationSource.includes("rawHref.startsWith('/#/')?rawHref.slice(1):rawHref"));
  assert.ok(teacher.includes('语音记录进度'));
  assert.ok(teacher.includes('const completed=sessions.filter(session=>Date.parse(session.ends_at)<=nowValue)'));
  assert.ok(teacher.includes("xAxis:{type:'category',data:rows.map(row=>row.name)"));
  assert.ok(teacher.includes("yAxis:{type:'value',min:0,max:100,interval:25"));
  assert.ok(!teacher.includes('function genReviewPlans()'));
  assert.match(teacher, /series:\[\{name:'权重占比'[^}]*barWidth:'61%'/);
  assert.ok(teacher.includes("barWidth:'61%'"));
  assert.ok(teacher.includes("xAxis:{type:'category',data:topics.map(row=>row[0])"));
});

test('备课新闻按发布时间倒序展示', () => {
  const data = readFileSync(new URL('../public/assets/app.data.js', import.meta.url), 'utf8');
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  assert.ok(data.includes('Date.parse(b.publishedAt||b.date)'));
  assert.ok(data.includes('Date.parse(a.publishedAt||a.date)'));
  assert.ok(teacher.includes('按发布时间倒序'));
});

test('当前课程选择器约束所有课程域创建，关键写操作显式携带 course_id', () => {
  const data = readFileSync(new URL('../public/assets/app.data.js', import.meta.url), 'utf8');
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  assert.match(html, /id="currentCourseId"[^>]*aria-label="选择当前课程"[^>]*onchange="switchCurrentCourse\(this\.value\)"/);
  assert.match(app, /courseId:''/);
  assert.match(app, /const selectedCourseId=state\.courseId/);
  assert.match(app, /const keptCourse=courses\.find\(course=>String\(course\.id\)===String\(selectedCourseId\|\|''\)\)/);
  assert.match(app, /const storedCourse=courses\.find\(course=>String\(course\.id\)===readStoredCourseId\(\)\)/);
  assert.match(app, /state\.courseId=\(keptCourse\|\|storedCourse\|\|courseWithSessions\|\|courses\[0\]\)\?\.id\|\|''/);
  assert.match(app, /localStorage\.setItem\(COURSE_STORAGE_KEY,String\(id\)\)/);
  assert.match(app, /function requireCourseId\(\)/);
  assert.match(app, /请先选择当前课程后再提交/);
  assert.match(data, /const COURSE_SCOPED_TABLES=new Set\(\[[^\]]*'learning_events'/);
  assert.match(data, /table==='materials'\|\|table==='learning_events'\|\|!payload\.course_id/);
  assert.match(data, /const scopedPayload=\{\.\.\.payload,course_id:courseId\}/);
  assert.match(data, /DB\.add\('question_bank',payload\)/);
  assert.match(data, /course_id:courseId\};[\s\S]*?DB\.add\('papers',payload\)/);
  assert.match(data, /const payload=\{question:q,[^\n]*course_id:courseId\}/);
  assert.match(data, /course_id:courseId\};[\s\S]*?DB\.add\('reminders',payload\)/);
  assert.match(teacher, /DB\.add\('assignments',\{[^\n]*course_id:courseId\}/);
  assert.match(teacher, /const payload=\{type:'progress',[^\n]*course_id:courseId\}/);
  assert.match(student, /DB\.add\('questions',\{[^\n]*course_id:courseId\}/);
  assert.equal((student.match(/DB\.add\('learning_events',\{[^\n]*course_id:courseId\}/g) || []).length, 2);
  const scopedTables = new Set([...data.match(/COURSE_SCOPED_TABLES=new Set\(\[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map(match => match[1]));
  const assets = new URL('../public/assets/', import.meta.url);
  for (const file of fs.readdirSync(assets).filter(name => name.endsWith('.js'))) {
    const source = readFileSync(new URL(file, assets), 'utf8');
    for (const match of source.matchAll(/DB\.add\('([^']+)'/g)) {
      assert.ok(match[1] === 'courses' || scopedTables.has(match[1]), `${file} 的 ${match[1]} 创建未纳入课程上下文保护`);
    }
  }
});

test('素材 ID 通过数据属性传递，答复保存更新 bootstrap 展示的最新答复', () => {
  const data = readFileSync(new URL('../public/assets/app.data.js', import.meta.url), 'utf8');
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  assert.doesNotMatch(data + teacher, /showMaterial\(\$\{m\.id\}\)/);
  assert.doesNotMatch(data + teacher, /toggleMaterial\(\$\{m\.id\}/);
  assert.ok(data.includes('onclick="showMaterial(this.dataset.materialId);return false"'));
  assert.ok(teacher.includes('onclick="showMaterial(this.dataset.materialId);return false"'));
  assert.ok(data.includes('data-answer-id="${esc(q.answer?.id||\'\')}"'));
  assert.ok(data.includes("async function saveQuestionAnswer(id,answerId)"));
  assert.ok(data.includes("encodeURIComponent(answerId)"));
  assert.doesNotMatch(data, /data\.items\[0\]\.id/);
});

test('学生报告提交状态使用可复用状态组件', () => {
  assert.ok(teacher.includes('function submissionStatusBadge(status)'));
  assert.ok(teacher.includes('return statusBadge(status||\'not_submitted\',{fallback:\'未提交\'})'));
  assert.ok(teacher.includes('${submissionStatusBadge(item.submission_status||item.status)}'));
  assert.doesNotMatch(teacher, /esc\(item\.submission_status\|\|item\.status\|\|'待提交'\)/);
  const studentSource = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  assert.ok(studentSource.includes('submissionStatusBadge(status)'));
  assert.ok(studentSource.includes("task.status==='待完成'?'not_submitted'"));
  assert.doesNotMatch(studentSource, /\$\{esc\(task\.status\)\}/);
});

test('生产静态资源带版本号且 HTML 不缓存', () => {
  const buildSource = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
  const serverSource = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  assert.match(buildSource, /createHash\('sha256'\)/);
  assert.match(buildSource, /\?v=\$\{version\}/);
  assert.match(serverSource, /isDocument \? 'no-cache, no-store, must-revalidate'/);
  assert.match(serverSource, /versioned \? 'public, max-age=31536000, immutable'/);
  assert.match(html, /assets\/app\.status\.js/);
});

test('状态码统一使用共享中文标签，未知英文码不回退为英文', () => {
  const statusSource = readFileSync(new URL('../public/assets/app.status.js', import.meta.url), 'utf8');
  const sandbox = { esc: (value) => String(value ?? '') };
  vm.runInNewContext(statusSource, sandbox);
  const codes = ['active', 'inactive', 'disabled', 'draft', 'published', 'withdrawn', 'archived', 'pending', 'in_progress',
    'submitted', 'reviewed', 'needs_revision', 'not_submitted', 'completed', 'cancelled', 'overdue', 'open', 'closed',
    'expired', 'present', 'late', 'leave', 'absent', 'unknown', 'exempt', 'not_entered', 'scored', 'ready', 'processing',
    'uploading', 'uploaded', 'quarantined', 'success', 'error', 'ok', 'failed', 'not_started', 'validated',
    'confirmed', 'superseded', 'approved', 'rejected', 'answered', 'not_configured', 'not_assigned', 'none',
    'delivered', 'sent', 'scheduled'];
  for (const code of codes) {
    assert.notEqual(sandbox.statusLabel(code), '状态待确认', `状态码 ${code} 缺少中文标签`);
    assert.doesNotMatch(sandbox.statusLabel(code), /^[a-z_]+$/);
  }
  assert.equal(sandbox.statusLabel('some_future_status'), '状态待确认');
  assert.equal(sandbox.statusLabel('待回答'), '待回答');
  assert.equal(sandbox.statusBadge('needs_revision'), '<span class="tag red">待补充</span>');
  assert.equal(sandbox.userRoleLabel('ta'), '助教');
  assert.ok(html.indexOf('assets/app.status.js') > 0);
  assert.ok(html.indexOf('assets/app.status.js') < html.indexOf('assets/app.teacher.js'));
  assert.ok(learning.includes('statusLabel(status)'));
  assert.ok(knowledge.includes('statusBadge(status)'));
  assert.ok(admin.includes('adminTableValue(column,row[column.name])'));
});

test('教师终审提示与是否发布成绩一致', () => {
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  assert.ok(teacher.includes("const publish=$('#publishGrade').checked"));
  assert.ok(teacher.includes("toast(publish?'教师终审完成，成绩已发布':'教师终审完成，成绩尚未发布')"));
});


test('学生章节进度使用服务端真实状态，不再机械分摊 100/65/0', () => {
  const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  assert.ok(student.includes('state.data.studentHome?.chapterProgress?.[currentCourse()?.id]'));
  assert.ok(student.includes('classTeachingProgress'));
  assert.ok(student.includes('班级已授课'));
  assert.ok(student.includes("row.status==='completed'?'已完成':row.status==='in_progress'?'进行中':'未学习'"));
  assert.ok(student.includes('chapter-progress-list'));
  assert.ok(student.includes('class="chapter-ring"'));
  assert.doesNotMatch(student, /doneCount|i===doneCount\?65/);
});

test('学生实践任务按当前课程选择且仅展示已发布任务', () => {
  const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  assert.ok(student.includes('function practiceAssignments()'));
  assert.ok(student.includes("item.status==='published'"));
  assert.ok(student.includes('String(item.course_id)===String(courseId'));
  assert.ok(student.includes('aria-label="选择实践任务"'));
  assert.ok(student.includes('function selectedPracticeAssignment()'));
  assert.doesNotMatch(student, /const assignment=\(state\.data\.assignments\|\|\[\]\)\[0\]/);
});

test('教学周按当前课程真实开学日期计算，缺失时不推算周次', () => {
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  assert.ok(teacher.includes('function currentCoursePlan()'));
  assert.ok(teacher.includes('state.data.coursePlans?.[currentCourse()?.id]'));
  assert.ok(teacher.includes('Math.floor(diff/7)+1'));
  assert.ok(teacher.includes('d.setUTCDate(d.getUTCDate()+(Number(week)-1)*7+(Number(dow)-1))'));
  assert.ok(teacher.includes("if(!anchor?.date)return '';"));
  assert.doesNotMatch(teacher, /Number\(anchor\.week\)\+Math\.floor/);
});

test('学校名称、课程状态和评分配置来自动态数据', () => {
  const data = readFileSync(new URL('../public/assets/app.data.js', import.meta.url), 'utf8');
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  assert.ok(data.includes('state.data.meta?.schoolName||state.data.tenantName'));
  assert.doesNotMatch(data, /浙\s*江\s*机\s*电\s*职\s*业\s*技\s*术\s*大\s*学/);
  assert.ok(teacher.includes('function courseStatusLabel(status)'));
  assert.ok(teacher.includes('esc(courseStatusLabel(c.status))'));
  assert.ok(teacher.includes('function practiceRubric()'));
  assert.ok(teacher.includes('state.data.meta?.defaultRubric'));
  assert.doesNotMatch(teacher, /\{理论依据运用:30,材料结合度:25,论证逻辑:25,观点创新性:20\}/);
  assert.ok(teacher.includes('评分维度合计必须为 100%'));
});

test('常规附件统一走签名直传和完成确认，不再读取 base64', () => {
  assert.ok(cloud.includes('crypto.subtle.digest(\'SHA-256\''));
  assert.ok(cloud.includes('Files.createUploadIntent(file, checksumSha256, entityType, entityId)'));
  assert.ok(cloud.includes('method: intent.upload.method'));
  assert.ok(cloud.includes('return Files.completeUpload(intent.fileId'));
  assert.doesNotMatch(cloud, /FileReader|dataBase64/);
});

test('工作区加载后使用当前身份启动实时通知流', () => {
  assert.ok(app.includes('let identity;'));
  assert.ok(app.includes('identity=payload.user||state.session.user'));
  assert.ok(app.includes('NotificationStream.start(identity)'));
  assert.doesNotMatch(app, /const identity=payload\.user\|\|state\.session\.user/);
});

test('统一应用内确认和输入对话框，避免原生阻塞弹窗', () => {
  const scripts = ['app.js','app.admin.js','app.data.js','app.knowledge.js','app.learning.js','app.learning.fieldwork.js','app.teacher.js']
    .map(file => readFileSync(new URL('../public/assets/' + file, import.meta.url), 'utf8'));
  assert.match(scripts[0], /function appConfirm\(/);
  assert.match(scripts[0], /function appPrompt\(/);
  assert.doesNotMatch(scripts.join('\n'), /\b(?:window\.)?(?:prompt|confirm|alert)\s*\(/);
  const learning = readFileSync(new URL('../public/assets/app.learning.js', import.meta.url), 'utf8');
  const adminTables = readFileSync(new URL('../public/assets/app.admin.js', import.meta.url), 'utf8');
  assert.match(learning, /learningFieldwork\(\)\.chapterId\|\|rec\.chapters/);
  assert.match(adminTables, /requestId!==state\.admin\.tableRequestId/);
});


test('AI助学将历史会话与对话合并为单一组件，列表只保留标题与时间', () => {
  const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  assert.ok(student.includes('class="chat-shell'));
  assert.ok(student.includes('chat-session-main'));
  assert.ok(student.includes("ico('chat','chat-session-icon')"));
  assert.ok(student.includes('chat-session-title'));
  assert.ok(student.includes('chat-session-time'));
  assert.ok(student.includes('chatThinkingHTML'));
  assert.ok(student.includes('思考过程'));
  assert.ok(student.includes('thinking=String(result.thinking'));
  assert.ok(student.includes('aria-label="新建对话"'));
  assert.ok(student.includes('aria-controls="chatSessionsList"'));
  assert.ok(student.includes('id="chatSuggestions"'));
  assert.ok(student.includes("api('/api/ai/suggestions'"));
  assert.ok(student.includes('refreshChatSuggestions(result.sessionId,{force:true})'));
  assert.doesNotMatch(student, /条消息|收起会话/);
  assert.match(workspace, /\.chat-shell\.sessions-collapsed\{grid-template-columns:6\.1875rem minmax\(0,1fr\)\}/);
  assert.match(workspace, /\.chat-session-row\{[^}]*flex-direction:column/);
  assert.match(workspace, /\.chat-shell\.sessions-collapsed \.chat-sessions-list\{display:block\}/);
  assert.match(workspace, /\.chat-shell\.sessions-collapsed \.chat-session-icon\{[^}]*inline-size:18px/);
  assert.match(workspace, /\.chat-shell\.sessions-collapsed \.chat-session-title,\.chat-shell\.sessions-collapsed \.chat-session-time\{display:none\}/);
  assert.match(workspace, /\.chat-main \.chat-input\{[^}]*gap:16px;[^}]*padding:8px 16px 15px/);
  assert.match(workspace, /\.chat-main \.quick-q\{[^}]*padding:16px 16px 8px/);
  assert.match(workspace, /\.chat-session-row\{[^}]*border-block-end:1px solid var\(--line-2\)/);
  assert.match(workspace, /\.chat-session-time\{[^}]*text-align:end/);
  assert.match(workspace, /\.chat-main \.chat-head\{[^}]*padding:16px 16px 15px/);
  assert.match(workspace, /\.chat-model-picker \.ts-control\{[^}]*block-size:36px/);
  assert.match(workspace, /\.chat-thinking\{[^}]*margin:0 0 10px/);
  assert.match(workspace, /\.chat-thinking-body\{[^}]*max-block-size:20rem/);
  assert.match(workspace, /\.src a,\.src \.chat-source-btn\{[^}]*text-decoration:underline/);
});

test('教师端提供直接 AI 对话入口并复用会话历史与动态建议', () => {
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  assert.ok(app.includes("{id:'t-ai',name:'AI教研',icon:'chat'}"));
  assert.ok(teacher.includes("PAGES_T['t-ai']"));
  assert.ok(teacher.includes("onclick=\"navigateTo('t-ai')\""));
  assert.ok(teacher.includes('class="chat-shell'));
  assert.ok(teacher.includes("newChatSession('teacher')"));
  assert.ok(teacher.includes("loadChatSessions('teacher')"));
  assert.ok(teacher.includes("refreshChatSuggestions(result.sessionId,{force:true,kind:'teacher'"));
  assert.ok(teacher.includes("askLLMResult(withKB(teacherChatPrompt(),q,5)"));
  assert.ok(teacher.includes('SYSTEM_TEACHER_CHAT'));
  assert.ok(teacher.includes('TEACHER_CHAT_STARTERS'));
});

test('AI教研教学工具接入真实知识库、素材、题库与学情接口', () => {
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  for (const tool of ['openTeacherKnowledgeTool','openTeacherMaterialTool','openTeacherAnalyticsTool','openTeacherQuestionTool','openTeacherScheduleTool']) {
    assert.ok(teacher.includes(`function ${tool}`), `缺少教师 AI 工具：${tool}`);
  }
  for (const endpoint of ['knowledge-organize','materials','analytics','questions','schedule']) {
    assert.ok(teacher.includes(`/api/teacher-ai/${endpoint}`), `缺少教师 AI 接口调用：${endpoint}`);
  }
  assert.ok(teacher.includes("api('/api/knowledge/notes'"));
  assert.ok(teacher.includes("DB.add('materials'"));
  assert.ok(teacher.includes("DB.add('question_bank'"));
  assert.ok(teacher.includes('saveTeacherReportDraft'));
  assert.ok(teacher.includes('class="teacher-ai-tools"'));
  assert.ok(readFileSync(new URL('../server/services/teacher-ai.mjs', import.meta.url), 'utf8').includes('teacherCourse'));
});

test('教师 AI 工具保存真实数据并关联知识来源', () => {
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  assert.ok(teacher.includes('sourceRefs'));
  assert.ok(teacher.includes("sourceType:source.sourceType"));
  assert.ok(teacher.includes('timeoutMs:90000'));
  assert.match(index, /knowledge-organize\|materials\|analytics\|questions\|schedule/);
});

test('深色课程选择器在展开和聚焦时保持选中课程可见', () => {
  assert.match(workspace, /\.learning-course-picker \.ts-wrapper\.input-active \.ts-control/);
  assert.match(workspace, /\.learning-course-picker \.ts-wrapper\.input-active \.ts-control,[^{]*\{background:var\(--red\);border-color:var\(--red-deep\);color:#fff/);
  assert.match(workspace, /\.learning-course-picker \.ts-wrapper\.input-active \.ts-control \.item/);
});

test('教师课表按真实周次切换并支持课次地点编辑', () => {
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  assert.ok(teacher.includes('function selectedCalendarWeek()'));
  assert.ok(teacher.includes('function shiftCalendarWeek(delta)'));
  assert.ok(teacher.includes('function resetCalendarWeek()'));
  assert.ok(teacher.includes('function openCalendarSessionEditor(sessionId)'));
  assert.ok(teacher.includes('function saveCalendarSession(sessionId)'));
  assert.ok(teacher.includes('calendar-week-nav'));
  assert.ok(teacher.includes('class="wt-location"'));
  assert.ok(teacher.includes('weekScheduleHTML(week,plan.groups||[],state.calEvents||[])'));
  assert.doesNotMatch(teacher, /排课规则/);
  assert.match(workspace, /\.calendar-stack\{[^}]*gap:12px/);
  assert.match(workspace, /\.calendar-stack>\.panel\{margin-bottom:0\}/);
  assert.match(workspace, /\.wt-location\{[^}]*font-size:12px/);
});

test('全局内容组件采用统一的16px间距基线', () => {
  assert.match(workspace, /--page-gutter:16px/);
  assert.match(workspace, /--section-gap:16px/);
  assert.match(workspace, /\.page-head\{padding:16px\}/);
  assert.match(workspace, /\.page-scroll\{padding:16px\}/);
  assert.match(workspace, /\.panel-head,\.panel-body,\.panel-body\.tight\{padding:16px\}/);
  assert.match(workspace, /\.panel\{margin-bottom:16px\}/);
  assert.match(workspace, /\.list-row\{padding:16px 0\}/);
  assert.match(workspace, /\.notice\{padding:16px;margin-bottom:16px\}/);
  assert.match(workspace, /\.stat-card\{padding:16px\}/);
  assert.match(workspace, /\.calendar-stack\{gap:16px\}/);
});

test('课堂考勤主卡与签到区采用紧凑信息布局', () => {
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  assert.ok(teacher.includes('nextAttendanceSession(info)'));
  assert.ok(teacher.includes('attendance-primary-copy'));
  assert.ok(teacher.includes('attendance-primary-note'));
  assert.ok(teacher.includes('attendance-roll-empty'));
  assert.match(workspace, /\.attendance-top-grid\{align-items:stretch\}/);
  assert.match(workspace, /\.attendance-primary \.panel-body\{flex-direction:row/);
  assert.match(workspace, /\.teacher-attendance-checkin \.attend-class-picker\{flex:0 0 auto/);
  assert.match(workspace, /\.attendance-roll-empty\{/);
  assert.doesNotMatch(teacher, /panel mt16 teacher-attendance-checkin|panel mt16 attendance-history/);
  assert.match(workspace, /\.attendance-history \.learning-table-wrap th:first-child/);
});

test('课堂签到支持教师二维码与学生扫码直达', () => {
  const teacher = readFileSync(new URL('../public/assets/app.teacher.js', import.meta.url), 'utf8');
  const student = readFileSync(new URL('../public/assets/app.student.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  assert.ok(teacher.includes('/qr.svg'));
  assert.ok(teacher.includes('checkin-qr'));
  assert.ok(teacher.includes('学生用手机扫码签到'));
  assert.ok(student.includes('submitScannedAttendanceCheckin'));
  assert.ok(student.includes("xszj:scanned-checkin"));
  assert.ok(app.includes('scannedCheckin'));
  assert.ok(index.includes('/qr\\.svg'));
  assert.match(index, /attendanceCheckinQr/);
  assert.match(workspace, /\.checkin-qr\{/);
});

test('下拉选项与课程资源表单内容纵向居中且间距一致', () => {
  assert.match(workspace, /\.ts-dropdown \.option,\.ts-dropdown \.ts-option\{[^}]*display:flex;[^}]*align-items:center;[^}]*min-block-size:38px/);
  assert.match(workspace, /\.learning-form-grid\{gap:16px;margin:0\}/);
  assert.match(workspace, /\.learning-form-grid \.file-drop-shell\{[^}]*min-height:40px/);
  assert.match(workspace, /\.learning-actions\{margin-top:16px\}/);
});
test('表单选中项文字与文件按钮垂直居中', () => {
  assert.match(workspace, /\.learning-form-grid \.ts-wrapper\.single \.ts-control\{display:flex;align-items:center;block-size:40px;padding-block:0\}/);
  assert.match(workspace, /\.learning-form-grid \.ts-wrapper\.single \.ts-control \.item\{display:flex;align-items:center/);
  assert.match(workspace, /\.learning-form-grid \.file-drop-shell\{padding:0 3px\}/);
});
test('教师视频导学支持 HTTPS 链接添加', () => {
  assert.match(learning, /id="learningMediaSource"/);
  assert.match(learning, /<option value="link">视频链接<\/option>/);
  assert.match(learning, /media\/links/);
  assert.match(learning, /learningCreateMediaLink/);
});
