/* ================= 新思智教 · 学生端页面、知识图谱与 AI 对话 ================= */

const chatSuggestionCache=Object.create(null);
const chatSuggestionRequests=new Map();

/* 学生端轻量反馈统一在原页面就地展开，不使用遮罩弹窗。 */
function showStudentInlineDisclosure(id,title,body){
  const panel=document.getElementById(id);if(!panel)return;
  const content=panel.querySelector('.inline-disclosure-body');
  if(content)content.innerHTML=`<div class="small bold mb8">${esc(title)}</div><button type="button" class="inline-disclosure-toggle mb8" aria-expanded="true" aria-controls="${id}" onclick="toggleInlineDisclosure('${id}',this)">收起</button>${body}`;
  panel.hidden=false;
  requestAnimationFrame(()=>panel.scrollIntoView({behavior:'smooth',block:'nearest'}));
}

/* ---------- 学生端操作 ---------- */
function startTodayStudy(){navigateTo('s-preview');}
function selectedPrepQuestions(){
  return Array.from(document.querySelectorAll('.q-card.sel .q-text')||[]).map(x=>x.textContent.trim());
}
function savePrepDraftLocal(){
  const qs=selectedPrepQuestions();
  try{localStorage.setItem('xinsizhi_prep_draft',JSON.stringify({qs,at:new Date().toISOString()}));}catch(e){}
  toast('草稿已保存 · '+qs.length+' 个问题');
}
async function submitPrepLocal(){
  const qs=selectedPrepQuestions();
  if(!qs.length){toast('请先勾选至少 1 个想弄明白的问题');return;}
  const courseId=requireCourseId();if(!courseId)return;
  try{
    for(const q of qs){
      await DB.add('questions',{question:q,category:'预习提问',anonymous:false,status:'待回答',course_id:courseId});
    }
    await DB.add('learning_events',{type:'preview',chapter:'',payload:{questionCount:qs.length,questions:qs},course_id:courseId});
    try{localStorage.removeItem('xinsizhi_prep_draft');}catch(e){}
    state.data=await DB.loadAll();render();
    showStudentInlineDisclosure('prepSubmitDisclosure','预习提交成功',infoRows([['已提交问题',qs.map(x=>'· '+esc(x)).join('<br>')],['后续安排','问题将推送给教师，教师据此调整课堂讲解重点。']]));
  }catch(e){toast('提交失败：'+(e.message||'请重试'));}
}
function restorePrepDraft(){
  try{
    const draft=JSON.parse(localStorage.getItem('xinsizhi_prep_draft')||'null');
    if(!draft||!Array.isArray(draft.qs))return;
    const selected=new Set(draft.qs);
    (PREVIEW_QUESTIONS||[]).forEach(group=>(group.items||[]).forEach(item=>{item.selected=selected.has(item.q);}));
  }catch(e){}
}
async function guideQuestion(){
  try{
    const text=await askLLM('你是高校思政课预习引导助手。请围绕第六章「推动高质量发展」提出 3 个能引发思考的问题，每题一行，简洁明确。',[{role:'user',content:'生成 3 个预习引导问题'}]);
    showStudentInlineDisclosure('prepGuideDisclosure','提问建议',`<div class="mat-detail-text">${esc(text).split('\n').filter(x=>x.trim()).map(x=>'· '+esc(x.replace(/^\d+[.、)]\s*/,''))).join('<br>')}</div>`);
  }catch(e){const chapters=(KB?.chapters||[]).slice(1,4);showStudentInlineDisclosure('prepGuideDisclosure','预习问题建议',infoRows(chapters.length?chapters.map((chapter,index)=>[`建议${index+1}`,`结合${chapter.title}提出一个值得课堂讨论的问题`]):[['建议','请先选择课程章节，再提出自己的问题']]));}}
