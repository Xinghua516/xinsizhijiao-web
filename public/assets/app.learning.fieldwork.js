/* Chapter fieldwork route builder, student participation, and teacher review. */
function learningFieldwork(){const id=learningCourseId();if(!learningStore.fieldwork[id])learningStore.fieldwork[id]={chapterId:'',routes:[],loading:false,error:null,loaded:false,selections:{},selectionLoaded:{},selectionErrors:{},submissions:{},submissionLoaded:{},submissionErrors:{},reviewRouteId:'',editRouteId:'',editDraftVersion:null};return learningStore.fieldwork[id];}
function learningRenderFieldwork(role,cache){
 const chapters=cache.chapters||[],fs=learningFieldwork();if(!fs.chapterId&&chapters.length)fs.chapterId=chapters[0].id;
 const selector=`<label class="learning-select-label" aria-label="选择章节"><select id="learningChapter" onchange="learningLoadFieldwork(this.value)"><option value="">请选择章节</option>${chapters.map(x=>`<option value="${le(x.id)}" ${x.id===fs.chapterId?'selected':''}>${le(x.title)}</option>`).join('')}</select></label>`;
 const heading=`<div class="learning-section-head"><div><h2>${role==='teacher'?'章节研学路线':'选择研学点位'}</h2></div>${selector}</div>`;
 if(fs.loading)return`${heading}${learningEmpty('正在读取章节路线…')}`;
 if(fs.error)return`${heading}<div class="learning-state is-error">${le(fs.error.message)} <button class="btn btn-sm btn-ghost" onclick="learningLoadFieldwork('${le(fs.chapterId)}')">重试</button></div>`;
 if(role==='student')return`${heading}${fs.routes.length?`<div class="learning-list">${fs.routes.map(route=>`<article class="learning-card"><div class="learning-card-top"><div><h3>${le(route.title)}</h3><p>${le(route.instructions||'请自主选择点位完成调研。')} · 版本 ${le(route.version)}</p></div>${learningBadge(route.status)}</div><div class="learning-actions"><button class="btn btn-ghost btn-sm" data-route-id="${le(route.id)}" onclick="learningPreviewFieldworkMap(this.dataset.routeId)">查看线路图</button><button class="btn btn-ghost btn-sm" onclick="learningLoadFieldwork('${le(fs.chapterId)}')">刷新提交与反馈</button></div>${learningFieldworkMySubmissionsHtml(route,fs)}<div class="learning-note">${fs.selectionErrors[route.id]?`选点读取失败：${le(fs.selectionErrors[route.id])}。请重试后再保存，避免覆盖已有选择。`:fs.selectionLoaded[route.id]?`已恢复 ${fs.selections[route.id]?.length||0} 个自选点位。`:'正在读取个人选点…'}</div><div class="learning-pick-list">${(route.points||[]).map(point=>`<label><input type="checkbox" data-fw-point="${le(point.id)}" data-fw-route="${le(route.id)}" ${fs.selections[route.id]?.includes(point.id)?'checked':''} ${fs.selectionLoaded[route.id]?'':'disabled'}><span><b>${le(point.name)}</b><small>${le(point.locationNote||'')} · ${le(point.prompt)}</small></span></label>`).join('')}</div><button class="btn btn-ghost btn-sm" data-route-id="${le(route.id)}" onclick="learningSaveFieldworkSelection(this.dataset.routeId)" ${fs.selectionLoaded[route.id]?'':'disabled'}>保存自选点位</button>${(route.points||[]).filter(point=>fs.selections[route.id]?.includes(point.id)).map(point=>learningFieldworkPointSubmissionHtml(route,point,fs)).join('')}</article>`).join('')}</div>`:learningEmpty(fs.loaded?'该章节尚无发布给你的研学路线。':'请选择章节读取路线。')}`;
 const maps=(cache.media||[]).filter(x=>x.kind==='fieldwork_map'&&x.status==='ready'),classes=(state.data.classes||[]).filter(x=>x.course_id===learningCourseId()),editing=fs.routes.find(x=>x.id===fs.editRouteId);
 const create=`<section class="learning-card" oninput="learningFieldworkEditChanged();learningSyncFieldworkMapFromRows()"><h2>创建章节路线</h2><p>先上传并校验地图；点位坐标是相对位置（0–1）。创建后再发布给指定班级。</p><div class="learning-form-grid"><label>路线标题<input id="fwTitle" maxlength="240" value="${le(editing?.title||'')}" placeholder="如：校园红色文化调研"></label><label>地图<select id="fwMap" onchange="learningLoadFieldworkMap(this.value)"><option value="">选择已就绪地图</option>${maps.map(x=>`<option value="${le(x.id)}" ${x.id===editing?.mapMediaId?'selected':''}>${le(x.title)}</option>`).join('')}</select></label><label>发布班级<select id="fwClasses" multiple>${classes.map(x=>`<option value="${le(x.id)}">${le(x.name)}</option>`).join('')}</select></label></div><div class="learning-map-editor"><div class="learning-map-editor-head"><b>地图标点</b><span>选择地图后点击画布添加点位，拖动标记调整位置。</span></div><div id="fwMapCanvas" class="learning-map-canvas" aria-label="研学地图标点画布"></div><div id="fwMapStatus" class="learning-map-status">请选择已就绪地图。</div></div><label class="learning-field">路线说明<textarea id="fwInstructions" rows="2">${le(editing?.instructions||'')}</textarea></label><div id="fwPointRows">${editing?.points?.length?editing.points.map((point,index)=>learningFieldworkPointRow(index)).join(''):learningFieldworkPointRow(0)}</div><div class="learning-actions"><button class="btn btn-ghost btn-sm" onclick="learningAddFieldworkPoint()">添加点位</button><button class="btn btn-primary" onclick="learningCreateFieldwork('${le(fs.chapterId)}')">${editing?'保存新版本并发布':'创建并发布'}</button>${editing?'<button class="btn btn-ghost btn-sm" onclick="learningCancelFieldworkEdit()">取消编辑</button>':''}</div></section>`;
 return`${heading}${fs.routes.length?`<div class="learning-list">${fs.routes.map(route=>`<article class="learning-card"><div class="learning-card-top"><div><h3>${le(route.title)}</h3><p>版本 ${le(route.version)} · ${route.points?.length||0} 个点位 · 发布 ${route.publication?.length||0} 个班级</p></div>${learningBadge(route.status)}</div><div class="learning-actions"><button class="btn btn-ghost btn-sm" data-route-id="${le(route.id)}" onclick="learningEditFieldworkRoute(this.dataset.routeId)">编辑并发布新版本</button><button class="btn btn-ghost btn-sm" data-route-id="${le(route.id)}" onclick="learningLoadFieldworkSubmissions(this.dataset.routeId)">查看学生提交</button></div></article>`).join('')}</div>`:learningEmpty(fs.loaded?'该章节还没有路线。':'请选择章节。')}${create}<div id="fwSubmissions"></div>`;
}
function learningFieldworkCurrentSubmission(route,pointId,fs){return (fs.submissions[route.id]||[]).find(item=>String(item.pointId)===String(pointId)&&String(item.routeVersion)===String(route.version));}
function learningFieldworkAttachmentsHtml(files){return files?.length?`<div class="learning-remedial-resources">${files.map(file=>`<a class="btn btn-ghost btn-sm" href="${le(file.downloadUrl)}" target="_blank" rel="noopener">${ico('download')}${le(file.name)}</a>`).join('')}</div>`:'';}
function learningFieldworkReviewHtml(submission){return submission?.review?`<div class="learning-note"><b>教师反馈 · ${le(learningDate(submission.review.createdAt))}</b><p>${le(submission.review.feedback||'教师未填写文字反馈。')}</p></div>`:'';}
function learningFieldworkMySubmissionsHtml(route,fs){
 if(!fs.submissionLoaded[route.id])return`<div class="learning-note">${fs.submissionErrors[route.id]?`本人提交读取失败：${le(fs.submissionErrors[route.id])}`:'正在读取本人提交与教师反馈…'}</div>`;
 const items=(fs.submissions[route.id]||[]).filter(item=>String(item.routeVersion)===String(route.version));
 if(!items.length)return`<div class="learning-note">本人尚未提交当前版本研学记录。</div>`;
 return`<section class="learning-fieldwork-feedback"><h3>我的提交与反馈</h3><div class="learning-list">${items.map(item=>`<article class="learning-submission"><div class="learning-card-top"><div><b>${le(item.pointName)}</b><p>提交于 ${le(learningDate(item.submittedAt))}</p></div>${learningBadge(item.status)}</div><details><summary>查看已提交内容</summary><p>${le(item.content)}</p></details>${learningFieldworkReviewHtml(item)}${learningFieldworkAttachmentsHtml(item.attachments)}${item.status==='needs_revision'?`<button class="btn btn-primary btn-sm" data-route-id="${le(route.id)}" data-point-id="${le(item.pointId)}" onclick="learningFocusFieldworkResubmit(this.dataset.routeId,this.dataset.pointId)">补充并重新提交</button>`:''}</article>`).join('')}</div></section>`;
}
function learningFieldworkPointSubmissionHtml(route,point,fs){
 if(!fs.selectionLoaded[route.id]||!fs.submissionLoaded[route.id])return'';
 const submission=learningFieldworkCurrentSubmission(route,point.id,fs),resubmit=submission?.status==='needs_revision';
 if(submission&&!resubmit)return`<div class="learning-note">${le(point.name)}：${learningBadge(submission.status)} · 提交于 ${le(learningDate(submission.submittedAt))}</div>`;
 return`<label class="learning-field">${le(point.name)} · ${resubmit?'补充调研记录':'调研记录'}<textarea data-fw-content="${le(point.id)}" rows="3" maxlength="40000" placeholder="填写观察、访谈或调研结论">${le(submission?.content||'')}</textarea></label><label class="learning-field">调研附件（可选，最大 8MB）<input type="file" multiple data-fw-file="${le(point.id)}"></label><button class="btn btn-primary btn-sm" data-point-id="${le(point.id)}" data-resubmit="${resubmit?'true':'false'}" onclick="learningSubmitFieldwork(this.dataset.pointId)">${resubmit?'重新提交该点位记录':'提交该点位记录'}</button>`;
}
function learningFieldworkPointRow(n){return`<div class="learning-point-row" role="group" aria-labelledby="fwPointLabel${n}">
  <b id="fwPointLabel${n}">点位 ${n+1}</b>
  <label>点位名称<input data-fw-name maxlength="180"></label>
  <label>横向坐标（0–1）<input data-fw-x type="number" min="0" max="1" step="0.01" value="0.5"></label>
  <label>纵向坐标（0–1）<input data-fw-y type="number" min="0" max="1" step="0.01" value="0.5"></label>
  <label>位置说明<input data-fw-location></label>
  <label>调研要求（必填）<input data-fw-prompt maxlength="4000"></label>
  <button type="button" class="btn btn-ghost btn-sm" data-fw-remove onclick="learningRemoveFieldworkPoint(this)" aria-label="删除点位 ${n+1}">删除点位</button></div>`;}
