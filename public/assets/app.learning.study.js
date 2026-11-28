/* Pre-class learning and remedial workflow shared by teacher/student dashboards. */
function learningSessionScope(session){
  if(!session)return{name:'',location:''};
  const cls=session.class_id?(state.data.classes||[]).find(item=>item.id===session.class_id):null;
  if(cls)return{name:cls.name||'',location:session.location||''};
  const group=(state.data.classSchedule||[]).find(item=>String(item.groupId)===String(session.group_id));
  const name=(group?.groupClasses||[]).map(item=>item.name).filter(Boolean).join('、')||group?.group||'';
  return{name,location:session.location||''};
}
function learningPreclassPage(role){const courseId=learningCourseId(),sessions=learningSessions(courseId),record=learningStore.preclass[courseId]||{},session=sessions.find(x=>x.id===record.sessionId)||sessions.find(x=>new Date(x.starts_at)>new Date())||sessions[0];const selector=`<label class="learning-select-label learning-course-picker">课程<select id="learningCourse" onchange="learningSelectCourse(this.value)">${learningCourses().map(x=>`<option value="${le(x.id)}" ${x.id===courseId?'selected':''}>${le(x.name)}</option>`).join('')}</select></label>`;const header=`${head(role==='teacher'?'课前学情':'课前预习','',selector)}<div class="learning-session-bar"><label>课次<select id="learningSession" onchange="learningLoadPreclass(this.value)"><option value="">请选择课次</option>${sessions.map(x=>`<option value="${le(x.id)}" ${x.id===session?.id?'selected':''}>${le(learningDate(x.starts_at))}${(()=>{const scope=learningSessionScope(x);return `${scope.name?` · ${le(scope.name)}`:''}${scope.location?` · ${le(scope.location)}`:''}`;})()}</option>`).join('')}</select></label><button class="btn btn-sm btn-ghost" onclick="learningLoadPreclass($('#learningSession').value)">刷新</button></div>`;if(!courseId)return`${header}${learningEmpty('当前账号没有可访问课程。')}`;if(!sessions.length)return`${header}${learningEmpty('当前课程没有可用课次。')}`;if(record.loading)return`${header}${learningEmpty('正在加载课前任务…')}`;if(record.error)return`${header}<div class="learning-state is-error">${le(record.error.message)} <button class="btn btn-sm btn-ghost" onclick="learningLoadPreclass('${le(session?.id||'')}')">重试</button></div>`;if(!session)return`${header}${learningEmpty('请选择课次。')}`;return`${header}${role==='teacher'?learningPreclassTeacher(session,record):learningPreclassStudent(session,record)}`;}
function learningPreclassTeacher(session,record){const task=record.task,summary=record.summary,selected=new Set((task?.hotspots||[]).map(x=>x.sourceId)),existing=(task?.hotspots||[]).map(x=>({id:x.sourceId,title:x.label,documentTitle:'当前已配置热点'})),hits=[...existing,...(record.searchHits||[]).filter(x=>!selected.has(x.id))];return`${task?.taskId?`<div class="learning-summary-grid"><div><b>${summary?.responseCount??0}/${summary?.rosterCount??'—'}</b><span>已提交</span></div><div><b>${summary?.missingCount??'—'}</b><span>待提交</span></div><div><b>${le(learningDate(task.dueAt))}</b><span>截止时间</span></div></div>`:learningEmpty('该课次尚未配置课前任务。')}<section class="learning-card"><h2>${task?.taskId?'配置下一版任务':'配置课前任务'}</h2><p>选择要推送给学生的问题</p><label class="learning-field">问题提示<textarea id="preclassPrompt" rows="3" maxlength="4000" placeholder="本节课希望学生提前思考的问题">${le(task?.questionPrompt||'')}</textarea></label><label class="learning-field">截止时间<input id="preclassDueAt" type="datetime-local" value="${le(learningLocalInput(task?.dueAt||new Date(new Date(session.starts_at).getTime()-36*3600000)))}"></label><div class="learning-search-row"><input id="preclassQuery" placeholder="搜索课程知识库" onkeydown="if(event.key==='Enter'){event.preventDefault();learningSearchKnowledge()}"><button class="btn btn-sm btn-ghost" onclick="learningSearchKnowledge()">搜索</button></div>${hits.length?`<div class="learning-pick-list">${hits.map(x=>`<label><input type="checkbox" data-hotspot-source="${le(x.id)}" ${selected.has(x.id)?'checked':''}><span><b>${le(x.title||x.section||x.documentTitle||'知识片段')}</b><small>${le(x.documentTitle||x.sourceType||'')} · ${le(x.locator||'')}</small></span></label>`).join('')}</div>`:learningEmpty('搜索后可选择最多 30 条知识库内容作为热点。')}<button class="btn btn-primary" onclick="learningConfigurePreclass('${le(session.id)}')">保存课前任务</button></section>${summary?`<section class="learning-card"><div class="learning-section-head"><div><h2>学生课前反馈</h2></div><span>更新 ${le(learningDate(summary.updatedAt))}</span></div><h3>高频困惑</h3>${summary.questions?.length?`<ol class="learning-ranked">${summary.questions.map(x=>`<li>${le(x.content)} <small>${x.responseCount} 人</small></li>`).join('')}</ol>`:learningEmpty('暂无学生问题。')}<h3>热点排序</h3>${summary.hotspotResults?.length?`<ol class="learning-ranked">${summary.hotspotResults.map(x=>`<li>${le(x.label)} <small>${x.votes} 票 · 综合 ${x.rankScore}</small></li>`).join('')}</ol>`:learningEmpty('暂无热点投票。')}</section>`:''}`;}
function learningPreclassStudent(session,record){const task=record.task;if(!task?.taskId)return learningEmpty('教师尚未发布本课次的课前任务。');const response=task.myResponse,ranked=new Map((response?.rankedHotspots||[]).map(x=>[x.id,x.rank])),canEdit=task.status==='open'&&new Date(task.dueAt)>=new Date();return`<section class="learning-card"><div class="learning-card-top"><div><h2>${le(task.questionPrompt||'课前思考')}</h2><p>${le(learningDate(session.starts_at))} · 截止 ${le(learningDate(task.dueAt))}</p></div>${learningBadge(task.status)}</div>${response?`<div class="learning-note">已保存 · ${le(learningDate(response.updatedAt))}，截止前可以修改。</div>`:''}<label class="learning-field">感兴趣或困惑的问题<textarea id="preclassQuestions" rows="5" maxlength="20000" ${canEdit?'':'disabled'} placeholder="每行一个问题；没有问题时可只进行热点排序。">${le((response?.questions||[]).map(x=>x.content).join('\n'))}</textarea></label><h3>热点排序</h3>${task.hotspots?.length?`<div class="learning-rank-list">${task.hotspots.map(x=>`<label><span>${le(x.label)}</span><select data-hotspot-rank="${le(x.id)}" ${canEdit?'':'disabled'}><option value="">不选择</option>${task.hotspots.map((_,i)=>`<option value="${i+1}" ${Number(ranked.get(x.id))===i+1?'selected':''}>第 ${i+1} 位</option>`).join('')}</select></label>`).join('')}</div>`:learningEmpty('本课次没有热点候选。')}${canEdit?`<button class="btn btn-primary" onclick="learningSavePreclass('${le(session.id)}')">保存课前反馈</button>`:learningEmpty('任务已截止或关闭，当前只读。')}</section>`;}
async function learningLoadPreclass(sessionId){const courseId=learningCourseId();if(!sessionId)return;const record=learningStore.preclass[courseId]={sessionId,loading:true};render();try{record.task=await api(`/api/courses/${encodeURIComponent(courseId)}/sessions/${encodeURIComponent(sessionId)}/preclass`);if(state.role==='teacher'&&record.task.taskId)record.summary=await api(`/api/courses/${encodeURIComponent(courseId)}/sessions/${encodeURIComponent(sessionId)}/preclass/summary`);record.error=null;}catch(error){record.error=error;}record.loading=false;if(learningCourseId()===courseId)render();}
async function learningSearchKnowledge(){const q=$('#preclassQuery')?.value.trim();if(!q||q.length<2)return toast('请输入至少两个字进行知识库检索');try{const d=await api(`/api/knowledge/search?q=${encodeURIComponent(q)}&top=12`);const rec=learningStore.preclass[learningCourseId()];if(rec)rec.searchHits=d.items||[];render();}catch(e){toast(`知识库搜索失败：${e.message||'请重试'}`);}}
async function learningConfigurePreclass(sessionId){const courseId=learningCourseId(),input=$('#preclassDueAt')?.value;if(!input)return toast('请设置截止时间');const dueAt=new Date(input).toISOString(),session=learningSessions(courseId).find(x=>x.id===sessionId);if(session&&dueAt>=new Date(session.starts_at).toISOString())return toast('截止时间必须早于课次开始时间');const hotspotIds=$$('[data-hotspot-source]:checked').map(x=>x.dataset.hotspotSource);try{await api(`/api/courses/${encodeURIComponent(courseId)}/sessions/${encodeURIComponent(sessionId)}/preclass/config`,{method:'PUT',body:JSON.stringify({questionPrompt:$('#preclassPrompt')?.value.trim()||'',hotspotIds,dueAt})});toast('课前任务已保存');await learningLoadPreclass(sessionId);}catch(e){toast(`保存失败：${e.message||'请重试'}`);}}
async function learningSavePreclass(sessionId){const courseId=learningCourseId(),questions=($('#preclassQuestions')?.value||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(content=>({content})),ranked=$$('[data-hotspot-rank]').map(x=>({id:x.dataset.hotspotRank,rank:Number(x.value)})).filter(x=>x.rank>0).sort((a,b)=>a.rank-b.rank);if(!questions.length&&!ranked.length)return toast('请填写问题或至少选择一个热点排序');if(new Set(ranked.map(x=>x.rank)).size!==ranked.length)return toast('热点排序位置不能重复');try{await api(`/api/courses/${encodeURIComponent(courseId)}/sessions/${encodeURIComponent(sessionId)}/preclass/response`,{method:'PUT',body:JSON.stringify({questions,rankedHotspotIds:ranked.map(x=>x.id)})});toast('课前反馈已保存');await learningLoadPreclass(sessionId);}catch(e){toast(`提交失败：${e.message||'请重试'}`);}}

function learningRemedialResourceEditor(task,cache){
  if(state.role!=='teacher')return'';
  if(['submitted','completed','cancelled'].includes(task.status))return'';
  const editor=learningStore.remedialEditors?.[task.id]||{query:'',hits:[],loading:false,error:''};
  const candidates=new Map();
  for(const resource of task.resources||[])candidates.set(`${resource.kind}:${resource.id}`,resource);
  for(const media of (cache.media||[]).filter(item=>item.kind==='video'&&item.status==='ready'&&(!item.courseSessionId||item.courseSessionId===task.courseSessionId))){
    const resource={kind:'media',id:media.id,label:media.title||'课程视频'};
    candidates.set(`${resource.kind}:${resource.id}`,candidates.get(`${resource.kind}:${resource.id}`)||resource);
  }
  for(const passage of editor.hits||[]){
    const resource={kind:'knowledge',id:passage.id,label:passage.title||passage.section||passage.chapter||passage.documentTitle||'课程知识点',documentTitle:passage.documentTitle||''};
    candidates.set(`${resource.kind}:${resource.id}`,candidates.get(`${resource.kind}:${resource.id}`)||resource);
  }
  const selected=new Set((task.resources||[]).map(resource=>`${resource.kind}:${resource.id}`));
  const options=[...candidates.values()];
  const editorId=encodeURIComponent(task.id);
  return `<details class="learning-resource-editor" data-remedial-editor="${le(task.id)}" ${learningStore.remedialOpen?.[task.id]?'open':''} ontoggle="learningSetRemedialEditorOpen(this.dataset.remedialEditor,this.open)">
    <summary>关联学习内容 <span>${selected.size} 项已关联</span></summary>
    <p class="learning-help">勾选本节知识点或视频；学生将在补学任务中看到并打开这些内容。</p>
    <div class="learning-search-row"><input id="remedial-search-${le(task.id)}" value="${le(editor.query||'')}" placeholder="搜索课程知识库" onkeydown="if(event.key==='Enter'){event.preventDefault();learningSearchRemedialKnowledge(this.dataset.taskId)}" data-task-id="${le(task.id)}"><button class="btn btn-sm btn-ghost" data-task-id="${le(task.id)}" onclick="learningSearchRemedialKnowledge(this.dataset.taskId)" ${editor.loading?'disabled':''}>${editor.loading?'搜索中':'搜索知识库'}</button></div>
    ${editor.error?`<div class="learning-state is-error">${le(editor.error)}</div>`:''}
    ${options.length?`<div class="learning-pick-list">${options.map(resource=>`<label><input type="checkbox" data-remedial-task="${le(task.id)}" data-resource-kind="${le(resource.kind)}" data-resource-id="${le(resource.id)}" ${selected.has(`${resource.kind}:${resource.id}`)?'checked':''}><span><b>${le(resource.label)}</b><small>${resource.kind==='media'?'课程视频':resource.kind==='knowledge'?'课程知识库':'已关联资源'}${resource.documentTitle?` · ${le(resource.documentTitle)}`:''}</small></span></label>`).join('')}</div>`:learningEmpty(editor.loading?'正在搜索课程知识库…':'搜索知识库或上传课程视频后关联。')}
    <button class="btn btn-primary btn-sm" data-task-id="${le(task.id)}" onclick="learningSaveRemedialResources(this.dataset.taskId,this)">保存关联</button>
  </details>`;
}
function learningSetRemedialEditorOpen(id,isOpen){
  if(!learningStore.remedialOpen)learningStore.remedialOpen={};
  learningStore.remedialOpen[id]=Boolean(isOpen);
}
async function learningSearchRemedialKnowledge(taskId){
  const query=$(`#remedial-search-${CSS.escape(taskId)}`)?.value.trim()||'';
  if(query.length<2)return toast('请输入至少两个字进行知识库检索');
  if(!learningStore.remedialEditors)learningStore.remedialEditors={};
  const editor=learningStore.remedialEditors[taskId]={query,hits:[],loading:true,error:''};
  learningSetRemedialEditorOpen(taskId,true);
  render();
  try{
    const data=await api(`/api/knowledge/search?q=${encodeURIComponent(query)}&top=12`);
    editor.hits=data.items||[];editor.loading=false;
  }catch(error){editor.error=error.message||'知识库搜索失败';editor.loading=false;}
  if(state.page==='t-learning'&&learningStore.tabs.teacher==='remedial')render();
}
async function learningSaveRemedialResources(taskId,button){
  const resources=$$('[data-remedial-task]:checked').filter(input=>input.dataset.remedialTask===taskId).map(input=>({kind:input.dataset.resourceKind,id:input.dataset.resourceId}));
  if(resources.length>30)return toast('每个补学任务最多关联 30 项内容');
  const oldLabel=button?.textContent;if(button){button.disabled=true;button.textContent='保存中…';}
  try{
    const result=await api(`/api/remedial-tasks/${encodeURIComponent(taskId)}/resources`,{method:'PUT',body:JSON.stringify({resources})});
    if(result.taskId!==taskId||!Array.isArray(result.resources))throw new Error('保存响应无效');
    await learningRefresh();toast('补学内容已更新');
  }catch(error){toast(`保存失败：${error.message||'请重试'}`);if(button){button.disabled=false;button.textContent=oldLabel||'保存关联';}}
}
function learningRemedialSessionText(item){
  const time=learningDate(item.courseSessionStartsAt),location=item.courseSessionLocation||'';
  return `课次 ${time}${location?` · ${location}`:''}`;
}
function learningRemedialDueText(item){return item.dueAt?`截止 ${learningDate(item.dueAt)}`:'截止时间未设置';}
function learningRenderRemedialResources(resources){
  if(!resources?.length)return'<div class="learning-note">教师尚未指定补学内容，请联系教师确认。</div>';
  return `<div class="learning-remedial-resources">${resources.map(resource=>resource.kind==='media'?`<button class="btn btn-ghost btn-sm" data-media-id="${le(resource.id)}" onclick="learningPlayMedia(this.dataset.mediaId)">${ico('play')}${le(resource.label||'课程视频')}</button>`:resource.kind==='knowledge'?`<button class="btn btn-ghost btn-sm" data-resource-id="${le(resource.id)}" data-resource-label="${le(resource.label||'课程知识点')}" onclick="learningOpenKnowledgeResource(this.dataset.resourceId,this.dataset.resourceLabel)">${ico('book')}${le(resource.label||'课程知识点')}</button>`:`<span class="learning-resource-label">${le(resource.label||'课程资料')}</span>`).join('')}</div>`;
}
async function learningOpenKnowledgeResource(id,label){
  try{
    const passage=await api(`/api/knowledge/passages/${encodeURIComponent(id)}`);
    const excerpt=String(passage.text||'');
    openDrawer(passage.title||'课程知识点',`<p class="learning-meta">${le(passage.documentTitle||'课程知识库')} · ${le(passage.locator||passage.section||'')}</p><div class="mat-detail-text">${le(excerpt.slice(0,5000))}${excerpt.length>5000?'…':''}</div>${passage.resourceDownloadUrl?`<a class="btn btn-ghost btn-sm mt16" href="${le(passage.resourceDownloadUrl)}" target="_blank">${ico('download')}下载知识原件</a>`:''}`);
  }catch(error){toast(`知识内容读取失败：${error.message||'请重试'}`);}
}
function learningRenderRemedial(role,cache){
  const err=learningError(cache.errors?.remedial);
  const items=(cache.remedial||[]).filter(item=>item.courseId===learningCourseId());
  const title=role==='teacher'?'本课程补学任务':'我的补学任务';
  if(!items.length)return`${err}<div class="learning-section-head"><div><h2>${title}</h2></div><button class="btn btn-sm btn-ghost" onclick="learningRefresh()">刷新</button></div>${learningEmpty(cache.errors?.remedial?'补学任务加载失败。':'当前没有补学任务。')}`;
  if(role==='student')return`${err}<div class="learning-section-head"><div><h2>${title}</h2><p>补学提交后由教师审核</p></div><button class="btn btn-sm btn-ghost" onclick="learningRefresh()">刷新</button></div><div class="learning-list">${items.map(item=>`<article class="learning-card" data-remedial-task-id="${le(item.id)}"><div class="learning-card-top"><div><h3>补学任务</h3><p>${le(learningRemedialSessionText(item))} · ${le(learningRemedialDueText(item))}</p></div>${learningBadge(item.status)}</div>${learningRenderRemedialResources(item.resources)}${item.latestCompletion?`<p>最近提交：${learningBadge(item.latestCompletion.status)} ${le(learningDate(item.latestCompletion.submittedAt))}${item.latestCompletion.feedback?`<br>教师反馈：${le(item.latestCompletion.feedback)}`:''}</p>${item.latestCompletion.attachments?.length?`<div class="learning-remedial-resources">${item.latestCompletion.attachments.map(file=>`<a class="btn btn-ghost btn-sm" href="${le(file.downloadUrl)}" target="_blank">${ico('download')}${le(file.name)}</a>`).join('')}</div>`:''}`:''}${!['cancelled','completed'].includes(item.status)&&(!item.latestCompletion||item.latestCompletion.status==='needs_revision')?`<label class="learning-field">学习说明<textarea id="remedial-${le(item.id)}" rows="3" placeholder="写下完成的学习内容或疑问"></textarea></label><label class="learning-field">补充附件（可选，最大 8MB）<input type="file" multiple data-remedial-files="${le(item.id)}"></label><button class="btn btn-primary btn-sm" data-task-id="${le(item.id)}" onclick="learningSubmitRemedial(this.dataset.taskId)">提交学习记录</button>`:''}</article>`).join('')}</div>`;
  return`${err}<div class="learning-section-head"><div><h2>${title}</h2><p>由已确认的缺席记录生成</p></div><button class="btn btn-sm btn-ghost" onclick="learningRefresh()">刷新</button></div><div class="learning-list">${items.map(item=>`<article class="learning-card" data-remedial-task-id="${le(item.id)}"><div class="learning-card-top"><div><h3>${le(item.studentName||'学生')}</h3><p>${le(learningRemedialSessionText(item))} · ${le(learningRemedialDueText(item))}</p></div>${learningBadge(item.status)}</div>${item.resources?.length?'':learningEmpty('尚未关联本节学习内容。')}${learningRemedialResourceEditor(item,cache)}${item.latestCompletion?`<p>提交于 ${le(learningDate(item.latestCompletion.submittedAt))}：${le(item.latestCompletion.feedback||'待审核')}</p>${item.latestCompletion.attachments?.length?`<div class="learning-remedial-resources">${item.latestCompletion.attachments.map(file=>`<a class="btn btn-ghost btn-sm" href="${le(file.downloadUrl)}" target="_blank">${ico('download')}${le(file.name)}</a>`).join('')}</div>`:''}${item.latestCompletion.status==='submitted'?`<button class="btn btn-primary btn-sm" data-task-id="${le(item.id)}" onclick="learningReviewRemedial(this.dataset.taskId,'completed')">审核通过</button> <button class="btn btn-ghost btn-sm" data-task-id="${le(item.id)}" onclick="learningReviewRemedial(this.dataset.taskId,'needs_revision')">退回补充</button>`:''}`:learningEmpty('学生尚未提交学习证据。')}</article>`).join('')}</div>`;
}
async function learningSubmitRemedial(id){
  const text=$(`#remedial-${CSS.escape(id)}`)?.value.trim();
  const files=[...($(`[data-remedial-files="${CSS.escape(id)}"]`)?.files||[])];
  if(!text&&!files.length)return toast('请填写学习说明或选择附件');
  if(files.length>10)return toast('最多上传 10 个附件');
  const button=$(`[data-task-id="${CSS.escape(id)}"]`);
  if(button){button.disabled=true;button.textContent='提交中…';}
  try{
    const attachmentIds=[];
    for(const file of files)attachmentIds.push((await Files.upload(file)).id);
    await api(`/api/remedial-tasks/${encodeURIComponent(id)}/completions`,{method:'POST',headers:{'Idempotency-Key':learningIdempotency(`remedial:${id}`)},body:JSON.stringify({submissionText:text,attachmentIds})});
    learningClearIdempotency(`remedial:${id}`);toast('补学记录已提交，等待教师审核');await learningRefresh();
  }catch(e){toast(`提交失败：${e.message||'请重试'}`);if(button){button.disabled=false;button.textContent='提交学习记录';}}
}
async function learningReviewRemedial(id,status){
  if(!['completed','needs_revision'].includes(status))return;
  const feedbackRequired=status==='needs_revision';
  const modalBody=feedbackRequired
    ?'<label class="learning-field">退回原因<textarea id="remedialReviewFeedback" rows="4" maxlength="4000" required placeholder="说明需要补充或修改的内容"></textarea></label>'
    :'<label class="learning-field">审核意见（可选）<textarea id="remedialReviewFeedback" rows="3" maxlength="4000" placeholder="补充学习建议"></textarea></label>';
  const submitLabel=status==='completed'?'确认完成':'退回补充';
  openModal(status==='completed'?'审核补学记录':'退回补充',modalBody,
    '<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" id="remedialReviewSubmit" onclick="learningSubmitRemedialReview(&quot;'+le(id)+'&quot;,&quot;'+status+'&quot;)">'+submitLabel+'</button>',{size:'sm'});
}
async function learningSubmitRemedialReview(id,status){
  const feedback=$('#remedialReviewFeedback')?.value.trim()||'';
  if(status==='needs_revision'&&!feedback)return toast('请填写退回原因');
  const button=$('#remedialReviewSubmit');if(button){button.disabled=true;button.textContent='提交中…';}
  try{
    await api('/api/remedial-tasks/'+encodeURIComponent(id)+'/review',{method:'PATCH',body:JSON.stringify({status,feedback})});
    closeModal();toast(status==='completed'?'补学记录已审核完成':'已退回补充');await learningRefresh();
  }catch(error){toast('审核失败：'+(error.message||'请重试'));if(button){button.disabled=false;button.textContent=status==='completed'?'确认完成':'退回补充';}}
}