function genStudyReport(){
  const kb=(typeof KB!=='undefined'&&KB)?KB:null,meta=kb?.meta||{};
  const home=state.data.studentHome||{};
  const portrait=state.data.portrait||{dimensions:{},timeline:[]};
  const participation=Object.entries(portrait.dimensions||{}).sort((a,b)=>a[1]-b[1]).slice(0,2);
  showStudentInlineDisclosure('studyReportDisclosure','我的学习报告',infoRows([
    ['章节进度',`课程知识库覆盖 ${meta.chapters||0} 章、${meta.passages||0} 条原文片段，当前学习事件进度 ${home.progress||0}%。`],
    ['参与维度',participation.length?participation.map(([name,value])=>`${name} ${value} 次`).join('；'):'暂无足够学习事件'],
    ['学习建议',`近 7 天完成 ${home.weeklyPreviews||0} 次预习，建议继续完成课程任务并保持课堂互动。`],
    ['数据来源','服务端根据本人预习、提问、对话与学习事件聚合生成。']
  ]));
}
function chatSessionLogs(kind){
  const logs=(state.data.chat_logs||[]).filter(x=>x.kind===kind),sessionId=aiSessions[kind]||logs[0]?.session_id;
  return sessionId?logs.filter(x=>String(x.session_id)===String(sessionId)):logs;
}
function markdownInline(text){
  return text
    .replace(/`([^`]+)`/g,'<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,'$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}
function renderChatMarkdown(text){
  const source=esc(String(text||''));
  const blocks=[];
  let html=source.replace(/```([\s\S]*?)```/g,(_,code)=>{
    blocks.push('<pre><code>'+code.replace(/^\n+|\n+$/g,'')+'</code></pre>');
    return '\u0000CB'+(blocks.length-1)+'\u0000';
  });
  const out=[];let list=null;
  const closeList=()=>{if(list){out.push('</'+list+'>');list=null;}};
  for(const raw of html.split(/\r?\n/)){
    const line=raw.trim();
    if(!line){continue;}
    if(/^\u0000CB\d+\u0000$/.test(line)){closeList();out.push(line);continue;}
    const heading=/^(#{1,4})\s+(.*)$/.exec(line);
    if(heading){closeList();const level=Math.min(4,heading[1].length)+2;out.push('<h'+level+'>'+markdownInline(heading[2])+'</h'+level+'>');continue;}
    const ordered=/^(\d+)[.、)]\s+(.*)$/.exec(line);
    if(ordered){if(list!=='ol'){closeList();out.push('<ol>');list='ol';}out.push('<li>'+markdownInline(ordered[2])+'</li>');continue;}
    const bullet=/^[-*•]\s+(.*)$/.exec(line);
    if(bullet){if(list!=='ul'){closeList();out.push('<ul>');list='ul';}out.push('<li>'+markdownInline(bullet[1])+'</li>');continue;}
    const quote=/^&gt;\s?(.*)$/.exec(line);
    if(quote){closeList();out.push('<blockquote>'+markdownInline(quote[1])+'</blockquote>');continue;}
    closeList();out.push('<p>'+markdownInline(line)+'</p>');
  }
  closeList();
  return out.join('').replace(/\u0000CB(\d+)\u0000/g,(_,index)=>blocks[Number(index)]||'');
}
function chatSourceHTML(source){
  if(typeof source==='string')return esc(source);
  if(!source||typeof source!=='object')return '';
  const label=esc(source.label||source.title||source.url||'来源');
  if(source.kind==='knowledge'&&source.passageId){
    return `<button type="button" class="chat-source-btn" data-source-id="${esc(source.passageId)}" data-source-label="${label}" onclick="learningOpenKnowledgeResource(this.dataset.sourceId,this.dataset.sourceLabel)">${label}</button>`;
  }
  const url=String(source.url||'');
  return /^https?:\/\//i.test(url)?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`:label;
}
function chatSourcesHTML(sources){
  if(!Array.isArray(sources)||!sources.length)return '';
  return `<span class="src">${ico('book')}<span class="src-copy"><b>资料依据：</b>${sources.map(chatSourceHTML).filter(Boolean).join(' · ')}</span></span>`;
}
function chatThinkingHTML(thinking,{open=false}={}){
  const text=String(thinking||'').trim();
  if(!text)return '';
  return `<details class="chat-thinking"${open?' open':''}><summary>${ico('spark')}<span>思考过程</span><span class="chat-thinking-meta">${text.length} 字</span></summary><div class="chat-thinking-body">${renderChatMarkdown(text)}</div></details>`;
}
function activeChatMessages(kind){
  const loaded=state.chatLoadedMessages;
  if(loaded&&loaded.kind===kind&&String(loaded.sessionId)===String(aiSessions[kind]||''))return loaded.messages;
  return chatSessionLogs(kind).slice(0,8).reverse();
}
function chatHistoryHTML(kind){
  const logs=activeChatMessages(kind).slice(-8);
  if(!logs.length)return '';
  return logs.map(log=>`<div class="msg ${log.role==='user'?'user':''}"><div class="m-av">${log.role==='user'?esc(state.user.name[0]||'我'):kind==='debate'?'思':kind==='teacher'?'研':'助'}</div><div class="msg-bubble">${log.role==='user'?esc(log.content):chatThinkingHTML(log.thinking)+renderChatMarkdown(log.content)}${log.role!=='user'?chatSourcesHTML(log.sources):''}</div></div>`).join('');
}
function chatModelList(){return (state.data?.meta?.aiModels||[]).filter(Boolean);}
function currentChatModel(){
  const models=chatModelList();
  if(!models.length)return '';
  let saved='';
  try{saved=localStorage.getItem('xszj.chatModel')||'';}catch{}
  const tenant=String(state.data?.meta?.aiModel||'');
  const fallback=String(state.aiProvider?.model||'');
  return models.includes(saved)?saved:(models.includes(tenant)?tenant:(models.includes(fallback)?fallback:models[0]));
}
function setChatModel(value){
  if(!chatModelList().includes(value))return;
  state.chatModel=value;
  try{localStorage.setItem('xszj.chatModel',value);}catch{}
  toast('已切换模型：'+value);
}
function ensureChatModel(){if(!state.chatModel)state.chatModel=currentChatModel();return state.chatModel;}
function toggleChatSessions(force){
  state.chatSessionsOpen=typeof force==='boolean'?force:!state.chatSessionsOpen;
  const shell=$('#chatLayout');
  if(shell)shell.classList.toggle('sessions-collapsed',!state.chatSessionsOpen);
  $$('[data-chat-sessions-toggle]').forEach(button=>{
    button.setAttribute('aria-expanded',String(state.chatSessionsOpen));
    button.setAttribute('aria-label',state.chatSessionsOpen?'收起历史会话':'展开历史会话');
    button.title=state.chatSessionsOpen?'收起历史会话':'展开历史会话';
  });
}
function chatSessionTime(value){
  if(value===undefined||value===null||value==='')return '—';
  const date=new Date(value);
  if(Number.isNaN(date.getTime()))return String(value);
  return date.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
}
function chatPageForKind(kind){return kind==='teacher'?'t-ai':kind==='debate'?'s-practice':'s-chat';}
function currentChatSessionId(kind='qa'){
  const loaded=state.chatLoadedMessages;
  if(loaded?.kind===kind&&loaded.sessionId)return String(loaded.sessionId);
  if(aiSessions[kind])return String(aiSessions[kind]);
  const log=(state.data?.chat_logs||[]).find(item=>item.kind===kind&&item.session_id);
  return log?String(log.session_id):'';
}
function chatSuggestionItems(kind='qa',fallback=SUGGESTED_QUESTIONS){
  const sessionId=currentChatSessionId(kind);
  if(!sessionId)return fallback||[];
  const cached=chatSuggestionCache[sessionId];
  return Array.isArray(cached)?cached:[];
}
function chatSuggestionsHTML(kind='qa',fallback=SUGGESTED_QUESTIONS){
  return chatSuggestionItems(kind,fallback).map(question=>`<button onclick="fillChat(this)">${esc(question)}</button>`).join('');
}
function renderChatSuggestions(kind='qa',fallback=SUGGESTED_QUESTIONS){
  if(state.page!==chatPageForKind(kind))return;
  const box=$('#chatSuggestions');if(!box)return;
  box.innerHTML=chatSuggestionsHTML(kind,fallback);
}
async function refreshChatSuggestions(sessionId,{force=false,kind='qa',fallback=SUGGESTED_QUESTIONS}={}){
  const id=String(sessionId||'').trim();if(!id)return;
  if(!force&&Array.isArray(chatSuggestionCache[id])){
    if(currentChatSessionId(kind)===id)renderChatSuggestions(kind,fallback);
    return;
  }
  if(chatSuggestionRequests.has(id)){
    const pending=chatSuggestionRequests.get(id);
    if(!force)return pending;
    await pending.catch(()=>{});
    if(chatSuggestionRequests.has(id))return chatSuggestionRequests.get(id);
  }
  const request=(async()=>{
    try{
      const data=await api('/api/ai/suggestions',{method:'POST',body:JSON.stringify({sessionId:id}),timeoutMs:30000});
      chatSuggestionCache[id]=Array.isArray(data.items)
        ?data.items.map(item=>String(item).trim()).filter(Boolean).slice(0,4)
        :[];
    }catch(error){
      if(!Array.isArray(chatSuggestionCache[id]))chatSuggestionCache[id]=[];
    }finally{
      chatSuggestionRequests.delete(id);
      if(currentChatSessionId(kind)===id)renderChatSuggestions(kind,fallback);
    }
  })();
  chatSuggestionRequests.set(id,request);
  return request;
}
function renderChatSessions(kind='qa'){
  const list=$('#chatSessionsList');if(!list)return;
  const sessions=state.chatSessions||[];
  list.innerHTML=sessions.length?sessions.map(session=>`<button type="button" class="chat-session-row ${String(session.id)===String(aiSessions[kind]||'')?'active':''}" title="${esc(session.title||'新会话')}" onclick="openChatSession('${esc(session.id)}','${esc(kind)}')"><span class="chat-session-main">${ico('chat','chat-session-icon')}<span class="chat-session-title">${esc(session.title||'新会话')}</span></span><span class="chat-session-time">${esc(chatSessionTime(session.updated_at))}</span></button>`).join(''):'<div class="chat-sessions-empty">暂无历史会话</div>';
  const active=list.querySelector('.chat-session-row.active');
  if(active)requestAnimationFrame(()=>active.scrollIntoView({block:'nearest'}));
}
async function loadChatSessions(kind='qa'){
  const list=$('#chatSessionsList');if(!list)return;
  const page=state.page;
  try{
    const data=await api('/api/chat/sessions?kind='+encodeURIComponent(kind)+'&limit=30');
    if(!$('#chatSessionsList')||state.page!==page)return;
    state.chatSessions=data.items||[];
    renderChatSessions(kind);
  }catch(error){
    if($('#chatSessionsList')&&state.page===page)list.innerHTML=`<div class="learning-state is-error">历史会话读取失败：${esc(error.message||'请重试')}</div>`;
  }
}
async function openChatSession(id,kind='qa'){
  try{
    const data=await api('/api/chat/sessions/'+encodeURIComponent(id));
    aiSessions[kind]=id;
    state.chatLoadedMessages={kind,sessionId:id,messages:(data.messages||[]).map(message=>({role:message.role,content:message.content,thinking:message.thinking||'',sources:message.sources||[],created_at:message.created_at}))};
    render();
    toast('已加载历史会话');
  }catch(error){toast('历史会话读取失败：'+(error.message||'请重试'));}
}
async function switchDebateTopic(){
  if(!DEBATE_TOPICS.length){toast('暂无辩题配置');return;}
  try{await startChatSession('debate');state.debateIdx=((state.debateIdx||0)+1)%DEBATE_TOPICS.length;render();toast('已切换辩题：'+DEBATE_TOPICS[state.debateIdx][1]);}
  catch(error){toast(error.message||'切换辩题失败');}
}
async function newChatSession(kind='qa'){
  try{
    state.chatLoadedMessages=null;
    await startChatSession(kind);
    render();
    void loadChatSessions(kind);
    toast('已开启新对话');
  }catch(error){toast(error.message||'新对话创建失败');}
}
function exportPortrait(){
  const portrait=state.data.portrait||{dimensions:{},tags:[],comment:''};
  const rows=Object.entries(portrait.dimensions||{}).map(([name,value])=>`<tr><td>${esc(name)}</td><td>${value}</td></tr>`).join('');
  downloadFile('我的学习参与记录.html',htmlDoc('我的学习参与记录',`<p>${esc(portrait.comment||'')}</p><table><tr><th>维度</th><th>参与次数</th></tr>${rows}</table>`));
}
async function genStudentReview(){
  const courseId=requireCourseId();if(!courseId)return;
  let text='';
  try{
    text=await askLLM('你是思政课复习助教。请为学习《习近平新时代中国特色社会主义思想概论》的学生生成一份复习计划，重点覆盖第二章中国式现代化、第六章推动高质量发展、第四章以人民为中心，按「章节｜复习要点｜建议用时」每行一条，共 5 条，简洁可执行。',[{role:'user',content:'生成个人复习计划'}]);
  }catch(e){
    const chapters=(KB?.chapters||[]).slice(1,4);
    text=chapters.length?chapters.map((chapter,index)=>`${chapter.title}｜梳理核心概念与章节逻辑｜${20+index*5} 分钟`).join('\n'):'暂无可用课件章节，请先初始化知识库。';
  }
  try{await DB.add('learning_events',{type:'review',chapter:'',payload:{plan:text},course_id:courseId});}catch(e){}
  showStudentInlineDisclosure('reviewPlanDisclosure','个性化复习计划',`<div class="mat-detail-text">${esc(text).split('\n').filter(x=>x.trim()).map(x=>'· '+esc(x.replace(/^\d+[.、)]\s*/,''))).join('<br>')}</div>`);
}