let fieldworkMapState={map:null,overlay:null,markers:[],line:null,mediaId:'',request:0};
function learningCleanupFieldworkMap(){fieldworkMapState.request++;fieldworkMapState.map?.remove();fieldworkMapState={map:null,overlay:null,markers:[],line:null,mediaId:'',request:fieldworkMapState.request};}
function learningFieldworkMapReady(){return window.L&&$('#fwMapCanvas');}
function learningInitFieldworkMap(){
  if(!learningFieldworkMapReady())return;
  const map=L.map('fwMapCanvas',{crs:L.CRS.Simple,minZoom:-2,maxZoom:3,zoomControl:true,attributionControl:false}).setView([0.5,0.5],0);
  fieldworkMapState.map=map;
  map.on('click',event=>{
    const x=Math.max(0,Math.min(1,event.latlng.lng)),y=Math.max(0,Math.min(1,1-event.latlng.lat));
    learningAddFieldworkPoint(x,y);
  });
  learningLoadFieldworkMap($('#fwMap')?.value||'');
}
async function learningLoadFieldworkMap(mediaId){
  if(!learningFieldworkMapReady())return;
  const state=fieldworkMapState,request=++state.request;
  state.overlay?.remove();state.markers.forEach(marker=>marker.remove());state.line?.remove();
  state.overlay=null;state.markers=[];state.line=null;state.mediaId=mediaId||'';
  const status=$('#fwMapStatus');
  if(!mediaId){if(status)status.textContent='请选择已就绪地图。';return;}
  if(status)status.textContent='正在加载地图…';
  try{
    const playback=await api(`/api/media/${encodeURIComponent(mediaId)}/playback`);
    if(request!==state.request||!state.map)return;
    state.overlay=L.imageOverlay(playback.url,[[0,0],[1,1]],{opacity:1}).addTo(state.map);
    state.map.fitBounds([[0,0],[1,1]],{padding:[12,12]});
    learningSyncFieldworkMapFromRows();
    if(status)status.textContent='点击地图添加点位；拖动标记可调整位置。';
  }catch(error){if(request===state.request&&status)status.textContent=`地图加载失败：${error.message||'请重试'}`;}
}
function learningFieldworkPointPosition(row){return {x:Math.max(0,Math.min(1,Number(row.querySelector('[data-fw-x]')?.value)||0)),y:Math.max(0,Math.min(1,Number(row.querySelector('[data-fw-y]')?.value)||0))};}
function learningSyncFieldworkMapFromRows(){
  const state=fieldworkMapState;if(!state.map)return;
  state.markers.forEach(marker=>marker.remove());state.markers=[];state.line?.remove();state.line=null;
  const rows=$$('#fwPointRows .learning-point-row'),latlngs=[];
  rows.forEach((row,index)=>{
    const point=learningFieldworkPointPosition(row),latlng=[1-point.y,point.x];latlngs.push(latlng);
    const marker=L.marker(latlng,{draggable:true,title:row.querySelector('[data-fw-name]')?.value||`点位 ${index+1}`}).addTo(state.map);
    marker.bindTooltip(`点位 ${index+1}`,{direction:'top',offset:[0,-12]});
    marker.on('dragend',()=>{const next=marker.getLatLng(),inputX=row.querySelector('[data-fw-x]'),inputY=row.querySelector('[data-fw-y]');inputX.value=(next.lng).toFixed(2);inputY.value=(1-next.lat).toFixed(2);learningUpdateFieldworkRouteLine();});
    state.markers.push(marker);
  });
  learningUpdateFieldworkRouteLine();
}
function learningUpdateFieldworkRouteLine(){const state=fieldworkMapState;if(!state.map)return;state.line?.remove();const points=state.markers.map(marker=>marker.getLatLng());state.line=points.length>1?L.polyline(points,{color:'#a43b34',weight:3,opacity:.85,dashArray:'8 6'}).addTo(state.map):null;}
function learningRemoveFieldworkPoint(button){const root=$('#fwPointRows');if(!root||root.children.length<=1)return toast('至少保留一个点位');button.closest('.learning-point-row')?.remove();learningRelabelFieldworkPoints();learningSyncFieldworkMapFromRows();}
function learningRelabelFieldworkPoints(){$$('#fwPointRows .learning-point-row').forEach((row,index)=>{row.querySelector('b').textContent=`点位 ${index+1}`;row.querySelector('b').id=`fwPointLabel${index}`;row.setAttribute('aria-labelledby',`fwPointLabel${index}`);});}
function learningAddFieldworkPoint(x=0.5,y=0.5){const root=$('#fwPointRows');if(!root||root.children.length>=100)return toast('最多添加 100 个点位');root.insertAdjacentHTML('beforeend',learningFieldworkPointRow(root.children.length));const row=root.lastElementChild;row.querySelector('[data-fw-x]').value=x.toFixed(2);row.querySelector('[data-fw-y]').value=y.toFixed(2);learningSyncFieldworkMapFromRows();}
async function learningLoadFieldwork(chapterId){
 const courseId=learningCourseId(),fs=learningFieldwork();fs.chapterId=chapterId;fs.loading=true;fs.loaded=false;fs.error=null;render();
 if(!chapterId){fs.loading=false;fs.routes=[];return render();}
 try{
  const data=await api(`/api/courses/${encodeURIComponent(courseId)}/chapters/${encodeURIComponent(chapterId)}/fieldwork-routes`);fs.routes=data.items||[];
  if(state.role==='student')await Promise.all(fs.routes.map(async route=>{
   try{const selection=await api(`/api/fieldwork-routes/${encodeURIComponent(route.id)}/selections`);if(selection.routeId!==route.id||String(selection.routeVersion)!==String(route.version)||!Array.isArray(selection.pointIds))throw Error('个人选点响应与路线版本不匹配');fs.selections[route.id]=selection.pointIds;fs.selectionLoaded[route.id]=true;delete fs.selectionErrors[route.id];}catch(error){fs.selectionLoaded[route.id]=false;fs.selectionErrors[route.id]=error.message||'读取失败';}
   try{const mine=await api(`/api/fieldwork-routes/${encodeURIComponent(route.id)}/my-submissions`);if(!Array.isArray(mine.items))throw Error('本人提交响应无效');fs.submissions[route.id]=mine.items;fs.submissionLoaded[route.id]=true;delete fs.submissionErrors[route.id];}catch(error){fs.submissionLoaded[route.id]=false;fs.submissionErrors[route.id]=error.message||'读取失败';}
  }));
  fs.loaded=true;
 }catch(error){fs.error=error;}
 fs.loading=false;if(learningCourseId()===courseId)render();
}
async function learningCreateFieldwork(chapterId){
 const points=$$('.learning-point-row').map(row=>({name:row.querySelector('[data-fw-name]').value.trim(),markerX:Number(row.querySelector('[data-fw-x]').value),markerY:Number(row.querySelector('[data-fw-y]').value),locationNote:row.querySelector('[data-fw-location]').value.trim(),prompt:row.querySelector('[data-fw-prompt]').value.trim()})),classIds=[...($('#fwClasses')?.selectedOptions||[])].map(x=>x.value),mapMediaId=$('#fwMap')?.value;
 if(!mapMediaId)return toast('请选择已就绪地图');if(!classIds.length)return toast('请选择发布班级');
 const fs=learningFieldwork(),payload={title:$('#fwTitle')?.value.trim(),mapMediaId,instructions:$('#fwInstructions')?.value.trim()||'',points};
 try{
  if(fs.editRouteId&&fs.editDraftVersion==null){
   const route=await api(`/api/fieldwork-routes/${encodeURIComponent(fs.editRouteId)}`,{method:'PATCH',body:JSON.stringify(payload)});
   if(!route?.id)throw Error('草稿保存响应无效');
   fs.editDraftVersion=Number(route.draftVersion);
   if(!Number.isSafeInteger(fs.editDraftVersion)||fs.editDraftVersion<1)throw Error('草稿版本响应无效');
  }else if(!fs.editRouteId){
   const route=await api(`/api/courses/${encodeURIComponent(learningCourseId())}/chapters/${encodeURIComponent(chapterId)}/fieldwork-routes`,{method:'POST',body:JSON.stringify(payload)});
   if(!route?.id)throw Error('路线创建响应无效');
   fs.editRouteId=route.id;fs.editDraftVersion=Number(route.draftVersion??route.version);
   if(!Number.isSafeInteger(fs.editDraftVersion)||fs.editDraftVersion<1)throw Error('路线版本响应无效');
  }
  await api(`/api/fieldwork-routes/${encodeURIComponent(fs.editRouteId)}/publish`,{method:'POST',body:JSON.stringify({classIds})});
  fs.editRouteId='';fs.editDraftVersion=null;toast('章节研学路线已保存并发布');await learningLoadFieldwork(chapterId);
 }catch(e){
  const draftSaved=Boolean(fs.editRouteId&&fs.editDraftVersion!=null);
  toast(draftSaved?`路线已保存为草稿，已发布版本（如有）保持不变；发布失败：${e.message||'请检查地图和班级'}`:`保存路线失败：${e.message||'请检查地图和点位'}`);
 }
}
function learningFieldworkEditChanged(){const fs=learningFieldwork();if(fs.editRouteId)fs.editDraftVersion=null;}
function learningEditFieldworkRoute(routeId){const fs=learningFieldwork(),route=fs.routes.find(x=>x.id===routeId);if(!route)return;fs.editRouteId=routeId;fs.editDraftVersion=null;render();$('#fwTitle').value=route.title||'';$('#fwInstructions').value=route.instructions||'';$('#fwMap').value=route.mapMediaId||'';const selected=new Set((route.publication||[]).map(x=>x.classId));for(const option of $('#fwClasses').options)option.selected=selected.has(option.value);const root=$('#fwPointRows');root.innerHTML=(route.points||[]).map((_,index)=>learningFieldworkPointRow(index)).join('');(route.points||[]).forEach((point,index)=>{const row=root.children[index];row.querySelector('[data-fw-name]').value=point.name||'';row.querySelector('[data-fw-x]').value=point.markerX;row.querySelector('[data-fw-y]').value=point.markerY;row.querySelector('[data-fw-location]').value=point.locationNote||'';row.querySelector('[data-fw-prompt]').value=point.prompt||'';});$('#fwTitle')?.scrollIntoView({behavior:'smooth',block:'center'});learningLoadFieldworkMap($('#fwMap')?.value||'');}
function learningCancelFieldworkEdit(){learningFieldwork().editRouteId='';learningFieldwork().editDraftVersion=null;render();}
async function learningSaveFieldworkSelection(routeId){const fs=learningFieldwork();if(!fs.selectionLoaded[routeId])return toast('尚未读取当前路线的个人选择，请重试加载');const points=$$(`[data-fw-route="${CSS.escape(routeId)}"]:checked`).map(x=>x.dataset.fwPoint);try{const d=await api(`/api/fieldwork-routes/${encodeURIComponent(routeId)}/selections`,{method:'PUT',body:JSON.stringify({pointIds:points})});if(d.routeId!==routeId||!Array.isArray(d.pointIds))throw Error('保存响应无效');fs.selections[routeId]=d.pointIds;fs.selectionLoaded[routeId]=true;toast('自选点位已保存');render();}catch(e){toast(`保存点位失败：${e.message||'请重试'}`);}}
async function learningFocusFieldworkResubmit(routeId,pointId){
 const fs=learningFieldwork();if(!fs.selectionLoaded[routeId])return toast('尚未读取当前路线的个人选择，请先刷新');
 const checkbox=$(`[data-fw-route="${CSS.escape(routeId)}"][data-fw-point="${CSS.escape(pointId)}"]`);if(!checkbox)return toast('该点位不在当前发布版本中');
 checkbox.checked=true;await learningSaveFieldworkSelection(routeId);
 requestAnimationFrame(()=>{const field=$(`[data-fw-content="${CSS.escape(pointId)}"]`);field?.scrollIntoView({behavior:'smooth',block:'center'});field?.focus({preventScroll:true});});
}
async function learningSubmitFieldwork(pointId){
  const content=$(`[data-fw-content="${CSS.escape(pointId)}"]`)?.value.trim();
  const files=[...($(`[data-fw-file="${CSS.escape(pointId)}"]`)?.files||[])];
  if(!content)return toast('请填写调研记录');
  if(files.length>10)return toast('最多上传 10 个附件');
  const button=$(`[data-point-id="${CSS.escape(pointId)}"]`);
  if(button){button.disabled=true;button.textContent='提交中…';}
  try{
    const attachmentIds=[];
    for(const file of files)attachmentIds.push((await Files.upload(file)).id);
    await api(`/api/fieldwork-points/${encodeURIComponent(pointId)}/submissions`,{method:'POST',headers:{'Idempotency-Key':learningIdempotency(`fieldwork:${pointId}`)},body:JSON.stringify({content,attachmentIds})});
    learningClearIdempotency(`fieldwork:${pointId}`);toast('调研记录已提交');await learningLoadFieldwork(learningFieldwork().chapterId);
  }catch(e){toast(`提交失败：${e.message||'请重试'}`);if(button){button.disabled=false;button.textContent=button.dataset.resubmit==='true'?'重新提交该点位记录':'提交该点位记录';}}
}
async function learningLoadFieldworkSubmissions(routeId){const root=$('#fwSubmissions'),fs=learningFieldwork();if(!root)return;fs.reviewRouteId=routeId;root.innerHTML='<section class="learning-card">正在读取学生提交…</section>';try{const d=await api(`/api/fieldwork-routes/${encodeURIComponent(routeId)}/submissions`);root.innerHTML=d.items?.length?`<section class="learning-card"><h2>学生研学提交</h2><div class="learning-list">${d.items.map(x=>`<article class="learning-submission"><div class="learning-card-top"><div><b>${le(x.studentName)}</b><p>${le(x.pointName)} · ${le(learningDate(x.submittedAt))}</p></div>${learningBadge(x.status)}</div><p>${le(x.content)}</p>${x.attachments?.length?`<div class="learning-remedial-resources">${x.attachments.map(file=>`<a class="btn btn-ghost btn-sm" href="${le(file.downloadUrl)}" target="_blank">${ico('download')}${le(file.name)}</a>`).join('')}</div>`:''}${x.review?`<div class="learning-note">${le(x.review.feedback||'')}</div>`:''}${x.status!=='reviewed'?`<button class="btn btn-primary btn-sm" data-submission-id="${le(x.id)}" onclick="learningReviewFieldwork(this.dataset.submissionId,'reviewed')">确认完成</button> <button class="btn btn-ghost btn-sm" data-submission-id="${le(x.id)}" onclick="learningReviewFieldwork(this.dataset.submissionId,'needs_revision')">退回修改</button>`:''}</article>`).join('')}</div><div class="learning-note">附件仅向提交学生和有权教师开放，下载会记录审计。</div></section>`:learningEmpty('暂无学生提交。');}catch(e){root.innerHTML=`<div class="learning-state is-error">${le(e.message||'读取失败')}</div>`;}}
function learningToggleFieldworkPoint(routeId,pointId){const checkbox=$(`[data-fw-route="${CSS.escape(routeId)}"][data-fw-point="${CSS.escape(pointId)}"]`);if(checkbox)checkbox.checked=!checkbox.checked;}
async function learningPreviewFieldworkMap(routeId){const route=learningFieldwork().routes.find(x=>x.id===routeId);if(!route)return;try{const playback=await api(`/api/fieldwork-routes/${encodeURIComponent(route.id)}/map-playback`);openModal('研学路线图 · '+route.title,`<div class="learning-map-stage"><img src="${le(playback.url)}" alt="${le(route.title)}"><div class="learning-map-markers">${(route.points||[]).map((point,index)=>`<button type="button" style="left:${Number(point.markerX)*100}%;top:${Number(point.markerY)*100}%" title="${le(point.name)}" aria-label="点位 ${index+1}：${le(point.name)}" data-route-id="${le(route.id)}" data-point-id="${le(point.id)}" onclick="learningToggleFieldworkPoint(this.dataset.routeId,this.dataset.pointId)">${index+1}</button>`).join('')}</div></div><ol class="learning-map-legend">${(route.points||[]).map((point,index)=>`<li><b>${index+1}. ${le(point.name)}</b> · ${le(point.locationNote||point.prompt)}</li>`).join('')}</ol>`,`<button class="btn btn-ghost" onclick="closeModal()">关闭</button>`,{size:'xl'});}catch(error){toast(`线路图暂不可访问：${error.message||'路线发布授权暂不可用'}`);}}
async function learningReviewFieldwork(id,status){
  if(!['reviewed','needs_revision'].includes(status))return;
  const feedbackRequired=status==='needs_revision';
  const title=status==='reviewed'?'复核研学提交':'退回研学修改';
  const label=status==='reviewed'?'复核意见（可选）':'修改要求';
  const placeholder=status==='reviewed'?'可填写后续建议':'说明需要补充或修改的内容';
  const submitLabel=status==='reviewed'?'确认完成':'退回修改';
  openModal(title,
    '<label class="learning-field" for="fieldworkReviewFeedback">'+label+'<textarea id="fieldworkReviewFeedback" rows="4" maxlength="4000" '+(feedbackRequired?'required':'')+' placeholder="'+placeholder+'"></textarea></label>',
    '<button type="button" class="btn btn-ghost" onclick="closeModal()">取消</button><button type="button" class="btn btn-primary" id="fieldworkReviewSubmit" onclick="learningSubmitFieldworkReview(&quot;'+le(id)+'&quot;,&quot;'+status+'&quot;)">'+submitLabel+'</button>',
    {size:'sm'});
}
async function learningSubmitFieldworkReview(id,status){
  if(!['reviewed','needs_revision'].includes(status))return;
  const feedback=$('#fieldworkReviewFeedback')?.value.trim()||'';
  if(status==='needs_revision'&&!feedback)return toast('请填写修改要求');
  const button=$('#fieldworkReviewSubmit');if(button){button.disabled=true;button.textContent='提交中…';}
  try{
    await api('/api/fieldwork-submissions/'+encodeURIComponent(id)+'/review',{method:'PATCH',body:JSON.stringify({status,feedback})});
    closeModal();toast(status==='reviewed'?'研学提交已复核':'已退回修改');
    if(learningFieldwork().reviewRouteId)await learningLoadFieldworkSubmissions(learningFieldwork().reviewRouteId);
  }catch(error){toast('复核失败：'+(error.message||'请重试'));if(button){button.disabled=false;button.textContent=status==='reviewed'?'确认完成':'退回修改';}}
}

