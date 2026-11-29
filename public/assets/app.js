/* ================= 新思智教 · 核心壳：图标/导航/状态/渲染框架/认证/启动 ================= */
/* 图标库 */
const I = {
  home:'<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/>',
  prep:'<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/><path d="M8 15h2M14 15h2"/>',
  chart:'<path d="M3 21h18M6 21v-8M12 21V5M18 21v-11"/>',
  flow:'<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v3a3 3 0 0 0 3 3h6"/>',
  news:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h4v6H7zM14 8h3M14 12h3M7 18h10"/>',
  quiz:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M9 13a2 2 0 1 1 3 1.7c-.7.4-1 1-1 1.8"/><path d="M11 20h.01"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
  users:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-1a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v1"/><path d="M16 4a3 3 0 0 1 0 6M21 20v-1a5 5 0 0 0-3-4.6"/>',
  book:'<path d="M12 7v14M3 4h6a3 3 0 0 1 3 3v14a3 3 0 0 0-3-3H3ZM21 4h-6a3 3 0 0 0-3 3v14a3 3 0 0 1 3-3h6Z"/>',
  chat:'<path d="M21 15a4 4 0 0 1-4 4H8l-5 3V6a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z"/><path d="M8 9h8M8 13h5"/>',
  send:'<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  mic:'<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/>',
  target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  spark:'<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z"/>',
  download:'<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
  arrow:'<path d="M4 12h16M14 6l6 6-6 6"/>',
  eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  camera:'<path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13" r="3.5"/>',
  edit:'<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/>',
  refresh:'<path d="M21 12a9 9 0 1 1-3-6.7M21 3v6h-6"/>',
  lock:'<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4"/>',
  close:'<path d="M18 6 6 18M6 6l12 12"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4.3 1.7c-1 .7-1.8 1.2-1.8 2.8"/><path d="M12 17h.01"/>',
  settings:'<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
  external:'<path d="M15 3h6v6M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  play:'<path d="m8 5 11 7-11 7Z"/>',
  chevron:'<path d="m6 9 6 6 6-6"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
};
function ico(n,cls=''){return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${I[n]||''}</svg>`}

/* ================= 导航配置 ================= */
const NAV = {
  teacher:[
    {group:'概览'},
    {id:'t-home',name:'教学工作台',icon:'home'},
    {id:'t-class',name:'课程与班级',icon:'bell'},
    {group:'教学'},
    {id:'t-learning',name:'课程资源',icon:'play'},
    {id:'t-preview',name:'课前学情',icon:'prep'},
    {id:'t-attend',name:'课堂考勤',icon:'check'},
    {id:'t-calendar',name:'课表与安排',icon:'calendar'},
    {id:'t-ai',name:'AI教研',icon:'chat'},
    {group:'数据与评价'},
    {id:'t-analytics',name:'学情分析',icon:'chart'},
    {id:'t-practice',name:'实践任务',icon:'flow'},
    {group:'资源与工具'},
    {id:'t-material',name:'备课素材',icon:'news'},
    {id:'t-daily',name:'每日要闻',icon:'news'},
    {id:'t-knowledge',name:'课程知识库',icon:'book'},
    {id:'t-bank',name:'出题与题库',icon:'quiz'},
    {id:'t-summary',name:'学期总结',icon:'user'},
  ],
  student:[
    {group:'学习空间'},
    {id:'s-home',name:'我的学习',icon:'home'},
    {id:'s-learning',name:'课程学习',icon:'play'},
    {id:'s-daily',name:'每日要闻',icon:'news'},
    {id:'s-preview',name:'课前预习',icon:'prep'},
    {id:'s-progress',name:'学习进度与知识图谱',icon:'calendar'},
    {group:'练习与提升'},
    {id:'s-review',name:'复习与考试',icon:'book'},
    {id:'s-practice',name:'实践与讨论',icon:'flow'},
    {id:'s-chat',name:'AI助学',icon:'chat'},
    {group:'我的档案'},
    {id:'s-portrait',name:'我的学习记录',icon:'chart'},
  ],
  admin:[
    {group:'平台管理'},
    {id:'admin-console',name:'管理员控制台',icon:'settings',sections:[
      {id:'overview',name:'概览',icon:'home',desc:'在线状态、组织与平台数据'},
      {id:'online',name:'在线状态',icon:'target',desc:'实时连接、最近活动与登录会话',badgeKey:'adminOnline'},
      {id:'access-requests',name:'课程申请',icon:'users',desc:'学生课程加入申请审批',badgeKey:'adminAccess'},
      {id:'users',name:'账号管理',icon:'user',desc:'账号发放、学院与状态管理'},
      {id:'colleges',name:'学院管理',icon:'book',desc:'学院增删改查与账号关联'},
      {id:'tables',name:'数据表',icon:'flow',desc:'当前租户数据表结构与记录'},
      {id:'sql',name:'SQL 控制台',icon:'play',desc:'单条 SELECT 只读查询'},
      {id:'ai',name:'AI 服务',icon:'spark',desc:'问答服务与运行指标'},
      {id:'platform-settings',name:'平台设置',icon:'settings',desc:'学校信息、评分维度与存储配额'},
    ]},
    {id:'t-knowledge',name:'知识库管理',icon:'book'},
  ]
};

/* ================= 状态 ================= */
const state={
  auth:false,loading:false,entryError:null,
  user:{name:'',email:'',accountType:'student',roles:['student'],dept:'',classes:[]},
  role:'student',page:'s-home',tab:{},courseId:'',adminTab:'overview',
  data:{},session:null,llmReady:false,aiProvider:null,admin:null,
  attendanceCheckin:{teacherView:null,teacherScope:'',teacherLoading:false,teacherPolling:false,studentSubmitting:''},
  notificationUnreadCount:0,notificationTarget:null,
  chatSessions:[],chatSessionsOpen:true,chatLoadedMessages:null,chatModel:''
};
let settingsPreferences=null;
function availableCourses(){
  return (state.data.courses||[]).filter(course=>course&&course.id!==undefined&&course.id!==null&&String(course.id).trim());
}
function currentCourse(){
  return availableCourses().find(course=>String(course.id)===String(state.courseId||''))||null;
}
function requireCourseId(){
  const courseId=currentCourse()?.id;
  if(!courseId){toast('请先选择当前课程后再提交');return '';}
  return courseId;
}
const COURSE_STORAGE_KEY='xszj.currentCourse';
function readStoredCourseId(){try{return localStorage.getItem(COURSE_STORAGE_KEY)||'';}catch{return '';}}
function storeCourseId(id){try{if(id)localStorage.setItem(COURSE_STORAGE_KEY,String(id));}catch{}}
function clearInlinePanels(){document.querySelectorAll('.inline-disclosure').forEach(panel=>panel.remove());}
function switchCurrentCourse(value){
  const course=availableCourses().find(item=>String(item.id)===String(value));
  if(!course){toast('请选择可访问的课程');return;}
  if(String(state.courseId)===String(course.id))return;
  state.courseId=course.id;
  storeCourseId(course.id);
  state.paperData=null;state.paperCfg=null;state.currentPaperId='';
  state.calendarWeek=null;state.calEvents=null;
  state.knowledge=null;
  clearInlinePanels();
  render();
  toast('已切换课程：'+course.name);
}
/* 对话式语音记录状态 */
let voiceRecognition=null,voiceRecording=false,voiceFinalText='',voiceDraft=[];
const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>[...r.querySelectorAll(s)];

/* ================= 渲染框架 ================= */
function renderNav(){
  const items=NAV[state.role]||[];
  const badges={'s-preview':(state.data.questions||[]).filter(q=>q.is_mine&&q.status==='待回答').length||0,'s-home':(state.data.attendanceCheckins||[]).length||0};
  const focusedPage=$('#navMenu').contains(document.activeElement)?document.activeElement.dataset.page:null;
  const currentItem=items.find(item=>item.id===state.page);
  const adminSection=state.adminTab||'overview';
  const adminOnlineCount=Number(state.admin?.online?.summary?.onlineUsers??state.admin?.overview?.onlineUsers??0)||0;
  const adminAccessCount=Number(state.admin?.overview?.pendingAccessRequests??0)||0;
  const sectionBadge=(section)=>{
    if(!section.badgeKey)return '';
    const count=section.badgeKey==='adminOnline'?adminOnlineCount:section.badgeKey==='adminAccess'?adminAccessCount:0;
    const id=section.badgeKey==='adminOnline'?'navAdminOnlineBadge':'navAdminAccessBadge';
    return `<span class="nav-sub-badge" id="${id}" ${count>0?'':'hidden'}>${count>999?'999+':count}</span>`;
  };
  $('#navMenu').innerHTML=items.map(it=>{
    if(it.group)return '<div class="nav-group-title">'+esc(it.group)+'</div>';
    let html='<button type="button" class="nav-item '+(it.id===state.page?'active':'')+'" data-page="'+esc(it.id)+'" '+(it.id===state.page?'aria-current="page"':'')+'>'+ico(it.icon)+'<span>'+esc(it.name)+'</span>'+(badges[it.id]||it.badge?'<span class="badge">'+esc(badges[it.id]||it.badge)+'</span>':'')+'</button>';
    if(it.sections?.length&&state.role==='admin'){
      html+='<div class="nav-sub" role="group" aria-label="'+esc(it.name)+'分区">'+it.sections.map(section=>{
        const selected=state.page==='admin-console'&&section.id===adminSection;
        return '<button type="button" class="nav-subitem '+(selected?'active':'')+'" data-admin-section="'+esc(section.id)+'" '+(selected?'aria-current="page"':'')+'>'+ico(section.icon)+'<span>'+esc(section.name)+'</span>'+sectionBadge(section)+'</button>';
      }).join('')+'</div>';
    }
    return html;
  }).join('');
  $$('#navMenu .nav-item').forEach(button=>button.onclick=()=>navigateTo(button.dataset.page));
  $$('#navMenu [data-admin-section]').forEach(button=>button.onclick=()=>{if(typeof adminGoSection==='function')adminGoSection(button.dataset.adminSection);});
  $('#courseBadge').hidden=state.role==='admin';
  const courseSelect=$('#currentCourseId'),selectedCourse=currentCourse();
  if(courseSelect){
    const focused=courseSelect===document.activeElement;
    courseSelect.innerHTML=availableCourses().map(course=>`<option value="${esc(course.id)}">${esc(course.name)}</option>`).join('')||'<option value="">未选择课程</option>';
    courseSelect.value=selectedCourse?String(selectedCourse.id):'';
    if(focused)courseSelect.focus({preventScroll:true});
  }
  const notificationBtn=$('#notificationBtn');
  if(notificationBtn){
    const count=Math.max(0,Number(state.notificationUnreadCount)||0);
    notificationBtn.classList.toggle('has-dot',count>0);
    notificationBtn.setAttribute('aria-label',count?`通知，${count} 条未读`:'通知');
    const badge=$('#notificationBadge');
    if(badge){badge.hidden=count===0;badge.textContent=count>999?'999+':String(count);}
  }
  $('#workspace').hidden=false;
  const roleElement=$('#workspaceRole');if(roleElement)roleElement.textContent=({teacher:'教师',student:'学生',admin:'管理员'})[state.role]||'工作区';
  $('#workspacePage').textContent=currentItem?.name||'';
  if(focusedPage)$$('#navMenu .nav-item').find(button=>button.dataset.page===focusedPage)?.focus({preventScroll:true});
}
function setUser(){
  const isAdmin=state.role==='admin',isTeacher=state.role==='teacher',name=state.user.name||'用户';
  const userName=$('#userName');if(userName)userName.textContent=isAdmin?name:name+(isTeacher?' 老师':' 同学');
  const userRole=$('#userRole');if(userRole)userRole.textContent=isAdmin?'管理员':isTeacher?(state.user.dept||'教师'):'学生';
  const avatar=$('#userAvatar');if(avatar)avatar.textContent=[...name][0]||'用';
  if($('#umName'))$('#umName').textContent=$('#userName')?.textContent||name;
  if($('#umEmail'))$('#umEmail').textContent=state.user.email||'';
}
function qaServiceStatus(service){
  if(!service?.provider)return '状态未知';
  if(service.provider==='demo')return '课程知识库检索（未接入外部模型）';
  if(service.provider==='minimax')return service.configured?'MiniMax Token Plan 已配置':'MiniMax Token Plan 未配置';
  return service.configured?'外部模型已配置':'外部模型未配置';
}
function head(title,desc='',actions=''){
  return `<div class="page-head"><div><h1 class="page-title">${title}</h1>${desc?`<div class="page-desc">${desc}</div>`:''}</div>${actions?`<div class="head-actions">${actions}</div>`:''}</div>`;
}
function wrapPageContent(html){
  const template=document.createElement('template');
  template.innerHTML=String(html||'');
  const header=template.content.querySelector('.page-head');
  if(!header)return `<div class="page-scroll">${template.innerHTML}</div>`;
  header.remove();
  return `${header.outerHTML}<div class="page-scroll">${template.innerHTML}</div>`;
}

/* 统一空状态：图标 + 原因 + 主动作，避免大块空白面板 */
function emptyState({icon='book',title='暂无数据',description='',action=''}={}){
  return `<div class="empty-state">
    <span class="empty-state-icon">${ico(icon)}</span>
    <div class="empty-state-copy"><strong>${esc(title)}</strong>${description?`<p>${esc(description)}</p>`:''}</div>
    ${action?`<div class="empty-state-action">${action}</div>`:''}
  </div>`;
}

/* Tom Select 全站下拉增强：下拉挂载到 body，避免被面板和滚动容器裁剪 */
const enhancedFileInputs=new WeakSet();
function renderFileDropHint(input,hint){
  const names=[...(input.files||[])].map(file=>file.name);
  hint.textContent=names.length?names.join('、'):'点击选择文件，或拖到此处';
  hint.title=names.join('、');
}
function enhanceFileInputs(root=document){
  const inputs=[];
  if(root instanceof Element&&root.matches('input[type="file"]'))inputs.push(root);
  if(root instanceof Element||root instanceof Document)inputs.push(...root.querySelectorAll('input[type="file"]'));
  for(const input of inputs){
    if(enhancedFileInputs.has(input)||input.closest('.file-drop-shell'))continue;
    const shell=document.createElement('div');
    shell.className='file-drop-shell';
    shell.tabIndex=0;
    shell.setAttribute('role','button');
    const button=document.createElement('span');
    button.className='file-drop-button';
    button.textContent='选择文件';
    const hint=document.createElement('span');
    hint.className='file-drop-hint';
    input.classList.add('file-drop-native');
    input.parentNode.insertBefore(shell,input);
    shell.append(button,input,hint);
    const open=()=>input.click();
    const update=()=>renderFileDropHint(input,hint);
    shell.addEventListener('click',event=>{if(event.target!==input)open();});
    shell.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();open();}});
    shell.addEventListener('dragover',event=>{event.preventDefault();event.dataTransfer.dropEffect='copy';shell.classList.add('is-dragover');});
    shell.addEventListener('dragleave',()=>shell.classList.remove('is-dragover'));
    shell.addEventListener('drop',event=>{
      event.preventDefault();shell.classList.remove('is-dragover');
      const files=[...event.dataTransfer.files];if(!files.length)return;
      const transfer=new DataTransfer();
      for(const file of input.multiple?files:files.slice(0,1))transfer.items.add(file);
      input.files=transfer.files;update();input.dispatchEvent(new Event('change',{bubbles:true}));
    });
    input.addEventListener('change',update);
    enhancedFileInputs.add(input);
    update();
  }
}
const enhancedSelects=new WeakMap();
let selectEnhanceObserver=null;
let enhancingSelects=false;
let courseMarqueeObserver=null;
let courseMarqueeControl=null;
let courseCardMarqueeObserver=null;
function buildMarqueeTrack(item,text){
  const track=document.createElement('span');
  track.className='cb-marquee-track';
  for(const hidden of [false,true]){
    const span=document.createElement('span');
    span.className='cb-marquee-copy';
    span.textContent=text;
    if(hidden)span.setAttribute('aria-hidden','true');
    track.append(span);
  }
  item.replaceChildren(track);
}
function updateCurrentCourseMarquee(){
  const control=$('#currentCourseId-ts-control'),item=control?.querySelector('.item'),select=$('#currentCourseId');
  if(!control||!item||!select){courseMarqueeControl=null;courseMarqueeObserver?.disconnect();return;}
  const text=select.options[select.selectedIndex]?.textContent.trim()||'';
  control.title=text;
  control.classList.remove('is-marquee');
  if(item.dataset.marqueeText!==text||item.querySelector('.cb-marquee-track')){
    item.dataset.marqueeText=text;
    item.replaceChildren(text);
  }
}
function updateCourseCardMarquees(){
  const context=document.createElement('canvas').getContext('2d');
  for(const title of $$('.course-card-title')){
    const text=title.dataset.marqueeText||title.textContent.trim();
    const style=getComputedStyle(title);
    context.font=style.font;
    const marquee=context.measureText(text).width>title.clientWidth+1;
    title.classList.toggle('is-marquee',marquee);
    if(!marquee){
      if(title.dataset.marqueeText!==text)title.textContent=text;
      title.dataset.marqueeText=text;
    }else if(title.dataset.marqueeText!==text||!title.querySelector('.cb-marquee-track')){
      title.dataset.marqueeText=text;
      buildMarqueeTrack(title,text);
    }
  }
}
function observeCurrentCourseMarquee(){
  const control=$('#currentCourseId-ts-control');
  if(control!==courseMarqueeControl){
    courseMarqueeObserver?.disconnect();
    courseMarqueeControl=control;
    if(control){
      courseMarqueeObserver=new ResizeObserver(()=>updateCurrentCourseMarquee());
      courseMarqueeObserver.observe(control);
    }
  }
  updateCurrentCourseMarquee();
  const main=$('#main');
  if(main&&!courseCardMarqueeObserver){
    courseCardMarqueeObserver=new ResizeObserver(()=>updateCourseCardMarquees());
    courseCardMarqueeObserver.observe(main);
  }
  updateCourseCardMarquees();
}
function enhancedSelectSignature(select){
  return [...select.options].map(option=>`${option.value}\u0000${option.text}\u0000${option.selected}`).join('\u0001');
}
function alignTomSelectDropdown(select,dropdown){
  requestAnimationFrame(()=>{
    const control=document.getElementById(`${select?.id||''}-ts-control`)||select?.closest('.ts-wrapper')?.querySelector('.ts-control');
    if(!control||!dropdown?.isConnected)return;
    const rect=control.getBoundingClientRect();
    dropdown.style.left=Math.round(rect.left+window.scrollX)+'px';
  });
}
function enhanceSelects(root=document){
  if(!window.TomSelect||enhancingSelects)return;
  enhancingSelects=true;
  try{
    const selects=[];
    if(root instanceof Element&&root.matches('select'))selects.push(root);
    if(root instanceof Element||root instanceof Document)selects.push(...root.querySelectorAll('select'));
    for(const select of selects){
      const existing=enhancedSelects.get(select);
      if(existing){
        const signature=enhancedSelectSignature(select);
        if(select.dataset.tomSignature!==signature){
          const value=select.multiple?[...select.selectedOptions].map(option=>option.value):select.value;
          const options=[...select.options].map(option=>({value:option.value,text:option.text,disabled:option.disabled}));
          existing.clear(true);
          existing.clearOptions();
          existing.addOptions(options);
          if(select.multiple?value.length:value)existing.setValue(value,true);
          existing.refreshOptions(false);
          select.dataset.tomSignature=enhancedSelectSignature(select);
        }
        continue;
      }
      if(select.closest('.ts-wrapper'))continue;
      if(select.dataset.tomSkip==='true')continue;
      const signature=enhancedSelectSignature(select);
      if(select.dataset.tomEnhanced==='true')continue;
      const multiple=select.multiple;
      const instance=new window.TomSelect(select,{
        dropdownParent:'body',
        hideSelected:true,
        maxItems:multiple?null:1,
        allowEmptyOption:select.dataset.tomAllowEmpty!=='false',
        create:false,
        controlInput:multiple?'<input type="text" autocomplete="off" size="1" aria-label="搜索选项">':null,
        plugins:multiple?['remove_button']:[],
        onChange:()=>{},
        onDropdownOpen:(dropdown)=>alignTomSelectDropdown(select,dropdown),
      });
      enhancedSelects.set(select,instance);
      select.dataset.tomEnhanced='true';
      select.dataset.tomSignature=enhancedSelectSignature(select);
      const control=document.getElementById(`${select.id}-ts-control`);
      if(control)control.title=select.selectedOptions?.[0]?.textContent.trim()||'';
    }
    enhanceFileInputs(root);
    requestAnimationFrame(observeCurrentCourseMarquee);
  }finally{
    enhancingSelects=false;
  }
}
function destroyEnhancedSelect(select){
  const instance=enhancedSelects.get(select);
  if(instance){instance.destroy();enhancedSelects.delete(select);}
  delete select.dataset.tomEnhanced;
}
function initSelectEnhancement(){
  enhanceSelects();
  if(selectEnhanceObserver)return;
  selectEnhanceObserver=new MutationObserver(records=>{
    for(const record of records){
      for(const node of record.removedNodes){
        if(node.nodeType!==1)continue;
        if(node.matches('select'))destroyEnhancedSelect(node);
        node.querySelectorAll?.('select').forEach(destroyEnhancedSelect);
      }
    }
    enhanceSelects();
  });
  selectEnhanceObserver.observe(document.body,{childList:true,subtree:true});
}

/* 手机端页面操作收纳：保留主操作，其余动作进入“更多”菜单 */
const headActionState=new WeakMap();
function enhanceHeadActions(){
  const actions=$('#main .page-head > .head-actions');
  if(!actions)return;
  const area=$('.work-area');
  const rootFont=parseFloat(getComputedStyle(document.documentElement).fontSize)||16;
  const compact=Boolean(area&&area.clientWidth<rootFont*42);
  const items=[...actions.children].filter(node=>node.nodeType===1&&!node.classList.contains('head-more'));
  if(items.length<=1)return;
  let saved=headActionState.get(actions);
  if(compact&&!saved){
    const primary=items.find(node=>node.classList.contains('btn-primary'))||items[0];
    const details=document.createElement('details');
    details.className='head-more';
    details.innerHTML='<summary class="btn btn-ghost btn-sm" aria-label="更多操作">更多'+ico('chevron')+'</summary><div class="head-more-menu" role="menu"></div>';
    const menu=details.querySelector('.head-more-menu');
    for(const item of items){if(item!==primary)menu.appendChild(item);}
    actions.appendChild(details);
    saved={primary,details,menu,items};
    headActionState.set(actions,saved);
  }else if(!compact&&saved){
    for(const item of saved.items){if(item!==saved.primary)actions.insertBefore(item,saved.details);}
    saved.details.remove();
    headActionState.delete(actions);
  }
}
function closeHeadMenus(except=null){
  $$('.head-more[open]').forEach(details=>{if(details!==except)details.open=false;});
}
document.addEventListener('click',event=>{
  if(!event.target.closest('.head-more'))closeHeadMenus();
});
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape')return;
  const open=$('.head-more[open]');
  if(open){closeHeadMenus();open.querySelector('summary')?.focus();}
});
const roleHome={admin:'admin-console',teacher:'t-home',student:'s-home'};
const VIZ_THEME=Object.freeze({
  ink:'#26221f',
  ink2:'#5c554d',
  ink3:'#7b7369',
  grid:'#ede8e0',
  axis:'#d8d1c6',
  track:'#f3efe8',
  surface:'#ffffff',
  primary:'#b02a24',
  secondary:'#257de0',
  palette:['#b02a24','#257de0','#e07a22','#6a4ce2','#089974','#c48600'],
  font:'"Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif',
});
function vizTooltip(extra={}){
  return {
    confine:true,
    backgroundColor:'rgba(38,34,31,.94)',
    borderColor:'rgba(255,255,255,.12)',
    borderWidth:1,
    padding:[10,14],
    extraCssText:'border-radius:10px;box-shadow:0 12px 32px rgba(26,22,19,.22);backdrop-filter:blur(8px);',
    textStyle:{color:'#faf8f4',fontSize:13,fontFamily:VIZ_THEME.font},
    axisPointer:{type:'shadow',shadowStyle:{color:'rgba(176,42,36,.05)'}},
    ...extra,
  };
}
const workspaceCharts=new Map();
let workspaceChartObserver=null;
function ensureWorkspaceChartObserver(){
  if(workspaceChartObserver||typeof ResizeObserver==='undefined')return workspaceChartObserver;
  workspaceChartObserver=new ResizeObserver(entries=>{
    for(const entry of entries){
      const chart=workspaceCharts.get(entry.target);
      if(chart&&entry.target.isConnected)chart.resize();
    }
  });
  return workspaceChartObserver;
}
function disposeWorkspaceCharts(){
  for(const [element,chart] of workspaceCharts){
    workspaceChartObserver?.unobserve(element);
    chart.dispose();
  }
  workspaceCharts.clear();
}
function mountWorkspaceChart(id,option){
  if(!window.echarts)return null;
  const element=document.getElementById(id);if(!element)return null;
  const previous=workspaceCharts.get(element);
  if(previous){workspaceChartObserver?.unobserve(element);previous.dispose();}
  const chart=window.echarts.init(element,null,{renderer:'canvas'});
  chart.setOption({textStyle:{fontFamily:VIZ_THEME.font,color:VIZ_THEME.ink2},...option});
  workspaceCharts.set(element,chart);
  ensureWorkspaceChartObserver()?.observe(element);
  requestAnimationFrame(()=>{if(element.isConnected)chart.resize();});
  return chart;
}
window.addEventListener('resize',()=>{for(const [element,chart] of workspaceCharts){if(element.isConnected)chart.resize();else{chart.dispose();workspaceCharts.delete(element);}}});
const HIDDEN_PAGES={student:['s-knowledge']};
function allowedPage(page,role=state.role){return (NAV[role]||[]).some(item=>item.id===page)||(HIDDEN_PAGES[role]||[]).includes(page);}
function pageFromLocation(){const hint=location.hash.slice(2).split('?')[0];return location.hash.startsWith('#/')&&allowedPage(hint)?hint:roleHome[state.role];}
function setPageLocation(page,replace=false){
  if(location.hash==='#/'+page)return;
  history[replace?'replaceState':'pushState'](null,'','#/'+page);
}
function navigateTo(page,{fromHistory=false}={}){
  if(!state.auth||state.loading||state.entryError||!allowedPage(page))return;
  const changed=page!==state.page;
  closeWorkspaceNav();
  if(changed){
    if(page!=='t-class'&&typeof stopVoiceRecord==='function')stopVoiceRecord();
    if(activeOverlay==='modal')closeModal(false);
    if(activeOverlay==='drawer')closeDrawer(false);
    overlayReturnFocus=null;
    state.page=page;
    if(!fromHistory)setPageLocation(page);
    clearInlinePanels();
    render();
    window.scrollTo({top:0});
  }
  $('#main')?.focus({preventScroll:true});
}
function render(){
  disposeWorkspaceCharts();
  cleanupKnowledgeGraphInstances();
  const authRoot=$('#authRoot'),workspace=$('#workspace'),entry=$('#entryStatus');
  entry.hidden=!state.loading&&!state.entryError;
  workspace.hidden=!state.auth||!entry.hidden;
  if(!entry.hidden){
    authRoot.hidden=true;
    document.body.classList.remove('auth-mode');
    if(state.loading){
      entry.innerHTML='<div class="loading-view" role="status"><span class="loading-indicator" aria-hidden="true"></span><p>正在连接课程平台</p></div>';
    }else{
      const action=state.auth?'loadWorkspace()':'boot()';
      entry.innerHTML='<div class="entry-error"><h1>暂时无法进入平台</h1><p role="alert">'+esc(state.entryError)+'</p><div class="entry-actions"><button type="button" class="btn btn-primary" onclick="'+action+'">重试</button>'+(state.auth?'<button type="button" class="btn btn-ghost" onclick="doLogout(this)">退出登录</button>':'<button type="button" class="btn btn-ghost" onclick="showLogin()">返回登录</button>')+'</div></div>';
      entry.querySelector('button')?.focus();
    }
    return;
  }
  if(!state.auth){closeWorkspaceNav();renderAuth();return;}
  authRoot.hidden=true;
  document.body.classList.remove('auth-mode');
  if(!allowedPage(state.page))state.page=roleHome[state.role];
  renderNav();setUser();
  const pages=state.role==='student'?PAGES_S:PAGES_T;
  const main=$('#main'),pageId=state.page,focusId=main.contains(document.activeElement)?document.activeElement.id:'';
  const showPageError=(error)=>{
    if(state.page!==pageId||!state.auth||state.loading||workspace.hidden)return;
    console.error('页面加载失败',pageId,error);
    main.innerHTML=wrapPageContent(head((NAV[state.role]||[]).find(item=>item.id===pageId)?.name||'')+'<div class="empty workspace-error" role="alert"><p>此页面暂时无法显示。</p><button type="button" class="btn btn-primary" onclick="render()">重新加载页面</button></div>');
  };
  try{
    main.innerHTML=wrapPageContent(pages[pageId]());
    if(state.notificationTarget)setTimeout(()=>NotificationStream.applyNotificationTarget(),0);
    enhanceKnowledgeSourceDownloads(main);
    $('#announcements').textContent=$('#workspacePage').textContent;
    bindCommon();
    enhanceHeadActions();
    enhanceSelects(main);
    if(focusId)document.getElementById(focusId)?.focus({preventScroll:true});
    Promise.resolve(AFTER[pageId]?.()).catch(showPageError);
  }catch(error){showPageError(error);}
}
function accountTypeFrom(user={}){
  const allowed=['admin','teacher','student'];
  const declared=user.accountType||user.account_type;
  if(allowed.includes(declared))return declared;
  const roles=Array.isArray(user.roles)?user.roles:typeof user.roles==='string'?user.roles.split(','):[];
  return allowed.find(type=>roles.includes(type))||'student';
}
async function enterApp(session){
  if(!session?.user)throw new Error('登录接口未返回账号信息');
  state.session=session;state.auth=true;
  await loadWorkspace();
}
async function loadWorkspace(){
  if(!state.session)return;
  state.entryError=null;state.loading=true;render();
  let identity;
  let scannedCheckin='';
  try{
    const hash=location.hash||'';
    const queryIndex=hash.indexOf('?');
    if(hash.startsWith('#/')&&queryIndex>=0){
      scannedCheckin=String(new URLSearchParams(hash.slice(queryIndex+1)).get('checkin')||'').trim();
    }
    const payload=await DB.loadAll();
    identity=payload.user||state.session.user;
    const accountType=accountTypeFrom(identity);
    const selectedCourseId=state.courseId;
    state.data=payload;
    const courses=availableCourses();
    const keptCourse=courses.find(course=>String(course.id)===String(selectedCourseId||''));
    const storedCourse=courses.find(course=>String(course.id)===readStoredCourseId());
    const courseWithSessions=courses.find(course=>(payload.courseSessions||[]).some(session=>String(session.course_id)===String(course.id)));
    state.courseId=(keptCourse||storedCourse||courseWithSessions||courses[0])?.id||'';
    if(state.courseId)storeCourseId(state.courseId);
    state.user={name:identity.name||'用户',email:identity.email||'',dept:identity.dept||'',tenantId:identity.tenantId||state.session.user.tenantId||'',accountType,roles:[accountType],classes:(payload.courses||[]).map(course=>course.name)};
    state.role=accountType;
    state.notificationUnreadCount=Math.max(Number(payload.notificationUnreadCount)||0,(payload.notifications||[]).filter(item=>!item.read_at).length);
    state.page=pageFromLocation();
    setPageLocation(state.page,true);
  }catch(error){
    if(error.status===401){startFreshSession('登录已失效，请重新登录。');return;}
    state.entryError=error.message||'未能读取课程数据，请重试。';
  }
  state.loading=false;render();
  if(!state.entryError){
    NotificationStream.start(identity);
    if(/^\d{6}$/.test(scannedCheckin)&&state.role==='student'){
      setTimeout(()=>window.dispatchEvent(new CustomEvent('xszj:scanned-checkin',{detail:{code:scannedCheckin}})),0);
    }
    $('#main')?.focus({preventScroll:true});
    void initModel().then(id=>{state.llmReady=Boolean(id);});
  }
}
function startFreshSession(message='',clearRoute=false){
  NotificationStream.stop();
  state.notificationUnreadCount=0;state.notificationTarget=null;
  state.auth=false;
  if(activeOverlay==='modal')closeModal(false);
  if(activeOverlay==='drawer')closeDrawer(false);
  $('#workspace').hidden=true;
  $('#main').replaceChildren();
  try{if(message)sessionStorage.setItem('xszj-login-message',message);}catch{}
  if(clearRoute)history.replaceState(null,'',location.pathname+location.search);
  location.reload();
}
/* ================= 认证与数据权限 ================= */
function renderAuth(){
  const authRoot=$('#authRoot');if(authRoot)authRoot.hidden=false;
  document.body.classList.add('auth-mode');$('#workspace').hidden=true;
  const brand='<div class="auth-brand"><div class="brand-logo">'+ico('book')+'</div><div class="bt"><b>新思智教</b><span>高校思政课程平台</span></div></div>';
  const form=`<div class="auth-h">账号登录</div><div class="auth-tip">账号由管理员发放，请使用分配的邮箱和密码。学生首次登录需使用管理员发放的激活码设置密码。</div><form id="loginForm" class="auth-form" onsubmit="event.preventDefault();doLogin()"><div class="auth-field"><label for="loginEmail">邮箱</label><input id="loginEmail" name="email" type="email" autocomplete="username" required placeholder="name@school.edu.cn"></div><div class="auth-field"><label for="loginPwd">密码</label><input id="loginPwd" name="password" type="password" autocomplete="current-password" placeholder="首次登录可留空"></div><div class="auth-foot"><a href="#" onclick="event.preventDefault();showPasswordResetRequest()">忘记密码？</a><a href="#" onclick="event.preventDefault();showStudentActivation()">首次登录设置密码</a></div><div class="auth-error" id="authError" role="alert"></div><button class="btn btn-primary auth-btn" type="submit">登录</button></form>`;
  $('#authRoot').innerHTML='<div class="auth-layout"><div class="auth-side" aria-hidden="true"></div><div class="auth-main"><div class="auth-card">'+brand+form+'</div></div></div>';
  try{const message=sessionStorage.getItem('xszj-login-message');if(message){sessionStorage.removeItem('xszj-login-message');$('#authError').textContent=message;}}catch{}
  const resetToken=new URLSearchParams(location.search).get('token')||'';
  if(resetToken&&resetToken.length<=256)showPasswordResetConfirm('',resetToken);
}
function showLogin(){
  NotificationStream.stop();
  state.auth=false;state.loading=false;state.entryError=null;
  render();
}
function showPasswordResetRequest(){
  const email=passwordResetAccountEmail||$('#loginEmail')?.value.trim()||'';
  openModal('找回密码',`
    <form id="passwordResetRequestForm" onsubmit="event.preventDefault();submitPasswordResetRequest()">
      <div class="auth-tip">输入管理员发放账号时使用的邮箱。重置令牌仅发送给已存在的账号；若未收到，请确认邮箱或联系学校平台管理员。</div>
      <div class="auth-field"><label for="passwordResetEmail">账号邮箱</label><input id="passwordResetEmail" name="email" type="email" autocomplete="email" required value="${esc(email)}" placeholder="name@school.edu.cn"></div>
      <div id="passwordResetRequestError" class="auth-error" role="alert"></div>
    </form>`,
    '<button type="button" class="btn btn-ghost" onclick="closeModal()">返回登录</button><button id="passwordResetRequestSubmit" type="submit" form="passwordResetRequestForm" class="btn btn-primary">发送重置令牌</button>');
}
async function submitPasswordResetRequest(){
  const form=$('#passwordResetRequestForm'),button=$('#passwordResetRequestSubmit'),errorBox=$('#passwordResetRequestError');
  if(!form||button?.disabled)return;
  const email=$('#passwordResetEmail')?.value.trim()||'';
  const tenantId=TENANT_ID;
  errorBox.textContent='';
  if(!/^\S+@\S+\.\S+$/.test(email)){errorBox.textContent='请输入有效的账号邮箱';$('#passwordResetEmail')?.focus();return;}
  form.setAttribute('aria-busy','true');button.disabled=true;button.textContent='正在提交…';
  try{
    await Auth.requestPasswordReset(email,tenantId);
    passwordResetAccountEmail=email;
    showPasswordResetConfirm(email);
  }catch(error){
    errorBox.textContent='重置请求失败：'+(error.message||'请检查网络后重试');
    button.disabled=false;button.textContent='发送重置令牌';
  }finally{form?.removeAttribute('aria-busy');}
}
function showPasswordResetConfirm(email='',token=''){
  openModal('设置新密码',`
    <form id="passwordResetConfirmForm" onsubmit="event.preventDefault();submitPasswordResetConfirm()">
      <div class="auth-tip">${token?'邮件链接已带入重置令牌，请设置新密码。':`重置请求已提交。若“${esc(email)}”是已发放账号，请查收邮件中的重置令牌并填写；未收到时可返回重新请求或联系管理员。`}</div>
      <div class="auth-field"><label for="passwordResetToken">重置令牌</label><input id="passwordResetToken" name="token" autocomplete="one-time-code" maxlength="256" required value="${esc(token)}" placeholder="请输入邮件中的令牌"></div>
      <div class="auth-field"><label for="passwordResetNewPassword">新密码</label><input id="passwordResetNewPassword" name="newPassword" type="password" autocomplete="new-password" minlength="8" maxlength="1024" required placeholder="至少 8 个字符"></div>
      <div class="auth-field"><label for="passwordResetConfirmPassword">确认新密码</label><input id="passwordResetConfirmPassword" type="password" autocomplete="new-password" minlength="8" maxlength="1024" required placeholder="再次输入新密码"></div>
      <div id="passwordResetConfirmError" class="auth-error" role="alert"></div>
    </form>`,
    '<button type="button" class="btn btn-ghost" onclick="showPasswordResetRequest()">返回上一步</button><button id="passwordResetConfirmSubmit" type="submit" form="passwordResetConfirmForm" class="btn btn-primary">确认重置</button>');
}
async function submitPasswordResetConfirm(){
  const form=$('#passwordResetConfirmForm'),button=$('#passwordResetConfirmSubmit'),errorBox=$('#passwordResetConfirmError');
  if(!form||button?.disabled)return;
  const token=$('#passwordResetToken')?.value.trim()||'';
  const password=$('#passwordResetNewPassword')?.value||'';
  const confirmation=$('#passwordResetConfirmPassword')?.value||'';
  errorBox.textContent='';
  if(!token){errorBox.textContent='请输入重置令牌';$('#passwordResetToken')?.focus();return;}
  if(password.length<8){errorBox.textContent='新密码至少需要 8 个字符';$('#passwordResetNewPassword')?.focus();return;}
  if(password!==confirmation){errorBox.textContent='两次输入的新密码不一致';$('#passwordResetConfirmPassword')?.focus();return;}
  form.setAttribute('aria-busy','true');button.disabled=true;button.textContent='正在重置…';
  try{
    await Auth.confirmPasswordReset(token,password);
    openModal('密码已重置','<div class="auth-tip" role="status">密码已成功重置，请返回登录页使用新密码登录。</div>','<button type="button" class="btn btn-primary" onclick="closePasswordResetSuccess()">返回登录</button>');
  }catch(error){
    errorBox.textContent='密码重置失败：'+(error.message||'请检查令牌是否有效后重试');
    button.disabled=false;button.textContent='确认重置';
  }finally{form?.removeAttribute('aria-busy');}
}
function closePasswordResetSuccess(){
  passwordResetAccountEmail='';
  try{
    const url=new URL(location.href);url.searchParams.delete('token');history.replaceState(null,'',url.pathname+url.search+url.hash);
  }catch{}
  closeModal();
  setTimeout(()=>$('#loginEmail')?.focus(),0);
}
async function doLogin(){
  const form=$('#loginForm'),submit=form?.querySelector('button[type="submit"]');
  if(!form||submit?.disabled)return;
  const email=$('#loginEmail').value.trim(),pwd=$('#loginPwd').value,tenantId=TENANT_ID;
  const err=$('#authError');err.textContent='';
  if(!email){err.textContent='请输入邮箱';return;}
  if(!/^\S+@\S+\.\S+$/.test(email)){err.textContent='邮箱格式不正确';return;}
  form.setAttribute('aria-busy','true');
  if(submit){submit.disabled=true;submit.textContent='正在登录';}
  try{
    const session=await Auth.signIn(email,pwd,tenantId);
    await enterApp(session);
  }catch(e){
    if(e.code==='ACCOUNT_ACTIVATION_REQUIRED'){
      showStudentActivation(email);
      return;
    }
    err.textContent='登录失败：'+(e.message||'邮箱或密码错误');
    if(submit){submit.disabled=false;submit.textContent='登录';}
  }finally{form?.removeAttribute('aria-busy');}
}
function showStudentActivation(identifier=''){
  if(activeOverlay==='modal')closeModal(false);
  const authRoot=$('#authRoot');if(!authRoot)return;
  authRoot.hidden=false;document.body.classList.add('auth-mode');$('#workspace').hidden=true;
  const loginEmail=$('#loginEmail')?.value.trim()||'';
  const brand='<div class="auth-brand"><div class="brand-logo">'+ico('book')+'</div><div class="bt"><b>新思智教</b><span>高校思政课程平台</span></div></div>';
  const form=`
    <div class="auth-h">首次登录设置密码</div>
    <div class="auth-tip">该学生账号尚未设置密码，必须完成激活后才能进入平台。请输入管理员发放的学号或邮箱、8 位激活码和新密码；激活码 10 分钟内有效且仅可使用一次。</div>
    <form id="studentActivationForm" class="auth-form" onsubmit="event.preventDefault();submitStudentActivation()">
      <div class="auth-field"><label for="studentActivationIdentifier">学号或邮箱</label><input id="studentActivationIdentifier" name="studentNo" autocomplete="username" maxlength="254" required value="${esc(identifier||loginEmail)}" placeholder="请输入学号或登录邮箱"></div>
      <div class="auth-field"><label for="studentActivationCode">激活码</label><input id="studentActivationCode" name="activationCode" inputmode="numeric" autocomplete="one-time-code" minlength="8" maxlength="8" pattern="[0-9]{8}" required placeholder="请输入 8 位数字激活码"></div>
      <div class="auth-field"><label for="studentActivationPassword">新密码</label><input id="studentActivationPassword" name="newPassword" type="password" autocomplete="new-password" minlength="8" maxlength="1024" required placeholder="至少 8 个字符"></div>
      <div class="auth-field"><label for="studentActivationConfirmPassword">确认新密码</label><input id="studentActivationConfirmPassword" type="password" autocomplete="new-password" minlength="8" maxlength="1024" required placeholder="再次输入新密码"></div>
      <div id="studentActivationError" class="auth-error" role="alert"></div>
      <button id="studentActivationSubmit" class="btn btn-primary auth-btn" type="submit">设置密码并进入平台</button>
      <div class="auth-foot"><a href="#" onclick="event.preventDefault();closeStudentActivation()">返回登录</a></div>
    </form>`;
  authRoot.innerHTML='<div class="auth-layout"><div class="auth-side" aria-hidden="true"></div><div class="auth-main"><div class="auth-card">'+brand+form+'</div></div></div>';
  setTimeout(()=>$('#studentActivationIdentifier')?.focus(),0);
}
async function submitStudentActivation(){
  const form=$('#studentActivationForm'),button=$('#studentActivationSubmit'),errorBox=$('#studentActivationError');
  if(!form||button?.disabled)return;
  const studentNo=$('#studentActivationIdentifier')?.value.trim()||'';
  const tenantId=TENANT_ID;
  const activationCode=$('#studentActivationCode')?.value.trim()||'';
  const password=$('#studentActivationPassword')?.value||'';
  const confirmation=$('#studentActivationConfirmPassword')?.value||'';
  errorBox.textContent='';
  if(!studentNo){errorBox.textContent='请输入学号或登录邮箱';$('#studentActivationIdentifier')?.focus();return;}
  if(!/^\d{8}$/.test(activationCode)){errorBox.textContent='请输入 8 位数字激活码';$('#studentActivationCode')?.focus();return;}
  if(password.length<8||password.length>1024){errorBox.textContent='新密码长度必须为 8 至 1024 个字符';$('#studentActivationPassword')?.focus();return;}
  if(password!==confirmation){errorBox.textContent='两次输入的新密码不一致';$('#studentActivationConfirmPassword')?.focus();return;}
  form.setAttribute('aria-busy','true');button.disabled=true;button.textContent='正在设置密码…';
  try{
    const session=await Auth.activate({tenantId,studentNo,activationCode,password});
    await enterApp(session);
  }catch(error){
    errorBox.textContent='激活失败：'+(error.message||'请检查激活码是否有效后重试');
    button.disabled=false;button.textContent='设置密码并进入平台';
  }finally{form?.removeAttribute('aria-busy');}
}
function closeStudentActivation(){
  renderAuth();
  setTimeout(()=>$('#loginEmail')?.focus(),0);
}
async function doLogout(button){
  NotificationStream.stop();
  const target=button||document.activeElement;
  if(target instanceof HTMLButtonElement)target.disabled=true;
  try{await Auth.signOut();}catch(error){
    if(target instanceof HTMLButtonElement)target.disabled=false;
    toast('退出失败：'+(error.message||'请重试'));return;
  }
  startFreshSession('',true);
}
function showPerm(){
  const menu=$('#userMenu');if(menu)menu.classList.remove('show');$('#userChip')?.setAttribute('aria-expanded','false');
  toast(state.role==='admin'?'管理员身份：仅管理当前租户的业务数据、用户与知识库':state.role==='teacher'?'教师身份：仅可见本人主讲课程及关联数据（数据库行级隔离）':'学生身份：仅可见本人学习数据（数据库行级隔离）');
}

function formatDateTime(value){
  if(value===undefined||value===null||value==='')return '—';
  const date=new Date(value);
  if(Number.isNaN(date.getTime()))return String(value);
  return date.toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
}
function toast(msg){
  const el=document.createElement('div');el.className='toast';
  el.innerHTML=ico('check')+`<span>${esc(msg)}</span>`;document.body.appendChild(el);
  setTimeout(()=>el.remove(),2600);
}

/* 为既有检索、概念依据和课件依据视图补齐原件下载入口。 */
const knowledgeDownloadEnhanced=new WeakSet();
let knowledgeDownloadObserver=null;
function knowledgeDownloadPassages(){
  const passages=[...(KB?.passages||[])];
  if(typeof learningStore!=='undefined'&&learningStore){
    for(const record of Object.values(learningStore.preclass||{}))passages.push(...(record.searchHits||[]));
    for(const editor of Object.values(learningStore.remedialEditors||{}))passages.push(...(editor.hits||[]));
  }
  return passages.filter(passage=>passage&&kbResourceDownloadUrl(passage));
}
function createKnowledgeOriginalDownload(passage){
  const url=kbResourceDownloadUrl(passage);if(!url)return null;
  const link=document.createElement('a');
  link.className='btn btn-ghost btn-sm kb-resource-download';
  link.href=url;link.target='_blank';link.rel='noopener noreferrer';
  link.textContent='下载原件';
  link.title='下载原件：'+(passage.documentTitle||passage.title||'课程资料');
  link.setAttribute('aria-label',link.title);
  return link;
}
function enhanceKnowledgeSourceDownloads(root=document){
  if(!(root instanceof Element))return;
  const passages=knowledgeDownloadPassages();if(!passages.length)return;
  const byLabel=new Map(),byTitle=new Map();
  for(const passage of passages){
    const label=kbSourceLabel(passage);
    if(!byLabel.has(label))byLabel.set(label,[]);
    byLabel.get(label).push(passage);
    const title=String(passage.title||passage.section||passage.chapter||passage.documentTitle||'').trim();
    if(title){if(!byTitle.has(title))byTitle.set(title,[]);byTitle.get(title).push(passage);}
  }
  const containers=[];
  if(root.matches('.basis-hit,.src,.learning-pick-list label,.notice.b'))containers.push(root);
  containers.push(...root.querySelectorAll('.basis-hit,.src,.learning-pick-list label,.notice.b'));
  for(const container of containers){
    if(knowledgeDownloadEnhanced.has(container))continue;
    let matches=[];
    if(container.matches('.basis-hit,.src')){
      const text=container.textContent||'';
      for(const [label,items] of byLabel)if(text.includes(label))matches.push(...items);
    }else if(container.matches('.learning-pick-list label')){
      const title=container.querySelector('b')?.textContent?.trim()||'';
      const meta=container.querySelector('small')?.textContent||'';
      matches=(byTitle.get(title)||[]).filter(passage=>!meta||meta.includes(passage.documentTitle||passage.sourceType||''));
    }else{
      const text=container.querySelector('.notice-d')?.textContent||'';
      matches=passages.filter(passage=>{const excerpt=String(passage.text||'').slice(0,80);return excerpt.length>=20&&text.includes(excerpt);}).slice(0,1);
    }
    const unique=[...new Map(matches.filter(Boolean).map(passage=>[kbResourceDownloadUrl(passage),passage])).values()];
    if(!unique.length)continue;
    knowledgeDownloadEnhanced.add(container);
    for(const passage of unique){
      const link=createKnowledgeOriginalDownload(passage);if(!link)continue;
      if(container.matches('.learning-pick-list label')){
        link.style.margin='4px 0 8px 8px';container.insertAdjacentElement('afterend',link);
      }else container.appendChild(document.createTextNode(' '),link);
    }
  }
}
function initKnowledgeSourceDownloadLinks(){
  enhanceKnowledgeSourceDownloads(document);
  if(knowledgeDownloadObserver)return;
  knowledgeDownloadObserver=new MutationObserver(records=>{
    for(const record of records){
      if(record.target.closest?.('.kg-network-host'))continue;
      for(const node of record.addedNodes)if(node instanceof Element&&!node.matches('a.kb-resource-download'))enhanceKnowledgeSourceDownloads(node);
    }
  });
  knowledgeDownloadObserver.observe(document.body,{childList:true,subtree:true});
}

/* ================= 模态框与导出工具 ================= */
let activeOverlay=null,overlayReturnFocus=null;
let passwordResetAccountEmail='';
let modalDecisionResolver=null,modalPromptResolver=null;
function cancelPendingModalInput(){
  const decision=modalDecisionResolver,prompt=modalPromptResolver;
  modalDecisionResolver=null;modalPromptResolver=null;
  decision?.(false);prompt?.(null);
}
function resolveModalDecision(value){
  const resolve=modalDecisionResolver;if(!resolve)return;
  modalDecisionResolver=null;closeModal();resolve(Boolean(value));
}
function resolveModalPrompt(value){
  const resolve=modalPromptResolver;if(!resolve)return;
  modalPromptResolver=null;closeModal();resolve(value);
}
function appConfirm({title='请确认',message='确定继续吗？',confirmText='确认',danger=false}={}){
  cancelPendingModalInput();
  return new Promise(resolve=>{
    const actionClass=danger?'btn btn-danger':'btn btn-primary';
    const body='<p class="dialog-copy">'+esc(message)+'</p>';
    const foot='<button type="button" class="btn btn-ghost" onclick="resolveModalDecision(false)">取消</button><button type="button" class="'+actionClass+'" onclick="resolveModalDecision(true)">'+esc(confirmText)+'</button>';
    modalDecisionResolver=resolve;openModal(esc(title),body,foot);
  });
}
function appPrompt({title='请输入',label='内容',value='',placeholder='',required=false,multiline=false,maxLength=2000}={}){
  cancelPendingModalInput();
  return new Promise(resolve=>{
    const field=multiline
      ?'<textarea id="appPromptValue" rows="4" maxlength="'+Number(maxLength)+'" '+(required?'required':'')+' placeholder="'+esc(placeholder)+'">'+esc(value)+'</textarea>'
      :'<input id="appPromptValue" maxlength="'+Number(maxLength)+'" value="'+esc(value)+'" '+(required?'required':'')+' placeholder="'+esc(placeholder)+'">';
    const body='<label class="learning-field" for="appPromptValue">'+esc(label)+field+'</label>';
    const foot='<button type="button" class="btn btn-ghost" onclick="resolveModalPrompt(null)">取消</button><button type="button" class="btn btn-primary" onclick="submitAppPrompt()">确认</button>';
    modalPromptResolver=resolve;openModal(esc(title),body,foot);
  });
}
function submitAppPrompt(){
  const input=$('#appPromptValue'),value=input?.value??'';
  if(input?.required&&!value.trim()){toast('请填写此项');input.focus();return;}
  resolveModalPrompt(value);
}
function overlayRoot(type){return document.getElementById(type==='modal'?'modalRoot':'drawerRoot');}
function overlayFocusables(root){
  return $$('button:not([disabled]),a[href],input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',root)
    .filter(el=>el.offsetWidth||el.offsetHeight||el.getClientRects().length);
}
function focusOverlay(root){
  const target=root.querySelector('.modal-body input,.modal-body textarea,.modal-body select,.drawer-body input,.drawer-body textarea,.drawer-body select')||overlayFocusables(root)[0];
  setTimeout(()=>target?.focus(),0);
}
function syncOverlayBody(){
  document.body.classList.toggle('modal-open',activeOverlay==='modal');
  document.body.classList.toggle('drawer-open',activeOverlay==='drawer');
  document.body.classList.toggle('overlay-open',Boolean(activeOverlay));
}
function restoreOverlayFocus(){
  const target=overlayReturnFocus;overlayReturnFocus=null;
  if(target?.isConnected)setTimeout(()=>target.focus(),0);
}
function animateModalFromOrigin(modal,origin){
  if(!modal||!origin||typeof modal.animate!=='function'||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const from=origin.getBoundingClientRect(),to=modal.getBoundingClientRect();
  if(!from.width||!from.height||!to.width||!to.height)return;
  const dx=from.left-to.left,dy=from.top-to.top;
  const sx=Math.max(.12,from.width/to.width),sy=Math.max(.12,from.height/to.height);
  modal.style.transformOrigin='top left';
  modal.animate([
    {transform:`translate(${dx}px,${dy}px) scale(${sx},${sy})`,opacity:0},
    {transform:'translate(0,0) scale(1,1)',opacity:1}
  ],{duration:320,easing:'cubic-bezier(.2,.8,.2,1)'});
}
function openModal(title,body,foot,options={}){
  const root=overlayRoot('modal');if(!root)return;
  const replacing=activeOverlay==='modal'&&root.children.length>0;
  const returnFocus=overlayReturnFocus;
  if(activeOverlay==='drawer')closeDrawer(false);
  if(document.body.classList.contains('nav-open'))closeWorkspaceNav(true);
  if(!replacing&&!returnFocus)overlayReturnFocus=document.activeElement;
  const size=['sm','lg','xl'].includes(options.size)?` modal-${options.size}`:'';
  activeOverlay='modal';
  root.innerHTML=`<div class="modal-mask" onclick="if(event.target===this)closeModal()"><div class="modal${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><div class="modal-title">${title}</div><button class="modal-x" aria-label="关闭" onclick="closeModal()">${ico('close')}</button></div><div class="modal-body">${body}</div><div class="modal-foot">${foot||''}</div></div></div>`;
  animateModalFromOrigin(root.querySelector('.modal'),options.origin);
  syncOverlayBody();focusOverlay(root);
  enhanceKnowledgeSourceDownloads(root);
  enhanceSelects(root);
}
function closeModal(restoreFocus=true){
  cancelPendingModalInput();
  const root=overlayRoot('modal');const wasActive=activeOverlay==='modal';
  if(root)root.innerHTML='';
  if(wasActive){activeOverlay=null;syncOverlayBody();}
  if(restoreFocus&&wasActive)restoreOverlayFocus();
}
function downloadFile(name,content,mime){
  try{
    const blob=new Blob([content],{type:mime||'text/html;charset=utf-8'});
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),1500);
    toast('已导出：'+name);
  }catch(e){toast('导出失败：'+(e.message||'请重试'));}
}
function htmlDoc(title,body){
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font-family:"Microsoft YaHei",sans-serif;padding:32px;color:#222;line-height:1.8}h1{font-size:22px;border-bottom:2px solid #b00;padding-bottom:10px}table{border-collapse:collapse;width:100%;margin-top:16px}th,td{border:1px solid #ccc;padding:8px;font-size:14px}th{background:#f5f5f5}.meta{color:#666;font-size:13px}ul{padding-left:22px}</style></head><body><h1>${esc(title)}</h1><div class="meta">新思智教课程教学平台 · 生成时间 ${new Date().toLocaleString('zh-CN')}</div>${body}</body></html>`;
}
function openInfo(title,body,foot,options={}){
  openModal(esc(title),body,foot||'<button class="btn btn-ghost" onclick="closeModal()">关闭</button>',options);
}
function toggleInlineDisclosure(id,trigger){
  const panel=document.getElementById(id);if(!panel||!trigger)return;
  const expanded=trigger.getAttribute('aria-expanded')==='true';
  trigger.setAttribute('aria-expanded',String(!expanded));
  panel.hidden=expanded;
}
function infoRows(rows){
  return rows.map(([k,v])=>`<div class="auth-field"><label>${esc(k)}</label><div class="mat-detail-text">${v}</div></div>`).join('');
}
function openDrawer(title,body,foot=''){
  const root=overlayRoot('drawer');if(!root)return;
  const replacing=activeOverlay==='drawer'&&root.children.length>0;
  const returnFocus=overlayReturnFocus;
  if(activeOverlay==='modal')closeModal(false);
  if(document.body.classList.contains('nav-open'))closeWorkspaceNav(true);
  if(!replacing&&!returnFocus)overlayReturnFocus=document.activeElement;
  activeOverlay='drawer';
  root.innerHTML=`<div class="drawer-mask" onclick="if(event.target===this)closeDrawer()"><aside class="detail-drawer" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="drawer-head"><div class="drawer-title">${esc(title)}</div><button class="modal-x" aria-label="关闭" onclick="closeDrawer()">${ico('close')}</button></div><div class="drawer-body">${body}</div><div class="drawer-foot">${foot||'<button class="btn btn-ghost" onclick="closeDrawer()">关闭</button>'}</div></aside></div>`;
  syncOverlayBody();focusOverlay(root);
  enhanceKnowledgeSourceDownloads(root);
  enhanceSelects(root);
}
function closeDrawer(restoreFocus=true){
  const root=overlayRoot('drawer');const wasActive=activeOverlay==='drawer';
  if(root)root.innerHTML='';
  cleanupKnowledgeGraphInstances();
  if(wasActive){activeOverlay=null;syncOverlayBody();}
  if(restoreFocus&&wasActive)restoreOverlayFocus();
}
function showHelp(){
  openModal('帮助',
    '<div class="drawer-section"><p>账号由管理员发放。无法登录或账号类型有误，请联系学校平台管理员。</p></div>',
    '<button class="btn btn-ghost" onclick="closeModal()">关闭</button>',{size:'sm'});
}
async function showNotifications(){
  openModal('通知中心','<div class="empty" style="padding:40px">正在加载通知…</div>','',{size:'lg'});
  try{
    const data=await api('/api/notifications');const items=data.items||[];
    if(!state.auth)return;
    state.data.notifications=items;
    state.notificationUnreadCount=Math.max(Number(data.unreadCount)||0,items.filter(item=>!item.read_at).length);
    NotificationStream.merge(items);
    if(activeOverlay==='modal')renderNotificationCenter();else openModal('通知中心',NotificationStream.notificationCenterHtml(),'',{size:'lg'});
    renderNav();
  }catch(e){if(activeOverlay==='modal')openModal('通知中心','<div class="auth-error">'+esc(e.message)+'</div>','',{size:'lg'});}
}
async function readNotification(id){await NotificationStream.readNotification(id);await showNotifications();}
async function showSettings(){
  let preferences=null,preferencesError='';
  let available=[],requests=[];
  try{preferences=await api('/api/notification-preferences');}catch(error){preferencesError=error.message||'通知偏好读取失败';}
  settingsPreferences=preferences;
  if(state.role==='student'){try{available=(await api('/api/courses/available')).items||[];}catch(e){}try{requests=(await api('/api/access/mine')).items||[];}catch(e){}}
  const providerName=qaServiceStatus(state.aiProvider);
  openModal('账号与系统设置',`<div class="auth-field"><label>姓名</label><input id="setName" value="${esc(state.user.name)}"></div><div class="auth-field"><label>邮箱</label><input value="${esc(state.user.email)}" disabled></div>${state.role==='student'?'':`<div class="auth-field"><label>问答服务</label><div>${esc(providerName)}</div></div>`}${preferencesError?`<div class="auth-error">${esc(preferencesError)}；本次保存不会修改通知偏好。</div>`:''}<label class="check-row"><input id="setNotifyEnabled" type="checkbox" ${preferences?.enabled!==false?'checked':''} ${preferences?'':'disabled'}> 接收站内通知</label><label class="check-row"><input id="setCourseReminders" type="checkbox" ${preferences?.courseReminders!==false?'checked':''} ${preferences?'':'disabled'}> 接收课程提醒</label><label class="check-row"><input id="setPracticeNotify" type="checkbox" ${preferences?.practice!==false?'checked':''} ${preferences?'':'disabled'}> 接收实践与成绩通知</label>${state.role==='student'?`<div class="drawer-section"><h3>加入课程</h3>${available.length?`<select id="setCourseId" class="kb-search">${available.map(c=>`<option value="${c.id}">${esc(c.name)} · ${esc(c.code||'')}</option>`).join('')}</select><button class="btn btn-ghost mt8" onclick="requestCourseAccess()">申请加入所选课程</button>`:'<p class="small muted">暂无可申请课程</p>'}</div><div class="drawer-section"><h3>我的入课申请</h3>${requests.length?requests.map(row=>`<div class="notification-row"><div><b>${esc(row.course_name||row.course_id)}</b><p>${esc(row.status==='pending'?'待管理员审核':row.status==='approved'?'已通过':'未通过')} · ${esc(formatDateTime(row.created_at))}</p></div></div>`).join(''):'<p class="small muted">暂无入课申请</p>'}</div>`:''}`,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveSettings()">保存设置</button>`,{size:'lg'});
}
async function requestCourseAccess(){
  const courseId=$('#setCourseId')?.value;if(!courseId){toast('请先选择课程');return;}
  try{await api('/api/access/course',{method:'POST',body:JSON.stringify({courseId,message:'学生申请加入课程'})});toast('课程加入申请已提交，等待管理员审核');showSettings();}
  catch(e){toast('申请失败：'+(e.message||'请重试'));}
}
async function saveSettings(){
  try{
    const profile=await Profiles.save({name:$('#setName')?.value.trim()||state.user.name});
    state.user.name=profile.name;setUser();
    if(settingsPreferences)await api('/api/notification-preferences',{method:'PUT',body:JSON.stringify({enabled:$('#setNotifyEnabled')?.checked!==false,courseReminders:$('#setCourseReminders')?.checked!==false,practice:$('#setPracticeNotify')?.checked!==false})});
    closeModal();toast('设置已保存');
  }catch(e){toast('保存失败：'+(e.message||'请重试'));}
}
function showCurrentCourse(){
  const course=currentCourse();if(!course){toast('当前账号暂无课程，请先选择课程');return;}
  openDrawer(course.name,`${infoRows([['课程代码',esc(course.code||'—')],['学期',esc(course.term||'—')],['上课时间',esc(course.schedule||'—')],['教学进度',Number(course.progress||0)+'%'],['起始日期',esc(course.start_date||'—')],['教学周数',Number(course.total_weeks||16)+' 周']])}${state.role==='teacher'?`<button class="btn btn-primary mt16" onclick="closeDrawer();openCourseManager('${course.id}')">管理课程与班级</button>`:''}`);
}

/* 通用交互绑定 */
function bindCommon(){
  $$('.clickable').forEach(el=>{
    if(el.matches('button,a[href]'))return;
    if(el.classList.contains('q-card')){
      el.tabIndex=0;
      el.setAttribute('role','checkbox');
      el.setAttribute('aria-checked',String(el.classList.contains('sel')));
      el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click();}};
      return;
    }
    const nested=el.querySelector('button,a,input,select,textarea,[role="button"]');
    if(nested){
      el.removeAttribute('role');
      el.removeAttribute('tabindex');
      return;
    }
    if(!el.hasAttribute('tabindex'))el.tabIndex=0;
    if(!el.hasAttribute('role'))el.setAttribute('role','button');
    el.onkeydown=e=>{if(e.target!==el)return;if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click();}};
  });
  $$('.tabs,.admin-tabs,.learning-tabs').forEach((list,groupIndex)=>{
    const tabs=$$('.tab,.learning-tab',list),box=list.closest('.panel');
    if(!tabs.length)return;
    list.setAttribute('role','tablist');
    const panes=box?$$('.tab-pane',box):[];
    function update(active){
      tabs.forEach((tab,index)=>{
        const selected=tab===active,id='work-tab-'+groupIndex+'-'+index;
        tab.id=id;tab.setAttribute('role','tab');tab.tabIndex=selected?0:-1;
        tab.classList.toggle('active',selected);tab.setAttribute('aria-selected',String(selected));
        const learningPanel=tab.classList.contains('learning-tab')?$('#learningContent'):tab.dataset.adminTab?$('#adminContent'):null;
        const pane=learningPanel||panes.find(item=>item.dataset.pane===tab.dataset.tab);
        if(pane){
          if(learningPanel){tab.setAttribute('aria-controls',pane.id);pane.setAttribute('role','tabpanel');pane.tabIndex=0;pane.hidden=false;}
          else{pane.id=id+'-panel';tab.setAttribute('aria-controls',pane.id);pane.setAttribute('role','tabpanel');pane.setAttribute('aria-labelledby',id);pane.tabIndex=0;pane.hidden=!selected;pane.classList.toggle('active',selected);}
        }
      });
      if(active.dataset.learningTab||active.dataset.adminTab)document.getElementById(active.getAttribute('aria-controls'))?.setAttribute('aria-labelledby',active.id);
    }
    update(tabs.find(tab=>tab.classList.contains('active'))||tabs[0]);
    tabs.forEach((tab,index)=>{
      tab.onclick=()=>{update(tab);if(tab.dataset.adminTab)switchAdminTab(tab.dataset.adminTab);else if(tab.dataset.learningTab)learningSelectTab(tab.dataset.learningRole,tab.dataset.learningTab);};
      tab.onkeydown=event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault();
        const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
        tabs[next].focus();tabs[next].click();
      };
    });
  });
  $$('[data-toast]').forEach(b=>b.onclick=()=>toast(b.dataset.toast));
}