/* ================= 学生端页面 ================= */
PAGES_S['s-home']=function(){
  const home=state.data.studentHome||{progress:0,weeklyPreviews:0,questionCount:0,streak:0,tasks:[]};
  const course=currentCourse()||{};
  const tasks=home.tasks||[];
  const dateText=new Date().toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric',weekday:'long'});
  return `${head('我的学习',dateText,`<button class="btn btn-primary" onclick="startTodayStudy()">${ico('play')}继续学习</button>`)}
  <section class="student-course-hero" aria-label="当前课程">
    <div class="student-course-art" aria-hidden="true"></div>
    <div class="student-course-copy"><div class="eyebrow">我的课程 · ${esc(course.code||'')}</div><h2>${esc(course.name||'暂未加入课程')}</h2><p>${esc(course.term||'')}</p><button class="btn btn-light" onclick="navigateTo('s-preview')">进入本周预习 ${ico('arrow')}</button></div>
    <div class="student-progress"><div class="progress-ring" style="--progress:${Math.max(0,Math.min(100,Number(home.progress)||0))}%"><span>${Number(home.progress)||0}<small>%</small></span></div><span>课程学习进度</span></div>
  </section>
  ${studentAttendanceCheckinCard()}
  ${studentAttendanceHistoryPanel()}
  <div class="stat-grid stat-grid-compact student-stat-grid">
    <div class="stat-card"><span class="stat-label">本周预习</span><span class="stat-value">${Number(home.weeklyPreviews||0)}<small>次</small></span><span class="stat-trend">最近 7 天</span></div>
    <div class="stat-card"><span class="stat-label">我的提问</span><span class="stat-value">${Number(home.questionCount||0)}<small>条</small></span><span class="stat-trend">提交给任课教师</span></div>
    <div class="stat-card"><span class="stat-label">连续学习</span><span class="stat-value">${Number(home.streak||0)}<small>天</small></span><span class="stat-trend">按学习记录计算</span></div>
  </div>
  <div class="grid-7-5 dashboard-grid">
    <section class="panel"><div class="panel-head"><div class="panel-title">学习任务</div><button class="btn btn-sm btn-ghost" onclick="navigateTo('s-preview')">课前预习 →</button></div>
      <div class="panel-body tight">${tasks.length?tasks.map(task=>{const status=task.status==='待完成'?'not_submitted':task.status||'not_submitted';return `<div class="list-row"><span class="lr-mark ${['not_submitted','needs_revision'].includes(status)?'red':''}"></span><div class="lr-main"><div class="lr-title">${esc(task.title)}</div><div class="lr-sub">${esc(task.chapter||'')}${task.dueAt?' · 截止 '+esc(task.dueAt.slice(0,10)):''}</div></div>${submissionStatusBadge(status)}</div>`;}).join(''):'<div class="student-next-step"><span>下一步</span><b>完成本周课前预习</b><button type="button" class="btn btn-sm btn-ghost" onclick="startTodayStudy()">进入预习 →</button></div>'}</div>
    </section>
    <section class="panel"><div class="panel-head"><div class="panel-title">学习入口</div></div><div class="panel-body student-actions">
      <button onclick="navigateTo('s-preview')"><span class="action-icon">${ico('prep')}</span><span><b>课前预习</b><small>提交问题与关注点</small></span><span class="action-arrow">→</span></button>
      <button onclick="navigateTo('s-progress')"><span class="action-icon">${ico('book')}</span><span><b>课程知识图谱</b><small>查看章节与知识点</small></span><span class="action-arrow">→</span></button>
      <button onclick="navigateTo('s-learning')"><span class="action-icon">${ico('calendar')}</span><span><b>视频与研学</b><small>观看课程、完成研学</small></span><span class="action-arrow">→</span></button>
      <button onclick="navigateTo('s-review')"><span class="action-icon">${ico('quiz')}</span><span><b>复习与考试</b><small>查看复习材料与成绩</small></span><span class="action-arrow">→</span></button>
      <button onclick="openStudentDebate()"><span class="action-icon">${ico('flow')}</span><span><b>思政智辩</b><small>选择辩题并开始反驳式问答</small></span><span class="action-arrow">→</span></button>
    </div></section>
  </div>`;
};
function openStudentDebate(){
  navigateTo('s-practice');
  setTimeout(()=>{
    document.querySelector('#debateBody')?.closest('.panel')?.scrollIntoView({behavior:'smooth',block:'center'});
    $('#debateInput')?.focus();
  },120);
}
function studentAttendanceHistoryPanel(){
  const rows=(state.data.attendanceHistory||[]).slice(0,8);
  if(!rows.length)return '';
  return `<section class="panel student-attendance-history"><div class="panel-head"><div><div class="panel-title"><span class="dot"></span>我的考勤</div><div class="small muted">仅显示本人真实考勤记录</div></div><button class="btn btn-sm btn-ghost" onclick="refreshStudentAttendanceHistory()">刷新</button></div><div class="panel-body tight"><div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>日期</th><th>课程</th><th>班级</th><th>状态</th></tr></thead><tbody>${rows.map(row=>`<tr><td>${esc(String(row.starts_at||row.date||'').slice(0,10))}</td><td>${esc(row.course_name)}</td><td>${esc(row.class_name)}</td><td>${statusBadge(row.status,{fallback:'未确认'})}</td></tr>`).join('')}</tbody></table></div></div></section>`;
}
async function refreshStudentAttendanceHistory(){
  try{const data=await api('/api/me/attendance');state.data.attendanceHistory=data.items||[];render();}catch(error){toast(error.message||'考勤读取失败');}
}
function checkinRemaining(expiresAt){
  const end=Date.parse(expiresAt||'');if(!Number.isFinite(end))return 0;
  return Math.max(0,Math.ceil((end-Date.now())/1000));
}
function studentAttendanceCheckinCard(){
  const items=(state.data.attendanceCheckins||[]).filter(item=>checkinRemaining(item.expiresAt)>0);
  if(!items.length)return '';
  const pending=items.some(item=>item.myStatus!=='present');
  return `<section class="panel student-attendance-checkin" aria-live="polite">
    <div class="panel-head"><div><div class="panel-title"><span class="dot"></span>课堂签到</div><div class="small muted">${pending?'教师已发起签到，请输入屏幕上的 6 位签到码':'你已完成本次课堂签到'}</div></div><span class="tag ${pending?'red':'green'}">${pending?'进行中':'已签到'}</span></div>
    <div class="panel-body checkin-sign-grid">${items.map(item=>{const signed=item.myStatus==='present',draft=state.attendanceCheckin.studentCodeDrafts?.[item.id]||'';return `<div class="checkin-sign-card">
      <div class="checkin-sign-meta"><b>${le(item.courseName)}</b><span>${le(item.className)}</span></div>
      ${signed?`<div class="learning-note">签到成功，出勤状态已记录。</div>`:`<label class="learning-field">签到码<input data-checkin-code="${le(item.id)}" value="${esc(draft)}" oninput="rememberStudentCheckinCode(this)" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" placeholder="6 位数字" aria-label="${le(item.courseName)}签到码"></label>`}
      <div class="checkin-sign-actions">${signed?`<span class="tag green">已签到</span>`:`<span class="small muted">剩余 <b data-checkin-expires="${le(item.expiresAt)}">${checkinRemaining(item.expiresAt)}</b> 秒</span><button class="btn btn-primary btn-sm" data-checkin-submit="${le(item.id)}" onclick="submitStudentAttendanceCheckin(this.dataset.checkinSubmit)" ${state.attendanceCheckin.studentSubmitting===item.id?'disabled':''}>${state.attendanceCheckin.studentSubmitting===item.id?'提交中…':'确认签到'}</button>`}</div>
    </div>`;}).join('')}</div>
  </section>`;
}
function rememberStudentCheckinCode(input){
  state.attendanceCheckin.studentCodeDrafts||={};
  state.attendanceCheckin.studentCodeDrafts[input.dataset.checkinCode]=input.value.replace(/\D/g,'').slice(0,6);
}
async function submitStudentAttendanceCheckin(checkinId){
  const input=document.querySelector(`[data-checkin-code="${CSS.escape(checkinId)}"]`),code=input?.value.trim()||'';
  if(!/^[0-9]{6}$/.test(code))return toast('请输入 6 位数字签到码');
  state.attendanceCheckin.studentSubmitting=checkinId;render();
  try{
    const result=await api('/api/attendance/checkins/sign',{method:'POST',body:JSON.stringify({code})});
    if(state.attendanceCheckin.studentCodeDrafts)delete state.attendanceCheckin.studentCodeDrafts[checkinId];
    toast(result.idempotent?'你已完成本次签到':'签到成功，出勤已记录');
    await NotificationStream.refreshWorkspace();
  }catch(error){toast(error.message||'签到失败，请重试');}
  finally{state.attendanceCheckin.studentSubmitting='';if(state.page==='s-home')render();}
}
async function submitScannedAttendanceCheckin(code){
  if(state.role!=='student'||!/^[0-9]{6}$/.test(String(code||'')))return;
  try{
    const result=await api('/api/attendance/checkins/sign',{method:'POST',body:JSON.stringify({code:String(code)})});
    toast(result.idempotent?'你已完成本次签到':'扫码签到成功，出勤已记录');
    await NotificationStream.refreshWorkspace();
    if(state.page==='s-home')render();
  }catch(error){
    toast('扫码签到失败：'+(error.message||'签到码无效或已过期'));
    if(state.page==='s-home'){try{await refreshStudentAttendanceCheckins();render();}catch{}}
  }
}
window.addEventListener('xszj:scanned-checkin',event=>{void submitScannedAttendanceCheckin(event.detail?.code);});
async function refreshStudentAttendanceCheckins(){
  if(!state.auth||state.role!=='student')return;
  try{
    const data=await api('/api/attendance/checkins/active');
    if(!state.auth||state.role!=='student')return;
    state.data.attendanceCheckins=data.items||[];
    const signature=JSON.stringify((data.items||[]).map(item=>[item.id,item.myStatus,item.expiresAt]));
    if(state.attendanceCheckin.studentSignature!==signature){state.attendanceCheckin.studentSignature=signature;if(state.page==='s-home')render();}
  }catch(error){if(error.status===401)startFreshSession('登录已失效，请重新登录。');}
}
function startCheckinCountdownTicker(){
  if(state.attendanceCheckin.countdownTimer)return;
  state.attendanceCheckin.countdownTimer=setInterval(()=>{
    $$('[data-checkin-expires]').forEach(node=>{node.textContent=String(checkinRemaining(node.dataset.checkinExpires));});
  },1000);
}
function scheduleStudentAttendanceRefresh(){
  if(state.attendanceCheckin.studentTimer)return;
  state.attendanceCheckin.studentTimer=setTimeout(async()=>{
    state.attendanceCheckin.studentTimer=null;
    if(!state.auth||state.role!=='student'||state.page!=='s-home')return;
    await refreshStudentAttendanceCheckins();
    scheduleStudentAttendanceRefresh();
  },8000);
}
AFTER['s-home']=()=>{startCheckinCountdownTicker();scheduleStudentAttendanceRefresh();};
function togglePrepQuestion(el){
  const selected=el.classList.toggle('sel');
  el.setAttribute('aria-checked',String(selected));
  const text=el.querySelector('.q-text')?.textContent.trim()||'';
  (PREVIEW_QUESTIONS||[]).forEach(group=>(group.items||[]).forEach(item=>{if(item.q===text)item.selected=selected;}));
  updatePrepSelectionUI();
}
function updatePrepSelectionUI(){
  const cards=[...document.querySelectorAll('.q-card')];
  cards.forEach((card,index)=>{const rank=card.querySelector('.q-rank');if(rank)rank.textContent=index+1;});
  const count=cards.filter(card=>card.classList.contains('sel')).length;
  const label=document.querySelector('.kb-selected-count');if(label)label.textContent=`已选 ${count} 题`;
}
AFTER['s-preview']=()=>updatePrepSelectionUI();
PAGES_S['s-preview']=function(){
  restorePrepDraft();
  const groups=PREVIEW_QUESTIONS||[];
  const myQuestions=(state.data.questions||[]).filter(question=>question.is_mine||question.author_id===state.user.id);
  const selectedCount=groups.reduce((sum,group)=>sum+(group.items||[]).filter(item=>item.selected).length,0);
  return `
${head('课前预习','',`
  <button class="btn btn-ghost" onclick="savePrepDraftLocal()">保存草稿</button>
  <button class="btn btn-primary" onclick="submitPrepLocal()">${ico('send')}提交预习</button>`)}
<div id="prepSubmitDisclosure" class="inline-disclosure" hidden aria-live="polite"><div class="inline-disclosure-body"></div></div>
<div class="grid-7-5">
  <div class="panel"><div class="tabs">
    ${groups.map((group,index)=>`<button class="tab ${index===0?'active':''}" data-tab="${group.key}">${esc(group.name)}</button>`).join('')}
  </div>
  ${groups.map((group,groupIndex)=>`<div class="tab-pane ${groupIndex===0?'active':''}" data-pane="${group.key}"><div class="panel-body">
    <div class="small muted" style="margin-bottom:12px">点击勾选你最想弄明白的问题。<span class="red bold kb-selected-count">已选 ${selectedCount} 题</span></div>
    ${(group.items||[]).map((item,index)=>`<div class="q-card clickable ${item.selected?'sel':''}" role="checkbox" aria-checked="${item.selected?'true':'false'}" onclick="togglePrepQuestion(this)"><div class="q-check">${ico('check')}</div><div class="q-body"><div class="q-text">${esc(item.q)}</div><div class="q-meta"><span class="tag ${groupIndex===0?'gray':groupIndex===1?'blue':'green'}">${esc(item.tag)}</span></div></div><span class="q-rank">${index+1}</span></div>`).join('')}
    ${groupIndex===0?`<button class="btn btn-ghost btn-sm mt8" onclick="guideQuestion()">${ico('spark')}查看提问建议</button><div id="prepGuideDisclosure" class="inline-disclosure" hidden aria-live="polite"><div class="inline-disclosure-body"></div></div>`:''}
  </div></div>`).join('')}
  </div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>我的问题清单</div></div><div class="panel-body">
    <div class="auth-field" style="margin-bottom:8px"><input id="newQuestion" placeholder="输入你想向老师提出的问题…"></div>
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:12px">
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer;font-size:12px;color:#666"><input type="checkbox" id="qAnon"> 匿名提交</label>
      <button class="btn btn-sm btn-primary" onclick="submitQuestion()">${ico('send')}提交问题</button>
    </div>
    <div class="small muted">我提交的问题（${myQuestions.length}）</div>
    ${myQuestions.length?myQuestions.map((question,index)=>`<div class="list-row clickable" onclick="openQuestionDrawer('${question.id}')"><span class="q-rank">${index+1}</span><div class="lr-main"><div class="lr-title">${esc(question.question)}</div><div class="lr-sub">${esc(question.category||'基础理解')}${question.anonymous?' · 匿名':''} · ${new Date(question.created_at).toLocaleDateString('zh-CN')}</div></div>${statusBadge(question.status,{fallback:'待回答'})}</div>`).join(''):'<div class="small muted mt8" style="padding:16px;text-align:center">暂无提问</div>'}
  </div></div>
</div>`;};

