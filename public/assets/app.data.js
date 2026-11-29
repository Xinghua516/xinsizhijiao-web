/* ================= 新思智教 · 业务交互：课程/问题/素材/题库/试卷/时政 ================= */

/* 课程域创建统一经过当前课程上下文；兼容每日要闻等后加载脚本的旧调用。 */
const COURSE_SCOPED_TABLES=new Set(['classes','teaching_groups','course_sessions','exams','questions','materials','reminders','question_bank','papers','attendance','assignments','learning_events']);
const addDataRow=DB.add.bind(DB);
DB.add=async function(table,row){
  if(!COURSE_SCOPED_TABLES.has(table))return addDataRow(table,row);
  const payload={...(row||{})};
  if(table==='materials'||table==='learning_events'||!payload.course_id)payload.course_id=currentCourse()?.id||'';
  if(!payload.course_id){const error=new Error('请先选择当前课程后再提交');error.code='COURSE_ID_REQUIRED';toast(error.message);throw error;}
  return addDataRow(table,payload);
};

/* 轻量详情统一就地展开；共享开关负责 aria-expanded 与 hidden 语义。 */
function inlineDisclosureId(prefix,value){
  return 'inline-'+prefix+'-'+String(value??'item').replace(/[^a-zA-Z0-9_-]/g,'-');
}
function closeInlineDisclosure(id){
  const panel=document.getElementById(id);if(!panel||panel.hidden)return;
  const trigger=document.querySelector('[aria-controls="'+CSS.escape(id)+'"]');
  if(trigger)toggleInlineDisclosure(id,trigger);else panel.hidden=true;
}
function mountInlineDisclosure(id,trigger,body,options={}){
  if(!trigger&&typeof window!=='undefined')trigger=window.event?.target;
  if(!trigger||trigger===document.body||!trigger.isConnected)trigger=null;
  let panel=document.getElementById(id);
  if(!panel){
    const local=trigger?.closest('.list-row,.notification-row,.news-item,.inline-disclosure');
    const container=trigger?.closest('.stat-grid,.course-hero,.phase-flow');
    const panelAnchor=trigger?.closest('.panel');
    const grid=panelAnchor?.parentElement?.closest('.grid-3,.grid-2,.grid-7-5,.grid-5-7,.dashboard-grid');
    const anchor=local||container||grid||panelAnchor||trigger||$('#main');
    panel=document.createElement('div');panel.id=id;panel.className='inline-disclosure';panel.hidden=true;
    panel.innerHTML='<div class="inline-disclosure-body"></div>';
    if(anchor?.parentNode)anchor.insertAdjacentElement('afterend',panel);else $('#main')?.appendChild(panel);
  }
  const content=panel.querySelector('.inline-disclosure-body')||panel;content.innerHTML=body;
  if(trigger){
    const controlsPanel=trigger.getAttribute('aria-controls')===id,wasExpanded=trigger.getAttribute('aria-expanded')==='true';
    $$('[aria-controls="'+CSS.escape(id)+'"]').forEach(el=>{if(el!==trigger){el.removeAttribute('aria-controls');el.setAttribute('aria-expanded','false');}});
    trigger.setAttribute('aria-controls',id);trigger.setAttribute('aria-expanded',panel.hidden?'false':'true');
    if(options.toggle){
      if(controlsPanel&&wasExpanded)toggleInlineDisclosure(id,trigger);
      else if(panel.hidden)toggleInlineDisclosure(id,trigger);
    }
  }else if(options.open!==false&&panel.hidden)panel.hidden=false;
  return panel;
}