/* 页面注册表：由 app.teacher.js / app.student.js 填充 */
const PAGES_T={},PAGES_S={},AFTER={};

function workspaceNavIsCompact(){
  const toggle=$('#navToggle');
  return toggle&&getComputedStyle(toggle).display!=='none';
}
function closeWorkspaceNav(restoreFocus=false){
  const toggle=$('#navToggle'),scrim=$('#navScrim'),sidebar=$('#sidebar'),area=$('.work-area');
  const wasOpen=document.body.classList.contains('nav-open');
  document.body.classList.remove('nav-open');
  if(area)area.inert=false;
  toggle?.setAttribute('aria-expanded','false');
  if(restoreFocus&&wasOpen&&workspaceNavIsCompact())toggle.focus({preventScroll:true});
  if(scrim)scrim.hidden=true;
  if(sidebar){sidebar.inert=workspaceNavIsCompact();sidebar.removeAttribute('aria-modal');sidebar.removeAttribute('role');}
}
function bindWorkspaceNav(){
  const workspace=$('#workspace'),toggle=$('#navToggle'),close=$('#navClose'),scrim=$('#navScrim'),sidebar=$('#sidebar'),area=$('.work-area');
  let compact=workspaceNavIsCompact();
  closeWorkspaceNav();
  toggle.addEventListener('click',()=>{
    if(!workspaceNavIsCompact())return;
    document.body.classList.add('nav-open');
    sidebar.inert=false;sidebar.setAttribute('role','dialog');sidebar.setAttribute('aria-modal','true');
    scrim.hidden=false;toggle.setAttribute('aria-expanded','true');
    (sidebar.querySelector('[aria-current="page"]')||close).focus({preventScroll:true});
    area.inert=true;
  });
  close.addEventListener('click',()=>closeWorkspaceNav(true));
  scrim.addEventListener('click',()=>closeWorkspaceNav(true));
  new ResizeObserver(()=>{
    enhanceHeadActions();
    const next=workspaceNavIsCompact();
    if(next===compact)return;
    compact=next;
    const focused=document.activeElement;
    if(next&&sidebar.contains(focused))toggle.focus({preventScroll:true});
    closeWorkspaceNav();
    if(!next&&(focused===toggle||focused===close))$('#main')?.focus({preventScroll:true});
  }).observe(workspace);
}
/* ================= 初始化 ================= */
async function boot(){
  state.loading=true;state.entryError=null;render();
  try{
    await Auth.config();
    const session=await Auth.session();
    if(session){await enterApp(session);return;}
  }catch(error){
    state.entryError=error.status===401?null:(error.message||'无法检查登录状态，请重试。');
  }
  state.loading=false;render();
}
window.addEventListener('hashchange',()=>{
  if(!state.auth||state.loading||state.entryError)return;
  const page=pageFromLocation();setPageLocation(page,true);navigateTo(page,{fromHistory:true});
});
window.addEventListener('DOMContentLoaded',()=>{
  const appendTabSession=event=>{
    const link=event.target?.closest?.('a[href]');
    if(!link)return;
    const href=link.getAttribute('href');
    if(!href)return;
    const next=typeof withTabSession==='function'?withTabSession(href):href;
    if(next!==href)link.setAttribute('href',next);
  };
  document.addEventListener('click',appendTabSession,true);
  document.addEventListener('auxclick',appendTabSession,true);
  boot();
  initKnowledgeSourceDownloadLinks();
  initSelectEnhancement();
  bindWorkspaceNav();
  requestAnimationFrame(enhanceHeadActions);
  $('.skip-link')?.addEventListener('click',event=>{event.preventDefault();$('#main')?.focus();});
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
  const userChip=$('#userChip');
  const setUserMenu=(open)=>{const menu=$('#userMenu');if(menu)menu.classList.toggle('show',open);userChip?.setAttribute('aria-expanded',String(open));};
  userChip.onclick=e=>{e.stopPropagation();setUserMenu(!$('#userMenu')?.classList.contains('show'));};
  userChip.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();setUserMenu(!$('#userMenu')?.classList.contains('show'));}};
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'){
      const menu=$('#userMenu');
      if(menu?.classList.contains('show')){menu.classList.remove('show');userChip?.setAttribute('aria-expanded','false');userChip?.focus();return;}
      if(document.body.classList.contains('nav-open')){closeWorkspaceNav(true);return;}
      if(activeOverlay==='modal')closeModal();
      else if(activeOverlay==='drawer')closeDrawer();
      return;
    }
    if(e.key!=='Tab')return;
    const root=activeOverlay?overlayRoot(activeOverlay):document.body.classList.contains('nav-open')?$('#sidebar'):null;
    if(!root)return;
    const items=overlayFocusables(root);
    if(!items.length){e.preventDefault();return;}
    const first=items[0],last=items[items.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  });
  document.addEventListener('click',e=>{
    const menu=$('#userMenu');
    if(menu&&!menu.contains(e.target)&&!e.target.closest('#userChip')){menu.classList.remove('show');userChip?.setAttribute('aria-expanded','false');}
  });
});