/* ============ 实时知识网络（真实笔记与双向链接） ============ */
function renderKG(chapterIdx){
  mountKnowledgeNetwork('kgCanvas',{
    chapterIndex:typeof chapterIdx==='number'?chapterIdx:-1,
    onOpen:id=>openKnowledgeNoteWorkspace(id),
  });
}
/* 切换章节筛选 */
function filterKG(sel){
  const v=sel.value;renderKG(v==='all'?-1:parseInt(v,10));
}
function showConcept(noteId){
  openKnowledgeNoteWorkspace(noteId);
}
function askConceptAI(noteId){
  const box=document.getElementById('kgAiBox');
  if(box)analyzeKnowledgeNode(noteId,box);
}

PAGES_S['s-progress']=function(){
  const kb=(typeof KB!=='undefined'&&KB)?KB:null;
  const chapters=(kb&&kb.chapters)||[];
  const meta=(kb&&kb.meta)||{};
  const concepts=(state.knowledge?.notes||[]).slice(0,2).map(note=>note.title).filter(Boolean);
  const conceptQuestion=concepts.length>1?`你觉得“${concepts[0]}”和“${concepts[1]}”之间有什么关系？`:'请选择一个核心概念，思考它与课程其他概念的关系。';
  const progressRows=(state.data.studentHome?.chapterProgress?.[currentCourse()?.id]||[]);
  const teaching=state.data.studentHome?.classTeachingProgress?.[currentCourse()?.id];
  const currentChapterIndex=Math.max(0,progressRows.findIndex(row=>row.status!=='not_started'));
  const opts=chapters.map((c,i)=>`<option value="${i}">${esc(c.code+' '+c.title)}</option>`).join('');
  return `
${head('学习进度与知识图谱','',`
  <button class="btn btn-primary" onclick="genStudyReport()">${ico('chart')}生成学习报告</button>`)}
<div id="studyReportDisclosure" class="inline-disclosure" hidden aria-live="polite"><div class="inline-disclosure-body"></div></div>
<div class="progress-layout mt16">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>章节学习进度<span class="sub">共 ${chapters.length} 章${teaching?` · 班级已授课 ${Number(teaching.percent)||0}% (${Number(teaching.completedSessions)||0}/${Number(teaching.totalSessions)||0} 次)`:''}</span></div></div><div class="panel-body">
    <div class="small muted mb8">章节进度以班级已授课覆盖为基础，叠加本人预习、实践/作业、互动和视频记录；班级已授课按已完成课次统计。</div>
    ${progressRows.length?`<div class="chapter-progress-list">
    ${progressRows.map((row,index)=>{
      const pct=Math.max(0,Math.min(100,Number(row.progress)||0));
      const kbTitle=(chapters.find(chapter=>chapter.code===row.code)||{}).title||'';
      const rawTitle=String(row.title||'').replace(/^\d+\s*/,'');
      const title=rawTitle&&rawTitle.replace(/^第[^章]*章\s*/,'').trim().length>1?rawTitle:(kbTitle||rawTitle||'未命名章节');
      const statusClass=row.status==='completed'?'is-done':row.status==='in_progress'?'is-progress':'is-idle';
      const statusText=row.status==='completed'?'已完成':row.status==='in_progress'?'进行中':'未学习';
      return `<button type="button" class="list-row clickable chapter-progress-row ${statusClass} ${index===currentChapterIndex?'current':''}" onclick="filterKGByChapter(${index})" title="${esc(title)} · ${esc(statusText)}" aria-label="${esc(title)} ${pct}% ${esc(statusText)}">
        <span class="chapter-ring" style="--p:${pct}" aria-hidden="true"></span>
        <span class="lr-main"><span class="lr-title">${esc(title)}</span><span class="lr-sub">${esc(row.code||'')} · ${pct}% · ${esc(statusText)}</span></span>
      </button>`;
    }).join('')}
    </div>`:emptyState({icon:'chart',title:'暂无章节学习数据',description:'完成课前预习、课堂任务或视频学习后，这里会展示真实章节进度。',action:`<button class="btn btn-ghost btn-sm" onclick="filterKGByChapter(${currentChapterIndex})">查看当前章节图谱</button>`})}
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>知识网络</div></div><div class="panel-body">
    <div class="kg-filter"><label>章节筛选</label><select onchange="filterKG(this)"><option value="all">全部章节</option>${opts}</select></div>
    <div id="kgCanvas" class="kg-canvas"></div>
    <div class="kg-legend"><span><i class="dot" style="background:#b01f24"></i>节点颜色区分文件夹</span><span><i class="dot" style="background:#2f6fb5"></i>连线表示双向链接</span><span class="muted">节点越大·连接关系越多</span></div>
    <div class="notice b mt16" style="margin-bottom:0">${ico('spark','ni')}<div><div class="notice-d"><strong>概念关联追问：</strong>${esc(conceptQuestion)}<button class="btn btn-sm btn-primary" style="margin-left:8px" onclick="navigateTo('s-chat')">我来回答</button></div></div></div>
  </div></div>
</div>`;};
/* 从章节进度条点击跳转筛选图谱 */
function filterKGByChapter(i){
  const sel=document.querySelector('.kg-filter select');
  if(sel){sel.value=String(i);filterKG(sel);}
  else{state.kgChapter=i;setTimeout(()=>renderKG(i),50);}
}
AFTER['s-progress']=function(){ renderKG(typeof state.kgChapter==='number'?state.kgChapter:-1); };