/* ---------------- 课程 ---------------- */
function openAddCourse(){
  state.editingCourseId=null;
  openModal('新增课程',`<div class="auth-field"><label>课程名称</label><input id="cName" placeholder="如：习近平新时代中国特色社会主义思想概论"></div>
    <div class="auth-field"><label>课程代码</label><input id="cCode" placeholder="如：MXS0001"></div>
    <div class="auth-field"><label>学期</label><input id="cTerm" placeholder="如：2026-2027学年第一学期"></div>
    <div class="auth-field"><label>上课时间</label><input id="cSchedule" placeholder="如：周一3-4节"></div>
    <div class="auth-field"><label>教学进度（%）</label><input id="cProgress" type="number" min="0" max="100" value="0"></div>
    <div class="auth-field"><label>开课日期</label><input id="cStartDate" type="date" value="2026-09-07"></div>
    <div class="auth-field"><label>教学周数</label><input id="cTotalWeeks" type="number" min="1" max="30" value="16"></div>
    <div class="auth-field"><label>复习周（可选）</label><input id="cReviewWeek" type="number" min="0" max="30" value="0"></div>
    <div class="auth-field"><label>考试周（可选）</label><input id="cExamWeek" type="number" min="0" max="30" value="0"></div>
    <div class="auth-field"><label>课程说明</label><textarea id="cDescription" rows="2" placeholder="课程目标与说明"></textarea></div>
    <div class="auth-error" id="cErr"></div>`,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveCourse()">${ico('check')}保存</button>`,{size:'lg'});
}
async function saveCourse(){
  const name=$('#cName').value.trim(),code=$('#cCode').value.trim(),term=$('#cTerm').value.trim(),schedule=$('#cSchedule').value.trim(),progress=Number($('#cProgress').value)||0;
  const err=$('#cErr');
  if(!name){err.textContent='请填写课程名称';return;}
  err.textContent='正在保存…';
  try{
    const payload={name,code,term,schedule,progress,start_date:$('#cStartDate')?.value||'',total_weeks:Number($('#cTotalWeeks')?.value)||16,review_week:Number($('#cReviewWeek')?.value)||0,exam_week:Number($('#cExamWeek')?.value)||0,description:$('#cDescription')?.value.trim()||''};
    const row=state.editingCourseId?await DB.update('courses',state.editingCourseId,payload):await DB.add('courses',payload);
    if(state.editingCourseId){const index=(state.data.courses||[]).findIndex(c=>c.id===state.editingCourseId);if(index>=0)state.data.courses[index]=row;}
    else (state.data.courses||(state.data.courses=[])).unshift(row);
    state.editingCourseId=null;
    state.data=await DB.loadAll();
    if(!currentCourse())state.courseId=availableCourses()[0]?.id||'';
    state.user.classes=(state.data.courses||[]).map(c=>c.name);
    closeModal();render();toast('课程已保存，仅您可见');
  }catch(e){err.textContent='保存失败：'+(e.message||'请重试');}
}
async function removeCourseRow(id){
  if(!await appConfirm({title:'删除课程',message:'此操作不可恢复。课程及关联数据将按系统规则处理。确定删除吗？',confirmText:'删除课程',danger:true}))return;
  try{
    await DB.remove('courses',id);
    state.data.courses=(state.data.courses||[]).filter(c=>c.id!==id);
    if(!currentCourse())state.courseId=availableCourses()[0]?.id||'';
    render();toast('课程已删除');
  }catch(e){toast('删除失败：'+(e.message||'请重试'));}
}

function openCourseEditor(id){
  const course=(state.data.courses||[]).find(c=>c.id===id);if(!course)return;
  state.editingCourseId=id;
  openModal('编辑课程 · '+esc(course.name),`<div class="auth-field"><label>课程名称</label><input id="cName" value="${esc(course.name)}"></div><div class="auth-field"><label>课程代码</label><input id="cCode" value="${esc(course.code||'')}"></div><div class="auth-field"><label>学期</label><input id="cTerm" value="${esc(course.term||'')}"></div><div class="auth-field"><label>上课时间</label><input id="cSchedule" value="${esc(course.schedule||'')}"></div><div class="auth-field"><label>教学进度（%）</label><input id="cProgress" type="number" min="0" max="100" value="${Number(course.progress||0)}"></div><div class="auth-field"><label>开课日期</label><input id="cStartDate" type="date" value="${esc(course.start_date||'')}"></div><div class="auth-field"><label>教学周数</label><input id="cTotalWeeks" type="number" min="1" max="30" value="${Number(course.total_weeks||16)}"></div><div class="auth-field"><label>复习周</label><input id="cReviewWeek" type="number" min="0" max="30" value="${Number(course.review_week||0)}"></div><div class="auth-field"><label>考试周</label><input id="cExamWeek" type="number" min="0" max="30" value="${Number(course.exam_week||0)}"></div><div class="auth-field"><label>课程说明</label><textarea id="cDescription" rows="2">${esc(course.description||'')}</textarea></div>`,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveCourse()">保存</button>`);
}
function openCourseManager(id,trigger){
  const course=(state.data.courses||[]).find(c=>c.id===id);if(!course)return;
  const classes=(state.data.classes||[]).filter(c=>c.course_id===id);
  const sessions=(state.data.courseSessions||[]).filter(s=>s.course_id===id);
  const exams=(state.data.exams||[]).filter(e=>e.course_id===id);
  const groups=(state.data.teachingGroups||[]).filter(g=>g.course_id===id);
  const groupClasses=state.data.teachingGroupClasses||[],panelId=inlineDisclosureId('course-manager',id);
  const body=`<div class="small bold mb8">${esc(course.name)} · 课程管理</div><div class="drawer-actions"><button class="btn btn-ghost btn-sm" onclick="openCourseEditor('${id}')">编辑课程</button><button class="btn btn-ghost btn-sm" onclick="openCourseMembers('${id}',this)">成员管理</button><button class="btn btn-primary btn-sm" onclick="openClassForm('${id}')">新增班级</button></div><div class="drawer-section"><h3>教学组</h3>${groups.map(g=>{const linked=groupClasses.filter(link=>link.group_id===g.id).map(link=>classes.find(c=>c.id===link.class_id)?.name).filter(Boolean);return `<div class="notification-row"><div><b>${esc(g.name)}</b><p>${linked.length?linked.map(esc).join('、'):'未关联班级'}</p></div><button class="btn btn-sm btn-ghost" onclick="openTeachingGroupClasses('${g.id}',this)">管理班级</button></div>`;}).join('')||'<p class="small muted">暂无教学组</p>'}<button class="btn btn-ghost btn-sm mt8" onclick="openTeachingGroupForm('${id}')">新增教学组</button></div><div class="drawer-section"><h3>教学班</h3>${classes.length?classes.map(c=>`<div class="notification-row"><div><b>${esc(c.name)}</b><p>${esc(c.code||'')} · ${esc(c.grade||'')} · ${esc(c.major||'')}</p></div><button class="btn btn-sm btn-ghost" onclick="openClassMembers('${c.id}',this)">名册</button><button class="btn btn-sm btn-ghost" onclick="removeManagedRow('classes','${c.id}')">删除</button></div>`).join(''):'<p class="small muted">暂无班级</p>'}</div><div class="drawer-section"><h3>课次</h3>${sessions.length?sessions.slice(0,20).map(s=>`<div class="notification-row"><div><b>${esc(s.location||'授课')}</b><p>${esc(String(s.starts_at).replace('T',' ').slice(0,16))} — ${esc(String(s.ends_at).replace('T',' ').slice(11,16))}</p></div><button class="btn btn-sm btn-ghost" onclick="removeManagedRow('course_sessions','${s.id}')">删除</button></div>`).join(''):'<p class="small muted">暂无课次</p>'}<button class="btn btn-ghost btn-sm mt8" onclick="openSessionForm('${id}')">新增课次</button></div><div class="drawer-section"><h3>考试</h3>${exams.length?exams.map(e=>`<div class="notification-row"><div><b>${esc(e.label)}</b><p>${esc(e.exam_at?String(e.exam_at).replace('T',' ').slice(0,16):'时间待定')}</p></div><button class="btn btn-sm btn-ghost" onclick="removeManagedRow('exams','${e.id}')">删除</button></div>`).join(''):'<p class="small muted">暂无考试</p>'}<button class="btn btn-ghost btn-sm mt8" onclick="openExamForm('${id}')">新增考试</button></div><button class="btn btn-ghost btn-sm mt16" onclick="closeInlineDisclosure('${panelId}')">收起管理面板</button>`;
  mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
}
function openTeachingGroupForm(courseId){
  openModal('新增教学组','<div class="auth-field"><label>教学组名称</label><input id="groupName" placeholder="如：计算机网络技术专业教学组"></div>',`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveTeachingGroup('${courseId}')">保存</button>`);
}
async function saveTeachingGroup(courseId){try{await DB.add('teaching_groups',{course_id:courseId,name:$('#groupName').value.trim()});closeModal();state.data=await DB.loadAll();render();openCourseManager(courseId);toast('教学组已保存');}catch(e){toast('保存失败：'+(e.message||'请重试'));}}
function openTeachingGroupClasses(groupId,trigger){
  const group=(state.data.teachingGroups||[]).find(g=>g.id===groupId);if(!group)return;
  const classes=(state.data.classes||[]).filter(c=>c.course_id===group.course_id);
  const linked=(state.data.teachingGroupClasses||[]).filter(link=>link.group_id===groupId).map(link=>link.class_id);
  const panelId=inlineDisclosureId('group-classes',groupId);
  const body=`<div class="small bold mb8">${esc(group.name)} · 关联班级</div>${classes.map(c=>`<label class="check-row"><input type="checkbox" data-group-class="${c.id}" ${linked.includes(c.id)?'checked':''}> ${esc(c.name)}（${esc(c.code||'')}）</label>`).join('')||'<div class="empty">暂无班级</div>'}<div class="mt12"><button class="btn btn-ghost btn-sm" onclick="closeInlineDisclosure('${panelId}')">取消</button><button class="btn btn-primary btn-sm ml8" onclick="saveTeachingGroupClasses('${groupId}')">保存关联</button></div>`;
  mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
}
async function saveTeachingGroupClasses(groupId){
  try{const panel=document.getElementById(inlineDisclosureId('group-classes',groupId)),selected=new Set($$('[data-group-class]:checked',panel||document).map(el=>el.dataset.groupClass));const current=(state.data.teachingGroupClasses||[]).filter(link=>link.group_id===groupId).map(link=>link.class_id);for(const classId of new Set([...current,...selected])){const attach=selected.has(classId);if(attach===current.includes(classId))continue;await api('/api/teaching-groups/'+encodeURIComponent(groupId)+'/classes/'+encodeURIComponent(classId),{method:attach?'POST':'DELETE'});}closeInlineDisclosure(inlineDisclosureId('group-classes',groupId));state.data=await DB.loadAll();render();toast('教学组班级已更新');}
  catch(e){toast('保存失败：'+(e.message||'请重试'));}
}
function openClassForm(courseId){
  openModal('新增教学班',`<div class="auth-field"><label>班级名称</label><input id="className" placeholder="如：网络2401班"></div><div class="auth-field"><label>班级代码</label><input id="classCode" placeholder="如：网络2401"></div><div class="auth-field"><label>年级</label><input id="classGrade" placeholder="2024级"></div><div class="auth-field"><label>专业</label><input id="classMajor" placeholder="如：计算机网络技术"></div><div class="auth-field"><label>容量</label><input id="classCapacity" type="number" min="0" value="50"></div>`,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveClass('${courseId}')">保存</button>`);
}
async function saveClass(courseId){
  try{await DB.add('classes',{course_id:courseId,name:$('#className').value.trim(),code:$('#classCode').value.trim(),grade:$('#classGrade').value.trim(),major:$('#classMajor').value.trim(),capacity:Number($('#classCapacity').value)||0});closeModal();state.data=await DB.loadAll();render();openCourseManager(courseId);toast('班级已保存');}
  catch(e){toast('保存失败：'+(e.message||'请重试'));}
}
function openSessionForm(courseId){
  const classes=(state.data.classes||[]).filter(c=>c.course_id===courseId);
  openModal('新增课次',`<div class="auth-field"><label>班级（可选）</label><select id="sessionClass"><option value="">全教学班</option>${classes.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div><div class="auth-field"><label>开始时间</label><input id="sessionStart" type="datetime-local" required></div><div class="auth-field"><label>结束时间</label><input id="sessionEnd" type="datetime-local" required></div><div class="auth-field"><label>地点</label><input id="sessionLocation" placeholder="如：多媒体教室"></div><div class="auth-field"><label>类型</label><select id="sessionType"><option value="lesson">授课</option><option value="review">复习</option><option value="exam">考试</option></select></div>`,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveSession('${courseId}')">保存</button>`);
}
async function saveSession(courseId){
  try{const start=new Date($('#sessionStart').value).toISOString(),end=new Date($('#sessionEnd').value).toISOString();if(end<=start)throw new Error('结束时间必须晚于开始时间');await DB.add('course_sessions',{course_id:courseId,class_id:$('#sessionClass').value||null,starts_at:start,ends_at:end,location:$('#sessionLocation').value.trim(),type:$('#sessionType').value});closeModal();state.data=await DB.loadAll();render();openCourseManager(courseId);toast('课次已保存');}
  catch(e){toast('保存失败：'+(e.message||'请重试'));}
}
function openExamForm(courseId){
  const classes=(state.data.classes||[]).filter(c=>c.course_id===courseId);
  openModal('新增考试',`<div class="auth-field"><label>考试名称</label><input id="examLabel" placeholder="如：期末考试"></div><div class="auth-field"><label>班级（可选）</label><select id="examClass"><option value="">全教学班</option>${classes.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div><div class="auth-field"><label>考试时间</label><input id="examAt" type="datetime-local"></div>`,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveExam('${courseId}')">保存</button>`);
}
async function saveExam(courseId){
  try{const value=$('#examAt').value;await DB.add('exams',{course_id:courseId,class_id:$('#examClass').value||null,label:$('#examLabel').value.trim(),exam_at:value?new Date(value).toISOString():null});closeModal();state.data=await DB.loadAll();render();openCourseManager(courseId);toast('考试已保存');}
  catch(e){toast('保存失败：'+(e.message||'请重试'));}
}
async function removeManagedRow(table,id){if(!await appConfirm({title:'删除记录',message:'确定删除这条记录吗？',confirmText:'删除',danger:true}))return;try{await DB.remove(table,id);state.data=await DB.loadAll();render();toast('记录已删除');}catch(e){toast('删除失败：'+(e.message||'请重试'));}}
async function openClassMembers(classId,trigger){
  const cls=(state.data.classes||[]).find(row=>row.id===classId);if(!cls)return;
  const panelId=inlineDisclosureId('class-members',classId),panel=mountInlineDisclosure(panelId,trigger,'<div class="small muted">正在读取班级名册…</div>',{toggle:Boolean(trigger)});
  try{
    const data=await api(`/api/classes/${encodeURIComponent(classId)}/members`);
    if(!panel.isConnected)return;
    panel.querySelector('.inline-disclosure-body').innerHTML=`<div class="small bold mb8">${esc(cls.name)} · ${data.items.length} 人</div>${data.items.length?`<div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>学号</th><th>姓名</th><th>邮箱</th></tr></thead><tbody>${data.items.map(row=>`<tr><td>${esc(row.student_no||'—')}</td><td>${esc(row.name)}</td><td>${esc(row.email)}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">班级暂无学生</div>'}<div class="mt12"><button class="btn btn-ghost btn-sm" onclick="closeInlineDisclosure('${panelId}')">收起名册</button></div>`;
  }catch(error){if(panel.isConnected)panel.querySelector('.inline-disclosure-body').innerHTML=`<div class="auth-error">${esc(error.message||'名册读取失败')}</div><button class="btn btn-ghost btn-sm mt8" onclick="openClassMembers('${classId}',this)">重试</button>`;}
}
async function openCourseMembers(courseId,trigger){
  const panelId=inlineDisclosureId('course-members',courseId);
  const panel=mountInlineDisclosure(panelId,trigger,'<div class="small muted">正在加载课程成员…</div>',{toggle:Boolean(trigger)});
  try{const data=await api('/api/courses/'+encodeURIComponent(courseId)+'/members');if(!panel.isConnected)return;panel.querySelector('.inline-disclosure-body').innerHTML=`<div class="small bold mb8">课程成员</div>${data.items.map(m=>`<div class="notification-row"><div><b>${esc(m.name)}</b><p>${esc(m.email)} · ${esc(userRoleLabel(m.role))}</p></div><button class="btn btn-sm btn-ghost" onclick="removeCourseMember('${courseId}','${m.id}')">移除</button></div>`).join('')||'<div class="empty">暂无成员</div>'}<div class="mt12"><button class="btn btn-primary btn-sm" onclick="openAddCourseMember('${courseId}')">添加成员</button><button class="btn btn-ghost btn-sm ml8" onclick="closeInlineDisclosure('${panelId}')">收起</button></div>`;}catch(e){if(panel.isConnected)panel.querySelector('.inline-disclosure-body').innerHTML=`<div class="auth-error">${esc(e.message)}</div><button class="btn btn-ghost btn-sm mt8" onclick="closeInlineDisclosure('${panelId}')">收起</button>`;}
}
function openAddCourseMember(courseId){
  const classes=(state.data.classes||[]).filter(c=>c.course_id===courseId);
  openModal('添加课程成员',`<div class="auth-field"><label>邮箱</label><input id="memberEmail" type="email" placeholder="用户邮箱"></div><div class="auth-field"><label>角色</label><select id="memberRole"><option value="student">学生</option><option value="ta">助教</option><option value="teacher">教师</option></select></div><div class="auth-field"><label>班级（学生可选）</label><select id="memberClass"><option value="">不指定</option>${classes.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div><div class="auth-field"><label>学号（可选）</label><input id="memberNo"></div>`,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveCourseMember('${courseId}')">添加</button>`);
}
async function saveCourseMember(courseId){try{await api('/api/courses/'+encodeURIComponent(courseId)+'/members',{method:'POST',body:JSON.stringify({email:$('#memberEmail').value.trim(),role:$('#memberRole').value,classId:$('#memberClass').value||'',studentNo:$('#memberNo').value.trim()})});closeModal();state.data=await DB.loadAll();render();openCourseMembers(courseId);toast('成员已添加');}catch(e){toast('添加失败：'+(e.message||'请重试'));}}
async function removeCourseMember(courseId,userId){if(!await appConfirm({title:'移除课程成员',message:'该成员将失去此课程的访问权限。确定移除吗？',confirmText:'移除成员',danger:true}))return;try{await api('/api/courses/'+encodeURIComponent(courseId)+'/members/'+encodeURIComponent(userId),{method:'DELETE'});state.data=await DB.loadAll();render();openCourseMembers(courseId);toast('成员已移除');}catch(e){toast('操作失败：'+(e.message||'请重试'));}}

function openQuestionDrawer(id,trigger){
  const q=(state.data.questions||[]).find(item=>item.id===id);if(!q)return;
  if(trigger?.closest?.('#modalRoot')){closeModal(false);trigger=null;}
  const canAnswer=state.role==='teacher'||state.role==='admin',panelId=inlineDisclosureId('question',id);
  const body=`${infoRows([['问题内容',esc(q.question)],['分类',esc(q.category||'—')],['提交时间',esc(formatDateTime(q.created_at))],['状态',statusBadge(q.status,{fallback:'待回答'})]])}${q.answer?`<div class="drawer-section"><h3>教师答复</h3><p>${esc(q.answer.content||'')}</p></div>`:''}${canAnswer?`<div class="auth-field"><label>${q.answer?'更新答复':'填写答复'}</label><textarea data-answer-content rows="5">${esc(q.answer?.content||'')}</textarea></div>`:''}<div class="mt12">${canAnswer?`<button class="btn btn-primary btn-sm" data-question-id="${esc(id)}" data-answer-id="${esc(q.answer?.id||'')}" onclick="saveQuestionAnswer(this.dataset.questionId,this.dataset.answerId)">保存答复</button>`:''}<button class="btn btn-ghost btn-sm ml8" onclick="closeInlineDisclosure('${panelId}')">收起</button></div>`;
  const panel=mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
  if(!trigger)requestAnimationFrame(()=>panel.scrollIntoView({block:'center',behavior:'smooth'}));
}
async function saveQuestionAnswer(id,answerId){
  try{const panel=document.getElementById(inlineDisclosureId('question',id)),content=panel?.querySelector('[data-answer-content]')?.value.trim();if(!content)throw new Error('请填写答复内容');if(answerId){await api('/api/answers/'+encodeURIComponent(answerId),{method:'PATCH',body:JSON.stringify({content})});}else await api('/api/questions/'+encodeURIComponent(id)+'/answers',{method:'POST',body:JSON.stringify({content})});closeInlineDisclosure(inlineDisclosureId('question',id));state.data=await DB.loadAll();render();toast('答复已保存');}
  catch(e){toast('保存失败：'+(e.message||'请重试'));}
}
function openReminderDrawer(id,trigger){
  if(trigger?.closest?.('#modalRoot')){closeModal(false);trigger=null;}
  const reminder=(state.data.reminders||[]).find(item=>item.id===id),panelId=inlineDisclosureId('reminder',id||'new');
  const body=`<div class="small bold mb8">${reminder?'编辑提醒':'新增提醒'}</div><div class="auth-field"><label>标题</label><input data-rem-field="title" value="${esc(reminder?.title||'')}"></div><div class="auth-field"><label>内容</label><textarea data-rem-field="detail" rows="3">${esc(reminder?.detail||'')}</textarea></div><div class="auth-field"><label>执行时间 / 规则</label><input data-rem-field="schedule" type="text" value="${esc(reminder?.schedule||'')}" placeholder="如 2026-12-01T08:00 或 每周一、三 07:30"></div><div class="auth-field"><label>重复规则</label><select data-rem-field="recurrence"><option value="" ${!reminder?.recurrence?'selected':''}>单次</option><option value="daily" ${reminder?.recurrence==='daily'?'selected':''}>每日</option><option value="weekly" ${reminder?.recurrence==='weekly'?'selected':''}>每周</option></select></div><div class="auth-field"><label>接收范围</label><select data-rem-field="mode"><option value="course_students" ${reminder?.recipient_mode!=='custom'?'selected':''}>课程全体学生</option><option value="custom" ${reminder?.recipient_mode==='custom'?'selected':''}>指定用户 ID</option></select></div><div class="auth-field"><label>指定用户 ID（逗号分隔）</label><input data-rem-field="recipients" value="${esc((reminder?.recipient_ids_json||'[]'))}"></div><label class="check-row"><input data-rem-field="enabled" type="checkbox" ${reminder?.enabled!==false?'checked':''}> 启用</label><div class="mt12"><button class="btn btn-ghost btn-sm" onclick="closeInlineDisclosure('${panelId}')">取消</button><button class="btn btn-primary btn-sm ml8" onclick="saveReminder('${id||''}')">保存提醒</button></div>`;
  const panel=mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
  if(!trigger)requestAnimationFrame(()=>panel.scrollIntoView({block:'center',behavior:'smooth'}));
}
async function saveReminder(id){
  try{const reminder=id?(state.data.reminders||[]).find(item=>item.id===id):null,panel=document.getElementById(inlineDisclosureId('reminder',id||'new')),field=name=>panel?.querySelector('[data-rem-field="'+name+'"]');let recipients=[];try{recipients=JSON.parse(field('recipients')?.value||'[]');if(!Array.isArray(recipients))recipients=[];}catch(e){recipients=[];}
    const rawSchedule=field('schedule')?.value.trim()||'';const parsedSchedule=new Date(rawSchedule);const schedule=rawSchedule&&!Number.isNaN(parsedSchedule.getTime())?parsedSchedule.toISOString():rawSchedule;
    const enabled=Boolean(field('enabled')?.checked),recurrence=field('recurrence')?.value||'';
    if(enabled&&!schedule){toast('启用提醒必须填写执行时间或重复规则');return;}
    if(enabled&&recurrence&&!/\d{1,2}:\d{2}/.test(schedule)){toast('重复提醒必须包含具体时间（如 每周一、三 07:30）');return;}
    if(enabled&&!recurrence&&!Number.isNaN(parsedSchedule.getTime())&&parsedSchedule.getTime()<Date.now()){toast('单次提醒执行时间不能早于当前时间');return;}
    const courseId=id?reminder?.course_id:requireCourseId();if(!courseId){toast('请先选择当前课程后再提交');return;}
    const payload={title:field('title')?.value.trim()||'',detail:field('detail')?.value.trim()||'',schedule,enabled,recipient_mode:field('mode')?.value||'course_students',recipient_ids_json:recipients,recurrence,course_id:courseId};
    const row=id?await DB.update('reminders',id,payload):await DB.add('reminders',payload);closeInlineDisclosure(inlineDisclosureId('reminder',id||'new'));state.data=await DB.loadAll();render();toast(enabled?'提醒已保存，系统将按计划投递':'提醒已保存为停用');return row;}
  catch(e){toast('保存失败：'+(e.message||'请重试'));}
}

/* ---------------- 预习问题 ---------------- */
async function submitQuestion(){
  const inp=$('#newQuestion');const q=inp?.value.trim();
  if(!q){toast('请先输入问题内容');return;}
  const courseId=requireCourseId();if(!courseId)return;
  const anon=$('#qAnon')?.checked||false;
  try{
    const payload={question:q,category:'自主提问',anonymous:anon,status:'待回答',course_id:courseId};
    const row=await DB.add('questions',payload);
    (state.data.questions||(state.data.questions=[])).unshift(row);
    inp.value='';render();toast('问题已提交并保存');
  }catch(e){toast('提交失败：'+(e.message||'请重试'));}
}

/* ---------------- 素材：详情查看 + 保存到「我的素材库」（双题库之一） ---------------- */
function materialAngle(m){
  const a=String((m&&m.angle)||'');
  const i=a.indexOf('｜素材要点：');
  return i>=0?a.slice(0,i):a;
}
function materialContent(m){
  if(m&&m.content)return m.content;
  const a=String((m&&m.angle)||'');
  const i=a.indexOf('素材要点：');
  return i>=0?a.slice(i+5):'（该素材尚未录入正文要点，可在"添加素材"时补充）';
}
async function addMaterialRow(payload){
  const courseId=requireCourseId();if(!courseId)return null;
  const scopedPayload={...payload,course_id:courseId};
  try{
    return await DB.add('materials',scopedPayload);
  }catch(e){
    /* 兼容旧数据列：正文并入 angle 字段，不丢内容 */
    if(/content|column|field/i.test(String(e.message||''))){
      const p={...scopedPayload};const c=p.content;delete p.content;
      p.angle=[p.angle,c?('素材要点：'+c):''].filter(Boolean).join('｜');
      return await DB.add('materials',p);
    }
    throw e;
  }
}
async function showMaterial(id,trigger){
  const m=(state.data.materials||[]).find(x=>String(x.id)===String(id));if(!m)return;
  const panelId=inlineDisclosureId('material',m.id);
  const panel=mountInlineDisclosure(panelId,trigger,'<div class="small muted">正在读取素材详情…</div>',{toggle:Boolean(trigger)});
  let attachments=[],attachmentError='';try{attachments=await Files.list('material',m.id);}catch(error){attachmentError=error.message||'附件读取失败';}
  if(!panel.isConnected)return;
  const src=m.url?`<a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer" class="src-link">${esc(m.source||'查看原文')} ${ico('external','inline-ico')}</a>`:'—';
  panel.querySelector('.inline-disclosure-body').innerHTML=`<div class="small bold mb8">素材详情 · ${esc(m.title)}</div>
     <div class="auth-field"><label>素材标题</label><div class="bold">${esc(m.title)}</div></div>
     <div class="auth-field"><label>适配章节</label><div>${esc(m.chapter||'—')}</div></div>
     <div class="auth-field"><label>课堂讨论角度</label><div>${esc(materialAngle(m)||'—')}</div></div>
     <div class="auth-field"><label>素材内容 / 要点</label><div class="mat-detail-text">${esc(materialContent(m))}</div></div>
     <div class="auth-field"><label>来源与核验</label><div>${src}</div></div>
     <div class="auth-field"><label>附件</label><div>${attachmentError?`<span class="auth-error">${esc(attachmentError)}</span> <button class="btn btn-sm btn-ghost" onclick="showMaterial('${esc(m.id)}',this)">重试</button>`:attachments.length?attachments.map(file=>`<a href="${Files.downloadUrl(file.id)}" target="_blank">${esc(file.name)}</a>`).join('<br>'):'无'}</div></div>
     <div class="auth-field"><label>保存状态</label><div>${m.adopted?'<span class="tag green">已采用</span>':'<span class="tag blue">已入库 · 未采用</span>'} <span class="small muted ml8">保存到我的素材库</span></div></div>
     <div class="mt12"><button class="btn btn-ghost btn-sm" onclick="closeInlineDisclosure('${panelId}')">收起</button><button class="btn btn-primary btn-sm ml8" data-material-id="${esc(m.id)}" onclick="toggleMaterial(this.dataset.materialId)">${m.adopted?'取消采用':'采用该素材'}</button></div>`;
}
function materialBankHTML(){
  const list=state.data.materials||[];
  if(!list.length)return `<div class="small muted" style="padding:22px;text-align:center">我的素材库为空。到「素材推荐与备课辅助」采用或添加素材后，会保存在这里，可随时点开调用。</div>`;
  return list.map((m,i)=>`<div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title"><a href="#" data-material-id="${esc(m.id)}" onclick="showMaterial(this.dataset.materialId);return false" class="link-title">${esc(m.title)}</a> ${m.adopted?'<span class="tag green">已采用</span>':''}</div><div class="lr-sub">${esc(m.chapter||'—')} · ${esc(materialAngle(m)||'—')}${m.source?' · '+esc(m.source):''}</div></div><button class="btn btn-sm btn-ghost" data-material-id="${esc(m.id)}" onclick="showMaterial(this.dataset.materialId)">查看</button></div>`).join('');
}
async function toggleMaterial(id,adopted){
  try{
    const current=(state.data.materials||[]).find(x=>String(x.id)===String(id));
    const next=typeof adopted==='boolean'?!adopted:!(current?.adopted);
    await DB.update('materials',id,{adopted:next});
    if(current)current.adopted=next;
    render();toast(next?'已采用，可在「AI出题与双题库 → 我的素材库」随时点开调用':'已取消采用');
  }catch(e){toast('操作失败：'+(e.message||'请重试'));}
}
function openAddMaterial(initial={}){
  const chapter=String(initial.chapter||'');
  const chapterOptions=COURSE_CHAPTERS.map(item=>`<option value="${esc(item)}" ${item===chapter?'selected':''}>${esc(item)}</option>`).join('');
  const extraChapter=chapter&&!COURSE_CHAPTERS.includes(chapter)?`<option value="${esc(chapter)}" selected>${esc(chapter)}</option>`:'';
  openModal('添加素材',`<div class="auth-field"><label>素材标题</label><input id="mTitle" value="${esc(initial.title||'')}" placeholder="如：某会议关于高质量发展的重要论述"></div>
    <div class="auth-field"><label>适配章节</label><select id="mChapter"><option value="">请选择标准章节</option>${extraChapter}${chapterOptions}</select></div>
    <div class="auth-field"><label>讨论角度</label><input id="mAngle" value="${esc(initial.angle||'')}" placeholder="如：如何体现新发展理念"></div>
    <div class="auth-field"><label>素材内容 / 要点</label><textarea id="mContent" rows="6" placeholder="填写素材正文要点，点开素材时可查看">${esc(initial.content||'')}</textarea></div>
    <div class="auth-field"><label>来源网址（可选）</label><input id="mUrl" value="${esc(initial.url||'')}" placeholder="https://… 官网原文链接"></div>
    <div class="auth-field"><label>附件（可选，最大 8MB）</label><input id="mFile" type="file"></div>
    <div class="auth-error" id="mErr"></div>`,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveMaterial()">${ico('check')}保存</button>`,{size:'lg'});
}
let ocrCaptureState=null;
function openCaptureModal(mode='content'){
  ocrCaptureState={mode:mode==='question'?'question':'content',dataUrl:'',busy:false};
  const question=ocrCaptureState.mode==='question';
  openModal(question?'拍题录入':'拍照录入内容',`
    <div class="auth-tip">${question?'拍摄或选择题目图片，AI 将识别题干、选项、答案和知识点；识别结果会填入“录入题目”表单，由教师核对后保存。':'拍摄或选择讲义、教材或手写内容图片，AI 将识别并整理为素材草稿，由教师核对后保存。'}图片仅用于本次识别，不写入平台存储。</div>
    <div class="auth-field"><label>选择或拍摄图片</label><input id="ocrImage" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onchange="handleOcrImage(this)"></div>
    <div id="ocrPreview" class="mt8"></div>
    <div class="auth-error" id="ocrError" role="alert"></div>
    <div id="ocrStatus" class="small muted" role="status">请选择清晰、正向的图片；建议只包含一道题或一页内容。</div>`,
  `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" id="ocrSubmit" onclick="runOcrCapture()" disabled>${ico('spark')}识别并填入</button>`,{size:'lg'});
}
function compressOcrImage(file){
  return new Promise((resolve,reject)=>{
    if(!/^image\/(jpeg|png|webp)$/.test(file.type)){reject(new Error('请选择 JPEG、PNG 或 WebP 图片'));return;}
    if(file.size>12*1024*1024){reject(new Error('图片不能超过 12MB'));return;}
    const url=URL.createObjectURL(file),img=new Image();
    img.onload=()=>{
      const max=1800,scale=Math.min(1,max/Math.max(img.width||1,img.height||1));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(img.width*scale));
      canvas.height=Math.max(1,Math.round(img.height*scale));
      const context=canvas.getContext('2d');
      context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(img,0,0,canvas.width,canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg',0.9));
    };
    img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('图片读取失败，请重新选择'));};
    img.src=url;
  });
}
async function handleOcrImage(input){
  if(!ocrCaptureState)return;
  const errorBox=$('#ocrError'),status=$('#ocrStatus'),submit=$('#ocrSubmit');
  errorBox.textContent='';submit.disabled=true;
  const file=input.files?.[0];
  if(!file)return;
  status.textContent='正在压缩图片…';
  try{
    ocrCaptureState.dataUrl=await compressOcrImage(file);
    $('#ocrPreview').innerHTML=`<img src="${ocrCaptureState.dataUrl}" alt="待识别图片预览" style="max-width:100%;max-height:320px;border:1px solid var(--line);border-radius:10px;display:block">`;
    submit.disabled=false;
    status.textContent=`已选择：${file.name}（${Math.round(file.size/1024)} KB），请点击“识别并填入”`;
  }catch(error){errorBox.textContent=error.message||'图片处理失败';status.textContent='请重新选择图片';}
}
async function runOcrCapture(){
  if(!ocrCaptureState?.dataUrl){toast('请先选择图片');return;}
  const errorBox=$('#ocrError'),status=$('#ocrStatus'),submit=$('#ocrSubmit');
  if(submit){submit.disabled=true;submit.textContent='正在识别…';}
  if(errorBox)errorBox.textContent='';
  if(status)status.textContent='AI 正在识别文字并整理内容，请稍候…';
  try{
    const data=await api('/api/ai/ocr',{method:'POST',body:JSON.stringify({image:ocrCaptureState.dataUrl,mode:ocrCaptureState.mode}),timeoutMs:120000});
    const result=data.result||{};
    const mode=ocrCaptureState.mode;
    ocrCaptureState=null;
    closeModal();
    if(mode==='question')openAddQuestion(result);
    else{
      const angle=result.summary||(result.keyPoints||[]).slice(0,3).join('；');
      openAddMaterial({title:result.title,chapter:result.chapter||'',angle,content:result.content||''});
    }
    toast('识别完成，请核对内容后保存');
  }catch(error){
    if(submit){submit.disabled=false;submit.textContent='识别并填入';}
    if(errorBox)errorBox.textContent='识别失败：'+(error.message||'请重试');
    if(status)status.textContent='请检查图片清晰度或稍后重试';
  }
}
async function saveMaterial(){
  const title=$('#mTitle').value.trim(),chapter=$('#mChapter').value.trim(),angle=$('#mAngle').value.trim();
  const content=$('#mContent')?$('#mContent').value.trim():'',url=$('#mUrl')?$('#mUrl').value.trim():'';
  const err=$('#mErr');
  if(!title){err.textContent='请填写素材标题';return;}
  if(!chapter){err.textContent='请选择适配章节';return;}
  const courseId=requireCourseId();if(!courseId)return;
  err.textContent='正在保存…';
  try{
    const payload={title,chapter,angle,content,url,source:url?'官网链接':'',adopted:false};
    const row=await addMaterialRow(payload);
    (state.data.materials||(state.data.materials=[])).unshift(row);
    const file=$('#mFile')?.files?.[0];
    if(file){
      try{await Files.upload(file,'material',row.id);}
      catch(error){err.innerHTML='素材已保存，但附件上传失败：'+esc(error.message||'请重试')+' <button class="btn btn-sm btn-ghost" onclick="retryMaterialAttachment(\''+esc(row.id)+'\')">仅重试附件</button>';return;}
    }
    closeModal();render();toast('素材已保存「我的素材库」');
  }catch(e){err.textContent='保存失败：'+(e.message||'请重试');}
}
async function retryMaterialAttachment(materialId){
  const file=$('#mFile')?.files?.[0],err=$('#mErr');if(!file){err.textContent='请重新选择附件';return;}
  err.textContent='正在重试附件上传…';
  try{await Files.upload(file,'material',materialId);closeModal();state.data=await DB.loadAll();render();toast('附件已上传');}
  catch(error){err.textContent='附件仍上传失败：'+(error.message||'请重试');}
}
async function newsMaterialSuggestions(){
  const news=await fetchNewsBrief();
  const existing=new Set((state.data.materials||[]).flatMap(m=>[String(m.url||''),String(m.title||'')]).filter(Boolean));
  const seen=new Set();
  return (news||[]).filter(item=>{
    const title=String(item.title||'').trim();if(!title||existing.has(title)||existing.has(String(item.url||''))||seen.has(title))return false;
    seen.add(title);return true;
  }).slice(0,5).map(item=>({
    title:String(item.title||'').slice(0,200),chapter:'时政素材',
    angle:'来源：'+(item.sourceName||'官方媒体'),
    content:item.summary||'官方网站未提供公开摘要，请打开原文查看。',
    url:item.url||'',adopted:false,
  }));
}
async function genMaterials(){
  const courseId=requireCourseId();if(!courseId)return;
  toast('正在生成时政素材建议…');
  try{
    let payloads=[],source='AI';
    if(state.aiProvider!=='demo'){
      try{
        const sys='你是高校思政课备课助手。请用中文列出5条近期值得关注的时政素材方向（不涉及具体未经核实的数据），每条给出：标题、适配课程章节、课堂讨论角度、素材内容要点（1-2句）。适配章节必须严格从以下标准章节全选中选一个，不得自造章节名：'+COURSE_CHAPTERS.join('；')+'。用「标题 | 适配章节 | 讨论角度 | 素材要点」每行为一条的格式输出，不要编号以外的多余内容。';
        const text=await askLLM(sys,[{role:'user',content:'生成5条用于《习近平新时代中国特色社会主义思想概论》备课的时政素材建议'}]);
        const lines=text.split('\n').map(x=>x.trim()).filter(x=>x.includes('|')).slice(0,5);
        payloads=lines.map(line=>{
          const parts=line.replace(/^\d+[.、)]\s*/,'').split('|').map(x=>x.trim());
          return {title:parts[0]||line,chapter:normalizeCourseChapter(parts[1]||''),angle:parts[2]||'',content:parts[3]||'',adopted:false};
        });
      }catch(aiError){payloads=[];}
    }
    if(!payloads.length){payloads=await newsMaterialSuggestions();source='最新时政新闻';}
    if(!payloads.length){toast('当前没有可用于推荐的新闻素材，请先刷新要闻或手动添加素材');return;}
    const rows=[];
    for(const payload of payloads){const row=await addMaterialRow(payload);if(row)rows.push(row);}
    state.data.materials=[...rows,...(state.data.materials||[])];
    render();
    toast(source==='AI'?`已生成并保存 ${rows.length} 条素材建议到「我的素材库」`:`AI 未返回可用结构，已基于${source}生成 ${rows.length} 条素材`);
  }catch(e){toast('生成失败：'+(e.message||'模型暂不可用'));}
}

/* ---------------- 习语索引库：直接取自教师课件知识库原文，可溯源到章节与页码 ---------------- */
function quoteIndexItems(){
  const kb=(typeof KB!=='undefined'&&KB)?KB:null;
  const ps=(kb&&kb.passages)||[],seen=new Set(),out=[];
  /* 每章取一条，覆盖更多章节，避免全部集中在导论 */
  for(const p of ps){
    const t=p.text||'';
    if(!/习近平|总书记/.test(t)||t.length<16||t.length>200)continue;
    const key=p.title||'';
    if(seen.has(key))continue;
    seen.add(key);
    out.push({n:out.length+1,text:t,chapter:key,slide:p.slide||''});
    if(out.length>=12)break;
  }
  return out;
}
function quoteRowsHTML(kw){
  const q=quoteIndexItems().filter(x=>!kw||x.text.includes(kw)||x.chapter.includes(kw));
  if(!q.length)return '<div class="small muted" style="padding:20px;text-align:center">没有匹配条目，换个关键词试试。</div>';
  return q.map(x=>`<div class="list-row"><span class="lr-mark red"></span><div class="lr-main"><div class="lr-title"><a href="#" onclick="showQuoteDetail(${x.n},this);return false" class="link-title">${esc(x.text.slice(0,48))}${x.text.length>48?'…':''}</a></div><div class="lr-sub">${esc(x.chapter)} · 课件第 ${esc(x.slide)} 页</div></div><button class="btn btn-sm btn-ghost" onclick="showQuoteDetail(${x.n},this)">查看原文</button></div>`).join('');
}
function showQuoteIndex(trigger){
  const panelId=inlineDisclosureId('quote-index','main');
  const body=`<div class="small bold mb8">习语索引库 · 课件原文可溯源</div><div class="auth-field"><label>检索关键词</label><input id="quoteSearch" placeholder="如：现代化、人民、发展" oninput="document.getElementById('quoteList').innerHTML=quoteRowsHTML(this.value.trim())"></div><div class="small muted mb8">共 ${quoteIndexItems().length} 条可溯源论述，均取自教师授课课件原文，点击可查看完整表述与课件位置。</div><div id="quoteList">${quoteRowsHTML('')}</div><button class="btn btn-ghost btn-sm mt12" onclick="closeInlineDisclosure('${panelId}')">收起索引库</button>`;
  mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
}
function showQuoteDetail(n,trigger){
  const q=quoteIndexItems().find(x=>x.n===Number(n));if(!q)return;
  const panelId=inlineDisclosureId('quote-detail',q.n);
  const body=`<div class="small bold mb8">索引条目 ${q.n} · 原文与出处</div>${infoRows([['课件原文',esc(q.text)],['所在章节',esc(q.chapter)],['课件页码','第 '+esc(q.slide)+' 页'],['溯源说明','该表述取自教师授课课件原文片段，用于课堂引用与备课支持；正式引用请以《习近平谈治国理政》、党的二十大报告等权威发布原文为准。']])}<div class="mt12"><button class="btn btn-ghost btn-sm" onclick="closeInlineDisclosure('${panelId}')">收起原文</button></div>`;
  mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
}

/* ---------------- 题库录入 + 智能组卷 + Word 导出 ---------------- */
function openAddQuestion(initial={}){
  const type=String(initial.qtype||'');
  const selectedType=PAPER_TYPES.some(item=>item.name===type)?type:(PAPER_TYPES[0]?.name||'');
  const optionsText=Array.isArray(initial.options)?initial.options.join('\n'):String(initial.options||'');
  openModal('录入题目',`<div class="auth-field"><label>题型</label><select id="qType">${PAPER_TYPES.map(t=>`<option value="${t.name}" ${t.name===selectedType?'selected':''}>${t.name}</option>`).join('')}</select></div>
    <div class="auth-field"><label>题干</label><textarea id="qStem" rows="3" placeholder="输入题干；填空题用 ____ 表示空">${esc(initial.stem||'')}</textarea></div>
    <div class="auth-field"><label>选项（单选/多选/判断，每行一个，如 A. …）</label><textarea id="qOptions" rows="4" placeholder="A. 选项一&#10;B. 选项二">${esc(optionsText)}</textarea></div>
    <div class="auth-field"><label>答案</label><input id="qAnswer" value="${esc(initial.answer||'')}" placeholder="如 B / ABC / 正确 / 简答要点"></div>
    <div class="auth-field"><label>知识点</label><input id="qKnowledge" value="${esc(initial.knowledge||'')}" placeholder="如：中国式现代化"></div>
    <div class="auth-error" id="qErr"></div>`,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveQuestion()">${ico('check')}保存题库</button>`,{size:'lg'});
}
async function saveQuestion(){
  const stem=$('#qStem').value.trim(),err=$('#qErr');
  if(!stem){err.textContent='请填写题干';return;}
  const courseId=requireCourseId();if(!courseId){err.textContent='请先选择当前课程';return;}
  const payload={stem,qtype:$('#qType').value,options:$('#qOptions').value.trim(),answer:$('#qAnswer').value.trim(),knowledge:$('#qKnowledge').value.trim(),course_id:courseId};
  try{
    const row=await DB.add('question_bank',payload);
    (state.data.question_bank||(state.data.question_bank=[])).unshift(row);
    closeModal();render();toast('题目已保存题库');
  }catch(e){err.textContent='保存失败：'+(e.message||'题库表未就绪，请稍后重试');}
}

function openBankQuestion(id,trigger){
  const q=(state.data.question_bank||[]).find(item=>item.id===id);if(!q)return;
  const panelId=inlineDisclosureId('bank-question',id);
  const body=`<div class="small bold mb8">题库详情 · ${esc(q.qtype||'题目')}</div><div class="auth-field"><label>题型</label><input data-bank-field="qtype" value="${esc(q.qtype||'')}"></div><div class="auth-field"><label>题干</label><textarea data-bank-field="stem" rows="4">${esc(q.stem||'')}</textarea></div><div class="auth-field"><label>选项</label><textarea data-bank-field="options" rows="4">${esc(q.options||'')}</textarea></div><div class="auth-field"><label>答案</label><textarea data-bank-field="answer" rows="3">${esc(q.answer||'')}</textarea></div><div class="auth-field"><label>知识点</label><input data-bank-field="knowledge" value="${esc(q.knowledge||'')}"></div><div class="mt12"><button class="btn btn-ghost btn-sm" onclick="deleteBankQuestion('${id}')">删除</button><button class="btn btn-primary btn-sm ml8" onclick="saveBankQuestion('${id}')">保存修改</button><button class="btn btn-ghost btn-sm ml8" onclick="closeInlineDisclosure('${panelId}')">收起</button></div>`;
  mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
}
async function saveBankQuestion(id){
  try{const panel=document.getElementById(inlineDisclosureId('bank-question',id)),field=name=>panel?.querySelector('[data-bank-field="'+name+'"]');const row=await DB.update('question_bank',id,{qtype:field('qtype')?.value.trim()||'',stem:field('stem')?.value.trim()||'',options:field('options')?.value.trim()||'',answer:field('answer')?.value.trim()||'',knowledge:field('knowledge')?.value.trim()||''});const index=(state.data.question_bank||[]).findIndex(q=>q.id===id);if(index>=0)state.data.question_bank[index]=row;closeInlineDisclosure(inlineDisclosureId('bank-question',id));render();toast('题目已更新');}
  catch(e){toast('保存失败：'+(e.message||'请重试'));}
}
async function deleteBankQuestion(id){if(!await appConfirm({title:'删除题目',message:'题目及关联信息将被删除。确定继续吗？',confirmText:'删除题目',danger:true}))return;try{await DB.remove('question_bank',id);state.data.question_bank=(state.data.question_bank||[]).filter(q=>q.id!==id);closeInlineDisclosure(inlineDisclosureId('bank-question',id));render();toast('题目已删除');}catch(e){toast('删除失败：'+(e.message||'请重试'));}}

/* 配置区标签随题量实时重排：题量为 0 的题型不再占用大题序号 */
function refreshQtypeLabels(){
  const counts={};
  PAPER_TYPES.forEach(t=>{const el=$('#cnt_'+t.key);counts[t.key]=el?Math.max(0,Number(el.value)||0):0;});
  const active=numberedPaperTypes(counts);
  PAPER_TYPES.forEach(t=>{
    const lbl=$('#lbl_'+t.key),item=$('#qt_'+t.key);
    const hit=active.find(x=>x.key===t.key);
    if(lbl){
      lbl.textContent=hit?`${hit.no}、${t.name}`:`${t.name}（跳过）`;
      lbl.classList.toggle('muted',!hit);
    }
    if(item) item.classList.toggle('qtype-off',!hit);
  });
}

/* 组卷：读取配置 → 真实 AI 命题 → 渲染预览 */
async function generatePaperUI(){
  const courseId=requireCourseId();if(!courseId)return;
  const selectedCourse=currentCourse();
  const counts={};let total=0;
  PAPER_TYPES.forEach(t=>{const n=Math.max(0,Number($('#cnt_'+t.key)?.value)||0);counts[t.key]=n;total+=n;});
  if(!total){toast('请至少设置一种题型的题量');return;}
  const course=$('#pCourse').value.trim()||selectedCourse?.name||'';
  const term=$('#pTerm').value.trim()||selectedCourse?.term||'';
  const ratio=Number($('#pRatio')?.value)||60;
  state.paperCfg={courseId,course,term,ratio,duration:Number($('#pDuration')?.value)||90,paper:$('#pPaper')?.value||'A卷',counts,
    scores:Object.fromEntries(PAPER_TYPES.map(t=>[t.key,Math.max(0,Number($('#score_'+t.key)?.value)||0)]))};
  const res=$('#paperResult');res.style.display='block';
  $('#paperMeta').textContent=course+' · '+term;
  $('#paperPreview').innerHTML='<div class="empty" style="padding:60px;text-align:center;color:#999">'+ico('spark')+' 正在按已启用题型生成试题，请稍候…</div>';
  res.scrollIntoView({behavior:'smooth',block:'start'});
  try{
    state.paperData=await generatePaper(course,term,counts,ratio,currentCourse()?.id||'');
    renderPaperPreview();
    toast('试卷已生成（'+total+' 题），可导出 Word');
  }catch(e){
    $('#paperPreview').innerHTML='<div class="empty" style="padding:50px;text-align:center;color:#b00">命题失败：'+esc(e.message||'模型暂不可用')+'　<button class="btn btn-sm btn-ghost" onclick="generatePaperUI()">重试</button></div>';
  }
}

/* 生成符合学校模板的试卷 HTML（密封线 + 抬头 + 得分表 + 六大题型）
   注意：题量为 0 或 AI 未生成题目的题型会被跳过，大题序号连续重排。 */
function buildPaperHTML(){
  const c=state.paperCfg||{},d=state.paperData||{};
  const seal=`<div class="seal-line">— — — — — — — — 装 — — — — — — — — 订 — — — — — — — — 线 — — — — — — — —</div>
    <div class="seal-line seal-2">— — — — — — 密 — — — — — — — — — — 封 — — — — — — — — — — 线 — — — — —</div>
    <div class="seal-info">学院：__________ 年级：__________ 专业：__________ 班级：__________ 姓名：__________ 学号：__________</div>`;
  const candidates=numberedPaperTypes(c.counts).filter(t=>(d[t.key]||[]).length);
  const used=renumberPaperTypes(candidates);
  const rows=used.map(t=>{
    const n=Number(c.counts[t.key])||0;
    const sc=Number(c.scores[t.key])||0;
    const list=(d[t.key]||[]).slice(0,n);
    return {t,n,sc,list,sum:list.length*sc};
  });
  const totalScore=rows.reduce((s,r)=>s+r.sum,0);
  const idxCol=rows.map(r=>r.t.no).join('</td><td>');
  const scoreCol=rows.map(r=>r.sum).join('</td><td>');
  const scoreTable=`<table class="score-tbl"><tr><th>题号</th><td>${idxCol}</td><th>总分</th></tr>
    <tr><th>题分</th><td>${scoreCol}</td><td>${totalScore}</td></tr>
    <tr><th>得分</th><td>${rows.map(()=>'&nbsp;').join('</td><td>')}</td><td></td></tr>
    <tr><th>评阅</th><td colspan="${rows.length+1}">评阅教师签名：____________　统分人签名：____________</td></tr></table>`;
  let body='';
  rows.forEach(({t,sc,list,sum})=>{
    const unit=t.unit||'小题';
    body+=`<div class="ptype">${t.no}、${t.name}（本题共 ${list.length} ${unit}，每${unit} ${sc} 分，共 ${sum} 分）</div>`;
    list.forEach((q,i)=>{
      const stem=esc(typeof q==='string'?q:(q.stem||''));
      if(t.field==='options'){
        const opts=Array.isArray(q.options)?q.options:[];
        body+=`<div class="pq"><span>${i+1}、</span>${stem}</div>`;
        if(opts.length){body+=`<div class="popts">${opts.map(o=>esc(o)).join('　')}</div>`;}
      }else{
        body+=`<div class="pq"><span>${i+1}、</span>${stem}</div>`;
      }
      body+=`<div class="pq-space"></div>`;
    });
  });
  return `${seal}
    <div class="p-school">${esc(state.data.meta?.schoolName||state.data.tenantName||'学校名称待配置')}</div>
    <div class="p-line">${esc(c.term||'')} 期末考试 ${esc(c.paper||'A卷')}</div>
    <div class="p-sub">课程名称：${esc(c.course||'')}　（□开卷　☑闭卷）　考试时长：${c.duration||90} 分钟</div>
    ${scoreTable}
    <div class="p-note">命题标题：宋体 小四　　命题正文：宋体 小四　　请注意：本试卷共 ${rows.length} 大题，满分 ${totalScore} 分。</div>
    ${body}`;
}
function renderPaperPreview(){
  const box=$('#paperPreview');if(!box)return;
  box.innerHTML=buildPaperHTML();
}
/* 导出 Word：生成 Word 可打开的 .doc（HTML 内核，保留版式与密封线），本地下载 */
function exportPaperWord(){
  if(!state.paperData){toast('请先生成试卷');return;}
  const c=state.paperCfg||{};
  const inner=buildPaperHTML();
  const html=`<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8">
  <title>${esc(c.course||'试卷')}</title>
  <!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>90</w:Zoom><w:DocumentProtection>Editing</w:DocumentProtection></w:WordDocument></xml><![endif]-->
  <style>
  @page{size:A4;margin:2.5cm 2cm 2cm 2.5cm;mso-header-margin:1cm;mso-footer-margin:1cm;}
  body{font-family:"SimSun","宋体";font-size:12pt;line-height:1.7;color:#000;}
  .seal-line{font-size:10.5pt;letter-spacing:.5pt;white-space:nowrap;overflow:hidden;text-align:center;}
  .seal-2{margin-top:2px;}
  .seal-info{font-size:10.5pt;text-align:center;border-bottom:1px solid #000;padding-bottom:6px;margin-bottom:14px;}
  .p-school{text-align:center;font-size:20pt;font-weight:bold;letter-spacing:6pt;margin:6px 0 4px;}
  .p-line{text-align:center;font-size:15pt;font-weight:bold;letter-spacing:2pt;}
  .p-sub{text-align:center;font-size:11pt;margin:6px 0 12px;}
  table.score-tbl{width:100%;border-collapse:collapse;margin:8px 0 14px;font-size:10.5pt;}
  .score-tbl th,.score-tbl td{border:1px solid #000;padding:5px 4px;text-align:center;min-width:36px;}
  .score-tbl th{font-weight:bold;}
  .p-note{font-size:10.5pt;color:#333;margin-bottom:14px;}
  .ptype{font-size:12pt;font-weight:bold;margin:16px 0 8px;}
  .pq{font-size:12pt;margin:6px 0 0;}
  .popts{font-size:12pt;margin:4px 0 0 2em;}
  .pq-space{height:18px;}
  </style></head><body>${inner}</body></html>`;
  const blob=new Blob(['\ufeff',html],{type:'application/msword;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;
  a.download=(c.course||'试卷')+'_'+(c.paper||'A卷')+'.doc';
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
  toast('试卷已导出为 Word（.doc）');
}
/* 保存组卷结果到数据库 */
async function savePaper(){
  if(!state.paperData||!state.paperCfg){toast('请先生成试卷');return;}
  const courseId=requireCourseId();if(!courseId)return;
  try{
    const c=state.paperCfg;
    const payload={title:(c.course||'试卷')+' '+(c.paper||'A卷'),course:c.course,term:c.term,paper_json:JSON.stringify(state.paperData),paper_html:buildPaperHTML(),config:c,course_id:courseId};
    const row=await DB.add('papers',payload);
    state.currentPaperId=row.id;
    (state.data.papers||(state.data.papers=[])).unshift(row);
    renderSavedPapers();
    toast('试卷已保存，可在下方「我的试卷」中查看');
  }catch(e){toast('保存失败：'+(e.message||'试卷表未就绪'));}
}

/* ---------------- 已保存试卷：与题库分开存放，集中在这里管理 ---------------- */
function parseSavedPaper(row){
  let cfg={},data={};
  try{cfg=typeof row?.config==='string'?JSON.parse(row.config):(row?.config||{});}catch(e){cfg={};}
  try{data=typeof row?.paper_json==='string'?JSON.parse(row.paper_json):(row?.paper_json||{});}catch(e){data={};}
  return {cfg,data};
}
function savedPaperListHTML(){
  const list=state.data.papers||[];
  if(!list.length) return `<div class="small muted" style="padding:22px;text-align:center">暂无已保存试卷。生成试卷后点击「保存」，试卷会出现在这里，与题库分开存放。</div>`;
  return list.map(p=>{
    const {cfg,data}=parseSavedPaper(p);
    const qty=PAPER_TYPES.reduce((s,t)=>s+((data[t.key]||[]).length),0);
    const score=PAPER_TYPES.reduce((s,t)=>{
      const n=(data[t.key]||[]).length,sc=Number(cfg.scores?.[t.key])||0;
      return s+n*sc;
    },0);
    const dt=p.created_at?String(p.created_at).replace('T',' ').slice(0,16):'';
    const id=String(p.id);
    return `<div class="list-row"><span class="lr-mark"></span>
      <div class="lr-main"><div class="lr-title">${esc(p.title||((cfg.course||'试卷')+' '+(cfg.paper||'A卷')))}</div>
      <div class="lr-sub">${esc(cfg.term||p.term||'')} · ${qty} 题 · ${score} 分${dt?' · '+esc(dt):''}</div></div>
      <div class="lr-act">
        <button class="btn btn-sm btn-ghost" onclick="openSavedPaper('${id}')">查看</button>
        <button class="btn btn-sm btn-ghost" onclick="editSavedPaperQuestions('${id}')">编辑题目</button>
        <button class="btn btn-sm btn-ghost" onclick="exportSavedPaper('${id}')">导出</button>
        <button class="btn btn-sm btn-ghost" onclick="deleteSavedPaper('${id}')">删除</button>
      </div></div>`;
  }).join('');
}
function renderSavedPapers(){
  const box=$('#savedPapersBody');if(box)box.innerHTML=savedPaperListHTML();
}
function getSavedPaper(id){
  return (state.data.papers||[]).find(p=>String(p.id)===String(id));
}
function openSavedPaper(id){
  const row=getSavedPaper(id);
  if(!row){toast('试卷不存在或已删除');return;}
  const {cfg,data}=parseSavedPaper(row);
  state.paperCfg=cfg;state.paperData=data;state.currentPaperId=id;
  const res=$('#paperResult');if(res){res.style.display='block';}
  const meta=$('#paperMeta');if(meta)meta.textContent=(cfg.course||'试卷')+' · '+(cfg.term||'')+' · '+(cfg.paper||'');
  renderPaperPreview();
  if(res)res.scrollIntoView({behavior:'smooth',block:'start'});
  toast('已载入试卷，可重新导出或继续编辑');
}
function editSavedPaperQuestions(id){
  const row=getSavedPaper(id);if(!row)return;
  const {data}=parseSavedPaper(row);
  openModal('编辑试卷题目 · '+esc(row.title),`<div class="auth-tip">按题型编辑 JSON。保存后重新生成试卷 HTML，题目仍保存在 papers 表，不新增重复题目表。</div><textarea id="paperQuestionsJson" class="voice-ta" rows="16" style="width:100%">${esc(JSON.stringify(data,null,2))}</textarea>`,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveSavedPaperQuestions('${id}')">保存题目</button>`);
}
async function saveSavedPaperQuestions(id){
  try{const data=JSON.parse($('#paperQuestionsJson').value);if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('试卷题目必须是按题型组织的 JSON 对象');const row=getSavedPaper(id);const {cfg}=parseSavedPaper(row);state.paperCfg=cfg;state.paperData=data;const updated=await DB.update('papers',id,{paper_json:JSON.stringify(data),paper_html:buildPaperHTML()});const index=(state.data.papers||[]).findIndex(p=>p.id===id);if(index>=0)state.data.papers[index]=updated;closeModal();renderSavedPapers();toast('试卷题目已保存');}
  catch(e){toast('保存失败：'+(e.message||'JSON 格式不正确'));}
}
function exportSavedPaper(id){
  const row=getSavedPaper(id);
  if(!row){toast('试卷不存在或已删除');return;}
  const {cfg,data}=parseSavedPaper(row);
  state.paperCfg=cfg;state.paperData=data;state.currentPaperId=id;
  exportPaperWord();
}
async function deleteSavedPaper(id){
  if(!await appConfirm({title:'删除已保存试卷',message:'此操作不可恢复。确定删除这份试卷吗？',confirmText:'删除试卷',danger:true}))return;
  try{
    await DB.remove('papers',id);
    state.data.papers=(state.data.papers||[]).filter(p=>String(p.id)!==String(id));
    renderSavedPapers();
    toast('试卷已删除');
  }catch(e){toast('删除失败：'+(e.message||'请稍后重试'));}
}

/* ---------------- 权威信源 + 动态时政速览 ---------------- */
/* 权威官网导航：三报一刊 + 中央主要新闻网站，新窗口打开 */
function authorityNav(){
  const cards=AUTHORITY_SOURCES.map(s=>`<a class="src-card" href="${s.url}" target="_blank" rel="noopener noreferrer" title="${esc(s.desc)}">
    <span class="src-logo src-${s.cat==='三报'?'paper':s.cat==='一刊'?'qiushi':'plat'}">${esc(s.key.slice(0,2))}</span>
    <span class="src-info"><b>${esc(s.name)}</b><small>${esc(s.desc)}</small></span>
    <span class="src-go">${ico('external')}</span></a>`).join('');
  return `<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>新闻来源</div></div>
    <div class="panel-body"><div class="src-grid">${cards}</div>
    <div class="src-tip">${ico('lock','ni')}<span>以上均为官方网站，时政素材均标注来源并可跳转原文核验，不引用未经核实的聚合信息。</span></div></div></div>`;
}
/* 时政速览：从后端新闻表读取，来源逐条挂官网链接 */
async function refreshNews(force){
  const box=$('#newsBriefBox'); if(!box)return;
  if(!force && state.newsBrief && state.newsBrief.length){ renderNewsBrief(); return; }
  box.innerHTML=`<div class="empty" style="padding:28px;text-align:center;color:#999">${ico('news','ni')} 正在加载权威官网时政新闻…</div>`;
  try{
    const items=await fetchNewsBrief();
    state.newsBrief=[...items].sort((a,b)=>(Date.parse(b.publishedAt||b.date)||0)-(Date.parse(a.publishedAt||a.date)||0));
    state.newsDate=new Date().toLocaleDateString('zh-CN');
    renderNewsBrief();
    toast('已重新加载 '+state.newsBrief.length+' 条新闻 · 点击可阅读原文');
  }catch(e){
    box.innerHTML='<div class="empty" style="padding:28px;text-align:center;color:#b00">加载失败：'+esc(e.message||'请重试')+'　<button class="btn btn-sm btn-ghost" onclick="refreshNews(true)">重试</button></div>';
  }
}
function renderNewsBrief(){
  const box=$('#newsBriefBox'); if(!box)return;
  const list=state.newsBrief||[];
  if(!list.length){box.innerHTML='<div class="empty" style="padding:24px;text-align:center;color:#999">暂无时政新闻，点击右上角"刷新速览"加载。</div>';return;}
  box.innerHTML=list.map((n,i)=>`<div class="news-item">
    <div class="news-idx">${i+1}</div>
    <div class="news-body"><div class="news-title"><a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer" class="link-title">${esc(n.title)}</a>${n.chapter?` <span class="tag blue" style="font-weight:400">${esc(n.chapter)}</span>`:''}</div>
      ${n.point?`<div class="news-point">${esc(n.point)}</div>`:''}
      <div class="news-meta">来源：<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer" class="src-link">${esc(n.sourceName)} · ${esc(n.date||'')} ${ico('external','inline-ico')}</a>
      <button class="chip-btn ml8" onclick='showNewsBasis(${i},this)'>${ico('book','ni')} 看资料依据</button>
      <button class="chip-btn ml8" onclick='adoptNews(${i})'>+ 加入素材库</button></div></div></div>`).join('');
}
/* 展示某条新闻/主题在教师课件知识库中的原文依据 */
function showNewsBasis(i,trigger){
  let n,title;
  if(i>=0 && (state.newsBrief||[])[i]){ n=(state.newsBrief)[i]; title=n.title; }
  else { const t=(state.studyTopics||[])[Math.abs(i)-1]; if(!t)return; n=t; title=t.label; }
  const hits=(typeof retrieveKB==='function')?retrieveKB(title+' '+(n.point||''),3):[];
  const panelId=inlineDisclosureId('news-basis',i);
  const body=`<div class="small bold mb8">${esc(title)} · 课程资料依据</div>${hits.length
    ? `<div class="small muted mb8">以下片段来自课程教材、课件或教学参考，与该主题直接对应：</div>`
      +hits.map(p=>`<div class="basis-hit"><div class="basis-tag">${esc(kbSourceLabel(p))}${String(p.quality||'').startsWith('ocr')?' · OCR待复核':''}${p.resourceDownloadUrl?` <a href="${esc(p.resourceDownloadUrl)}" target="_blank" rel="noopener noreferrer">下载原件</a>`:''}</div><div class="mat-detail-text">${esc(p.text||'')}</div></div>`).join('')
    : `<div class="small muted" style="padding:18px;text-align:center">课程知识库中暂无与该主题直接对应的片段。</div>`}<div class="mt12"><button class="btn btn-ghost btn-sm" onclick="closeInlineDisclosure('${panelId}')">收起</button>${n.url?`<a class="btn btn-primary btn-sm ml8" href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">阅读原文 ${ico('external')}</a>`:''}</div>`;
  mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
}
/* 主题学习：从教师课件知识图谱提取核心概念，独立于时政速览展示 */
async function renderStudyTopics(){
  const box=$('#studyTopicsBox'); if(!box)return;
  try{
    const list=state.studyTopics||await fetchStudyTopics(8);
    state.studyTopics=list;
    if(!list.length){box.innerHTML='<div class="small muted" style="padding:18px;text-align:center">课件知识库暂无可展示的学习主题。</div>';return;}
    box.innerHTML=list.map((t,i)=>`<div class="list-row"><span class="lr-mark"></span>
      <div class="lr-main"><div class="lr-title"><a href="#" onclick="showNewsBasis(-${i+1},this);return false" class="link-title">${esc(t.label)}</a></div>
      <div class="lr-sub">${t.chapter?esc(t.chapter)+' · ':''}来自课件核心概念 · 引用 ${esc(t.weight)} 次</div></div>
      <button class="btn btn-sm btn-ghost" onclick="showNewsBasis(-${i+1},this)">看资料依据</button></div>`).join('');
  }catch(e){box.innerHTML='<div class="small muted" style="padding:18px;text-align:center">学习主题加载失败</div>';}
}
/* 把一条时政速览一键保存为备课素材 */
async function adoptNews(i){
  const n=(state.newsBrief||[])[i]; if(!n)return;
  if(!requireCourseId())return;
  try{
    const ch=n.chapter||normalizeCourseChapter(n.title+' '+n.point);
    const payload={title:n.title,chapter:COURSE_CHAPTERS.includes(ch)?ch:'时政速览',angle:n.point,content:n.point,source:n.sourceName,url:n.url||n.homeUrl,homeUrl:n.homeUrl,adopted:false};
    const row=await addMaterialRow(payload);
    (state.data.materials||(state.data.materials=[])).unshift(row);
    render();toast('已保存到「我的素材库」（来源：'+n.sourceName+'），可点开查看原文与要点');
  }catch(e){toast('加入失败：'+(e.message||'请重试'));}
}