/* Notification clicks invalidate the loaded fieldwork view before navigation. */
if(typeof NotificationStream!=='undefined'&&!NotificationStream.fieldworkClickWrapped){
 const openFieldworkNotification=NotificationStream.openNotification;
 NotificationStream.openNotification=async function(id){
  const item=(state.data.notifications||[]).find(row=>String(row.id)===String(id));
  if(!String(item?.event_type||'').startsWith('fieldwork.'))return openFieldworkNotification(id);
  const courseId=String(item.course_id||'');if(courseId&&(state.data.courses||[]).some(course=>String(course.id)===courseId))learningStore.courseId=courseId;
  learningStore.tabs[state.role]='fieldwork';
  const fs=learningFieldwork(),href=String(item.href||''),targetPage=href.startsWith('#/')?href.slice(2).split('?')[0]:'';
  fs.loaded=false;fs.loading=false;fs.error=null;fs.selectionLoaded={};fs.selectionErrors={};fs.submissionLoaded={};fs.submissionErrors={};
  const result=await openFieldworkNotification(id);
  if(targetPage===state.page){render();if(state.role==='teacher'&&fs.reviewRouteId)setTimeout(()=>learningLoadFieldworkSubmissions(fs.reviewRouteId),0);}
  return result;
 };
 NotificationStream.fieldworkClickWrapped=true;
}