PAGES_S['s-review']=function(){
  const portrait=state.data.portrait||{dimensions:{},timeline:[]};
  const weak=Object.entries(portrait.dimensions||{}).sort((a,b)=>a[1]-b[1]).slice(0,3);
  const exams=(state.role==='student'
    ? (state.data.exams||[]).map(exam=>({name:'',examLabel:[exam.label||'待安排',exam.exam_at?formatDateTime(exam.exam_at):''].filter(Boolean).join(' · ')}))
    : (state.data.classSchedule||[])).slice(0,4);
  const timeline=(portrait.timeline||[]).slice(-3);
  const reviewQuery=[...timeline].reverse().find(item=>item.chapter)?.chapter||weak[0]?.[0]||(KB?.chapters||[])[0]?.title||'';
  const reviewPassages=retrieveKB(reviewQuery,16).filter(passage=>['textbook','courseware','syllabus'].includes(passage.sourceType)&&String(passage.text||'').trim().length>=100).slice(0,2);
  return `
${head('复习与考试','',`
  <button class="btn btn-primary" onclick="genStudentReview()">${ico('calendar')}生成复习计划</button>`)}
<div id="reviewPlanDisclosure" class="inline-disclosure" hidden aria-live="polite"><div class="inline-disclosure-body"></div></div>
<div class="notice">${ico('bell','ni')}<div><div class="notice-t">考试安排</div><div class="notice-d">${exams.length?exams.map(item=>`${item.name?esc(item.name)+'：':''}${esc(item.examLabel||'待安排')}`).join('；'):'暂无考试安排'}</div></div></div>
<section class="panel" id="studentReviewPlanPanel"><div class="panel-head"><div><div class="panel-title"><span class="dot"></span>结课复习计划</div><div class="small muted">教师端 AI 生成并推送到本班的复习安排</div></div><button class="btn btn-sm btn-ghost" onclick="loadStudentReviewPlans()">刷新</button></div><div class="panel-body" id="studentReviewPlans"><div class="small muted">正在加载结课复习计划…</div></div></section>
<div class="grid-7-5">
  <div class="panel"><div class="tabs">
    <button class="tab active" data-tab="rv1">学习参与概况</button>
    <button class="tab" data-tab="rv2">答题框架训练</button>
  </div>
  <div class="tab-pane active" data-pane="rv1"><div class="panel-body tight">
    ${weak.length?weak.map(([name,value])=>`<div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">${esc(name)}</div><div class="lr-sub">参与 ${value} 次 · 数据来自真实学习事件</div></div><button class="btn btn-sm btn-ghost" onclick="navigateTo('s-chat')">去学习</button></div>`).join(''):'<div class="small muted" style="padding:20px;text-align:center">暂无足够学习数据</div>'}
  </div></div>
  <div class="tab-pane" data-pane="rv2"><div class="panel-body">
    <div class="small bold">练习材料</div>
    ${reviewPassages.length?reviewPassages.map(passage=>`<div class="notice b mt8">${ico('book','ni')}<div><div class="small muted mb8">${esc(kbSourceLabel(passage))}${passage.resourceDownloadUrl?` · <a href="${esc(passage.resourceDownloadUrl)}" target="_blank">下载原件</a>`:''}</div><div class="notice-d">${esc(passage.text.slice(0,900))}${passage.text.length>900?'…':''}</div></div></div>`).join(''):'<div class="notice b mt8"><div class="notice-d">未找到相关资料，可在课程知识库按章节查找</div></div>'}
    <button class="btn btn-primary mt16" onclick="navigateTo('s-chat')">${ico('edit')}开始作答训练</button>
  </div></div>
  </div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学习轨迹</div></div><div class="panel-body">
    <div class="timeline">
      ${timeline.length?timeline.map(item=>`<div class="tl-item"><div class="tl-time">${esc(item.date)}</div><div class="tl-title">${esc(item.type)} · ${esc(item.chapter||'课程学习')}</div><div class="tl-desc">真实学习事件</div></div>`).join(''):'<div class="small muted">暂无学习轨迹</div>'}
    </div>
  </div></div>
</div>`;};

AFTER['s-review']=()=>{void loadStudentReviewPlans();};
async function loadStudentReviewPlans(){
  const box=$('#studentReviewPlans');
  const course=currentCourse();
  if(!box||!course?.id)return;
  try{
    const data=await api(`/api/courses/${encodeURIComponent(course.id)}/review-plans`);
    if(!$('#studentReviewPlans')||String(currentCourse()?.id||'')!==String(course.id))return;
    const items=Array.isArray(data.items)?data.items:[],myClasses=Array.isArray(data.myClasses)?data.myClasses:[];
    const pending=myClasses.filter(item=>!item.completed);
    const emptyText=!myClasses.length
      ?'你尚未加入本课程的班级，暂不能接收复习计划。'
      :pending.length
        ?`${pending.map(item=>esc(item.name)).join('、')} 尚未结课，教师端会在结课后生成并推送复习计划。`
        :'本班已经结课，复习计划正在生成或推送中，请稍后点击刷新。';
    box.innerHTML=items.length?items.map(plan=>`<details class="review-plan-card"><summary class="review-plan-card-head"><div><b>${esc(plan.classNames||'本班复习计划')}</b><span class="sub">结课 ${esc(String(plan.endedAt||'').slice(0,10))}</span><span class="tag gray">AI生成</span></div><span class="tag green">已推送 ${Number(plan.recipientCount)||0} 人</span></summary><div class="review-plan">${esc(plan.content||'').split(/\r?\n/).filter(line=>line.trim()).map(line=>`<div class="rp-line">${line}</div>`).join('')}</div></details>`).join(''):`<div class="small muted">${emptyText}</div>`;
  }catch(error){
    if($('#studentReviewPlans'))box.innerHTML=`<div class="auth-error" role="alert">复习计划读取失败：${esc(error.message||'请稍后重试')}</div>`;
  }
}

function practiceAssignments(){const courseId=currentCourse()?.id;return(state.data.assignments||[]).filter(item=>item.status==='published'&&String(item.course_id)===String(courseId||''));}
function selectedPracticeAssignment(){const items=practiceAssignments();return items.find(item=>String(item.assignment_id||item.id)===String(state.practiceAssignmentId||''))||items[0]||null;}
async function submitAssignmentReport(){
  const assignment=selectedPracticeAssignment();
  const content=$('#submissionContent')?.value.trim();
  if(!assignment||!content){toast('请选择任务并填写报告内容');return;}
  let submission;
  try{submission=await api('/api/submissions',{method:'POST',body:JSON.stringify({assignmentId:assignment.assignment_id||assignment.id,content})});}
  catch(error){toast('报告提交失败：'+(error.message||'请重试'));return;}
  const file=$('#submissionFile')?.files?.[0];
  if(file){
    try{await Files.upload(file,'submission',submission.id);}
    catch(error){
      const status=$('#submissionAttachmentStatus');
      if(status)status.innerHTML='<div class="auth-error">报告已提交，但附件上传失败：'+esc(error.message||'请重试')+' <button class="btn btn-sm btn-ghost" onclick="retrySubmissionAttachment(\''+esc(submission.id)+'\')">仅重试附件</button></div>';
      state.data=await DB.loadAll();toast('报告已提交，附件未上传');return;
    }
  }
  state.data=await DB.loadAll();render();toast('报告已提交，可在教师端进行 AI 验收');
}
async function retrySubmissionAttachment(submissionId){
  const file=$('#submissionFile')?.files?.[0],status=$('#submissionAttachmentStatus');
  if(!file){toast('请重新选择附件');return;}
  if(status)status.innerHTML='<div class="small muted">正在重试附件上传…</div>';
  try{await Files.upload(file,'submission',submissionId);state.data=await DB.loadAll();render();toast('附件已上传');}
  catch(error){if(status)status.innerHTML='<div class="auth-error">附件仍上传失败：'+esc(error.message||'请重试')+'</div>';}
}
PAGES_S['s-practice']=function(){
  const assignments=practiceAssignments(),assignment=selectedPracticeAssignment();
  const debateUsed=chatSessionLogs('debate').filter(log=>log.role==='user').length,debateLocked=debateUsed>=5;
  return `
${head('实践与讨论','',`
  <button class="btn btn-ghost" onclick="switchDebateTopic()">${ico('refresh')}换一个辩题</button>`)}
${assignments.length?`<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>实践任务</div><select aria-label="选择实践任务" onchange="state.practiceAssignmentId=this.value;render()">${assignments.map(item=>`<option value="${esc(item.assignment_id||item.id)}" ${item===assignment?'selected':''}>${esc(item.title)}</option>`).join('')}</select></div><div class="panel-body"><div class="small muted">${esc(assignment.requirements||'')}</div><textarea id="submissionContent" class="voice-ta mt8" rows="5" placeholder="填写实践报告内容">${esc(assignment.content||'')}</textarea><div class="auth-field mt8"><label>附件（可选，最大 8MB）</label><input id="submissionFile" type="file"></div><div id="submissionAttachmentStatus" aria-live="polite"></div><button class="btn btn-primary mt16" onclick="submitAssignmentReport()">${ico('send')}提交报告</button></div></div>`:'<div class="empty">当前课程暂无已发布的实践任务。</div>'}
<div class="notice g">${ico('flow','ni')}<div><div class="notice-t">本轮辩题 · ${esc(DEBATE_TOPICS[state.debateIdx||0]?.[0]||'暂无辩题')}</div><div class="notice-d"><strong>"${esc(DEBATE_TOPICS[state.debateIdx||0]?.[1]||'请先在平台中配置辩题')}"</strong> 请先给出你的立论，提交观点后可进行多轮讨论。</div></div></div>
<div class="panel"><div class="chat-wrap">
  <div class="chat-head"><div class="chat-avatar">${ico('spark')}</div><div><div class="chat-head-t">思辨助教</div><div class="chat-head-s">基于课程理论追问</div></div><span class="tag gold" style="margin-left:auto">第 ${Math.min(debateUsed+1,5)} / 5 轮</span></div>
  <div class="chat-body" id="debateBody">
    ${chatHistoryHTML('debate')||'<div class="msg"><div class="m-av">思</div><div class="msg-bubble">请先选择辩题并给出你的立论，可围绕课程理论继续讨论。</div></div>'}
  </div>
  <div class="quick-q"><button onclick="fillDebate(this)">共同富裕不是同步富裕</button><button onclick="fillDebate(this)">要把蛋糕做大分好</button><button onclick="fillDebate(this)">效率与公平应兼顾</button></div>
  <div class="chat-input"><input id="debateInput" placeholder="${debateLocked?'本轮讨论已完成 5 轮':'输入观点'}" onkeydown="if(event.key==='Enter')sendDebate()" ${debateLocked?'disabled':''}><button class="btn btn-primary" onclick="sendDebate()" ${debateLocked?'disabled':''}>${ico('send')}发送</button></div>
</div></div>`;};

PAGES_S['s-chat']=function(){
  const model=ensureChatModel(),models=chatModelList();
  return `
${head('AI助学')}
<div class="chat-shell${state.chatSessionsOpen?'':' sessions-collapsed'}" id="chatLayout">
  <aside class="chat-sessions" id="chatSessionsPane" aria-label="历史会话">
    <div class="chat-sessions-head">
      <div class="chat-sessions-title"><span class="dot"></span>历史会话</div>
      <div class="chat-sessions-actions">
        <button type="button" class="chat-icon-btn" onclick="newChatSession()" aria-label="新建对话" title="新建对话">${ico('plus')}</button>
        <button type="button" class="chat-icon-btn chat-sessions-toggle" data-chat-sessions-toggle aria-expanded="${state.chatSessionsOpen}" aria-controls="chatSessionsList" aria-label="${state.chatSessionsOpen?'收起历史会话':'展开历史会话'}" title="${state.chatSessionsOpen?'收起历史会话':'展开历史会话'}" onclick="toggleChatSessions()">${ico('chevron')}</button>
      </div>
    </div>
    <div class="chat-sessions-list" id="chatSessionsList"><div class="chat-sessions-empty">正在加载…</div></div>
  </aside>
  <div class="chat-main">
    <div class="chat-head">
      <div class="chat-avatar">${ico('chat')}</div>
      <div class="chat-head-info"><div class="chat-head-t">AI助学</div></div>
      ${models.length?`<label class="chat-model-picker"><span class="chat-model-label">模型</span><select id="chatModelSelect" aria-label="选择模型" onchange="setChatModel(this.value)">${models.map(item=>`<option value="${esc(item)}" ${item===model?'selected':''}>${esc(item)}</option>`).join('')}</select></label>`:''}
    </div>
    <div class="chat-body" id="chatBody">
      ${chatHistoryHTML('qa')||'<div class="msg"><div class="m-av">助</div><div class="msg-bubble">你好！我是 AI 助学，可以帮你解答课程相关问题，也可以回答实践报告要求、提交规范等事务性问题。有什么想问的？</div></div>'}
    </div>
    <div class="quick-q" id="chatSuggestions">${chatSuggestionsHTML()}</div>
    <div class="chat-input"><input id="chatInput" placeholder="输入课程问题" onkeydown="if(event.key==='Enter')sendChat()"><button class="btn btn-primary" onclick="sendChat()">${ico('send')}发送</button></div>
  </div>
</div>`;
};
AFTER['s-chat']=()=>{
  ensureChatModel();
  toggleChatSessions(state.chatSessionsOpen);
  void loadChatSessions();
  const sessionId=currentChatSessionId();
  if(sessionId)void refreshChatSuggestions(sessionId);
};

PAGES_S['s-portrait']=function(){
  const portrait=state.data.portrait||{dimensions:{},tags:[],timeline:[],comment:'完成学习事件后生成画像'};
  return `
${head('我的学习记录','',`
  <button class="btn btn-primary" onclick="exportPortrait()">${ico('download')}导出我的画像</button>`)}
<div class="grid-5-7">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学习参与维度</div></div><div class="panel-body">
    <div id="portraitDimensionsChart" class="workspace-chart" style="--chart-min:18rem" role="img" aria-label="学习参与维度"></div>
    <div class="divider"></div>
    <div class="pill-row">${(portrait.tags||[]).map(tag=>`<span class="tag gray">${esc(tag)}</span>`).join('')}</div>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学习反馈与成长轨迹</div></div><div class="panel-body">
    ${portrait.comment?`<div class="notice g">${ico('user','ni')}<div><div class="notice-d">${esc(portrait.comment)}</div></div></div>`:''}
    <div class="small bold">成长轨迹</div>
    <div class="timeline mt8">
      ${(portrait.timeline||[]).length?portrait.timeline.map(item=>`<div class="tl-item"><div class="tl-time">${esc(item.date)}</div><div class="tl-title">${esc(item.type)} · ${esc(item.chapter||'课程学习')}</div><div class="tl-desc">真实学习事件</div></div>`).join(''):'<div class="small muted">暂无学习事件</div>'}
    </div>
  </div></div>
</div>`;};
function mountPortraitChart(){
  const entries=Object.entries(state.data.portrait?.dimensions||{});
  const maxValue=Math.max(4,...entries.map(([,value])=>Number(value)||0));
  mountWorkspaceChart('portraitDimensionsChart',{
    animationDuration:550,
    animationEasing:'cubicOut',
    tooltip:vizTooltip({trigger:'item'}),
    radar:{
      indicator:entries.map(([name])=>({name,max:maxValue})),
      radius:'64%',
      splitNumber:4,
      axisName:{color:VIZ_THEME.ink,fontSize:13,fontWeight:500},
      axisLine:{lineStyle:{color:VIZ_THEME.grid}},
      splitLine:{lineStyle:{color:VIZ_THEME.grid,width:1}},
      splitArea:{areaStyle:{color:['rgba(255,255,255,0)','rgba(243,239,232,.48)']}}
    },
    series:[{
      type:'radar',
      symbol:'circle',
      symbolSize:8,
      data:[{
        value:entries.map(([,value])=>Number(value)||0),
        name:'学习参与次数',
        areaStyle:{color:'rgba(176,42,36,.10)'},
        lineStyle:{color:VIZ_THEME.primary,width:2},
        itemStyle:{color:VIZ_THEME.primary,borderColor:'#fff',borderWidth:2},
        label:{show:true,color:VIZ_THEME.ink,fontSize:12,fontWeight:600,formatter:'{c} 次'}
      }]
    }]
  });
}
AFTER['s-portrait']=mountPortraitChart;
function fillChat(btn){$('#chatInput').value=btn.textContent;}
function fillDebate(btn){$('#debateInput').value=btn.textContent;}
function now(){const d=new Date();return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`}

