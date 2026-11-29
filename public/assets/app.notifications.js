/* ================= 新思智教 · 统一实时通知流 ================= */
const NotificationStream=(()=>{
  let source=null,identityKey='',seen=new Set(),lastSeq=0,refreshTimer=null;
  const maxSeq=items=>items.reduce((max,item)=>Math.max(max,Number(item?.seq)||0),0);
  const identity=user=>`${user?.tenantId||state.session?.user?.tenantId||''}\0${user?.id||state.session?.user?.id||''}`;

  function badge(){
    const button=document.getElementById('notificationBtn'),badge=document.getElementById('notificationBadge');
    const count=Math.max(0,Number(state.notificationUnreadCount)||0);
    if(button){
      button.classList.toggle('has-dot',count>0);
      button.setAttribute('aria-label',count?`通知，${count} 条未读`:'通知');
      button.title=count?`${count} 条未读通知`:'通知';
    }
    if(badge){badge.hidden=count===0;badge.textContent=count>999?'999+':String(count);}
  }

  function merge(items){
    const merged=new Map((state.data.notifications||[]).map(item=>[String(item.id),item]));
    for(const item of items||[]){
      if(item?.tenant_id&&item.tenant_id!==state.session?.user?.tenantId)continue;
      merged.set(String(item.id),item);
    }
    state.data.notifications=[...merged.values()].sort((a,b)=>(Number(b.seq)||0)-(Number(a.seq)||0)||String(b.created_at||'').localeCompare(String(a.created_at||''))).slice(0,200);
    lastSeq=Math.max(lastSeq,maxSeq(state.data.notifications));
    badge();
  }

  function popupRoot(){
    let root=document.getElementById('notificationPopups');
    if(!root){
      root=document.createElement('div');
      root.id='notificationPopups';
      root.className='notification-popups';
      root.setAttribute('aria-live','assertive');
      root.setAttribute('aria-relevant','additions');
      document.body.appendChild(root);
    }
    return root;
  }
  function dismissPopup(card){
    if(!card||!card.isConnected)return;
    clearTimeout(card._notificationTimer);
    card.classList.add('is-leaving');
    setTimeout(()=>card.remove(),180);
  }
  function showPopup(item){
    if(!item?.id)return;
    const root=popupRoot();
    if(root.querySelector(`[data-notification-popup="${CSS.escape(String(item.id))}"]`))return;
    while(root.children.length>=3)dismissPopup(root.firstElementChild);
    const card=document.createElement('article');
    card.className='notification-popup';
    card.dataset.notificationPopup=item.id;
    card.tabIndex=0;
    const detail=String(item.detail||'').replace(/\s+/g,' ').trim();
    card.innerHTML=`<div class="notification-popup-head"><span class="notification-popup-icon">${ico('bell')}</span><strong>${esc(item.title||'新消息')}</strong><button type="button" class="notification-popup-close" data-popup-close aria-label="关闭消息提醒">${ico('close')}</button></div>${detail?`<p>${esc(detail.length>140?`${detail.slice(0,140)}…`:detail)}</p>`:''}<div class="notification-popup-foot"><small>${esc(formatDateTime(item.created_at))}</small>${item.href?'<span>点击查看 →</span>':''}</div>`;
    const schedule=()=>{clearTimeout(card._notificationTimer);card._notificationTimer=setTimeout(()=>dismissPopup(card),8000);};
    card.querySelector('[data-popup-close]').addEventListener('click',event=>{event.stopPropagation();dismissPopup(card);});
    card.addEventListener('mouseenter',()=>clearTimeout(card._notificationTimer));
    card.addEventListener('mouseleave',schedule);
    card.addEventListener('focusin',()=>clearTimeout(card._notificationTimer));
    card.addEventListener('focusout',event=>{if(!card.contains(event.relatedTarget))schedule();});
    card.addEventListener('click',async()=>{
      dismissPopup(card);
      try{
        if(item.href)await openNotification(item.id);
        else await readNotification(item.id,false);
      }catch(error){toast(error.message||'打开消息失败');}
    });
    card.addEventListener('keydown',event=>{if(event.key==='Escape')dismissPopup(card);});
    root.appendChild(card);
    schedule();
  }

  function centerOpen(){
    return activeOverlay==='modal'&&document.querySelector('#modalRoot .modal')?.getAttribute('aria-label')==='通知中心';
  }

  function invalidate(item){
    if(item?.course_id&&typeof learningStore!=='undefined')learningStore.cache.delete(String(item.course_id));
    if(String(item?.event_type||'').startsWith('question.'))state.data.questions=[];
    if(String(item?.event_type||'').startsWith('course_enrollment.')&&state.admin)state.admin.accessRequests=[];
    if(item?.event_type==='attendance.checkin_received'&&state.page==='t-attend'&&typeof loadTeacherAttendanceCheckin==='function')setTimeout(()=>void loadTeacherAttendanceCheckin(true),0);
    if(refreshTimer)clearTimeout(refreshTimer);
    refreshTimer=setTimeout(()=>{refreshTimer=null;void refreshWorkspace(item);},250);
  }

  function accept(raw){
    let item;
    try{item=JSON.parse(raw);}catch{return;}
    if(!item?.id||!Number.isSafeInteger(Number(item.seq)))return;
    const seq=Number(item.seq);
    if(seq<=lastSeq||seen.has(seq)||seen.has(item.id))return;
    seen.add(seq);seen.add(item.id);
    if(seen.size>1000){const first=seen.values().next().value;seen.delete(first);}
    lastSeq=seq;
    const unread=!item.read_at;
    merge([item]);
    if(unread)state.notificationUnreadCount=Math.max(0,Number(state.notificationUnreadCount)||0)+1;
    badge();
    if(centerOpen())renderNotificationCenter();
    if(unread)showPopup(item);
    invalidate(item);
  }

  async function refreshWorkspace(){
    if(!state.auth||state.loading)return;
    try{
      const known=new Set((state.data.notifications||[]).map(item=>String(item.id)));
      const payload=await DB.loadAll();
      if(!state.auth)return;
      state.data=payload;
      state.notificationUnreadCount=Math.max(Number(payload.notificationUnreadCount)||0,
        (payload.notifications||[]).filter(item=>!item.read_at).length);
      merge(payload.notifications||[]);
      for(const item of payload.notifications||[]){
        if(!item.read_at&&!known.has(String(item.id)))showPopup(item);
      }
      render();
      if(state.page==='admin-console'&&state.admin?.tab==='access-requests'&&typeof loadAdminAccessRequests==='function')void loadAdminAccessRequests();
    }catch(error){
      if(error.status===401)startFreshSession('登录已失效，请重新登录。');
    }
  }

  async function syncCount(){
    try{
      const data=await api('/api/notifications/unread-count');
      if(state.auth){state.notificationUnreadCount=Math.max(0,Number(data.unreadCount)||0);badge();}
    }catch(error){if(error.status===401)startFreshSession('登录已失效，请重新登录。');}
  }

  function start(user){
    const nextKey=identity(user);
    if(!nextKey.replace(/\0/g,''))return;
    if(source&&identityKey===nextKey)return;
    stop();
    identityKey=nextKey;
    const initial=state.data.notifications||[];
    for(const item of initial){seen.add(Number(item.seq));seen.add(String(item.id));}
    lastSeq=maxSeq(initial);
    if(typeof EventSource==='undefined')return;
    const params=new URLSearchParams();
    if(lastSeq)params.set('lastEventId',lastSeq);
    const tabToken=typeof getTabSessionToken==='function'?getTabSessionToken():'';
    if(tabToken)params.set('sessionToken',tabToken);
    source=new EventSource('/api/notifications/stream'+(params.toString()?`?${params.toString()}`:''));
    source.addEventListener('notification',event=>accept(event.data));
    source.addEventListener('session-expired',()=>{stop();startFreshSession('登录已失效，请重新登录。');});
    source.addEventListener('open',()=>{void syncCount();});
    source.addEventListener('error',()=>{
      if(source?.readyState===EventSource.CLOSED){
        const expired=source;source=null;expired.close();
        Auth.session().then(session=>{if(!session&&state.auth)startFreshSession('登录已失效，请重新登录。');})
          .catch(()=>{});
      }
    });
  }

  function stop(){
    if(source){source.close();source=null;}
    identityKey='';seen=new Set();lastSeq=0;
    if(refreshTimer){clearTimeout(refreshTimer);refreshTimer=null;}
  }

  function notificationCenterHtml(){
    const items=state.data.notifications||[];
    const unread=items.filter(item=>!item.read_at).length;
    const toolbar=`<div class="notification-toolbar"><span class="small muted">已加载 ${items.length} 条 · ${unread} 条未读</span><div class="head-actions"><button type="button" class="btn btn-sm btn-ghost" data-notification-read-all ${unread?'':'disabled'}>全部已读</button><button type="button" class="btn btn-sm btn-ghost" data-notification-more ${items.length?'':'disabled'}>加载更多</button></div></div>`;
    return toolbar+(items.length?items.map(item=>{
      const id=esc(item.id);
      return `<div class="notification-row ${item.read_at?'read':''}" data-notification-row="${id}"><div class="notification-copy"><b>${esc(item.title)}</b><p>${esc(item.detail||'')}</p><small>${esc(formatDateTime(item.created_at))}</small></div><div class="notification-actions">${item.href?`<button class="btn btn-sm btn-ghost" data-notification-open="${id}">查看</button>`:''}${item.read_at?'':`<button class="btn btn-sm btn-ghost" data-notification-read="${id}">标记已读</button>`}</div></div>`;
    }).join(''):'<div class="empty" style="padding:40px">暂无通知</div>');
  }

  async function markAllRead(){
    const data=await api('/api/notifications/read-all',{method:'PATCH'});
    const stamp=new Date().toISOString();
    for(const item of state.data.notifications||[])if(!item.read_at)item.read_at=stamp;
    state.notificationUnreadCount=0;badge();
    if(centerOpen())renderNotificationCenter();
    toast(data.updated?`已标记 ${data.updated} 条通知为已读`:'通知已全部为已读');
  }

  let loadingMore=false;
  async function loadMore(){
    if(loadingMore)return;
    const items=state.data.notifications||[];
    const oldest=items.length?Number(items[items.length-1].seq)||0:0;
    if(!oldest)return;
    loadingMore=true;
    try{
      const data=await api(`/api/notifications?limit=50&before=${encodeURIComponent(oldest)}`);
      merge(data.items||[]);
      if(Number.isFinite(Number(data.unreadCount)))state.notificationUnreadCount=Number(data.unreadCount);
      badge();
      if(centerOpen())renderNotificationCenter();
      if(!(data.items||[]).length)toast('已没有更早的通知');
    }catch(error){toast('加载通知失败：'+(error.message||'请重试'));}
    finally{loadingMore=false;}
  }

  async function openNotification(id){
    const item=(state.data.notifications||[]).find(row=>String(row.id)===String(id));
    if(!item)return;
    if(!item.read_at)await readNotification(id,false);
    const rawHref=String(item.href||'');
    const href=rawHref.startsWith('/#/')?rawHref.slice(1):rawHref;
    if(!href.startsWith('#/'))return toast('该通知没有可打开的平台页面');
    const target=new URL(href,location.href);
    const [hashPath,hashQuery='']=target.hash.slice(2).split('?');
    const page=hashPath;
    if(!allowedPage(page))return;
    const params=new URLSearchParams(hashQuery);
    const questions=state.data.questions||[],assignments=state.data.assignments||[],exams=state.data.exams||[],sessions=state.data.courseSessions||[];
    const question=questions.find(row=>String(row.id)===String(params.get('question')||''));
    const assignmentId=params.get('assignment')||'',submissionId=params.get('submission')||'';
    const assignment=assignments.find(row=>(assignmentId&&String(row.assignment_id||row.id)===assignmentId)||(submissionId&&String(row.submission_id||'')===submissionId));
    const exam=exams.find(row=>String(row.id)===String(params.get('examId')||''));
    const session=sessions.find(row=>String(row.id)===String(params.get('session')||''));
    const courseId=params.get('course')||question?.course_id||assignment?.course_id||exam?.course_id||session?.course_id||'';
    const targetState={
      entityType:item.entity_type||'',entityId:item.entity_id||'',tab:params.get('tab')||'',
      courseId,questionId:params.get('question')||'',assignmentId:params.get('assignment')||'',
      submissionId:params.get('submission')||'',examId:params.get('examId')||'',sessionId:params.get('session')||'',
      taskId:params.get('task')||'',routeId:params.get('routeId')||'',chapterId:params.get('chapterId')||''
    };
    if(targetState.questionId&&!question)await refreshWorkspace();
    if(targetState.tab==='access-requests'&&state.role==='admin')await refreshWorkspace();
    if(!state.auth)return;
    if(courseId){state.courseId=courseId;if(typeof learningStore!=='undefined')learningStore.courseId=courseId;}
    if(targetState.tab&&['s-learning','t-learning'].includes(page)&&typeof learningStore!=='undefined')learningStore.tabs[state.role]=targetState.tab;
    if(targetState.assignmentId)state.practiceAssignmentId=targetState.assignmentId;
    if(targetState.examId&&typeof learningStore!=='undefined')learningStore.scoreExamId=targetState.examId;
    if(targetState.sessionId&&courseId&&typeof learningStore!=='undefined')learningStore.preclass[courseId]={sessionId:targetState.sessionId};
    if(targetState.routeId&&typeof learningFieldwork==='function'){const fs=learningFieldwork();fs.pendingRouteId=targetState.routeId;fs.pendingChapterId=targetState.chapterId;}
    state.notificationTarget=targetState;
    closeModal(false);
    navigateTo(page);
    if(!state.loading)setTimeout(applyNotificationTarget,0);
  }

  async function applyNotificationTarget(){
    const target=state.notificationTarget;
    if(!target||!state.auth||state.loading)return;
    if(target.questionId&&typeof openQuestionDrawer==='function')openQuestionDrawer(target.questionId);
    else if(target.submissionId&&typeof openSubmissionDrawer==='function')openSubmissionDrawer(target.submissionId);
    else if(target.tab==='access-requests'){if(typeof adminGoSection==='function')adminGoSection('access-requests');else if(typeof switchAdminTab==='function')switchAdminTab('access-requests');}
    else if(target.examId&&typeof learningLoadScores==='function'&&!learningStore.results[target.examId])await learningLoadScores();
    else if(target.routeId&&typeof learningLoadFieldwork==='function'){
      const fs=learningFieldwork();
      if(target.chapterId)await learningLoadFieldwork(target.chapterId);
      if(state.role==='teacher'&&typeof learningLoadFieldworkSubmissions==='function')await learningLoadFieldworkSubmissions(target.routeId);
      fs.pendingRouteId='';fs.pendingChapterId='';
    }else if(target.taskId){
      const card=document.querySelector(`[data-remedial-task-id="${CSS.escape(target.taskId)}"]`);
      card?.scrollIntoView({block:'center',behavior:'smooth'});
    }
    state.notificationTarget=null;
  }

  async function readNotification(id,reloadCenter=true){
    const item=(state.data.notifications||[]).find(row=>String(row.id)===String(id));
    if(item&&!item.read_at){
      state.notificationUnreadCount=Math.max(0,Number(state.notificationUnreadCount)||0)-1;
      item.read_at=new Date().toISOString();
    }
    badge();
    try{await api('/api/notifications/'+encodeURIComponent(id)+'/read',{method:'PATCH'});}
    catch(error){await refreshWorkspace();throw error;}
    if(reloadCenter&&centerOpen())renderNotificationCenter();
  }

  return {start,stop,badge,merge,notificationCenterHtml,openNotification,readNotification,markAllRead,loadMore,applyNotificationTarget,refreshWorkspace};
})();

function renderNotificationCenter(){
  const body=document.querySelector('#modalRoot .modal-body');
  if(!body)return;
  body.innerHTML=NotificationStream.notificationCenterHtml();
  $$('[data-notification-read]',body).forEach(button=>button.onclick=()=>NotificationStream.readNotification(button.dataset.notificationRead).catch(error=>toast(error.message||'标记已读失败')));
  $$('[data-notification-open]',body).forEach(button=>button.onclick=()=>NotificationStream.openNotification(button.dataset.notificationOpen));
  $('[data-notification-read-all]',body)?.addEventListener('click',()=>NotificationStream.markAllRead().catch(error=>toast(error.message||'全部已读失败')));
  $('[data-notification-more]',body)?.addEventListener('click',()=>NotificationStream.loadMore());
}