/* Exam score preview/import, publication, corrections and learning summary. */
function learningExams(){return(state.data.exams||[]).filter(x=>x.course_id===learningCourseId());}
function learningRenderScores(role){const exams=learningExams();if(!exams.length)return learningEmpty('当前课程没有考试记录。');const exam=exams.find(x=>x.id===learningStore.scoreExamId)||exams[0];learningStore.scoreExamId=exam.id;const className=id=>{const cls=(state.data.classes||[]).find(item=>item.id===id);return cls?cls.name:'';};const examLabel=x=>[x.label||x.name||'考试',x.class_id?className(x.class_id):'',x.exam_at?formatDateTime(x.exam_at):''].filter(Boolean).join(' · ');const choices=exams.map(x=>`<option value="${le(x.id)}" ${x.id===exam.id?'selected':''}>${le(examLabel(x))}</option>`).join(''),bar=`<div class="learning-session-bar"><label>考试<select id="learningExam" onchange="learningSelectExam(this.value)">${choices}</select></label><button class="btn btn-sm btn-ghost" onclick="learningLoadScores()">刷新</button></div>`;if(role==='student'){const r=learningStore.results[exam.id];if(!r||r.loading){return`${bar}${learningEmpty('正在读取本人已发布成绩…')}`;}if(r.error)return`${bar}<div class="learning-state is-error">${le(r.error.message)} <button class="btn btn-ghost btn-sm" onclick="learningLoadScores()">重试</button></div>`;const result=r.data?.result;if(!result)return`${bar}${learningEmpty('成绩尚未发布或暂不可查看。')}`;const label={scored:`${result.score} / ${result.maxScore}`,absent:'缺考',exempt:'免考',not_entered:'未录入'};return`${bar}<section class="learning-card"><div class="learning-card-top"><div><h2>我的考试成绩</h2><p>发布于 ${le(learningDate(r.data.publishedAt))}</p></div>${learningBadge(result.status)}</div><div class="learning-score-value">${le(label[result.status]||'未知状态')}</div></section>`;}return`${bar}${learningTeacherScores(exam)}`;}
function learningTeacherScores(exam){const rec=learningStore.results[exam.id],summary=learningStore.summaries[exam.id],batch=learningStore.batches[exam.id];return`<section class="learning-card"><h2>成绩导入</h2><p>上传 CSV/XLSX，先检查预览与错误行，再确认写入正式成绩。</p><div class="learning-actions"><input id="scoreFile" type="file" accept=".csv,.xlsx"><button class="btn btn-primary" onclick="learningPreviewScores('${le(exam.id)}')">上传并预览</button></div>${batch?learningRenderScoreBatch(batch):''}</section><section class="learning-card"><div class="learning-section-head"><div><h2>考试成绩</h2><p>${rec?.data?.publishedAt?`已发布 · ${le(learningDate(rec.data.publishedAt))}`:'尚未发布'}</p></div><div class="learning-actions"><button class="btn btn-ghost btn-sm" onclick="learningLoadScores()">读取成绩</button><button class="btn btn-primary btn-sm" onclick="learningPublishScores('${le(exam.id)}')">发布成绩</button></div></div>${rec?.loading?learningEmpty('正在读取…'):rec?.error?`<div class="learning-state is-error">${le(rec.error.message)}</div>`:rec?.data?.items?.length?`<div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>学号</th><th>学生</th><th>状态</th><th>成绩</th><th></th></tr></thead><tbody>${rec.data.items.map(x=>`<tr><td>${le(x.studentNo)}</td><td>${le(x.studentName)}</td><td>${learningBadge(x.status)}</td><td>${x.score==null?'—':le(x.score)}</td><td><button class="btn btn-sm btn-ghost" data-exam-id="${le(exam.id)}" data-student-id="${le(x.studentId)}" data-status="${le(x.status)}" data-score="${le(x.score??'')}" onclick="learningCorrectScore(this)">更正</button></td></tr>`).join('')}</tbody></table></div>`:learningEmpty('点击“读取成绩”查看已录入结果。')}</section><section class="learning-card"><div class="learning-section-head"><div><h2>课后学情总结</h2></div><button class="btn btn-ghost btn-sm" onclick="learningLoadSummary('${le(exam.id)}')">生成汇总</button></div>${summary?learningSummaryHtml(summary):learningEmpty('尚未读取汇总。')}</section>`;}
function learningRenderScoreBatch(b){return`<div class="learning-batch"><div class="learning-summary-grid"><div><b>${b.matchedCount}</b><span>匹配</span></div><div><b>${b.unmatchedCount}</b><span>未匹配</span></div><div><b>${b.duplicateCount}</b><span>重复</span></div><div><b>${b.invalidCount}</b><span>无效</span></div></div><div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>行</th><th>学号</th><th>姓名</th><th>状态</th><th>成绩</th><th>错误</th></tr></thead><tbody>${(b.preview||[]).slice(0,100).map(x=>`<tr><td>${x.rowNumber}</td><td>${le(x.studentNo)}</td><td>${le(x.name)}</td><td>${learningBadge(x.scoreStatus)}</td><td>${x.score==null?'—':le(x.score)}</td><td>${x.errors?.length?le(x.errors.join(', ')):'通过'}</td></tr>`).join('')}</tbody></table></div><p>批次：${le(b.status)}</p>${b.status==='validated'?`<button class="btn btn-primary btn-sm" onclick="learningConfirmScoreBatch('${le(b.batchId)}')" ${(b.unmatchedCount||b.duplicateCount||b.invalidCount)?'disabled title="请修正错误后重新上传"':''}>确认导入</button>`:''}</div>`;}
function learningSummaryHtml(s){const ratio=(a,b)=>b?`${Math.round(a/b*100)}% (${a}/${b})`:'—';return`<p>统计截止 ${le(learningDate(s.scope?.asOf))} · 生成 ${le(learningDate(s.generatedAt))}</p><div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>学生</th><th>课前</th><th>作业</th><th>到课</th><th>视频</th></tr></thead><tbody>${(s.students||[]).map(x=>`<tr><td>${le(x.studentNo)} · ${le(x.studentName)}</td><td>${ratio(x.preclass.completed,x.preclass.denominator)}</td><td>${ratio(x.assignments.submitted,x.assignments.denominator)}</td><td>${ratio(x.attendance.presentOrLate,x.attendance.denominator)}</td><td>${ratio(x.video.completed,x.video.denominator)}</td></tr>`).join('')}</tbody></table></div><details><summary>统计口径</summary><pre>${le(JSON.stringify(s.metricDefinitions||{},null,2))}</pre></details>`;}
async function learningSelectExam(id){learningStore.scoreExamId=id;await learningLoadScores();}
async function learningLoadScores(){const id=learningStore.scoreExamId;if(!id)return;if(learningStore.results[id]?.loading)return;learningStore.results[id]={loading:true};render();try{const path=state.role==='student'?`/api/me/exams/${encodeURIComponent(id)}/result`:`/api/exams/${encodeURIComponent(id)}/results`;learningStore.results[id]={data:await api(path)};}catch(error){learningStore.results[id]=state.role==='student'&&error.status===404&&error.code==='RESULT_NOT_AVAILABLE'?{data:null}:{error};}render();}
async function learningPreviewScores(examId){const file=$('#scoreFile')?.files?.[0];if(!file)return toast('请选择成绩 CSV 或 XLSX 文件');try{const upload=await Files.upload(file);const batch=await api(`/api/exams/${encodeURIComponent(examId)}/score-imports`,{method:'POST',body:JSON.stringify({fileId:upload.id})});learningStore.batches[examId]=batch;toast('成绩预览已生成，请检查错误行');render();}catch(e){toast(`预览失败：${e.message||'请重试'}`);}}
async function learningConfirmScoreBatch(batchId){if(!await appConfirm({title:'确认导入成绩',message:'确认将已校验的预览批次写入正式成绩吗？',confirmText:'确认导入'}))return;try{await api(`/api/score-imports/${encodeURIComponent(batchId)}/confirm`,{method:'POST',body:JSON.stringify({})});learningStore.batches[learningStore.scoreExamId]=null;toast('成绩导入已确认');await learningLoadScores();}catch(e){toast(`确认失败：${e.message||'请检查预览错误'}`);}}
async function learningPublishScores(id){
  if(!await appConfirm({title:'发布正式成绩',message:'发布后，学生即可查看本人考试成绩。请确认导入数据和缺考状态均已核对。',confirmText:'发布成绩'}))return;
  try{await api('/api/exams/'+encodeURIComponent(id)+'/results',{method:'POST',body:JSON.stringify({})});toast('成绩已发布');await learningLoadScores();}
  catch(error){toast('发布失败：'+(error.message||'请检查未解决的导入错误'));}
}
async function learningLoadSummary(id){try{learningStore.summaries[id]=await api(`/api/courses/${encodeURIComponent(learningCourseId())}/exams/${encodeURIComponent(id)}/learning-summary`);render();}catch(e){toast(`汇总失败：${e.message||'请重试'}`);}}
function learningCorrectScore(button){
  const data=button.dataset;
  const allowed=['scored','absent','exempt','not_entered'];
  const status=allowed.includes(data.status)?data.status:'scored';
  const options=[['scored','已录入'],['absent','缺考'],['exempt','免考'],['not_entered','未录入']]
    .map(([value,label])=>'<option value="'+value+'" '+(status===value?'selected':'')+'>'+label+'</option>').join('');
  learningStore.scoreCorrection={examId:data.examId,studentId:data.studentId};
  openModal('更正考试成绩',
    '<div class="learning-form-grid"><label><span>成绩状态</span><select id="learningCorrectionStatus" onchange="learningScoreCorrectionStatusChanged()">'+options+'</select></label><div id="learningCorrectionScoreField"><label><span>成绩（0–100）</span><input id="learningCorrectionScore" type="number" min="0" max="100" step="0.01" value="'+le(data.score||'')+'" inputmode="decimal"></label></div></div><label class="learning-field"><span>更正原因（必填）</span><textarea id="learningCorrectionReason" rows="3" maxlength="2000" required placeholder="记录更正依据，便于后续核查"></textarea></label>',
    '<button type="button" class="btn btn-ghost" onclick="closeModal()">取消</button><button type="button" id="learningCorrectionSubmit" class="btn btn-primary" onclick="learningSubmitScoreCorrection()">保存更正</button>',{size:'sm'});
  learningScoreCorrectionStatusChanged();
}
function learningScoreCorrectionStatusChanged(){
  const field=$('#learningCorrectionScoreField'),status=$('#learningCorrectionStatus')?.value;
  if(field)field.hidden=status!=='scored';
}
async function learningSubmitScoreCorrection(){
  const correction=learningStore.scoreCorrection,status=$('#learningCorrectionStatus')?.value;
  const reason=$('#learningCorrectionReason')?.value.trim()||'';
  const scoreValue=$('#learningCorrectionScore')?.value;
  if(!correction||!['scored','absent','exempt','not_entered'].includes(status))return toast('请选择有效成绩状态');
  if(!reason)return toast('请填写更正原因');
  const score=Number(scoreValue);
  if(status==='scored'&&(scoreValue===''||!Number.isFinite(score)||score<0||score>100))return toast('成绩须为 0 到 100 之间的数字');
  const button=$('#learningCorrectionSubmit');if(button){button.disabled=true;button.textContent='保存中…';}
  const body={status,reason,...(status==='scored'?{score}:{})};
  try{
    await api('/api/exams/'+encodeURIComponent(correction.examId)+'/scores/'+encodeURIComponent(correction.studentId),{method:'PATCH',body:JSON.stringify(body)});
    learningStore.scoreCorrection=null;closeModal();toast('成绩已更正并记录');await learningLoadScores();
  }catch(error){toast('更正失败：'+(error.message||'请检查状态和成绩'));if(button){button.disabled=false;button.textContent='保存更正';}}
}