async function sendChat(){
  const inp=$('#chatInput');const q=inp.value.trim();if(!q)return;
  const body=$('#chatBody');
  body.insertAdjacentHTML('beforeend',`<div class="msg user"><div class="m-av">${esc(state.user.name[0]||'我')}</div><div class="msg-bubble">${esc(q)}</div></div>`);
  inp.value='';body.scrollTop=body.scrollHeight;
  const holder=document.createElement('div');
  holder.className='msg';holder.innerHTML=`<div class="m-av">助</div><div class="msg-bubble"><span class="typing">正在思考…</span></div>`;
  body.appendChild(holder);body.scrollTop=body.scrollHeight;
  try{
    const history=activeChatMessages('qa').slice(-8).map(x=>({role:x.role==='user'?'user':'assistant',content:x.content}));
    let answer='';
    const result=await askLLMResult(withKB(SYSTEM_QA,q,5),[...history,{role:'user',content:q}],(d)=>{
      answer+=d;
      holder.querySelector('.msg-bubble').innerHTML=renderChatMarkdown(answer)+'<span class="typing"> ▍</span>';
      body.scrollTop=body.scrollHeight;
    },'qa');
    const srcs=Array.isArray(result.sources)?result.sources:[];
    const thinking=String(result.thinking||'');
    holder.querySelector('.msg-bubble').innerHTML=chatThinkingHTML(thinking)+renderChatMarkdown(answer)+chatSourcesHTML(srcs);
    (state.data.chat_logs||(state.data.chat_logs=[])).unshift({session_id:result.sessionId,kind:'qa',role:'assistant',content:answer,thinking,sources:srcs},{session_id:result.sessionId,kind:'qa',role:'user',content:q});
    if(state.chatLoadedMessages&&String(state.chatLoadedMessages.sessionId)===String(result.sessionId)){
      state.chatLoadedMessages.messages.push({role:'user',content:q,created_at:new Date().toISOString()},{role:'assistant',content:answer,thinking,sources:srcs,created_at:new Date().toISOString()});
    }
    void loadChatSessions();
    void refreshChatSuggestions(result.sessionId,{force:true});
  }catch(e){
    holder.querySelector('.msg-bubble').innerHTML='<span style="color:#b00">智能答疑暂时不可用：'+esc(e.message||'请稍后重试')+'</span>';
  }
  body.scrollTop=body.scrollHeight;
}
async function sendDebate(){
  if(chatSessionLogs('debate').filter(log=>log.role==='user').length>=5){toast('本轮讨论已完成 5 轮，请切换辩题');return;}
  const inp=$('#debateInput');const q=inp.value.trim();if(!q)return;
  const body=$('#debateBody');
  body.insertAdjacentHTML('beforeend',`<div class="msg user"><div class="m-av">${esc(state.user.name[0]||'我')}</div><div class="msg-bubble">${esc(q)}</div></div>`);
  inp.value='';
  const badge=$('#debateBody').closest('.panel').querySelector('.tag.gold');
  const roundMatch=badge?badge.textContent.match(/\d+/):null;
  const round=roundMatch?parseInt(roundMatch[0]):2;
  if(badge)badge.textContent=`第 ${Math.min(round+1,5)} / 5 轮`;
  const holder=document.createElement('div');
  holder.className='msg';holder.innerHTML=`<div class="m-av">思</div><div class="msg-bubble"><span class="typing">正在思考…</span></div>`;
  body.appendChild(holder);body.scrollTop=body.scrollHeight;
  try{
    const history=chatSessionLogs('debate').slice(0,6).reverse().map(x=>({role:x.role==='user'?'user':'assistant',content:x.content}));
    let answer='';
    const result=await askLLMResult(withKB(SYSTEM_DEBATE,q,4),[...history,{role:'user',content:q}],(d)=>{
      answer+=d;
      holder.querySelector('.msg-bubble').innerHTML=renderChatMarkdown(answer)+'<span class="typing"> ▍</span>';
      body.scrollTop=body.scrollHeight;
    },'debate');
    const srcs=Array.isArray(result.sources)?result.sources:[];
    const thinking=String(result.thinking||'');
    holder.querySelector('.msg-bubble').innerHTML=chatThinkingHTML(thinking)+renderChatMarkdown(answer)+chatSourcesHTML(srcs);
    (state.data.chat_logs||(state.data.chat_logs=[])).unshift({session_id:result.sessionId,kind:'debate',role:'assistant',content:answer,thinking,sources:srcs},{session_id:result.sessionId,kind:'debate',role:'user',content:q});
  }catch(e){
    holder.querySelector('.msg-bubble').innerHTML='<span style="color:#b00">思辨助教暂时不可用：'+esc(e.message||'请稍后重试')+'</span>';
  }
  body.scrollTop=body.scrollHeight;
}