/* Shared pages use role-specific controls and data scopes. */
PAGES_T['t-learning']=()=>learningPage('teacher');PAGES_S['s-learning']=()=>learningPage('student');
PAGES_T['t-preview']=()=>learningPreclassPage('teacher');PAGES_S['s-preview']=()=>learningPreclassPage('student');
function learningAfterPreclass(){const id=learningCourseId(),sessions=learningSessions(id),old=learningStore.preclass[id],session=sessions.find(x=>x.id===old?.sessionId)||sessions.find(x=>new Date(x.starts_at)>new Date())||sessions[0];if(session&&!old?.task&&!old?.loading)void learningLoadPreclass(session.id);}
AFTER['t-preview']=learningAfterPreclass;
AFTER['s-preview']=()=>{if(typeof updatePrepSelectionUI==='function')updatePrepSelectionUI();learningAfterPreclass();};
function learningAfterWorkspace(role){const id=learningCourseId();if(!id)return;void learningLoadCourse(id);if(learningStore.tabs[role]==='fieldwork'){const cache=learningStore.cache.get(id),fs=learningFieldwork();if(cache?.chapters?.length&&!fs.loading&&!fs.loaded){fs.chapterId=fs.chapterId||cache.chapters[0].id;void learningLoadFieldwork(fs.chapterId);}}}
AFTER['t-learning']=()=>learningAfterWorkspace('teacher');
AFTER['s-learning']=()=>{learningAfterWorkspace('student');if(learningStore.tabs.student==='scores'){const exam=learningStore.scoreExamId||learningExams()[0]?.id;if(exam&&!learningStore.results[exam]){learningStore.scoreExamId=exam;void learningLoadScores();}}};
