/* ================= 新思智教 · 教师端页面与教学工具 ================= */

/* ---------- 教师端操作 ---------- */
async function refreshHome(){state.data=await DB.loadAll();render();toast('今日数据已刷新 · '+new Date().toLocaleTimeString('zh-CN'));}
function teacherCurrentCourse(now=new Date()){
  const course=currentCourse()||{},classes=state.data.classSchedule||[];
  const sessions=(state.data.courseSessions||[]).filter(session=>session.course_id===course.id).map(session=>({session,start:Date.parse(session.starts_at),end:Date.parse(session.ends_at)})).filter(item=>Number.isFinite(item.start)&&Number.isFinite(item.end)).sort((a,b)=>a.start-b.start);
  const current=sessions.find(item=>item.start<=now.valueOf()&&now.valueOf()<item.end);
  const next=sessions.find(item=>item.start>now.valueOf());
  const latest=current||next||sessions.at(-1);
  const selected=latest?.session;
  let info={},sessionClasses=[];
  if(selected?.class_id){info=classes.find(item=>item.id===selected.class_id)||{};sessionClasses=info.id?[info]:[];}
  else if(selected?.group_id){
    const classIds=(state.data.teachingGroupClasses||[]).filter(item=>item.group_id===selected.group_id).map(item=>item.class_id);
    sessionClasses=classes.filter(item=>classIds.includes(item.id));
    info={course_id:selected.course_id,name:sessionClasses.map(item=>item.name).join('、')||'教学组',id:sessionClasses.length===1?sessionClasses[0].id:'',classIds:sessionClasses.map(item=>item.id),classes:sessionClasses};
  }else{info=classes.find(item=>item.course_id===course.id)||{};sessionClasses=info.id?[info]:[];}
  const label=current?'正在授课':next?'下一课程':selected?'最近课程':'课程安排';
  const sessionTime=selected?`${new Date(selected.starts_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false})}–${new Date(selected.ends_at).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false})}`:'';
  return {course,info,sessionClasses,session:selected||null,label,sessionTime,detail:[sessionTime,selected?.location,info.name].filter(Boolean).join(' · ')||(course.schedule?'课表：'+course.schedule:'暂无已排课次')};
}
function showAttendanceClassChooser(sessionClasses,session,label='正在授课'){
  if(!sessionClasses.length||!session)return toast('当前没有可直接点名的已排课次');
  if(sessionClasses.length===1){state.attendClass=sessionClasses[0].id;openAttendanceEditor(sessionClasses[0].id,session.id);return;}
  openModal('选择考勤班级',`<div class="class-attendance-choice">${sessionClasses.map(item=>`<button type="button" class="list-row clickable" onclick="closeModal();state.attendClass='${esc(item.id)}';openAttendanceEditor('${esc(item.id)}','${esc(session.id)}')"><div class="lr-main"><div class="lr-title">${esc(item.name)}</div><div class="lr-sub">${esc(item.students??'')} 人 · ${esc(label)}</div></div><span class="tag green">${esc(label)}</span></button>`).join('')}</div>`,`<button class="btn btn-ghost" onclick="closeModal()">关闭</button>`,{size:'sm'});
}
function openCurrentCourseAttendance(){
  const current=teacherCurrentCourse();if(!current.session||!current.sessionClasses.length)return toast('当前没有可直接点名的已排课次');
  showAttendanceClassChooser(current.sessionClasses,current.session,current.label);
}
function openAttendanceChooserForCurrent(){
  const rows=currentAttendanceClasses(),session=rows.length?currentAttendanceSession(rows[0]):null;
  showAttendanceClassChooser(rows,session,'正在授课');
}
function showTodayReminders(trigger){
  const current=teacherCurrentCourse();
  const cls=current.info.name||'当前课程';
  const dashboard=state.data.dashboard||{counts:{},tasks:[]};
  const examText=(state.data.classSchedule||[]).slice(0,4).map(item=>`${esc(item.name)}：${esc(item.examLabel||'待安排')}`).join('<br>');
  const panelId=inlineDisclosureId('today-reminders','main');
  const body=`<div class="small bold mb8">今日授课提醒 · ${esc(cls)}</div>${infoRows([
    ['课程待办',(dashboard.tasks||[]).map(task=>'· '+esc(task.title)).join('<br>')||'当前暂无待办'],
    ['考试节点',examText||'暂无考试安排'],
    ['备课素材',`已采用 ${dashboard.counts?.materials||0} 条素材，可在素材页继续补充和关联知识点。`]
  ])}<div class="mt12"><button class="btn btn-ghost btn-sm" onclick="showPrepQuestions(this)">查看预习问题清单</button><button class="btn btn-ghost btn-sm ml8" onclick="pushPrepFocus()">推送讲解重点</button><button class="btn btn-primary btn-sm ml8" onclick="closeInlineDisclosure('${panelId}')">知道了</button></div>`;
  mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
}
function showPrepQuestions(trigger){
  const qs=state.data.questions||[],panelId=inlineDisclosureId('prep-questions','main');
  const body=`<div class="small bold mb8">预习问题清单 · 按提交时间排序</div>${qs.length?qs.slice(0,10).map((q,i)=>`<div class="list-row clickable" onclick="openQuestionDrawer('${q.id}',this)"><span class="lr-mark ${i<3?'red':''}"></span><div class="lr-main"><div class="lr-title">${esc(q.question||q.title||'学生提问')}</div><div class="lr-sub">${esc(q.category||'预习提问')} · ${q.anonymous?'匿名':'实名'} · ${esc(statusLabel(q.status,{fallback:'待回答'}))}</div></div></div>`).join(''):'<div class="small muted" style="padding:20px;text-align:center">当前暂无预习问题记录。</div>'}<button class="btn btn-ghost btn-sm mt12" onclick="closeInlineDisclosure('${panelId}')">收起清单</button>`;
  mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
}
function reorderTasks(){state.taskReversed=!state.taskReversed;render();toast(state.taskReversed?'任务顺序已反转':'任务已恢复默认顺序');}
function openTeacherTask(task,trigger){
  if(!task?.id){toast('该任务暂无详情记录');return;}
  if(task.kind==='question')openQuestionDrawer(task.id,trigger);
  else if(task.kind==='assignment')openSubmissionDrawer(task.id);
  else if(task.kind==='reminder')openReminderDrawer(task.id,trigger);
}
function encodeTeacherTask(task){try{return encodeURIComponent(JSON.stringify(task));}catch{return '';}}
function openTeacherTaskEncoded(encoded,trigger){
  let task=null;
  try{task=JSON.parse(decodeURIComponent(encoded));}catch{task=null;}
  if(task)openTeacherTask(task,trigger);
}
function teacherCourseRows(key){const courseId=currentCourse()?.id;return(state.data[key]||[]).filter(row=>courseId&&String(row.course_id)===String(courseId));}
function openDashboardList(kind,trigger){
  const maps={
    courses:['我的课程',(state.data.courses||[]).map(c=>[c.name,c.code+' · '+c.term,'openCourseManager(\''+c.id+'\',this)','管理'])],
    materials:['已采用素材',(state.data.materials||[]).filter(m=>m.adopted).map(m=>[m.title,m.chapter,'showMaterial('+JSON.stringify(String(m.id))+',this)','查看'])],
    questions:['课程问题',(state.data.questions||[]).map(q=>[q.question,q.category+' · '+q.status,'openQuestionDrawer(\''+q.id+'\',this)','查看'])],
    tasks:['待办事项',(state.data.dashboard?.tasks||[]).map(task=>[task.title,task.kind==='reminder'?formatDateTime(task.detail):(task.detail||task.status),'openTeacherTaskEncoded(\''+encodeTeacherTask(task)+'\',this)','查看'])],
  };
  const [title,rows]=maps[kind]||['数据',[]];
  const body=`${rows.length?rows.map(row=>`<div class="notification-row"><div><b>${esc(row[0])}</b><p>${esc(row[1]||'')}</p></div>${row[2]?`<button class="btn btn-sm btn-ghost" onclick="event.stopPropagation();${row[2]}">${esc(row[3]||'查看')}</button>`:''}</div>`).join(''):'<div class="empty">暂无数据</div>'}`;
  openModal(esc(title),body,'<button class="btn btn-ghost" onclick="closeModal()">关闭</button>',{size:'lg',origin:trigger});
}
async function openSubmissionDrawer(id){
  const item=(state.data.assignments||[]).find(row=>row.submission_id===id);if(!item){toast('提交记录不存在');return;}
  let revisions=[],attachments=[],revisionError='',attachmentError='';
  try{revisions=(await api('/api/submissions/'+encodeURIComponent(id)+'/revisions')).items||[];}catch(error){revisionError=error.message||'版本读取失败';}
  try{attachments=await Files.list('submission',id);}catch(error){attachmentError=error.message||'附件读取失败';}
  openModal(esc('实践报告 · '+(item.student_name||item.title)),`${infoRows([['任务',esc(item.title)],['提交状态',submissionStatusBadge(item.submission_status||'not_submitted')],['当前版本',item.revision||1],['AI 分数',item.score??'—']])}<div class="drawer-section"><h3>报告内容</h3><p class="mat-detail-text">${esc(item.content||'')}</p></div>${attachmentError?`<div class="auth-error">附件读取失败：${esc(attachmentError)} <button class="btn btn-sm btn-ghost" onclick="openSubmissionDrawer('${esc(id)}')">重试</button></div>`:attachments.length?`<div class="drawer-section"><h3>附件</h3>${attachments.map(file=>`<a class="kb-link-row" href="${Files.downloadUrl(file.id)}" target="_blank">${esc(file.name)}</a>`).join('')}</div>`:''}${revisionError?`<div class="auth-error">版本读取失败：${esc(revisionError)} <button class="btn btn-sm btn-ghost" onclick="openSubmissionDrawer('${esc(id)}')">重试</button></div>`:revisions.length?`<div class="drawer-section"><h3>提交版本</h3>${revisions.map(r=>`<div class="notification-row"><div><b>第 ${r.revision} 版</b><p>${esc(formatDateTime(r.created_at))}</p></div></div>`).join('')}</div>`:''}<div class="auth-field"><label>教师复核意见</label><textarea id="finalFeedback" rows="3">${esc(item.feedback||'')}</textarea></div><div class="auth-field"><label>最终分数</label><input id="finalScore" type="number" min="0" max="100" value="${item.score??''}"></div><label class="check-row"><input id="publishGrade" type="checkbox" checked> 确认后发布成绩</label>`,`<button class="btn btn-ghost" onclick="reviewSubmission('${id}')">AI 验收</button><button class="btn btn-ghost" onclick="closeModal()">关闭</button><button class="btn btn-primary" onclick="finalizeSubmission('${id}')">教师终审并发布</button>`,{size:'lg'});
}
async function finalizeSubmission(id){
  try{const publish=$('#publishGrade').checked;await api('/api/submissions/'+encodeURIComponent(id)+'/finalize',{method:'POST',body:JSON.stringify({score:Number($('#finalScore').value),feedback:$('#finalFeedback').value.trim(),publish})});state.data=await DB.loadAll();render();closeModal();toast(publish?'教师终审完成，成绩已发布':'教师终审完成，成绩尚未发布');}
  catch(e){toast('终审失败：'+(e.message||'请重试'));}
}
function exportPrepReport(){
  const total=(state.data.students||[]).length;
  const questions=state.data.questions||[];
  const dashboard=state.data.dashboard||{rates:{}};
  const categories=[...new Set(questions.map(question=>question.category||'未分类'))];
  downloadFile('预习情况报告.html',htmlDoc('课前预习情况报告',`<p>覆盖学生 ${total} 人，累计提问 ${questions.length} 条。</p><table><tr><th>指标</th><th>数值</th><th>说明</th></tr><tr><td>按时预习率</td><td>${dashboard.rates?.preview||0}%</td><td>来自学习事件</td></tr><tr><td>累计提问</td><td>${questions.length} 条</td><td>${categories.join('、')||'暂无分类'}</td></tr><tr><td>待回答</td><td>${questions.filter(question=>question.status==='待回答').length} 条</td><td>建议课堂前集中讲解</td></tr></table>`));
}
function pushPrepFocus(){
  const current=teacherCurrentCourse();
  const cls=current.info.name||'当前班级';
  const chapters=[...new Set((KB?.chapters||[]).map(chapter=>typeof chapter==='string'?chapter:chapter.title).filter(Boolean))];
  if(!chapters.length){toast('课程知识库暂无可选章节');return;}
  openInfo('从课程知识库选择讲解重点 · '+cls,`
    <div class="auth-field"><label for="prepFocusChapter">知识库章节</label><select id="prepFocusChapter" onchange="previewPrepFocus()">${chapters.map(chapter=>`<option value="${esc(chapter)}">${esc(chapter)}</option>`).join('')}</select></div>
    <div id="prepFocusPreview"></div>`,
    `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary ml8" onclick="confirmPushPrep()">推送所选资料</button>`);
  previewPrepFocus();
}
function previewPrepFocus(){
  const chapter=$('#prepFocusChapter')?.value||'';
  const box=$('#prepFocusPreview');if(!box)return;
  const hits=retrieveKB(chapter,4).filter(passage=>passage.text&&passage.text.trim()).slice(0,2);
  box.innerHTML=hits.length?hits.map(passage=>`<div class="basis-hit"><div class="basis-tag">${esc(kbSourceLabel(passage))}</div><div class="mat-detail-text">${esc(passage.text.slice(0,700))}${passage.text.length>700?'…':''}</div></div>`).join(''):'<div class="small muted" style="padding:14px">该章节暂未检索到可推送的课程资料。</div>';
}
async function confirmPushPrep(){
  const courseId=requireCourseId();if(!courseId)return;
  const current=teacherCurrentCourse();
  const activeClass=current.info||{};
  const cls=activeClass.name||'当前班级';
  const chapter=$('#prepFocusChapter')?.value||'';
  const passages=retrieveKB(chapter,3).filter(passage=>passage.text&&passage.text.trim()).slice(0,2);
  if(!chapter||!passages.length){toast('当前章节没有可推送的知识库资料');return;}
  const detail=`课程知识库讲解重点：${chapter}\n\n${passages.map((passage,index)=>`【依据${index+1}·${kbSourceLabel(passage)}】\n${passage.text.slice(0,700)}`).join('\n\n')}`;
  try{
    if(!activeClass.id)throw new Error('未匹配到可推送的班级');
    const roster=await api(`/api/classes/${encodeURIComponent(activeClass.id)}/members`);
    if(!roster.items.length)throw new Error('当前班级暂无学生');
    await DB.add('reminders',{title:`课程资料讲解重点 · ${chapter}`,detail,schedule:new Date().toISOString(),enabled:true,kind:'reminder',course_id:courseId,recipient_mode:'custom',recipient_ids_json:roster.items.map(row=>row.id)});
    state.data=await DB.loadAll();render();toast('已创建定时通知任务，将推送至 '+cls);
  }catch(e){toast('推送失败：'+(e.message||'请重试'));}
  closeModal();
}
function openCreateTask(){
  openInfo('创建实践任务',`<div class="auth-field"><label>任务名称</label><input id="taskName" placeholder="如：共同富裕专题调研报告"></div><div class="auth-field"><label>适配章节</label><select id="taskChapter">${COURSE_CHAPTERS.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select></div><div class="auth-field"><label>提交要求</label><input id="taskReq" placeholder="如：2000-3000字，需结合课件理论"></div>`,
    `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary ml8" onclick="saveTask()">创建任务</button>`);
}
async function saveTask(){
  const title=($('#taskName')?.value||'').trim(),chapter=$('#taskChapter')?.value||'',req=($('#taskReq')?.value||'').trim();
  if(!title){toast('请填写任务名称');return;}
  const courseId=requireCourseId();if(!courseId)return;
  try{
    const row=await DB.add('assignments',{title,chapter,requirements:req,status:'published',course_id:courseId});
    (state.data.assignments||(state.data.assignments=[])).unshift({...row,id:row.id,assignment_id:row.id,title:row.title,chapter:row.chapter,requirements:row.requirements,status:row.status});
    closeModal();render();toast('实践任务已创建：'+title);
  }catch(e){toast('创建失败：'+(e.message||'请重试'));}
}
function practiceAssignment(){return(state.data.assignments||[]).find(item=>String(item.course_id)===String(currentCourse()?.id||''));}
function practiceRubric(){
  const configured=practiceAssignment()?.rubric;
  if(configured&&Object.keys(configured).length)return configured;
  const fallback=state.rubric&&Object.keys(state.rubric).length?state.rubric:state.data.meta?.defaultRubric;
  return fallback&&Object.keys(fallback).length?fallback:{理论依据:40,材料结合:30,论证逻辑:30};
}
function openRubricEditor(){
  const assignment=practiceAssignment();
  if(!assignment){toast('请先创建实践任务');return;}
  const cur=practiceRubric();
  openInfo('评分维度设置',`${Object.keys(cur).map(k=>`<div class="auth-field rubric-dimension" data-rubric-key="${esc(k)}"><label>${esc(k)}（%）</label><input class="rubric-weight" type="number" min="0" max="100" value="${Number(cur[k])||0}"></div>`).join('')}<div class="rubric-new-dimension"><input id="rubNewName" placeholder="新维度名称" maxlength="40"><input id="rubNewWeight" type="number" min="1" max="100" placeholder="权重"><button class="btn btn-ghost btn-sm" onclick="addRubricDimension()">添加维度</button></div>`,
    `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary ml8" onclick="saveRubric()">保存维度</button>`);
}
function addRubricDimension(){
  const name=$('#rubNewName')?.value.trim(),weight=Number($('#rubNewWeight')?.value);
  if(!name||!Number.isFinite(weight)||weight<1||weight>100){toast('请输入维度名称和 1–100 的权重');return;}
  if($$('.rubric-dimension').some(row=>row.dataset.rubricKey===name)){toast('该维度已存在');return;}
  $('#rubNewName').value='';$('#rubNewWeight').value='';
  $('#rubNewName').insertAdjacentHTML('beforebegin',`<div class="auth-field rubric-dimension" data-rubric-key="${esc(name)}"><label>${esc(name)}（%）</label><input class="rubric-weight" type="number" min="0" max="100" value="${weight}"></div>`);
}
async function saveRubric(){
  const assignment=practiceAssignment();
  if(!assignment){toast('请先创建实践任务');return;}
  const next={};$$('.rubric-dimension').forEach(row=>{next[row.dataset.rubricKey]=Math.max(0,Math.min(100,Number(row.querySelector('.rubric-weight')?.value)||0));});
  if(!Object.keys(next).length||Object.values(next).reduce((a,b)=>a+b,0)!==100){toast('评分维度合计必须为 100%');return;}
  try{await DB.update('assignments',assignment.assignment_id||assignment.id,{rubric:next});state.rubric=next;assignment.rubric=next;closeModal();render();toast('评分维度已保存，合计 '+Object.values(next).reduce((a,b)=>a+b,0)+'%');}
  catch(e){toast('保存失败：'+(e.message||'请重试'));}
}
async function reviewSubmission(id){
  openInfo('AI 验收中','<div class="small muted">正在分析报告结构、理论依据与材料结合度…</div>');
  try{
    const result=await api('/api/ai/review',{method:'POST',body:JSON.stringify({submissionId:id,rubric:practiceRubric()})});
    const demo=result.provider==='demo';
    openInfo(demo?'演示规则验收结果':'AI 验收结果',infoRows([['验收得分',(demo?'演示规则分：':'')+result.score+' 分'],['是否通过',result.passed?'通过':'需修改'],['发现问题',(result.issues||[]).map(x=>'· '+esc(x)).join('<br>')||'无'],['修改建议',(result.suggestions||[]).map(x=>'· '+esc(x)).join('<br>')||'无'],['说明',esc(result.summary||'AI 结果仅供教师复核')]]));
    state.data=await DB.loadAll();render();
  }catch(e){openInfo('AI 验收失败',`<div class="auth-error">${esc(e.message)}</div>`);}
}
async function analyzeCurrentPaper(){
  if(!state.paperData){toast('请先生成试卷');return;}
  openInfo('AI 试卷验收中','<div class="small muted">正在检查题量、题型、答案与表述规范…</div>');
  try{
    const result=await api('/api/ai/analyze-paper',{method:'POST',body:JSON.stringify({paper:state.paperData,paperId:state.currentPaperId||''})});
    openInfo(result.provider==='demo'?'演示规则试卷验收':'AI 试卷验收结果',infoRows([['验收结论',result.passed?'通过':'需修正'],['发现问题',(result.issues||[]).map(x=>'· '+esc(x)).join('<br>')||'无'],['改进建议',(result.suggestions||[]).map(x=>'· '+esc(x)).join('<br>')||'无']]));
  }catch(e){openInfo('AI 试卷验收失败',`<div class="auth-error">${esc(e.message)}</div>`);}
}
async function showCoursewareDiff(){
  const kb=(typeof KB!=='undefined'&&KB)?KB:null,meta=kb?.meta||{};
  let documents=[],documentError='';try{documents=(await api('/api/knowledge/documents')).items||[];}catch(error){documentError=error.message||'知识版本读取失败';}
  openDrawer('课程知识来源与版本',`${infoRows([['知识来源',esc(meta.source||'课程资料')],['章节数量',(kb?.chapters||[]).length+' 章'],['课件页数',(meta.slides||0)+' 页'],['来源文档',(meta.documents||0)+' 份'],['检索片段',(kb?.passages||[]).length+' 条'],['学生问题',(meta.questions||0)+' 题'],['教学参考',(meta.reports||0)+' 份']])}<div class="drawer-section"><h3>版本记录</h3>${documentError?`<div class="auth-error">${esc(documentError)} <button class="btn btn-sm btn-ghost" onclick="showCoursewareDiff()">重试</button></div>`:documents.length?documents.map(doc=>{const types={courseware:'课件',textbook:'教材',syllabus:'课程标准',question:'问题清单',teaching_reference:'教学参考'};return `<div class="notification-row"><div><b>${esc(doc.title)}</b><p>${esc(types[doc.source_type]||'其他资料')} · 版本 ${esc(doc.version||'—')} · ${esc(doc.status==='active'?'生效':'归档')} · ${doc.passages?.length||0} 个片段</p></div></div>`;}).join(''):'<p class="small muted">暂无版本记录</p>'}</div><button class="btn btn-primary" onclick="closeDrawer();navigateTo('t-knowledge')">管理知识库</button>`);
}
function remindAbsentees(){
  if(typeof learningStore==='undefined'){toast('补学模块尚未加载');return;}
  learningStore.tabs.teacher='remedial';navigateTo('t-learning');
  toast('补学任务状态来自服务端；不会额外创建重复的通用提醒');
}
function exportSummaryDoc(){
  const topics=state.data.analytics?.topics||[];
  const rows=topics.length?topics.map(topic=>`<tr><td>${esc(topic.name)}</td><td>${topic.count}</td><td>根据问题分类统计</td><td>结合课堂反馈调整讲解</td></tr>`).join(''):'<tr><td colspan="4">暂无问题数据</td></tr>';
  downloadFile('专题教学效果自评.html',htmlDoc('专题教学效果自评',`<table><tr><th>专题</th><th>提问数</th><th>数据口径</th><th>教学建议</th></tr>${rows}</table>`));
}
async function refreshPortrait(){state.data=await DB.loadAll();render();toast('画像数据已刷新 · '+new Date().toLocaleTimeString('zh-CN'));}
function genTermStats(trigger){
  const students=(state.data.students||[]).length;
  const attends=state.data.attendance||[];
  const seats=attends.reduce((s,a)=>s+a.a,0),present=attends.reduce((s,a)=>s+a.p,0);
  const rate=seats?(present/seats*100).toFixed(1):'—',panelId=inlineDisclosureId('term-stats','main');
  const body=`<div class="small bold mb8">学期统计表 · 教学数据</div>${infoRows([['在读学生',students+' 人 / '+attendClasses().length+' 个行政班'],['考勤记录',attends.length+' 次，应到 '+seats+' 人次，实到 '+present+' 人次'],['平均到课率',rate+'%'],['AI 答疑记录',(state.data.chat_logs||[]).length+' 条'],['素材与题目',(teacherCourseRows('materials')).length+' 条素材 / '+(teacherCourseRows('question_bank')).length+' 道单题 / '+(teacherCourseRows('papers')).length+' 份试卷']])}<button class="btn btn-ghost btn-sm mt12" onclick="closeInlineDisclosure('${panelId}')">收起统计</button>`;
  mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
}
async function refreshTermStats(){state.data=await DB.loadAll();render();toast('统计表数据已刷新');}
function exportTermReport(){
  const students=(state.data.students||[]).length;
  downloadFile('学期教学报告.html',htmlDoc('学期教学报告',`<p>本学期覆盖 ${students} 名学生，接入 ${(teacherCourseRows('materials')).length} 条时政素材、${(teacherCourseRows('question_bank')).length} 道单题、${(teacherCourseRows('papers')).length} 份试卷。</p><p>全部数据按教师账号隔离，学生身份采用「同学+学号后四位」脱敏标识。</p>`));
}

/* ================= 教师端页面 ================= */
PAGES_T['t-home']=function(){
  const dashboard=state.data.dashboard||{counts:{},rates:{},tasks:[]};
  const counts=dashboard.counts||{},rates=dashboard.rates||{},tasks=dashboard.tasks||[];
  const {course,info:cls,sessionClasses,session,label,detail}=teacherCurrentCourse();
  const now=new Date();
  const dateText=now.toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric',weekday:'long'});
  const orderedTasks=state.taskReversed?[...tasks].reverse():tasks;
  const ratesView=[['课前预习',rates.preview||0],['课堂参与',rates.participation||0],['实践完成',rates.practice||0],['问题答复',rates.response||0]];
  return `${head('教学工作台',dateText,`
    <button class="btn btn-ghost" onclick="navigateTo('t-ai')">${ico('spark')}AI教研</button>
    <button class="btn btn-ghost" onclick="refreshHome()">${ico('refresh')}刷新</button>
    <button class="btn btn-ghost" onclick="goVoiceRecord()">${ico('edit')}记录课堂进度</button>
    <button class="btn btn-primary" onclick="openCurrentCourseAttendance()">${ico('check')}课堂点名</button>`)}
  <section class="course-hero" aria-label="当前授课课程">
    <div class="course-hero-copy"><div class="eyebrow">${esc(label)} · ${esc(course.code||cls.course||'课程未设置')}</div>
      <h2>${esc(course.name||cls.course||'尚未分配课程')}</h2>
      <p>${esc(detail)}</p>
      ${sessionClasses.length?`<div class="course-class-statuses">${sessionClasses.map(item=>`<span><b>${esc(item.name)}</b><em>${esc(label)}</em></span>`).join('')}</div>`:''}
      <div class="course-hero-actions"><button class="btn btn-light" onclick="openCourseManager('${esc(course.id||cls.course_id||'')}',this)">课程与班级</button><button class="btn btn-quiet-light" onclick="navigateTo('t-preview')">查看课前问题 <span>${Number(counts.questions||0)}</span></button>${session&&sessionClasses.length?`<button class="btn btn-quiet-light" onclick="openCurrentCourseAttendance()">本次课点名</button>`:''}</div>
    </div>
    <div class="course-hero-meta"><span>${esc(course.term||'学期待配置')}</span><strong>${esc(session?.location||'上课地点待定')}</strong></div>
  </section>
  <div class="stat-grid stat-grid-compact">
    <button type="button" class="stat-card clickable" onclick="openDashboardList('courses',this)"><span class="stat-label">课程</span><span class="stat-value">${Number(counts.courses||0)}<small>门</small></span><span class="stat-trend">课程与班级</span></button>
    <button type="button" class="stat-card clickable" onclick="openDashboardList('materials',this)"><span class="stat-label">已采用素材</span><span class="stat-value">${Number(counts.materials||0)}<small>条</small></span><span class="stat-trend">备课素材</span></button>
    <button type="button" class="stat-card clickable" onclick="openDashboardList('questions',this)"><span class="stat-label">预习问题</span><span class="stat-value">${Number(counts.questions||0)}<small>条</small></span><span class="stat-trend">查看与回复</span></button>
    <button type="button" class="stat-card clickable" onclick="openDashboardList('tasks',this)"><span class="stat-label">待办事项</span><span class="stat-value">${orderedTasks.length}<small>项</small></span><span class="stat-trend">查看全部</span></button>
  </div>
  <div class="grid-7-5 dashboard-grid">
    <section class="panel"><div class="panel-head"><div class="panel-title">待处理事项 <span class="sub">${orderedTasks.length} 项</span></div><button type="button" class="btn btn-sm btn-ghost" onclick="reorderTasks()">${state.taskReversed?'恢复顺序':'反转顺序'}</button></div>
      <div class="panel-body tight">${orderedTasks.length?orderedTasks.map(task=>`<div class="list-row clickable" onclick="openTeacherTaskEncoded('${encodeTeacherTask(task)}',this)"><span class="lr-mark ${task.status==='待处理'?'red':''}"></span><div class="lr-main"><div class="lr-title">${esc(task.title)}</div><div class="lr-sub">${esc(task.kind==='reminder'?formatDateTime(task.detail):(task.detail||''))}</div></div><span class="tag ${task.status==='待处理'?'red':task.status==='已开启'?'green':'blue'}">${esc(statusLabel(task.status))}</span></div>`).join(''):'<div class="empty">暂无待办事项</div>'}
      </div>
    </section>
    <section class="panel"><div class="panel-head"><div class="panel-title">班级学习情况</div><button class="btn btn-sm btn-ghost" onclick="navigateTo('t-analytics')">详细学情 →</button></div><div class="panel-body">
      <div class="learning-score"><strong>${Number(dashboard.attendanceRate||0).toFixed(1)}<small>%</small></strong><span>平均到课率</span></div>
      <div id="dashboardRatesChart" class="workspace-chart" role="img" aria-label="班级学习情况：${ratesView.map(([name,value])=>name+' '+Number(value)+'%').join('，')}"></div>
      <div class="dashboard-shortcuts"><button onclick="navigateTo('t-ai')">${ico('spark')}AI教研</button><button onclick="navigateTo('t-calendar')">${ico('calendar')}课表与安排</button><button onclick="navigateTo('t-learning')">${ico('book')}视频与研学</button><button onclick="navigateTo('t-analytics')">${ico('chart')}学情分析</button></div>
    </div></section>
  </div>`;
};
function mountDashboardRatesChart(){
  const rates=state.data.dashboard?.rates||{};
  const rows=[['课前预习',rates.preview||0],['课堂到课',rates.participation||0],['作业复核',rates.practice||0],['问题答复',rates.response||0]];
  mountWorkspaceChart('dashboardRatesChart',{
    animationDuration:500,
    animationEasing:'cubicOut',
    grid:{left:8,right:8,top:28,bottom:8,containLabel:true},
    tooltip:vizTooltip({trigger:'axis',valueFormatter:value=>value+'%'}),
    xAxis:{type:'category',data:rows.map(row=>row[0]),axisTick:{show:false},axisLine:{lineStyle:{color:VIZ_THEME.axis}},axisLabel:{color:VIZ_THEME.ink2,fontSize:13,margin:12}},
    yAxis:{type:'value',min:0,max:100,interval:25,axisLine:{show:false},axisTick:{show:false},axisLabel:{color:VIZ_THEME.ink3,fontSize:12,formatter:'{value}%'},splitLine:{lineStyle:{color:VIZ_THEME.grid,type:'solid'}}},
    series:[{name:'达成率',type:'bar',data:rows.map(row=>Math.max(0,Math.min(100,Number(row[1])||0))),barWidth:'61%',showBackground:true,backgroundStyle:{color:VIZ_THEME.track,borderRadius:[4,4,0,0]},itemStyle:{color:VIZ_THEME.primary,borderRadius:[4,4,0,0]},emphasis:{itemStyle:{color:'#8e1f1a'}},label:{show:true,position:'top',distance:6,color:VIZ_THEME.ink,fontSize:12,fontWeight:600,formatter:'{c}%'}}]
  });
}
AFTER['t-home']=mountDashboardRatesChart;
const SYSTEM_PROGRESS='你是高校思政课教学进度记录助手。请把教师的口语记录抽取为 JSON 数组，每个元素仅含 class、chapter、status 三个字段；status 只能是「已完成」「下次课」「待补齐」之一。只输出 JSON 数组，不要解释、不要 Markdown 代码块。';
function speechSupported(){return !!(window.SpeechRecognition||window.webkitSpeechRecognition);}
function setVoiceStatus(msg){const el=$('#voiceStatus');if(el)el.textContent=msg;}
function updateVoiceBtn(recording){
  const btn=$('#voiceBtn');if(!btn)return;
  btn.innerHTML=ico('mic')+(recording?' 停止输入':' 语音输入');
  btn.classList.toggle('btn-recording',recording);
}
let voiceMeterStream=null,voiceMeterContext=null,voiceMeterAnalyser=null,voiceMeterFrame=0,voiceMeterToken=0,voiceRecognitionFailed=false;
function drawVoiceWave(data){
  const canvas=$('#voiceWave');if(!canvas)return;
  const width=Math.max(1,canvas.clientWidth||96),height=Math.max(1,canvas.clientHeight||28);
  const dpr=Math.max(1,window.devicePixelRatio||1);
  const pixelWidth=Math.round(width*dpr),pixelHeight=Math.round(height*dpr);
  if(canvas.width!==pixelWidth||canvas.height!==pixelHeight){canvas.width=pixelWidth;canvas.height=pixelHeight;}
  const ctx=canvas.getContext('2d');if(!ctx)return;
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,width,height);
  const count=18,gap=2,barWidth=Math.max(2,(width-gap*(count-1))/count);
  const values=[];
  for(let i=0;i<count;i+=1){
    if(!data?.length){values.push(0);continue;}
    const from=Math.floor(Math.pow(i/count,1.5)*data.length);
    const to=Math.max(from+1,Math.floor(Math.pow((i+1)/count,1.5)*data.length));
    let sum=0;
    for(let j=from;j<to&&j<data.length;j+=1)sum+=data[j];
    values.push(Math.min(1,(sum/Math.max(1,to-from))/140));
  }
  ctx.fillStyle=getComputedStyle(canvas).color||'#a43b34';
  for(let i=0;i<count;i+=1){
    const level=values[i],barHeight=data?.length?Math.max(2,level*(height-4)):2;
    const x=i*(barWidth+gap),y=(height-barHeight)/2,radius=Math.min(barWidth/2,2);
    ctx.globalAlpha=data?.length?0.35+level*0.65:0.18;
    ctx.beginPath();
    if(ctx.roundRect)ctx.roundRect(x,y,barWidth,barHeight,radius);else ctx.rect(x,y,barWidth,barHeight);
    ctx.fill();
  }
  ctx.globalAlpha=1;
}
function stopVoiceMeter(){
  voiceMeterToken+=1;
  if(voiceMeterFrame){cancelAnimationFrame(voiceMeterFrame);voiceMeterFrame=0;}
  if(voiceMeterStream)voiceMeterStream.getTracks().forEach(track=>track.stop());
  voiceMeterStream=null;voiceMeterAnalyser=null;
  if(voiceMeterContext){voiceMeterContext.close().catch(()=>{});voiceMeterContext=null;}
  const meter=$('#voiceMeter');
  if(meter){meter.dataset.active='false';meter.setAttribute('aria-label','麦克风实时语音波形，未启动');}
  drawVoiceWave(null);
}
async function startVoiceMeter(){
  if(voiceMeterStream)return;
  if(!navigator.mediaDevices?.getUserMedia){setVoiceStatus('当前浏览器不支持麦克风波形，请直接输入文字');return;}
  const token=++voiceMeterToken;
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    const AudioCtor=window.AudioContext||window.webkitAudioContext;
    if(token!==voiceMeterToken||!AudioCtor){stream.getTracks().forEach(track=>track.stop());return;}
    const context=new AudioCtor();
    if(context.state==='suspended')await context.resume();
    const analyser=context.createAnalyser();
    analyser.fftSize=128;
    analyser.smoothingTimeConstant=.72;
    analyser.minDecibels=-90;
    analyser.maxDecibels=-10;
    context.createMediaStreamSource(stream).connect(analyser);
    if(token!==voiceMeterToken){stream.getTracks().forEach(track=>track.stop());await context.close().catch(()=>{});return;}
    voiceMeterStream=stream;voiceMeterContext=context;voiceMeterAnalyser=analyser;
    const meter=$('#voiceMeter');
    if(meter){meter.dataset.active='true';meter.setAttribute('aria-label','麦克风实时语音波形，正在采集');}
    const data=new Uint8Array(analyser.frequencyBinCount);
    const tick=()=>{
      if(!voiceMeterAnalyser||token!==voiceMeterToken)return;
      voiceMeterAnalyser.getByteFrequencyData(data);
      drawVoiceWave(data);
      voiceMeterFrame=requestAnimationFrame(tick);
    };
    cancelAnimationFrame(voiceMeterFrame);
    tick();
  }catch(error){
    if(token===voiceMeterToken)stopVoiceMeter();
    setVoiceStatus(error?.name==='NotAllowedError'?'麦克风权限被拒绝，无法显示实时波形':'麦克风波形启动失败：'+(error?.message||'请检查麦克风'));
  }
}
function startVoiceRecord(){
  const ta=$('#voiceTranscript');
  if(!speechSupported()){
    setVoiceStatus('当前浏览器不支持语音识别，请直接在下方输入文字（推荐使用 Chrome 或 Edge 浏览器）。');
    const btn=$('#voiceBtn');if(btn)btn.disabled=true;
    if(ta)ta.focus();
    return;
  }
  if(voiceRecording)return;
  voiceFinalText=ta&&ta.value.trim()?ta.value.trim()+'\n':'';
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  voiceRecognition=new SR();
  voiceRecognition.lang='zh-CN';
  voiceRecognition.continuous=true;
  voiceRecognition.interimResults=true;
  voiceRecognition.maxAlternatives=1;
  voiceRecognition.onstart=function(){voiceRecording=true;voiceRecognitionFailed=false;updateVoiceBtn(true);setVoiceStatus('正在聆听…请说出本次课的班级、章节和进度');void startVoiceMeter();};
  voiceRecognition.onresult=function(ev){
    let interim='';
    for(let i=ev.resultIndex;i<ev.results.length;i++){
      const r=ev.results[i];
      if(r.isFinal)voiceFinalText+=r[0].transcript;
      else interim+=r[0].transcript;
    }
    if(ta)ta.value=(voiceFinalText+interim).trim();
  };
  voiceRecognition.onerror=function(ev){
    const map={'not-allowed':'麦克风权限被拒绝，请在浏览器地址栏允许麦克风后重试','no-speech':'没有识别到语音，请靠近麦克风再试',network:'语音识别需要联网，请检查网络后重试'};
    const msg=map[ev.error]||('语音识别出错：'+ev.error);
    voiceRecognitionFailed=true;setVoiceStatus(msg);toast(msg);stopVoiceMeter();
  };
  voiceRecognition.onend=function(){voiceRecording=false;updateVoiceBtn(false);stopVoiceMeter();if(!voiceRecognitionFailed)setVoiceStatus('语音输入已停止，文字已填入输入框，可修改后点击「智能解析」');};
  try{voiceRecognition.start();}
  catch(e){setVoiceStatus('无法启动录音：'+(e.message||'请重试'));}
}
function stopVoiceRecord(){if(voiceRecognition&&voiceRecording)voiceRecognition.stop();stopVoiceMeter();}
function toggleVoiceRecord(){if(voiceRecording)stopVoiceRecord();else startVoiceRecord();}
function goVoiceRecord(){
  if(state.page!=='t-class'){navigateTo('t-class');}
  setTimeout(startVoiceRecord,0);
}
function parseProgressJSON(text){
  let s=String(text||'').trim().replace(/^```(?:json)?\s*/i,'').replace(/```\s*$/,'');
  const a=s.indexOf('['),b=s.lastIndexOf(']');
  if(a<0||b<0)throw new Error('解析结果格式异常');
  const arr=JSON.parse(s.slice(a,b+1));
  if(!Array.isArray(arr))throw new Error('解析结果不是列表');
  return arr.map(x=>({class:String(x.class||x['班级']||'').trim(),chapter:String(x.chapter||x['章节']||'').trim(),status:String(x.status||x['状态']||'待补齐').trim()})).filter(r=>r.class&&r.chapter).slice(0,12);
}
function localProgressRows(text){
  const source=String(text||'');
  const classes=(state.data.classes||[]).filter(item=>String(item.course_id)===String(state.courseId)).map(item=>item.name).filter(Boolean);
  const classMatch=/([\u4e00-\u9fa5A-Za-z0-9]{1,24}班)/.exec(source);
  const chapterMatch=/(第[一二三四五六七八九十百零\d]+章|导论|绪论)/.exec(source);
  if(!chapterMatch)return [];
  const status=/完成|讲完|结束/.test(source)?'已完成':/下次|下节/.test(source)?'下次课':'待补齐';
  return [{class:classes.find(name=>source.includes(name))||classMatch?.[1]||classes[0]||'当前班级',chapter:chapterMatch[1],status}];
}
async function analyzeVoiceTranscript(){
  const ta=$('#voiceTranscript'),text=ta?ta.value.trim():'';
  if(!text){toast('请先录音或输入记录内容');return;}
  setVoiceStatus('正在识别并整理文字…');
  try{
    let rows=[];
    if(state.aiProvider==='demo'){
      rows=localProgressRows(text);
    }else{
      try{
        const out=await askLLM(SYSTEM_PROGRESS,[{role:'user',content:text}]);
        rows=parseProgressJSON(out);
      }catch(aiError){rows=localProgressRows(text);}
    }
    if(!rows.length)throw new Error('未识别到章节，请按“某班 第X章 已完成/下次课”格式填写后重试');
    voiceDraft=rows;
    renderProgressDraft();
    setVoiceStatus('已解析 '+voiceDraft.length+' 条进度记录，请核对后点击「确认入库」'+(state.aiProvider==='demo'?'（演示模式本地规则解析）':''));
    toast('解析完成，共 '+voiceDraft.length+' 条');
  }catch(e){
    setVoiceStatus('解析失败：'+(e.message||'请稍后重试'));
    toast('解析失败：'+(e.message||'请检查文字内容后重试'));
  }
}
function renderProgressDraft(){
  const box=$('#progressParseBody');if(!box)return;
  if(!voiceDraft.length){box.innerHTML='';return;}
  const opts=[['已完成','已完成'],['下次课','下次课'],['待补齐','待补齐']];
  box.innerHTML=`<div class="small bold mt16">解析结果（可直接修改）</div>
    <table class="mt8"><thead><tr><th>班级</th><th>章节</th><th>状态</th></tr></thead><tbody>
    ${voiceDraft.map((r,i)=>`<tr>
      <td><input id="pr_cls_${i}" value="${esc(r.class)}"></td>
      <td><input id="pr_ch_${i}" value="${esc(r.chapter)}"></td>
      <td><select id="pr_st_${i}">${opts.map(([v,n])=>`<option value="${v}" ${r.status===v?'selected':''}>${n}</option>`).join('')}</select></td>
    </tr>`).join('')}
    </tbody></table>`;
}
async function saveProgressDraft(){
  const rows=voiceDraft.map((_,i)=>({
    class:($('#pr_cls_'+i)||{}).value||'',
    chapter:($('#pr_ch_'+i)||{}).value||'',
    status:($('#pr_st_'+i)||{}).value||'待补齐'
  })).filter(r=>r.class.trim()&&r.chapter.trim());
  if(!rows.length){toast('请先解析或填写至少一条进度记录');return;}
  const courseId=requireCourseId();if(!courseId)return;
  const payload={type:'progress',chapter:'',payload:rows,course_id:courseId};
  try{
    const row=await DB.add('learning_events',payload);
    (state.data.chat_logs||(state.data.chat_logs=[])).unshift({id:row.id,kind:'progress',role:'teacher',content:JSON.stringify(rows),created_at:row.created_at});
    renderProgressHistory();
    toast('进度记录已保存');
  }catch(e){toast('保存失败：'+(e.message||'请稍后重试'));}
}
function progressStatusBadge(status){
  const tones={'已完成':'green','下次课':'gold','待补齐':'red'};
  return `<span class="tag ${tones[status]||'gray'}">${esc(statusLabel(status,{fallback:'待补齐'}))}</span>`;
}
function progressHistoryItems(log){
  if(!log)return [];
  try{const parsed=JSON.parse(log.content);return (Array.isArray(parsed)?parsed:(parsed?.rows||[])).filter(item=>item&&typeof item==='object');}
  catch{return [];}
}
function renderProgressHistory(){
  const box=$('#progressHistory');if(!box)return;
  const courseId=currentCourse()?.id||'';
  const logs=(state.data.chat_logs||[]).filter(l=>l&&l.kind==='progress'&&(!courseId||!l.course_id||String(l.course_id)===String(courseId)));
  if(!logs.length){box.innerHTML='<div class="small muted mt16">暂无历史进度记录。</div>';return;}
  box.innerHTML=`<div class="small bold mt16">历史进度记录</div>`+logs.map(l=>{
    const items=progressHistoryItems(l);
    const dt=l.created_at?String(l.created_at).replace('T',' ').slice(0,16):'';
    const rows=items.length?`<div class="progress-history-items">${items.map(x=>`<div class="progress-history-item"><span class="progress-history-class">${esc(x.class||'未标注班级')}</span><span class="progress-history-chapter">${esc(x.chapter||'未标注章节')}</span>${progressStatusBadge(x.status)}</div>`).join('')}</div>`:'<span class="small muted">无有效进度内容</span>';
    return `<div class="list-row clickable progress-history-row" role="button" tabindex="0" onclick="openProgressHistoryItem('${esc(l.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openProgressHistoryItem('${esc(l.id)}')}"><span class="lr-mark"></span><div class="lr-main">
      <div class="lr-title">${items.length} 条进度更新${dt?' · '+esc(dt):''}</div>
      <div class="lr-sub">${rows}</div>
    </div><div class="lr-act"><span class="small muted">查看 / 编辑</span></div></div>`;
  }).join('');
}
function progressHistoryStatusOptions(current){
  const options=['已完成','下次课','待补齐'].filter((value,index,list)=>list.indexOf(value)===index);
  if(current&&!options.includes(current))options.unshift(current);
  return options.map(value=>`<option value="${esc(value)}" ${value===current?'selected':''}>${esc(statusLabel(value,{fallback:value}))}</option>`).join('');
}
function progressHistoryEditRow(row={}){
  return `<div class="progress-edit-row" data-progress-row>
    <label>班级<input data-progress-class maxlength="120" value="${esc(row.class||'')}" placeholder="如：物联2401班"></label>
    <label>章节<input data-progress-chapter maxlength="240" value="${esc(row.chapter||'')}" placeholder="如：第四章 坚持以人民为中心"></label>
    <label>状态<select data-progress-status>${progressHistoryStatusOptions(row.status||'已完成')}</select></label>
    <button type="button" class="btn btn-ghost btn-sm" onclick="removeProgressHistoryRow(this)">移除</button>
  </div>`;
}
function addProgressHistoryRow(){
  const root=$('#progressHistoryEditRows');if(!root)return;
  root.insertAdjacentHTML('beforeend',progressHistoryEditRow());
  root.lastElementChild?.querySelector('[data-progress-class]')?.focus();
}
function removeProgressHistoryRow(button){
  button?.closest('[data-progress-row]')?.remove();
}
function openProgressHistoryItem(id){
  const log=(state.data.chat_logs||[]).find(item=>String(item.id)===String(id)&&item.kind==='progress');
  if(!log)return toast('进度记录不存在，请刷新后重试');
  const items=progressHistoryItems(log);
  openModal('进度记录 · 查看与编辑',`<div class="small muted mb12">${log.created_at?esc(formatDateTime(log.created_at)):'记录时间未知'} · 共 ${items.length} 条</div><div id="progressHistoryEditRows" class="progress-edit-list">${items.map(item=>progressHistoryEditRow(item)).join('')}</div><button type="button" class="btn btn-ghost btn-sm mt8" onclick="addProgressHistoryRow()">${ico('plus')}添加一条进度</button>`,
    `<button type="button" class="btn btn-danger" onclick="deleteProgressHistoryItem('${esc(log.id)}')">删除整条记录</button><button type="button" class="btn btn-ghost" onclick="closeModal()">取消</button><button type="button" class="btn btn-primary" onclick="saveProgressHistoryItem('${esc(log.id)}')">保存修改</button>`,{size:'lg'});
}
function collectProgressHistoryRows(){
  return $$('#progressHistoryEditRows [data-progress-row]').map(row=>({
    class:(row.querySelector('[data-progress-class]')?.value||'').trim(),
    chapter:(row.querySelector('[data-progress-chapter]')?.value||'').trim(),
    status:row.querySelector('[data-progress-status]')?.value||'待补齐',
  })).filter(row=>row.class||row.chapter||row.status);
}
async function saveProgressHistoryItem(id){
  const rows=collectProgressHistoryRows();
  if(!rows.length)return toast('请至少保留一条进度记录');
  const invalid=rows.find(row=>!row.class||!row.chapter);
  if(invalid)return toast('班级和章节都必须填写');
  try{
    await DB.update('learning_events',id,{payload:rows});
    closeModal();state.data=await DB.loadAll();render();toast('进度记录已更新');
  }catch(error){toast('保存失败：'+(error.message||'请重试'));}
}
async function deleteProgressHistoryItem(id){
  if(!await appConfirm({title:'删除进度记录',message:'删除后，学生端对应的章节进度也会随之更新。确定删除整条记录吗？',confirmText:'删除记录',danger:true}))return;
  try{
    await DB.remove('learning_events',id);
    closeModal();state.data=await DB.loadAll();render();toast('进度记录已删除');
  }catch(error){toast('删除失败：'+(error.message||'请重试'));}
}


const COURSE_STATUS_LABELS={active:'进行中',completed:'已结课',archived:'已归档',draft:'未发布'};
function courseStatusLabel(status){return COURSE_STATUS_LABELS[status]||'状态待配置';}
PAGES_T['t-class']=function(){
  const courses=state.data.courses||[];
  return `
${head('课程与班级','',`
  <button class="btn btn-primary" onclick="openAddCourse()">${ico('plus')}新增课程</button>`)}
<div class="grid-3">
  ${courses.length?courses.map((c,i)=>{
    return `<div class="panel clickable course-card" onclick="openCourseManager('${c.id}',this)"><div class="panel-body">
      <div class="course-card-head"><div class="course-card-title">${esc(c.name)}</div><span class="tag ${c.status==='active'?'red':c.status==='completed'?'green':'gray'}">${esc(courseStatusLabel(c.status))}</span></div>
      <div class="small muted mt8">${esc(c.code||'—')} · ${esc(c.schedule||'未设置时间')}</div>
      <div class="divider"></div>
      <div class="small muted">学期</div><div class="bold mt8">${esc(c.term||'—')}</div>
      <div class="progress mt8"><i style="--p:${Number(c.progress)||0}"></i></div>
      <div class="card-actions mt8 course-card-actions"><span class="small muted">教学进度 ${Number(c.progress)||0}%</span><div>
        <button class="btn btn-sm btn-ghost" onclick="event.stopPropagation();openCourseManager('${c.id}',this)">管理</button>
        <details class="card-menu" onclick="event.stopPropagation()"><summary aria-label="更多课程操作"><span>更多</span>${ico('chevron')}</summary><div class="card-menu-menu"><button class="danger" onclick="event.stopPropagation();removeCourseRow('${c.id}')">删除课程</button></div></details>
      </div></div>
    </div></div>`;}).join(''):`<div class="panel"><div class="panel-body">${emptyState({icon:'book',title:'暂无课程',description:'点击右上角“新增课程”创建第一门课程。',action:'<button class="btn btn-primary btn-sm" onclick="openAddCourse()">新增课程</button>'})}</div></div>`}
</div>
<div class="grid-2 class-dashboard-grid">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>定时提醒设置</div><button class="btn btn-sm btn-ghost" onclick="openReminderDrawer('',this)">新增</button></div><div class="panel-body">
    ${(state.data.reminders||[]).length?state.data.reminders.map(reminder=>{const scheduleText=reminder.schedule||reminder.detail||'未设置时间';const displaySchedule=/^\d{4}-\d{2}-\d{2}/.test(scheduleText)?formatDateTime(scheduleText):scheduleText;return `<div class="list-row clickable" onclick="openReminderDrawer('${reminder.id}',this)"><span class="lr-mark ${reminder.enabled?'red':''}"></span><div class="lr-main"><div class="lr-title">${esc(reminder.title)}</div><div class="lr-sub">${esc(displaySchedule)}</div></div><span class="tag ${reminder.enabled?'green':'gray'}">${reminder.enabled?'已开启':'已暂停'}</span></div>`;}).join(''):'<div class="small muted" style="padding:20px;text-align:center">暂无提醒配置</div>'}
  </div></div>
  <div class="panel voice-record-panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>对话式记录</div></div><div class="panel-body">
    <div class="voice-composer">
      <textarea id="voiceTranscript" rows="4" placeholder="例如：某班今天讲完了中国式现代化的特征，下节课开始讲本质要求"></textarea>
      <div class="voice-composer-toolbar">
        <button class="btn btn-ghost btn-sm" id="voiceBtn" onclick="toggleVoiceRecord()">${ico('mic')}语音输入</button>
        <div class="voice-meter" id="voiceMeter" data-active="false" role="img" aria-label="麦克风实时语音波形，未启动" title="麦克风实时语音波形"><canvas id="voiceWave" width="180" height="48" aria-hidden="true"></canvas></div>
        <span class="spacer"></span>
        <button class="btn btn-ghost btn-sm" onclick="analyzeVoiceTranscript()">${ico('spark')}智能解析</button>
        <button class="btn btn-primary btn-sm" onclick="saveProgressDraft()">${ico('check')}确认入库</button>
      </div>
      <div class="voice-status" id="voiceStatus" role="status">点击「语音输入」开始，右侧波形会随麦克风实时变化；也可以直接输入。</div>
    </div>
    <div id="progressParseBody"></div>
    <div id="progressHistory" class="voice-history"></div>
  </div></div>
</div>`;};
AFTER['t-class']=function(){ renderProgressDraft(); renderProgressHistory(); updateCourseCardMarquees(); if(!voiceRecording)drawVoiceWave(null); };

function openPreviewStudents(trigger){
  const rows=(state.data.students||[]).map(s=>[s.n,s.c+' · 学号 '+s.s,'','']),panelId=inlineDisclosureId('preview-students','main');
  const body=`<div class="small bold mb8">预习参与学生</div>${rows.length?rows.map(row=>`<div class="notification-row"><div><b>${esc(row[0])}</b><p>${esc(row[1])}</p></div></div>`).join(''):'<div class="empty">暂无学生</div>'}<button class="btn btn-ghost btn-sm mt12" onclick="closeInlineDisclosure('${panelId}')">收起名单</button>`;
  mountInlineDisclosure(panelId,trigger,body,{toggle:Boolean(trigger)});
}
PAGES_T['t-preview']=function(){
  const questions=state.data.questions||[];
  const dashboard=state.data.dashboard||{counts:{},rates:{}};
  const topics=state.data.analytics?.topics||[];
  const anonymous=questions.filter(question=>question.anonymous).length;
  const pending=questions.filter(question=>question.status==='待回答');
  return `
${head('课前学情','',`
  <button class="btn btn-ghost" onclick="exportPrepReport()">${ico('download')}导出报告</button>
  <button class="btn btn-primary" onclick="pushPrepFocus()">${ico('send')}推送讲解重点</button>`)}
<div class="stat-grid">
  <div class="stat-card clickable" onclick="openPreviewStudents(this)"><div class="stat-top"><span class="stat-label">预习参与人数</span><span class="stat-ico">${ico('users')}</span></div><div class="stat-value">${dashboard.counts?.previewStudents||0}<small>/${(state.data.students||[]).length}</small></div><div class="stat-trend">点击查看学生名单 →</div></div>
  <div class="stat-card clickable" onclick="openDashboardList('questions',this)"><div class="stat-top"><span class="stat-label">累计提问</span><span class="stat-ico">${ico('chat')}</span></div><div class="stat-value">${questions.length}<small>个</small></div><div class="stat-trend">匿名提问 <b>${anonymous} 个</b></div></div>
  <div class="stat-card clickable" onclick="openDashboardList('questions',this)"><div class="stat-top"><span class="stat-label">问题分类</span><span class="stat-ico">${ico('target')}</span></div><div class="stat-value">${topics.length}<small>类</small></div><div class="stat-trend">点击查看分类问题 →</div></div>
  <div class="stat-card clickable" onclick="navigateTo('t-analytics')"><div class="stat-top"><span class="stat-label">问题答复率</span><span class="stat-ico">${ico('chart')}</span></div><div class="stat-value">${Number(dashboard.rates?.response||0).toFixed(1)}<small>%</small></div><div class="stat-trend">按真实已回答问题计算 →</div></div>
</div>
<div class="grid-7-5">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学生问题清单<span class="sub">按提交时间排序</span></div></div><div class="panel-body tight">
    ${questions.length?questions.slice(0,10).map((question,index)=>`<div class="list-row clickable" onclick="openQuestionDrawer('${question.id}',this)"><span class="q-rank ${index<2?'':'gray'}">${index+1}</span><div class="lr-main"><div class="lr-title">${esc(question.question)}</div><div class="lr-sub">${esc(question.category||'预习提问')} · ${question.anonymous?'匿名':'实名'} · ${esc(statusLabel(question.status,{fallback:'待回答'}))}</div></div><span class="tag ${question.status==='待回答'?'red':'green'}">${esc(statusLabel(question.status,{fallback:'待回答'}))}</span></div>`).join(''):'<div class="small muted" style="padding:20px;text-align:center">暂无预习问题</div>'}
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学习记录</div></div><div class="panel-body">
    <div class="notice">${ico('spark','ni')}<div><div class="notice-t">待回答问题</div><div class="notice-d">${pending.length} 条问题待回答</div></div></div>
    <div class="small bold">问题类型分布</div>
    ${topics.length?topics.map((topic,index)=>`<div class="progress-row"><span class="pr-name">${esc(topic.name)}</span><div class="progress ${index%2?'blue':''}"><i style="--p:${questions.length?topic.count/questions.length*100:0}"></i></div><span class="pr-val">${topic.count}</span></div>`).join(''):'<div class="small muted">暂无分类数据</div>'}
    <div class="divider"></div>
    <div class="small bold">匿名提问（教师可见）</div>
    ${anonymous?questions.filter(question=>question.anonymous).slice(0,3).map(question=>`<div class="list-row clickable" onclick="openQuestionDrawer('${question.id}',this)"><span class="lr-mark red"></span><div class="lr-main"><div class="lr-title">${esc(question.question)}</div><div class="lr-sub">${esc(question.category||'匿名提问')}</div></div></div>`).join(''):'<div class="small muted">暂无匿名提问</div>'}
  </div></div>
</div>`;};

/* 周次换算：锚点来自数据库中的教学计划 */
function currentCoursePlan(){return state.data.coursePlans?.[currentCourse()?.id]||state.data.coursePlan||{};}
function weekOfDate(dateStr){
  const anchor=currentCoursePlan().anchor;
  if(!anchor?.date)return null;
  const d=new Date(dateStr+'T00:00:00Z');
  if(isNaN(d))return null;
  const start=new Date(anchor.date+'T00:00:00Z');
  const diff=Math.floor((d-start)/86400000);
  return diff<0?null:Math.floor(diff/7)+1;
}
/* 给定周次与星期(1=周一)，返回日期字符串 */
function dateOfWeek(week,dow){
  const anchor=currentCoursePlan().anchor;
  if(!anchor?.date)return '';
  const d=new Date(anchor.date+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+(Number(week)-1)*7+(Number(dow)-1));
  return d.toISOString().slice(0,10);
}
function teachingWeekTotal(){
  return Math.max(1,Number(currentCoursePlan().totalWeeks)||16);
}
function currentTeachingWeek(){
  const now=new Date();
  const today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  return weekOfDate(today)||1;
}
function selectedCalendarWeek(){
  const total=teachingWeekTotal();
  return Math.min(Math.max(Number(state.calendarWeek)||currentTeachingWeek(),1),total);
}
function calendarWeekDates(week=selectedCalendarWeek()){
  return [7,1,2,3,4,5,6].map(day=>dateOfWeek(week,day));
}
function calendarWeekRange(week=selectedCalendarWeek()){
  return {start:dateOfWeek(week,1),end:dateOfWeek(week,7)};
}
function shiftCalendarWeek(delta){
  const total=teachingWeekTotal();
  state.calendarWeek=Math.min(Math.max(selectedCalendarWeek()+Number(delta||0),1),total);
  render();
}
function resetCalendarWeek(){
  state.calendarWeek=currentTeachingWeek();
  render();
}
function teacherSessionLabel(session){
  const course=currentCourse()||{};
  const plan=currentCoursePlan();
  const group=(plan.groups||[]).find(item=>String(item.id)===String(session.group_id))
    ||(state.data.teachingGroups||[]).find(item=>String(item.id)===String(session.group_id));
  const groupNames=group?groupClassMembers(group).map(item=>item.name||item.code).filter(Boolean):[];
  if(groupNames.length)return groupNames.join('、');
  if(session.class_id){
    const cls=(state.data.classes||[]).find(item=>String(item.id)===String(session.class_id))
      ||(state.data.classSchedule||[]).find(item=>String(item.id)===String(session.class_id));
    if(cls?.name)return cls.name;
  }
  return group?.name||course.name||'课程';
}
function toShanghaiInput(value){
  const date=new Date(value);
  if(Number.isNaN(date.valueOf()))return '';
  const text=date.toLocaleString('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  return text.replace(' ','T');
}
function fromShanghaiInput(value){
  const text=String(value||'').trim();
  if(!text)return '';
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text)?`${text}:00.000+08:00`:text;
}
function openCalendarSessionEditor(sessionId){
  const session=(state.data.courseSessions||[]).find(item=>String(item.id)===String(sessionId));
  if(!session)return toast('课次不存在或已删除');
  openModal('编辑课次',`
    <div class="auth-tip">修改后的课次会立即写回课表数据，并用于考勤、学情和 AI 课表分析。</div>
    <div class="grid-2">
      <div class="auth-field"><label>课程</label><input value="${esc(currentCourse()?.name||'')}" readonly></div>
      <div class="auth-field"><label>教学班</label><input value="${esc(teacherSessionLabel(session))}" readonly></div>
    </div>
    <div class="grid-2">
      <div class="auth-field"><label>开始时间</label><input id="calSessionStart" type="datetime-local" value="${esc(toShanghaiInput(session.starts_at))}"></div>
      <div class="auth-field"><label>结束时间</label><input id="calSessionEnd" type="datetime-local" value="${esc(toShanghaiInput(session.ends_at))}"></div>
    </div>
    <div class="auth-field"><label>上课地点</label><input id="calSessionLocation" value="${esc(session.location||'')}" placeholder="如：7号楼 203 机房"></div>
    <div class="auth-error" id="calSessionError" role="alert"></div>`,
  `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveCalendarSession('${esc(session.id)}')">${ico('check')}保存课次</button>`,{size:'lg'});
}
async function saveCalendarSession(sessionId){
  const start=fromShanghaiInput($('#calSessionStart')?.value||''),end=fromShanghaiInput($('#calSessionEnd')?.value||'');
  const error=$('#calSessionError');if(error)error.textContent='';
  if(!start||!end){if(error)error.textContent='请填写开始和结束时间';return;}
  if(Date.parse(end)<=Date.parse(start)){if(error)error.textContent='结束时间必须晚于开始时间';return;}
  try{
    await DB.update('course_sessions',sessionId,{starts_at:start,ends_at:end,location:$('#calSessionLocation')?.value.trim()||''});
    state.data=await DB.loadAll();
    closeModal();
    toast('课次已更新');
    render();
  }catch(e){if(error)error.textContent='保存失败：'+(e.message||'请重试');}
}
/* 解析课表节次字符串：'周一3-4节' → {day:1,start:3} */
function parseSession(s){
  const m=/周([一二三四五六日])(\d+)(?:-(\d+))?节/.exec(s||'');
  if(!m)return null;
  return {day:'一二三四五六日'.indexOf(m[1])+1,start:parseInt(m[2],10)};
}
/* 按周一至周五、1-2/3-4/5-6/7-8节渲染合班周课表 */
function classMembersForGroup(groupId){return (state.data.classSchedule||[]).filter(item=>String(item.groupId)===String(groupId));}
function groupClassMembers(group){
  if(group?.classDetails?.length)return group.classDetails;
  return classMembersForGroup(group?.id).map(item=>({id:item.id,name:item.name,code:item.code,students:item.students}));
}
function isPastWeekSession(group,member,day,now=new Date()){
  const today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  const week=weekOfDate(today);if(!week)return false;
  const date=dateOfWeek(week,day);if(!date)return false;
  const session=(state.data.courseSessions||[]).find(row=>String(row.starts_at).slice(0,10)===date
    && (String(row.group_id)===String(group.id)||String(row.class_id)===String(member.id)||String(row.class_id)===String(group.id)));
  return Boolean(session&&Date.parse(session.ends_at)<=now.valueOf());
}
/* 按周日至周六、1-2/3-4/5-6/7-8节渲染周课表，并合并考试与提醒 */
function weekScheduleHTML(week,groups,events=[]){
  const days=['日','一','二','三','四','五','六'], slots=['1-2节','3-4节','5-6节','7-8节'],now=new Date();
  const weekDates=calendarWeekDates(week);
  const dateSet=new Set(weekDates.filter(Boolean));
  const colors={net:'red',iot:'blue',nc:'gold',mold:'green'};
  const cell={},extra={};
  const courseId=currentCourse()?.id;
  for(const session of state.data.courseSessions||[]){
    if(String(session.course_id)!==String(courseId))continue;
    const date=String(session.starts_at||'').slice(0,10);
    if(!dateSet.has(date))continue;
    const dayIndex=weekDates.indexOf(date);if(dayIndex<0)continue;
    const hour=Number(String(session.starts_at||'').slice(11,13))||0;
    const si=hour<10?0:hour<12?1:hour<15?2:3;
    const key=`${dayIndex+1}-${si}`;
    const group=(groups||[]).find(item=>String(item.id)===String(session.group_id))
      ||(state.data.teachingGroups||[]).find(item=>String(item.id)===String(session.group_id));
    const members=group?groupClassMembers(group).map(member=>({name:member.name||member.code})).filter(item=>item.name):[];
    if(!members.length&&session.class_id){
      const cls=(state.data.classes||[]).find(item=>String(item.id)===String(session.class_id))
        ||(state.data.classSchedule||[]).find(item=>String(item.id)===String(session.class_id));
      if(cls?.name)members.push({name:cls.name});
    }
    const label=members.map(item=>item.name).join('、')||group?.name||currentCourse()?.name||'课程';
    const passed=Date.parse(session.ends_at)<=now.valueOf();
    (cell[key]=cell[key]||[]).push({
      id:session.group_id||session.class_id||session.id,
      shared:members.length>1,
      color:colors[session.group_id]||'blue',
      members:(members.length?members:[{name:label}]).map(member=>({name:member.name,passed})),
      location:session.location||'',
      sessionId:session.id,
    });
  }
  for(const event of events||[]){
    if(!['exam','reminder'].includes(event.kind))continue;
    const date=String(event.start_at||event.date||'').slice(0,10),dayIndex=weekDates.indexOf(date);
    if(dayIndex<0)continue;
    const hour=Number(String(event.start_at||'').slice(11,13))||0;
    const si=hour<10?0:hour<12?1:hour<15?2:3;
    const key=`${dayIndex+1}-${si}`;
    (extra[key]=extra[key]||[]).push({kind:event.kind,title:event.title||(event.kind==='exam'?'考试':'提醒'),names:calendarEventClassNames(event)});
  }
  let h='<div class="week-tbl"><div class="wt-row wt-head"><div class="wt-slot">节次</div>'+days.map((d,di)=>`<div class="wt-day">周${d}<small>${weekDates[di]?weekDates[di].slice(5).replace('-','/'):''}</small></div>`).join('')+'</div>';
  slots.forEach((sn,si)=>{
    h+=`<div class="wt-row"><div class="wt-slot">${sn}</div>`;
    days.forEach((d,di)=>{
      const list=cell[`${di+1}-${si}`]||[],eventList=extra[`${di+1}-${si}`]||[];
      h+=`<div class="wt-cell">${list.map(group=>`<button type="button" class="wt-group wt-session" onclick="openCalendarSessionEditor('${esc(group.sessionId)}')" title="编辑课次时间与地点">${group.shared?'<span class="wt-group-head"><span class="wt-shared">合班</span></span>':''}<span class="wt-class-list">${group.members.map(member=>`<span class="wt-cls ${group.color} ${member.passed?'is-past':''}">${esc(member.name)}</span>`).join('')}</span><span class="wt-location">${esc(group.location||'地点未填写')}</span></button>`).join('')}${eventList.map(item=>`<div class="wt-event ${item.kind==='exam'?'exam':'reminder'}"><b>${item.kind==='exam'?'考试':'提醒'}</b><span>${esc(item.title)}</span>${item.kind==='exam'&&item.names.length?`<small>${esc(item.names.join('、'))}</small>`:''}</div>`).join('')}${!list.length&&!eventList.length?'<span class="wt-none">—</span>':''}</div>`;
    });
    h+='</div>';
  });
  return h+'</div>';
}
PAGES_T['t-calendar']=function(){
  const sched=state.data.classSchedule||[];
  const plan=state.data.coursePlan||{};
  const now=new Date();
  const todayStr=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  const currentWeek=weekOfDate(todayStr);
  const week=selectedCalendarWeek();
  const totalWeeks=teachingWeekTotal();
  const range=calendarWeekRange(week);
  const compactDate=value=>value?value.slice(5).replace('-','/'):'';
  const hasAnchor=Boolean(plan.anchor?.date);
  const thisWeek=week===currentTeachingWeek();
  const examSummary=sched.slice(0,4).map(item=>`${esc(item.name)}：${esc(item.examLabel||'待安排')}`).join('；');
  return `
${head('课表与安排','',`<button class="btn btn-ghost" onclick="goVoiceRecord()">${ico('mic')}语音记录进度</button>`)}
<div class="calendar-stack">
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>${thisWeek?'本周课表':`第 ${week} 周课表`}</div>
  ${hasAnchor?`<div class="calendar-week-nav" role="group" aria-label="切换教学周">
    <button type="button" class="btn btn-sm btn-ghost" onclick="shiftCalendarWeek(-1)" ${week<=1?'disabled':''} aria-label="上一周">${ico('chevron','calendar-week-prev')}</button>
    <span class="calendar-week-label">第 ${week} / ${totalWeeks} 周</span>
    <button type="button" class="btn btn-sm btn-ghost" onclick="shiftCalendarWeek(1)" ${week>=totalWeeks?'disabled':''} aria-label="下一周">${ico('chevron','calendar-week-next')}</button>
    <button type="button" class="btn btn-sm btn-ghost" onclick="resetCalendarWeek()" ${thisWeek?'disabled':''}>本周</button>
  </div>`:'<span class="small muted">尚未设置教学周锚点</span>'}
</div><div class="panel-body">
  <div id="weekScheduleBox">${hasAnchor?weekScheduleHTML(week,plan.groups||[],state.calEvents||[]):'<div class="learning-state">当前课程尚未设置教学周锚点，暂无法按周查看课表。</div>'}</div>
</div></div>

<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>结课 · 复习 · 考试全景<span class="sub">当前第 ${currentWeek??'—'} 周</span></div></div><div class="panel-body">
  <div class="phase-flow">
    ${sched.map(c=>{
      const exam=c.examLabel||('第'+c.examWeek+'周（'+dateOfWeek(c.examWeek,1)+'起）');
      const finishWeek=Number(c.finishWeek||c.endWeek)||0;
      return `<div class="phase-card clickable" onclick="openCourseManager('${c.course_id}',this)">
        <div class="phase-head"><b>${esc(c.name)}</b></div>
        <div class="phase-line"><span>上课时间</span><b>${(c.sessions||[]).map(esc).join('、')||'每周2次'}</b></div>
        <div class="phase-line"><span>授课周次</span><b>第${c.startWeek}–${c.endWeek}周</b></div>
        <div class="phase-line"><span>结课</span><b>第${c.finishWeek}周${currentWeek===finishWeek?'（本周）':''}</b></div>
        <div class="phase-line"><span>考试</span><b class="red">${esc(exam)}</b></div>
      </div>`;}).join('')}
  </div>
  <div class="notice g mt16">${ico('bell','ni')}<div><div class="notice-t">期末复习提醒</div><div class="notice-d">${esc(examSummary||'暂无考试安排')}。可按班级安排复习计划。</div></div></div>
</div></div>

<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>班级进度对比</div></div><div class="panel-body">
  <div id="calendarProgressChart" class="workspace-chart" style="--chart-min:15rem" role="img" aria-label="${sched.length} 个班实际与计划进度对比"></div>
</div></div>

<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>AI 复习计划</div><button class="btn btn-sm btn-ghost" onclick="loadCourseReviewPlans(true)">${ico('refresh')}刷新</button></div>
  <div class="panel-body" id="reviewPlanBox"><div class="empty" style="padding:22px;text-align:center;color:#999">正在检查已结课班级…</div></div></div>
</div>`;};

AFTER['t-calendar']=()=>{loadCalendarEvents();void loadCourseReviewPlans();};
function mountCalendarProgressChart(){
  const sched=state.data.classSchedule||[],plan=state.data.coursePlan||{};
  const now=new Date(),today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  const currentWeek=weekOfDate(today);
  const nowValue=now.valueOf();
  const rows=sched.map(item=>{
    const startWeek=Math.max(1,Number(item.startWeek)||1);
    const endWeek=Math.max(startWeek,Number(item.endWeek)||Number(plan.totalWeeks)||16);
    const week=currentWeek||startWeek;
    const planned=Math.min(100,Math.max(0,Math.round((week-startWeek+1)/(endWeek-startWeek+1)*100)));
    const sessions=(state.data.courseSessions||[]).filter(session=>String(session.course_id)===String(item.course_id)
      && (item.groupId?String(session.group_id)===String(item.groupId):String(session.class_id)===String(item.id)));
    const completed=sessions.filter(session=>Date.parse(session.ends_at)<=nowValue).length;
    const actual=sessions.length?Math.round(completed/sessions.length*100):0;
    return {name:item.name,actual,planned,completed,total:sessions.length};
  });
  mountWorkspaceChart('calendarProgressChart',{
    animationDuration:500,
    animationEasing:'cubicOut',
    legend:{top:2,right:0,icon:'roundRect',itemWidth:12,itemHeight:8,itemGap:16,textStyle:{color:VIZ_THEME.ink2,fontSize:12}},
    grid:{left:8,right:14,top:40,bottom:8,containLabel:true},
    tooltip:vizTooltip({trigger:'axis',axisPointer:{type:'shadow'},formatter:params=>{
      const row=rows[params?.[0]?.dataIndex]||{};
      return `${esc(row.name)}<br>已完成课次：${row.completed}/${row.total}（${row.actual}%）<br>计划进度：${row.planned}%`;
    }}),
    xAxis:{type:'category',data:rows.map(row=>row.name),axisTick:{show:false},axisLine:{lineStyle:{color:VIZ_THEME.axis}},
      axisLabel:{interval:0,color:VIZ_THEME.ink2,fontSize:11,formatter:value=>String(value).replace(/班$/,'')}},
    yAxis:{type:'value',min:0,max:100,interval:25,axisLine:{show:false},axisTick:{show:false},
      axisLabel:{color:VIZ_THEME.ink3,fontSize:11,formatter:'{value}%'},splitLine:{lineStyle:{color:VIZ_THEME.grid,type:'solid'}}},
    series:[
      {name:'实际进度',type:'bar',data:rows.map(row=>row.actual),barMaxWidth:26,itemStyle:{color:VIZ_THEME.primary,borderRadius:[4,4,0,0]},
        label:{show:true,position:'top',distance:6,color:VIZ_THEME.ink,fontSize:11,fontWeight:600,formatter:'{c}%'}},
      {name:'计划进度',type:'bar',data:rows.map(row=>row.planned),barMaxWidth:26,itemStyle:{color:VIZ_THEME.secondary,borderRadius:[4,4,0,0]}}
    ]
  });
}
window.addEventListener('resize',()=>{const chart=$('#calendarProgressChart');if(chart)mountCalendarProgressChart();});
async function loadCalendarEvents(){
  const now=new Date(),today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  const week=selectedCalendarWeek();
  const range=calendarWeekRange(week);
  const box=$('#weekScheduleBox');
  if(!range.start||!range.end){
    state.calEvents=[];state.calendarError='';
    if(box)box.innerHTML='<div class="learning-state">当前课程尚未设置教学周锚点，暂无法按周查看课表。</div>';
    mountCalendarProgressChart();
    return;
  }
  const from=range.start,to=`${range.end}T23:59:59.999+08:00`;
  try{state.calEvents=(await api('/api/calendar?from='+encodeURIComponent(from)+'&to='+encodeURIComponent(to))).items||[];state.calendarError='';}catch(error){state.calEvents=[];state.calendarError=error.message||'课表读取失败';}
  if(box)box.innerHTML=(state.calendarError?`<div class="auth-error">${esc(state.calendarError)} <button class="btn btn-sm btn-ghost" onclick="loadCalendarEvents()">重试</button></div>`:'')+weekScheduleHTML(week,state.data.coursePlan?.groups||[],state.calEvents||[]);
  mountCalendarProgressChart();
}
function calendarEventClassNames(event){
  let names=event.class_names;
  if(typeof names==='string'){try{names=JSON.parse(names);}catch{names=null;}}
  if(Array.isArray(names)&&names.length)return names.filter(Boolean);
  if(event.class_id){
    const cls=(state.data.classSchedule||[]).find(item=>String(item.id)===String(event.class_id));
    if(cls)return [cls.name];
  }
  if(event.kind==='session'){
    const group=(state.data.teachingGroups||[]).find(item=>item.name===event.title);
    const members=group?classMembersForGroup(group.id).map(item=>item.name):[];
    if(members.length)return members;
  }
  return [event.title].filter(Boolean);
}
const reviewPlanCache={courseId:'',items:null,errors:[],loading:false};
function reviewPlanHTML(data){
  const items=Array.isArray(data.items)?data.items:[];
  const errors=Array.isArray(data.errors)?data.errors:[];
  const planHtml=items.map(plan=>`<details class="review-plan-card">
    <summary class="review-plan-card-head"><div><b>${esc(plan.classNames||'教学组')}</b><span class="sub">结课 ${esc(String(plan.endedAt||'').slice(0,10))}</span><span class="tag gray">AI生成</span></div><span class="tag green">已推送 ${Number(plan.recipientCount)||0} 人</span></summary>
    <div class="review-plan">${esc(plan.content||'').split(/\r?\n/).filter(line=>line.trim()).map(line=>`<div class="rp-line">${line}</div>`).join('')}</div>
  </details>`).join('');
  const errorHtml=errors.length?`<div class="auth-error" role="alert">${errors.map(error=>esc(`${error.className}：${error.message}`)).join('<br>')}</div>`:'';
  if(!planHtml&&!errorHtml)return '<div class="empty" style="padding:22px;text-align:center;color:#999">暂无已结课班级。结课后将自动生成并推送复习计划。</div>';
  return `${planHtml}${errorHtml}`;
}
async function loadCourseReviewPlans(force=false){
  const course=currentCourse();
  const box=$('#reviewPlanBox');
  if(!course?.id||!box)return;
  if(!force&&reviewPlanCache.courseId===String(course.id)&&Array.isArray(reviewPlanCache.items)){box.innerHTML=reviewPlanHTML(reviewPlanCache);return;}
  if(reviewPlanCache.loading&&reviewPlanCache.courseId===String(course.id))return;
  reviewPlanCache.courseId=String(course.id);reviewPlanCache.items=null;reviewPlanCache.errors=[];reviewPlanCache.loading=true;
  box.innerHTML='<div class="empty" style="padding:30px;text-align:center;color:#999">'+ico('spark')+' 正在检查结课班级并生成复习计划…</div>';
  try{
    const data=await api(`/api/courses/${encodeURIComponent(course.id)}/review-plans/ensure`,{method:'POST',body:'{}',timeoutMs:180000});
    if(String(currentCourse()?.id||'')!==String(course.id))return;
    reviewPlanCache.items=Array.isArray(data.items)?data.items:[];reviewPlanCache.errors=Array.isArray(data.errors)?data.errors:[];
    box.innerHTML=reviewPlanHTML(reviewPlanCache);
    if(Number(data.generated)>0)toast(`已生成并推送 ${Number(data.generated)} 份结课复习计划`);
  }catch(error){
    if(String(currentCourse()?.id||'')===String(course.id))box.innerHTML=`<div class="empty" style="padding:30px;text-align:center;color:#b00">复习计划生成失败：${esc(error.message||'请稍后重试')}<div class="mt12"><button class="btn btn-sm btn-ghost" onclick="loadCourseReviewPlans(true)">重试</button></div></div>`;
  }finally{reviewPlanCache.loading=false;}
}

/* Course-session attendance: authoritative class/session IDs and roster from APIs. */
const ATTENDANCE_STATUS={unknown:'未确认',present:'出勤',late:'迟到',leave:'请假',absent:'缺席'};
function openAttendanceRemark(id){
 const row=(state.data.attendance||[]).find(item=>item.id===id);if(!row)return toast('未找到该考勤记录');
 openDrawer('考勤说明 · '+esc(row.d||''),`${infoRows([['课程',esc(row.course||'—')],['班级',esc(row.c||'—')],['应到 / 实到',`${esc(row.a)} / ${esc(row.p)}`],['记录缺席',esc(row.abs||'无')],['导入来源',esc(row.sourceFile||'教师录入')]])}<div class="drawer-section"><h3>说明</h3><div class="mat-detail-text" style="white-space:pre-wrap">${esc(row.r||'该记录暂无补充说明。')}</div></div>`);
}
async function openAttendanceCorrection(id){
  const row=(state.data.attendance||[]).find(item=>item.id===id);if(!row)return toast('未找到该考勤记录');
  try{
    const detail=await api('/api/attendance/'+encodeURIComponent(id));
    const records=detail.records||[];
    const recordOptions=status=>Object.entries(ATTENDANCE_STATUS).map(([value,label])=>`<option value="${value}" ${status===value?'selected':''}>${label}</option>`).join('');
    const body=`<div class="learning-form-grid"><label><span>应到人数</span><input id="attCorrectExpected" type="number" min="0" value="${Number(detail.expected)||0}"></label><label><span>实到人数</span><input id="attCorrectPresent" type="number" min="0" value="${Number(detail.present)||0}" ${records.length?'disabled':''}></label></div>${records.length?'<p class="small muted">实到人数由下方逐人状态自动汇总。</p>':''}<div class="auth-field"><label>说明</label><textarea id="attCorrectRemark" rows="3">${esc(detail.remark||'')}</textarea></div>${records.length?`<div class="drawer-section"><h3>逐人状态</h3><div class="learning-table-wrap" style="max-height:360px"><table class="learning-table"><thead><tr><th>学号</th><th>学生</th><th>状态</th></tr></thead><tbody>${records.map(record=>`<tr><td>${esc(record.studentNo||'—')}</td><td>${esc(record.studentName||'')}</td><td><select data-att-user="${esc(record.userId)}">${recordOptions(record.status)}</select></td></tr>`).join('')}</tbody></table></div></div>`:''}`;
    openModal('更正考勤 · '+esc(detail.date),body,'<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveAttendanceCorrection(\''+esc(id)+'\')">保存更正</button>',{size:'lg'});
  }catch(error){toast('考勤读取失败：'+(error.message||'请重试'));}
}
async function saveAttendanceCorrection(id){
  const expected=Number($('#attCorrectExpected')?.value),present=Number($('#attCorrectPresent')?.value),remark=$('#attCorrectRemark')?.value||'';
  const records=$$('[data-att-user]').map(select=>({userId:select.dataset.attUser,status:select.value}));
  try{
    const payload={expected,remark};
    if(records.length)payload.records=records;else payload.present=present;
    await api('/api/attendance/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(payload)});
    closeModal();state.data=await DB.loadAll();render();toast('考勤已更正');
  }catch(error){toast('更正失败：'+(error.message||'请重试'));}
}
function attendClasses(){return state.data.classSchedule||[];}
function attendanceSessions(info){if(!info)return[];const groups=new Set((state.data.teachingGroupClasses||[]).filter(x=>x.class_id===info.id).map(x=>x.group_id));return(state.data.courseSessions||[]).filter(x=>x.course_id===info.course_id&&(x.class_id===info.id||(!x.class_id&&groups.has(x.group_id)))).sort((a,b)=>String(a.starts_at).localeCompare(String(b.starts_at)));}
function currentAttendanceSession(info,now=new Date()){return attendanceSessions(info).find(session=>{const start=Date.parse(session.starts_at),end=Date.parse(session.ends_at);return Number.isFinite(start)&&Number.isFinite(end)&&start<=now.valueOf()&&now.valueOf()<end;})||null;}
function nextAttendanceSession(info,now=new Date()){return attendanceSessions(info).find(session=>{const start=Date.parse(session.starts_at);return Number.isFinite(start)&&start>now.valueOf();})||null;}
function attendanceClass(){const rows=attendClasses(),matched=rows.map(info=>({info,session:currentAttendanceSession(info)})).find(item=>item.session);return rows.find(x=>x.id===state.attendClass)||matched?.info||rows[0];}
function currentAttendanceClasses(){return attendClasses().filter(info=>currentAttendanceSession(info));}
function attendanceEndpoint(course,session){return `/api/courses/${encodeURIComponent(course)}/sessions/${encodeURIComponent(session)}/attendance`;}
function submissionStatusBadge(status){
  return statusBadge(status||'not_submitted',{fallback:'未提交'});
}
function openLearningStatus(classId='',sessionId=''){
 const info=classId?attendClasses().find(x=>x.id===classId):attendanceClass();if(!info)return toast('未找到可管理班级');
 const groups=new Set((state.data.teachingGroupClasses||[]).filter(x=>x.class_id===info.id).map(x=>x.group_id));
 const sessions=(state.data.courseSessions||[]).filter(x=>x.course_id===info.course_id&&(x.class_id===info.id||(!x.class_id&&groups.has(x.group_id)))).sort((a,b)=>String(b.starts_at).localeCompare(String(a.starts_at)));
 openModal(esc('课次学情状态 · '+info.name),`<div class="auth-field"><label for="learningStatusSession">课次</label><select id="learningStatusSession" onchange="loadLearningStatus(this)"><option value="">请选择课次</option>${sessions.map(x=>`<option value="${esc(x.id)}" ${x.id===sessionId?'selected':''}>${esc(new Date(x.starts_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}))}</option>`).join('')}</select></div><div id="learningStatusRows" class="learning-state">请选择课次查看课前、考勤、课堂任务和补学状态。</div>`,`<button class="btn btn-ghost" onclick="closeModal()">关闭</button>`,{size:'lg'});
 const picker=$('#learningStatusSession');if(picker?.value)void loadLearningStatus(picker);
}
async function loadLearningStatus(picker){
 const info=attendanceClass(),sid=picker?.value,box=$('#learningStatusRows');if(!info||!sid||!box)return;
 box.innerHTML='<div class="learning-state">正在汇总本课次状态…</div>';
 try{
  const data=await api(`/api/courses/${encodeURIComponent(info.course_id)}/sessions/${encodeURIComponent(sid)}/learning-status`);
  if(data.courseSessionId!==sid)throw Error('课次状态响应不匹配');
  box.innerHTML=data.items?.length?`<div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>学生</th><th>课前</th><th>考勤</th><th>课堂任务</th><th>补学</th></tr></thead><tbody>${data.items.map(x=>`<tr><td>${esc(x.studentName)}<div class="small muted">${esc(x.studentNo||'')}</div></td>${[x.preclassStatus,x.attendanceStatus,x.classTaskStatus,x.remedialStatus].map(status=>`<td><span class="learning-status">${esc(statusLabel(status))}</span></td>`).join('')}</tr>`).join('')}</tbody></table></div><details class="mt16"><summary>统计口径</summary><pre>${esc(JSON.stringify(data.metricDefinitions,null,2))}</pre></details>`:'<div class="learning-state">本课次暂无学生名单。</div>';
 }catch(e){box.innerHTML=`<div class="learning-state is-error">${esc(e.message||'读取失败')}</div>`;}
}
function openAttendanceEditor(classId='',sessionId=''){
 const info=classId?attendClasses().find(x=>x.id===classId):attendanceClass();if(!info)return toast('当前没有可管理班级');
 const session=sessionId?attendanceSessions(info).find(x=>x.id===sessionId):currentAttendanceSession(info);if(!session)return toast('当前时间没有匹配到正在上课的课次');
 const time=new Date(session.starts_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
 openModal(esc('核查考勤 · '+info.name),`<div id="attendanceEditor" data-class-id="${esc(info.id)}" data-course-id="${esc(info.course_id)}"><div class="attendance-session-summary"><b>${esc(time)}</b><span>${esc(session.location||'地点未设置')} · 已按当前时间自动匹配</span></div><input type="hidden" id="attSession" value="${esc(session.id)}"><div id="attendanceRows" class="attendance-roster" aria-live="polite">正在加载本班名单和考勤…</div><p class="small muted">保存缺席记录后会安排补学</p></div>`,`<button class="btn btn-ghost" onclick="closeModal()">关闭</button><button id="attendanceSaveButton" class="btn btn-primary" onclick="saveAttendanceEditor()" disabled>保存考勤</button>`,{size:'xl'});
 const picker=$('#attSession');if(picker?.value)void loadAttendanceEditor(picker);
}
async function loadAttendanceEditor(picker){
 const root=$('#attendanceEditor'),box=$('#attendanceRows'),button=$('#attendanceSaveButton');if(!root||!box||!button)return;
 const sid=picker.value,{classId,courseId}=root.dataset,request={};root.attendanceRequest=request;root.attendanceSnapshot=null;button.disabled=true;
 const current=()=>root.isConnected&&root.attendanceRequest===request;if(!sid){box.textContent='请选择课次以读取名单和已有考勤。';return;}box.textContent='正在加载本班名单和考勤…';
 try{
  const data=await api(`${attendanceEndpoint(courseId,sid)}?classId=${encodeURIComponent(classId)}`);if(!current())return;const records=data.records;
  if(data.courseSessionId!==sid||data.classId!==classId||!Array.isArray(records)||!records.length||new Set(records.map(x=>x.studentId)).size!==records.length||records.some(x=>!x.studentId||!x.studentName||!Object.hasOwn(ATTENDANCE_STATUS,x.status)))throw Error('服务端尚未返回班级范围明确的课次名单，已禁止保存。');
  root.attendanceSnapshot=records;
  box.innerHTML=`<p class="small muted">已读取 ${records.length} 人；${records.filter(x=>x.status==='unknown').length} 人未确认。</p>`+records.map((x,i)=>`<div class="notification-row"><div><b>${esc(x.studentName)}</b><p>学号 ${esc(x.studentNo||'—')}</p></div><select data-att-index="${i}" aria-label="${esc(x.studentName)}的考勤状态">${Object.entries(ATTENDANCE_STATUS).map(([v,n])=>`<option value="${v}" ${v===x.status?'selected':''}>${n}</option>`).join('')}</select></div>`).join('');button.disabled=false;
 }catch(e){if(current())box.innerHTML=`<div class="learning-state is-error">${esc(e.message)} <button class="btn btn-sm btn-ghost" onclick="loadAttendanceEditor($('#attSession'))">重试</button></div>`;}
}
async function saveAttendanceEditor(){
 const root=$('#attendanceEditor'),picker=$('#attSession'),button=$('#attendanceSaveButton'),old=root?.attendanceSnapshot;if(!old?.length||!picker?.value||!button||button.disabled)return;const inputs=$$('[data-att-index]',root);if(inputs.length!==old.length)return;
 const records=old.map((x,i)=>({studentId:x.studentId,status:inputs[i].value,remark:x.remark||''}));if(records.every((x,i)=>x.status===old[i].status))return toast('没有需要保存的变更');
 if(records.every(x=>x.status==='unknown')&&!await appConfirm({title:'清除整班考勤确认',message:'整班将恢复为“未确认”，现有补学任务可能会被撤销。确定继续吗？',confirmText:'恢复未确认',danger:true}))return;
 const {classId,courseId}=root.dataset,sid=picker.value;for(const x of [picker,button,...inputs])x.disabled=true;
 try{const d=await api(attendanceEndpoint(courseId,sid),{method:'PUT',body:JSON.stringify({classId,records})});if(typeof learningStore!=='undefined')learningStore.cache.delete(courseId);if(root.isConnected)closeModal();const r=d.remedialDispatch;toast(r?`考勤已保存：补学新增 ${r.created}、恢复 ${r.renewed}、撤销 ${r.cancelled}`:'考勤已保存');try{state.data=await DB.loadAll();render();}catch{toast('考勤已保存；历史汇总刷新失败，请稍后重试。');}}
 catch(e){toast('保存失败：'+(e.message||'请重试'));if(root.isConnected)for(const x of [picker,button,...inputs])x.disabled=false;}
}
function attendanceClassPicker(){
  const classes=attendClasses(),info=attendanceClass();
  return `<div class="attend-class-picker" id="attendClassPicker">
    <button type="button" id="attendClassTrigger" class="attend-class-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="attendClassMenu" onclick="toggleAttendClassPicker(this)" onkeydown="handleAttendClassTriggerKeydown(event)">
      <span class="attend-class-icon">${ico('users')}</span>
      <span class="attend-class-copy"><b>${esc(info?.name||'选择考勤班级')}</b><small>${esc(info?.course||'暂无可管理班级')}</small></span>
      <span class="attend-class-chevron" aria-hidden="true">${ico('chevron')}</span>
    </button>
    <div class="attend-class-menu" id="attendClassMenu" role="listbox" aria-label="考勤班级" hidden onkeydown="handleAttendClassMenuKeydown(event)">
      ${classes.map((item,index)=>`<button type="button" id="attendClassOption${index}" role="option" tabindex="-1" aria-selected="${item.id===info?.id}" class="attend-class-option ${item.id===info?.id?'selected':''}" onclick="chooseAttendClass('${esc(item.id)}',this)"><span><b>${esc(item.name)}</b><small>${esc(item.course||'未关联课程')}</small></span>${item.id===info?.id?ico('check'):''}</button>`).join('')}
    </div>
  </div>`;
}
function openAttendClassMenu(focusOption=false){
  const picker=$('#attendClassPicker');if(!picker)return;
  const menu=$('#attendClassMenu',picker),trigger=$('#attendClassTrigger',picker);if(!menu||!trigger)return;
  menu.hidden=false;trigger.setAttribute('aria-expanded','true');
  if(focusOption)(menu.querySelector('[aria-selected="true"]')||menu.querySelector('[role="option"]'))?.focus();
}
function closeAttendClassMenu(returnFocus=false){
  const picker=$('#attendClassPicker');if(!picker)return;
  const menu=$('#attendClassMenu',picker),trigger=$('#attendClassTrigger',picker);if(!menu||!trigger)return;
  menu.hidden=true;trigger.setAttribute('aria-expanded','false');
  if(returnFocus)trigger.focus();
}
function toggleAttendClassPicker(trigger){
  const picker=trigger?.closest('.attend-class-picker');if(!picker)return;
  const menu=$('.attend-class-menu',picker),expanded=trigger.getAttribute('aria-expanded')==='true';
  if(expanded)closeAttendClassMenu();else openAttendClassMenu(false);
}
function handleAttendClassTriggerKeydown(event){
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();openAttendClassMenu(true);}
}
function handleAttendClassMenuKeydown(event){
  const menu=$('#attendClassMenu');if(!menu)return;
  const options=[...menu.querySelectorAll('[role="option"]')],current=options.indexOf(document.activeElement);
  if(event.key==='Escape'){event.preventDefault();closeAttendClassMenu(true);return;}
  if(event.key==='Tab'){closeAttendClassMenu(false);return;}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  event.preventDefault();
  const next=event.key==='Home'?0:event.key==='End'?options.length-1:(current+(event.key==='ArrowDown'?1:-1)+options.length)%options.length;
  options[next]?.focus();
}
function chooseAttendClass(id){
  closeAttendClassMenu(false);
  switchAttendClass(id);
}
document.addEventListener('click',event=>{
  if(event.target.closest('.attend-class-picker'))return;
  closeAttendClassMenu(false);
});
function teacherAttendanceCheckinPanel(info,session){
  const view=state.attendanceCheckin.teacherView,active=view?.active,latest=view?.latest,records=view?.records||[];
  const loading=state.attendanceCheckin.teacherLoading;
  return `<section class="panel teacher-attendance-checkin" aria-live="polite">
    <div class="panel-head"><div class="panel-title"><span class="dot"></span>课堂签到</div>${active?'<span class="tag red">进行中</span>':''}</div>
    <div class="panel-body">
      ${attendanceClassPicker()}
      ${!session?'<div class="empty">当前时间未匹配到正在上课的课次，不能发起签到。</div>':`
        <div class="checkin-teacher-actions">
          <label class="learning-field">签到时长<select id="checkinDuration">${[60,120,180,300].map(value=>`<option value="${value}" ${value===120?'selected':''}>${value/60} 分钟</option>`).join('')}</select></label>
          <button class="btn btn-primary" onclick="startTeacherAttendanceCheckin()" ${active||loading?'disabled':''}>${ico('check')}${active?'签到已发起':'发起签到'}</button>
          <button class="btn btn-ghost" onclick="loadTeacherAttendanceCheckin(true)" ${loading?'disabled':''}>刷新名单</button>
        </div>
        ${active?`<div class="checkin-active-card">
          <div class="checkin-qr">
            <a href="${esc(withTabSession(`/api/attendance/checkins/${encodeURIComponent(active.id)}/qr.svg`))}" target="_blank" rel="noopener" title="打开签到二维码"><img src="${esc(withTabSession(`/api/attendance/checkins/${encodeURIComponent(active.id)}/qr.svg`))}" alt="课堂签到二维码"></a>
            <small>学生用手机扫码签到</small>
          </div>
          <div class="checkin-active-info">
            <span class="small muted">签到码</span>
            <div class="checkin-code">${esc(active.code)}</div>
            <div class="checkin-active-meta"><b>剩余 <span data-checkin-expires="${esc(active.expiresAt)}">${checkinRemaining(active.expiresAt)}</span> 秒</b><span>已签 ${active.signedCount||0} / ${active.rosterCount||0} 人</span></div>
            <div class="checkin-active-actions"><button class="btn btn-sm btn-ghost" onclick="closeTeacherAttendanceCheckin('${esc(active.id)}')">结束签到</button></div>
          </div>
        </div>`:latest?`<div class="learning-note">上次签到：${esc(latest.status==='closed'?'已结束':'已过期')} · 已签 ${latest.signedCount||0} / ${latest.rosterCount||0} 人</div>`:''}
        ${loading?'<div class="empty">正在读取真实签到名单…</div>':records.length?`<div class="checkin-roster">${records.map(row=>{const signed=['present','late'].includes(row.status);return `<div class="checkin-person ${signed?'is-signed':''}"><div><b>${esc(row.studentName)}</b><small>${esc(row.studentNo||'')}</small></div><span class="tag ${signed?'green':'gray'}">${esc(statusLabel(row.status,{fallback:'未确认'}))}</span></div>`;}).join('')}</div>`:'<div class="empty">本节课暂无学生名单。</div>'}
      `}
    </div>
  </section>`;
}
async function loadTeacherAttendanceCheckin(force=false){
  if(!state.auth||state.role!=='teacher')return;
  const info=attendanceClass(),session=currentAttendanceSession(info);
  if(!info||!session){
    state.attendanceCheckin.teacherScope='';state.attendanceCheckin.teacherView=null;state.attendanceCheckin.teacherLoading=false;
    if(state.attendanceCheckin.teacherPollTimer){clearTimeout(state.attendanceCheckin.teacherPollTimer);state.attendanceCheckin.teacherPollTimer=null;}
    return;
  }
  const scope=`${info.course_id}\0${session.id}\0${info.id}`;
  if(!force&&state.attendanceCheckin.teacherScope===scope&&state.attendanceCheckin.teacherView){if(state.attendanceCheckin.teacherView.active)scheduleTeacherAttendancePoll();return;}
  if(state.attendanceCheckin.teacherLoading)return;
  const requestToken={};
  state.attendanceCheckin.teacherRequest=requestToken;state.attendanceCheckin.teacherScope=scope;state.attendanceCheckin.teacherLoading=true;
  if(state.page==='t-attend')render();
  try{
    const data=await api(`/api/attendance/checkins/teacher?courseId=${encodeURIComponent(info.course_id)}&sessionId=${encodeURIComponent(session.id)}&classId=${encodeURIComponent(info.id)}`);
    if(!state.auth||state.attendanceCheckin.teacherScope!==scope||state.attendanceCheckin.teacherRequest!==requestToken)return;
    state.attendanceCheckin.teacherView=data;state.attendanceCheckin.teacherLoading=false;
    if(state.page==='t-attend')render();
    if(data.active)scheduleTeacherAttendancePoll();
    else if(state.attendanceCheckin.teacherPollTimer){clearTimeout(state.attendanceCheckin.teacherPollTimer);state.attendanceCheckin.teacherPollTimer=null;}
  }catch(error){
    if(state.attendanceCheckin.teacherRequest===requestToken){state.attendanceCheckin.teacherLoading=false;if(state.page==='t-attend')render();toast(error.message||'签到名单读取失败');}
  }finally{
    if(state.attendanceCheckin.teacherRequest===requestToken){state.attendanceCheckin.teacherRequest=null;state.attendanceCheckin.teacherLoading=false;}
  }
}
function scheduleTeacherAttendancePoll(){
  if(state.attendanceCheckin.teacherPollTimer)clearTimeout(state.attendanceCheckin.teacherPollTimer);
  state.attendanceCheckin.teacherPollTimer=setTimeout(()=>{if(state.auth&&state.role==='teacher'&&state.page==='t-attend')void loadTeacherAttendanceCheckin(true);},3000);
}
async function startTeacherAttendanceCheckin(){
  const info=attendanceClass(),session=currentAttendanceSession(info);
  if(!info||!session)return toast('当前没有可签到的真实课次');
  const duration=Number($('#checkinDuration')?.value||120);
  try{
    await api('/api/attendance/checkins',{method:'POST',body:JSON.stringify({courseId:info.course_id,courseSessionId:session.id,classId:info.id,durationSeconds:duration})});
    toast('签到已发起，学生可输入签到码');await loadTeacherAttendanceCheckin(true);
  }catch(error){toast(error.message||'发起签到失败');}
}
async function closeTeacherAttendanceCheckin(checkinId){
  if(!await appConfirm({title:'结束课堂签到',message:'结束后未签到学生将按缺席处理，并进入补学流程。确定结束吗？',confirmText:'结束签到',danger:true}))return;
  try{await api(`/api/attendance/checkins/${encodeURIComponent(checkinId)}/close`,{method:'POST',body:'{}'});toast('签到已结束，考勤已结算');await loadTeacherAttendanceCheckin(true);}
  catch(error){toast(error.message||'结束签到失败');}
}
AFTER['t-attend']=()=>{startCheckinCountdownTicker();const info=attendanceClass(),session=currentAttendanceSession(info),scope=info&&session?`${info.course_id}\0${session.id}\0${info.id}`:'';if(scope&&(state.attendanceCheckin.teacherScope!==scope||!state.attendanceCheckin.teacherView))void loadTeacherAttendanceCheckin();};
PAGES_T['t-attend']=function(){const classes=attendClasses(),activeClasses=currentAttendanceClasses(),info=attendanceClass(),session=currentAttendanceSession(info),nextSession=nextAttendanceSession(info),history=state.data.attendance||[],picked=state.rollResult||[];const displaySession=session||nextSession;const sessionTime=displaySession?new Date(displaySession.starts_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false}):'';const sessionEnd=displaySession?new Date(displaySession.ends_at).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false}):'';const sessionState=session?'正在上课':nextSession?'下一课次':'暂无课次';return `${head('课堂考勤')}
<div class="attendance-top-grid"><div class="panel attendance-primary"><div class="panel-body"><div class="attendance-primary-copy"><div class="attendance-primary-top"><span class="attendance-primary-kicker">${session?'当前课次 · 自动匹配':'下一课次 · 自动匹配'}</span><span class="tag ${session?'red':'gray'}">${esc(sessionState)}</span></div><h2>${activeClasses.length>1?`${activeClasses.length} 个班级同堂`:esc(info?.name||'暂无正在进行的课程')}</h2><p>${displaySession?`${esc(sessionTime)}–${esc(sessionEnd)} · ${esc(displaySession.location||'地点未设置')}`:'当前时间未匹配到正在上课的课次'}</p>${!session&&nextSession?`<p class="attendance-primary-note">当前时间没有正在进行的课次；以上为下一课次，到点后可核查考勤或发起签到。</p>`:''}${activeClasses.length?`<div class="course-class-statuses attendance-class-statuses">${activeClasses.map(item=>`<span><b>${esc(item.name)}</b><em>正在上课</em></span>`).join('')}</div>`:''}</div><div class="attendance-primary-actions"><button class="btn btn-light" onclick="openAttendanceChooserForCurrent()" ${session?'':'disabled'}>${ico('edit')}核查 / 录入考勤</button><button class="btn btn-quiet-light" onclick="openLearningStatus()">${ico('chart')}课次学情状态</button></div></div></div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>随机课堂点名</div><button class="btn btn-sm btn-ghost" onclick="startRollCall()" ${info?'':'disabled'}>随机抽取</button></div><div class="panel-body tight" id="rollBox">${picked.length?picked.map(x=>`<div class="list-row"><div class="lr-main"><b>${esc(x.n)}</b><div class="lr-sub">学号 ${esc(x.s)} · ${esc(x.c)}</div></div></div>`).join(''):'<div class="attendance-roll-empty"><span>'+ico('target')+'</span><div><b>还没有抽取学生</b></div></div>'}</div></div></div>
${teacherAttendanceCheckinPanel(info,session)}
<div class="panel attendance-history"><div class="panel-head"><div class="panel-title"><span class="dot"></span>历史汇总</div><button class="btn btn-ghost btn-sm" onclick="remindAbsentees()">查看补学任务</button></div><div class="panel-body tight"><div class="learning-table-wrap"><table><thead><tr><th>日期</th><th>课程</th><th>班级</th><th>应到</th><th>实到</th><th>到课率</th><th>记录缺席</th><th>操作</th></tr></thead><tbody>${history.map(x=>{const t=x.sessionStartsAt||x.startedAt,tm=t?new Date(t).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false}):'',when=`${x.d}${tm?` ${tm}`:''}`;return `<tr><td>${esc(when)}</td><td>${esc(x.course||'—')}</td><td>${esc(x.c)}</td><td>${esc(x.a)}</td><td>${esc(x.p)}</td><td>${x.a>0?`${(x.p/x.a*100).toFixed(1)}%`:'—'}</td><td>${String(x.abs||'').split('、').filter(Boolean).length} 人</td><td><button class="btn btn-sm btn-ghost" onclick="openAttendanceRemark('${esc(x.id||'')}')" aria-label="查看 ${esc(when)} ${esc(x.c||'')} 考勤说明">查看</button> <button class="btn btn-sm btn-ghost" onclick="openAttendanceCorrection('${esc(x.id||'')}')" aria-label="更正 ${esc(when)} ${esc(x.c||'')} 考勤">更正</button></td></tr>`;}).join('')||'<tr><td colspan="8">暂无历史汇总</td></tr>'}</tbody></table></div></div></div>`;};
function switchAttendClass(id){state.attendClass=id;state.rollResult=[];render();}
async function startRollCall(){const info=attendanceClass();if(!info)return toast('未找到可管理班级');if(attendClasses().filter(x=>x.name===info.name).length!==1)return toast('存在同名班级，旧点名接口无法安全区分。');const request={};state.rollRequest=request;try{const d=await api('/api/attendance/roll-call',{method:'POST',body:JSON.stringify({className:info.name})});if(state.rollRequest!==request||attendanceClass()?.id!==info.id||state.page!=='t-attend')return;state.rollResult=d.items||[];render();}catch(e){if(state.rollRequest===request)toast('点名失败：'+(e.message||'请重试'));}}
const learningAnalysisStore={studentId:'',data:null,loading:false,generating:false,error:'',errorGenerate:false};
const learningAnalysisPicker={query:'',classCode:''};
let learningAnalysisRequest=0;
function learningAnalysisCourseId(){return state.courseId||currentCourse()?.id||'';}
function learningAnalysisStudentsForCourse(){
  const courseId=learningAnalysisCourseId();
  const classCodes=new Set((state.data.classes||[]).filter((row)=>!courseId||row.course_id===courseId).map((row)=>row.code));
  const reportIds=new Set((state.data.analytics?.reportAnalyses||[]).map((report)=>report.studentId));
  return (state.data.students||[])
    .filter((student)=>!classCodes.size||classCodes.has(student.c))
    .map((student)=>({ ...student, hasReport: reportIds.has(student.id) }));
}
function learningAnalysisMetricValue(metric){return metric.value==null?'—':`${metric.value}${metric.unit||''}`;}
function learningAnalysisBodyHtml(){
  const store=learningAnalysisStore;
  const retryButton=`<button class="btn btn-sm btn-ghost" onclick="${store.errorGenerate?'learningAnalysisGenerate()':'learningAnalysisLoad()'}">${store.errorGenerate?'重新生成':'重试'}</button>`;
  if(!store.studentId)return '<div class="learning-state">请选择学生查看真实考核指标与学情分析。</div>';
  if(store.loading&&!store.data)return '<div class="learning-state">正在读取学生真实考核指标…</div>';
  if(store.error&&!store.data)return `<div class="learning-state is-error">${esc(store.error)} ${retryButton}</div>`;
  const data=store.data;
  if(!data)return '<div class="learning-state">正在加载…</div>';
  const metrics=data.metrics||[];
  const analysis=data.analysis;
  const generated=analysis?.generatedAt?String(analysis.generatedAt).replace('T',' ').slice(0,16):'';
  const stageLabels={pre:'课前',in:'课中',post:'课后'};
  const stageCards=['pre','in','post'].map((stage)=>{
    const stageMetrics=metrics.filter((metric)=>metric.stage===stage);
    const stageAnalysis=analysis?.stages?.[stage];
    return `<section class="analysis-stage-card"><h3>${stageLabels[stage]}</h3><div class="analysis-stage-metrics">${stageMetrics.map((metric)=>`<div class="analysis-stage-metric ${metric.value==null?'is-empty':''}"><b>${esc(learningAnalysisMetricValue(metric))}</b><span>${esc(metric.label)}</span><small>${esc(metric.detail||'')}</small></div>`).join('')}</div>${stageAnalysis?`<div class="analysis-stage-result"><p class="student-report-summary">${esc(stageAnalysis.summary)}</p>${stageAnalysis.strengths?.length?`<div class="student-report-section"><b>优势</b><ul>${stageAnalysis.strengths.map((item)=>`<li>${esc(item)}</li>`).join('')}</ul></div>`:''}${stageAnalysis.suggestions?.length?`<div class="student-report-section"><b>建议</b><ul>${stageAnalysis.suggestions.map((item)=>`<li>${esc(item)}</li>`).join('')}</ul></div>`:''}</div>`:analysis?'<div class="small muted">本阶段暂无单独分析。</div>':''}</section>`;
  }).join('');
  return `<div class="student-analysis-identity"><div><b>${esc(data.student.name)}</b> <span class="tag gray">${esc(data.student.className)}</span></div><div class="small muted">学号 ${esc(data.student.studentNo||'—')}</div></div>
    ${store.error?`<div class="learning-state is-error">${esc(store.error)} ${retryButton}</div>`:''}
    <div class="analysis-stage-grid">${stageCards}</div>
    <div class="learning-note">${data.report?`<b>关联调研报告：</b>${esc(data.report.reportTitle)}${data.report.reportFile?` · ${esc(data.report.reportFile)}`:''}${data.report.tag?` · ${esc(data.report.tag)}`:''}`:'该学生暂无本地调研报告，分析只依据平台真实学习指标生成。'}</div>
    ${store.generating?'<div class="learning-note">正在基于当前真实指标生成三段式学情分析…</div>':''}
    ${analysis?`<div class="student-analysis-result"><div class="student-report-head"><div><b>综合学情分析</b><div class="small muted">生成于 ${esc(generated||'—')}${analysis.model?` · ${esc(analysis.model)}`:''}</div></div><span class="tag gold">${esc(analysis.tag)}</span></div><p class="student-report-summary">${esc(analysis.summary)}</p>${!analysis.stages&&analysis.strengths?.length?`<div class="student-report-section"><b>优势</b><ul>${analysis.strengths.map((item)=>`<li>${esc(item)}</li>`).join('')}</ul></div>`:''}${!analysis.stages&&analysis.suggestions?.length?`<div class="student-report-section"><b>建议</b><ul>${analysis.suggestions.map((item)=>`<li>${esc(item)}</li>`).join('')}</ul></div>`:''}</div>`:'<div class="learning-note">尚未生成三段式学情分析。点击“生成学情分析”，系统将按当前真实指标生成并写入数据库。</div>'}`;
}
function renderLearningAnalysisPanel(){
  const body=$('#learningAnalysisBody');
  if(body)body.innerHTML=learningAnalysisBodyHtml();
  const button=$('#learningAnalysisGenerateBtn');
  if(button){button.disabled=!learningAnalysisStore.studentId||learningAnalysisStore.loading||learningAnalysisStore.generating;button.textContent=learningAnalysisStore.generating?'正在生成…':'生成学情分析';}
}
function learningAnalysisAfterRender(){
  if(!$('#learningAnalysisPanel'))return;
  if(learningAnalysisStore.data&&learningAnalysisStore.data.student?.id!==learningAnalysisStore.studentId)learningAnalysisStore.data=null;
  renderLearningAnalysisPanel();
  if(learningAnalysisStore.studentId&&!learningAnalysisStore.data&&!learningAnalysisStore.loading&&!learningAnalysisStore.error)void learningAnalysisLoad();
}
function learningAnalysisSelect(id,scroll=false){
  learningAnalysisStore.studentId=id;
  learningAnalysisStore.data=null;
  learningAnalysisStore.error='';
  learningAnalysisStore.errorGenerate=false;
  learningAnalysisStore.generating=false;
  learningAnalysisRequest+=1;
  render();
  if(scroll)setTimeout(()=>$('#learningAnalysisPanel')?.scrollIntoView({behavior:'smooth',block:'start'}),0);
}
function learningAnalysisStudentPickerBody(){
  const students=learningAnalysisStudentsForCourse();
  const classes=[...new Set(students.map((student)=>student.c))].sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true}));
  return `<div class="analysis-student-picker"><div class="analysis-student-toolbar"><input id="analysisStudentSearch" class="kb-search" value="${esc(learningAnalysisPicker.query)}" placeholder="搜索姓名或学号" aria-label="搜索学生" oninput="learningAnalysisFilterStudents(this.value)"><select id="analysisStudentClass" data-tom-skip="true" aria-label="按班级筛选" onchange="learningAnalysisFilterStudents(undefined,this.value)"><option value="">全部班级</option>${classes.map((code)=>`<option value="${esc(code)}" ${code===learningAnalysisPicker.classCode?'selected':''}>${esc(code)}</option>`).join('')}</select></div><div class="small muted" id="analysisStudentCount"></div><div id="analysisStudentList" class="analysis-student-list"></div></div>`;
}
function learningAnalysisRenderStudentPicker(){
  const list=$('#analysisStudentList');if(!list)return;
  const query=learningAnalysisPicker.query.trim().toLowerCase();
  const students=learningAnalysisStudentsForCourse().filter((student)=>(
    (!learningAnalysisPicker.classCode||student.c===learningAnalysisPicker.classCode)
    &&(!query||student.n.toLowerCase().includes(query)||String(student.s||'').includes(query)||student.c.toLowerCase().includes(query))
  ));
  const count=$('#analysisStudentCount');if(count)count.textContent=`共 ${students.length} 名学生`;
  list.innerHTML=students.length?students.map((student)=>`<button type="button" class="analysis-student-option" onclick="learningAnalysisPickStudent('${esc(student.id)}')"><span class="avatar">${esc(student.n.slice(-2))}</span><span class="lr-main"><span class="lr-title">${esc(student.n)}${student.hasReport?' <span class="tag gold">有报告</span>':''}</span><span class="lr-sub">${esc(student.s||'—')} · ${esc(student.c)}</span></span></button>`).join(''):'<div class="learning-state">没有匹配的学生</div>';
}
function learningAnalysisFilterStudents(query,classCode){
  if(query!==undefined)learningAnalysisPicker.query=String(query);
  if(classCode!==undefined)learningAnalysisPicker.classCode=String(classCode);
  learningAnalysisRenderStudentPicker();
}
function learningAnalysisPickStudent(id){
  closeModal();
  learningAnalysisSelect(id,true);
}
function learningAnalysisOpenStudentPicker(){
  learningAnalysisPicker.query='';
  learningAnalysisPicker.classCode='';
  openModal('选择学生',learningAnalysisStudentPickerBody(),'<button class="btn btn-ghost" onclick="closeModal()">取消</button>',{size:'lg'});
  learningAnalysisRenderStudentPicker();
}
async function learningAnalysisLoad(){
  const id=learningAnalysisStore.studentId,courseId=learningAnalysisCourseId();
  if(!id||!courseId||learningAnalysisStore.loading||learningAnalysisStore.generating)return;
  const request=++learningAnalysisRequest;
  learningAnalysisStore.loading=true;learningAnalysisStore.error='';learningAnalysisStore.errorGenerate=false;
  renderLearningAnalysisPanel();
  try{
    const data=await api(`/api/courses/${encodeURIComponent(courseId)}/students/${encodeURIComponent(id)}/learning-analysis`);
    if(request!==learningAnalysisRequest||learningAnalysisStore.studentId!==id)return;
    learningAnalysisStore.data=data;
  }catch(error){
    if(request===learningAnalysisRequest&&learningAnalysisStore.studentId===id)learningAnalysisStore.error=error.message||'学情指标读取失败';
  }finally{
    if(request===learningAnalysisRequest){
      learningAnalysisStore.loading=false;
      renderLearningAnalysisPanel();
    }
  }
}
async function learningAnalysisGenerate(){
  const id=learningAnalysisStore.studentId,courseId=learningAnalysisCourseId();
  if(!id){toast('请先选择学生');return;}
  if(!courseId){toast('请先选择课程');return;}
  if(learningAnalysisStore.generating)return;
  const request=++learningAnalysisRequest;
  learningAnalysisStore.generating=true;learningAnalysisStore.error='';learningAnalysisStore.errorGenerate=false;
  renderLearningAnalysisPanel();
  try{
    const data=await api(`/api/courses/${encodeURIComponent(courseId)}/students/${encodeURIComponent(id)}/learning-analysis`,{method:'POST',body:'{}',timeoutMs:240000});
    if(request!==learningAnalysisRequest||learningAnalysisStore.studentId!==id)return;
    learningAnalysisStore.data=data;
    toast('学情分析已生成并保存');
  }catch(error){
    if(request===learningAnalysisRequest){learningAnalysisStore.error=error.message||'学情分析生成失败';learningAnalysisStore.errorGenerate=true;}
  }finally{
    if(request===learningAnalysisRequest){
      learningAnalysisStore.generating=false;
      renderLearningAnalysisPanel();
    }
  }
}
PAGES_T['t-analytics']=function(){
  const analytics=state.data.analytics||{students:0,classes:0,attendanceRecords:0,attendanceRate:0,dimensions:{},samples:[],topics:[]};
  const samples=analytics.samples||[];
  const topics=analytics.topics||[];
  const dimensions=analytics.dimensions||{};
  const reports=Array.isArray(analytics.reportAnalyses)?analytics.reportAnalyses:[];
  const analysisStudents=learningAnalysisStudentsForCourse();
  const preferredReport=reports.find((report)=>analysisStudents.some((student)=>student.id===report.studentId));
  if(!learningAnalysisStore.studentId||!analysisStudents.some((student)=>student.id===learningAnalysisStore.studentId)){
    learningAnalysisStore.studentId=preferredReport?.studentId||analysisStudents[0]?.id||'';
  }
  const selectedAnalysisStudent=analysisStudents.find((student)=>student.id===learningAnalysisStore.studentId);
  const analysisStudentLabel=selectedAnalysisStudent?`${selectedAnalysisStudent.n} · ${selectedAnalysisStudent.c}`:'选择学生';
  return `${head('学情分析','',`
  <button class="btn btn-ghost" onclick="refreshPortrait()">${ico('refresh')}刷新画像</button>
  <button class="btn btn-primary" onclick="genTermStats(this)">${ico('download')}生成统计表</button>`)}
<div class="grid-5-7">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>班级学习指标</div></div><div class="panel-body">
    <div id="analyticsDimensionsChart" class="workspace-chart" role="img" aria-label="班级学习指标"></div>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学生报告学情分析</div></div><div class="panel-body">
    ${reports.length?reports.map((report)=>`<details class="student-report-analysis"><summary><div class="student-report-head"><div><b>${esc(report.studentName)}</b> <span class="tag gray">${esc(report.className)}</span></div><span class="student-report-summary-tail"><span class="tag gold">${esc(report.tag)}</span>${ico('chevron','student-report-chevron')}</span></div><p class="student-report-title">${esc(report.reportTitle)}${report.reportFile?` · ${esc(report.reportFile)}`:''}</p><div class="student-report-meta">${report.attendance?`出勤 ${Number(report.attendance.present)||0}/${Number(report.attendance.total)||0} · ${Number(report.attendance.rate)||0}%`:''}</div></summary><div class="student-report-detail"><p class="student-report-summary">${esc(report.summary)}</p><div class="student-report-meta">学号 ${esc(report.studentNo||'—')}${report.groupMembers?.length?` · 小组：${esc(report.groupMembers.join('、'))}`:''}</div>${report.strengths?.length?`<div class="student-report-section"><b>优势</b><ul>${report.strengths.map(item=>`<li>${esc(item)}</li>`).join('')}</ul></div>`:''}${report.suggestions?.length?`<div class="student-report-section"><b>建议</b><ul>${report.suggestions.map(item=>`<li>${esc(item)}</li>`).join('')}</ul></div>`:''}<div class="learning-actions"><button class="btn btn-ghost btn-sm" onclick="learningAnalysisSelect('${esc(report.studentId)}',true)">查看完整学情</button></div></div></details>`).join(''):samples.length?samples.map((student)=>`<div class="list-row"><div class="avatar" style="width:36px;height:36px;background:var(--red-soft);color:var(--red-deep);font-size:13px">${esc(student.n.slice(-2))}</div><div class="lr-main"><div class="lr-title">${esc(student.n)} <span class="tag gray" style="margin-left:6px">${esc(student.tag)}</span></div><div class="lr-sub">${esc(student.c)} · ${Object.entries(student.dimensions||{}).map(([name,value])=>`${name} ${value}`).join(' / ')}</div></div></div>`).join(''):'<div class="small muted" style="padding:20px;text-align:center">暂无学生学情分析</div>'}
  </div></div>
</div>
<section class="panel learning-analysis-panel" id="learningAnalysisPanel"><div class="panel-head"><div><div class="panel-title"><span class="dot"></span>学生学情分析</div></div><div class="head-actions"><button type="button" class="btn btn-ghost btn-sm analysis-student-trigger" onclick="learningAnalysisOpenStudentPicker()" title="切换学生">${ico('users')}${esc(analysisStudentLabel)}${ico('chevron')}</button><button class="btn btn-ghost btn-sm" onclick="learningAnalysisLoad()">刷新指标</button><button class="btn btn-primary btn-sm" id="learningAnalysisGenerateBtn" onclick="learningAnalysisGenerate()">生成学情分析</button></div></div><div class="panel-body" id="learningAnalysisBody">${learningAnalysisBodyHtml()}</div></section>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>提问分类统计</div><button class="btn btn-sm btn-ghost" onclick="exportSummaryDoc()">${ico('download')}导出</button></div><div class="panel-body">
  <div id="analyticsTopicsChart" class="workspace-chart" style="--chart-min:18rem" role="img" aria-label="提问分类统计"></div>
</div></div>`;};
function mountAnalyticsCharts(){
  const analytics=state.data.analytics||{};
  const rates=analytics.rates||{};
  const rows=[['课堂出勤',Number(rates.attendance)||0],['课堂互动',Number(rates.interaction)||0],['作业实践',Number(rates.practice)||0],['课前预习',Number(rates.preview)||0]];
  const topics=(analytics.topics||[]).map(topic=>[topic.name,Number(topic.count)||0]).sort((a,b)=>b[1]-a[1]);
  mountWorkspaceChart('analyticsDimensionsChart',{
    animationDuration:500,
    animationEasing:'cubicOut',
    grid:{left:8,right:48,top:12,bottom:8,containLabel:true},
    tooltip:vizTooltip({trigger:'axis',valueFormatter:value=>value+'%'}),
    xAxis:{type:'value',min:0,max:100,interval:25,axisLine:{show:false},axisTick:{show:false},axisLabel:{color:VIZ_THEME.ink3,fontSize:12,formatter:'{value}%'},splitLine:{lineStyle:{color:VIZ_THEME.grid,type:'solid'}}},
    yAxis:{type:'category',inverse:true,data:rows.map(row=>row[0]),axisTick:{show:false},axisLine:{lineStyle:{color:VIZ_THEME.axis}},axisLabel:{color:VIZ_THEME.ink,fontSize:13,fontWeight:500,margin:12}},
    series:[{name:'学习参与率',type:'bar',data:rows.map(row=>Math.max(0,Math.min(100,Number(row[1])||0))),barWidth:'61%',showBackground:true,backgroundStyle:{color:VIZ_THEME.track,borderRadius:[0,4,4,0]},itemStyle:{color:VIZ_THEME.primary,borderRadius:[0,4,4,0]},emphasis:{itemStyle:{color:'#8e1f1a'}},label:{show:true,position:'right',distance:8,color:VIZ_THEME.ink,fontSize:12,fontWeight:600,formatter:'{c}%'}}]
  });
  mountWorkspaceChart('analyticsTopicsChart',{
    animationDuration:500,
    animationEasing:'cubicOut',
    grid:{left:8,right:24,top:28,bottom:8,containLabel:true},
    tooltip:vizTooltip({trigger:'axis',valueFormatter:value=>value+' 条提问'}),
    xAxis:{type:'category',data:topics.map(row=>row[0]),axisTick:{show:false},axisLine:{lineStyle:{color:VIZ_THEME.axis}},axisLabel:{color:VIZ_THEME.ink,fontSize:12,fontWeight:500,interval:0}},
    yAxis:{type:'value',minInterval:1,axisLine:{show:false},axisTick:{show:false},axisLabel:{color:VIZ_THEME.ink3,fontSize:12},splitLine:{lineStyle:{color:VIZ_THEME.grid,type:'solid'}}},
    series:[{name:'提问数',type:'bar',data:topics.map(row=>row[1]),barWidth:'61%',showBackground:true,backgroundStyle:{color:VIZ_THEME.track,borderRadius:[4,4,0,0]},itemStyle:{color:VIZ_THEME.primary,borderRadius:[4,4,0,0]},emphasis:{itemStyle:{color:'#8e1f1a'}},label:{show:true,position:'top',distance:8,color:VIZ_THEME.ink,fontSize:12,fontWeight:600,formatter:'{c} 条'}}]
  });
}
AFTER['t-analytics']=function(){mountAnalyticsCharts();learningAnalysisAfterRender();};

PAGES_T['t-practice']=function(){
  const assignments=state.data.assignments||[];
  const rubric=practiceRubric();
  return `
${head('实践任务','',`
  <button class="btn btn-primary" onclick="openCreateTask()">${ico('plus')}创建实践任务</button>`)}

<div class="grid-2">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>评分维度设置</div><button class="btn btn-sm btn-ghost" onclick="openRubricEditor()">编辑</button></div><div class="panel-body">
    <div id="practiceRubricChart" class="workspace-chart" role="img" aria-label="实践任务评分维度"></div>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学生报告 <span class="sub">${assignments.length} 条</span></div></div><div class="panel-body tight">
    ${assignments.length?assignments.slice(0,8).map(item=>`<div class="list-row clickable" onclick="openSubmissionDrawer('${item.submission_id}')"><div class="lr-main"><div class="lr-title">${esc(item.student_name||item.title)} ${submissionStatusBadge(item.submission_status||item.status)}</div><div class="lr-sub">${esc(item.title)}${item.score!==null&&item.score!==undefined?' · '+item.score+' 分':''}</div></div>${item.submission_id?`<div class="lr-act"><button class="btn btn-sm btn-ghost" onclick="event.stopPropagation();openSubmissionDrawer('${item.submission_id}')">详情</button><button class="btn btn-sm btn-ghost" onclick="event.stopPropagation();reviewSubmission('${item.submission_id}')">AI 验收</button></div>`:''}</div>`).join(''):'<div class="small muted" style="padding:20px;text-align:center">暂无实践任务或提交记录</div>'}
  </div></div>
</div>`;};
function mountPracticeRubricChart(){
  const entries=Object.entries(practiceRubric()).sort((a,b)=>(Number(b[1])||0)-(Number(a[1])||0));
  mountWorkspaceChart('practiceRubricChart',{
    animationDuration:500,
    animationEasing:'cubicOut',
    grid:{left:8,right:52,top:12,bottom:8,containLabel:true},
    tooltip:vizTooltip({trigger:'axis',valueFormatter:value=>value+'%'}),
    xAxis:{type:'value',min:0,max:100,interval:25,axisLine:{show:false},axisTick:{show:false},axisLabel:{color:VIZ_THEME.ink3,fontSize:12,formatter:'{value}%'},splitLine:{lineStyle:{color:VIZ_THEME.grid,type:'solid'}}},
    yAxis:{type:'category',inverse:true,data:entries.map(row=>row[0]),axisTick:{show:false},axisLine:{lineStyle:{color:VIZ_THEME.axis}},axisLabel:{color:VIZ_THEME.ink,fontSize:13,fontWeight:500,margin:12}},
    series:[{name:'权重占比',type:'bar',data:entries.map(row=>Number(row[1])||0),barWidth:'61%',showBackground:true,backgroundStyle:{color:VIZ_THEME.track,borderRadius:[0,4,4,0]},itemStyle:{color:VIZ_THEME.primary,borderRadius:[0,4,4,0]},emphasis:{itemStyle:{color:'#8e1f1a'}},label:{show:true,position:'right',distance:8,color:VIZ_THEME.ink,fontSize:12,fontWeight:600,formatter:'{c}%'}}]
  });
}
AFTER['t-practice']=mountPracticeRubricChart;

PAGES_T['t-material']=function(){const kb=(typeof KB!=='undefined'&&KB)?KB:null;return `
${head('备课素材','',`
  <button class="btn btn-ghost" onclick="refreshNews(true)">${ico('refresh')}重新加载</button>
  <button class="btn btn-ghost" onclick="genMaterials()">${ico('spark')}生成推荐</button>
  <button class="btn btn-ghost" onclick="openCaptureModal('content')">${ico('camera')}拍照录入内容</button>
  <button class="btn btn-primary" onclick="openAddMaterial()">${ico('plus')}添加素材</button>`)}
${authorityNav()}
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>时政新闻<span class="sub">按发布时间倒序</span></div></div>
  <div class="panel-body" id="newsBriefBox"><div class="empty" style="padding:24px;text-align:center;color:#999">正在加载时政新闻…</div></div></div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>主题学习<span class="sub">基于课程知识图谱 · 看资料依据</span></div><span class="tag green">多源资料</span></div>
  <div class="panel-body tight" id="studyTopicsBox"></div></div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>我的时政素材<span class="sub">共 ${(teacherCourseRows('materials')).length} 条</span></div></div><div class="panel-body tight">
  ${(teacherCourseRows('materials')).length?(teacherCourseRows('materials')).map((m,i)=>{
    return `<div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title"><a href="#" data-material-id="${esc(m.id)}" onclick="showMaterial(this.dataset.materialId);return false" class="link-title">${esc(m.title)}</a> ${m.adopted?'<span class="tag green">已采用</span>':''}</div><div class="lr-sub">适配章节：${esc(m.chapter||'—')} · 讨论角度：${esc(materialAngle(m)||'—')}</div></div><button class="btn btn-sm btn-ghost" data-material-id="${esc(m.id)}" onclick="showMaterial(this.dataset.materialId)">查看内容</button><button class="chip-btn ml8 ${m.adopted?'on':''}" data-material-id="${esc(m.id)}" onclick="toggleMaterial(this.dataset.materialId)">${m.adopted?`${ico('check','inline-ico')} 已采用`:`${ico('plus','inline-ico')} 采用`}</button></div>`;}).join(''):`<div class="small muted" style="padding:24px;text-align:center">暂无素材，可从新闻中采用或手动添加</div>`}
</div></div>
<div class="grid-2">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>课程知识来源</div></div><div class="panel-body">
    <div class="small muted">${esc(kb?.meta?.source||'暂无课程来源')}</div>
    <div class="list-row"><span class="lr-mark red"></span><div class="lr-main"><div class="lr-title">${(kb?.chapters||[]).length} 章课程内容</div><div class="lr-sub">${kb?.meta?.documents||0} 份来源文档 · 课件 ${kb?.meta?.slides||0} 页</div></div><span class="tag gray">已入库</span></div>
    <div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">${(kb?.passages||[]).length} 条检索片段</div><div class="lr-sub">教材、课件、课标、问题与脱敏教学参考</div></div><span class="tag blue">可溯源</span></div>
    <button class="btn btn-ghost mt16" onclick="showCoursewareDiff()">${ico('eye')}查看来源详情</button>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>习语索引库<span class="sub">可信溯源</span></div></div><div class="panel-body">
    <div class="small muted">引用内容标注出处、时间与语境，请核对原文。</div>
    <div class="notice g mt16">${ico('check','ni')}<div><div class="notice-d">当前索引库共 <strong>${quoteIndexItems().length} 条</strong>可溯源论述，均来自课件原文片段。</div></div></div>
    <button class="btn btn-ghost mt16" onclick="showQuoteIndex(this)">${ico('book')}浏览索引库</button>
  </div></div>
</div>`;};
/* 进入素材页：加载真实时政新闻 + 渲染课件主题学习 */
AFTER['t-material']=function(){ refreshNews(false); renderStudyTopics(); };

PAGES_T['t-bank']=function(){return `
${head('出题与题库','',`
  <button class="btn btn-ghost" onclick="openCaptureModal('question')">${ico('camera')}拍题录入</button>
  <button class="btn btn-ghost" onclick="openAddQuestion()">${ico('plus')}录入题目</button>
  <button class="btn btn-primary" onclick="generatePaperUI()">${ico('spark')}智能组卷</button>`)}
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>组卷配置<span class="sub">六种题型 · 自定义题量与分值</span></div></div><div class="panel-body">
  <div class="form-row">
    <div class="auth-field" style="flex:2"><label>课程名称</label><input id="pCourse" value="${esc(currentCourse()?.name||'')}"></div>
    <div class="auth-field"><label>学年学期</label><input id="pTerm" value="${esc(currentCourse()?.term||'')}"></div>
    <div class="auth-field"><label>考试时长（分钟）</label><input id="pDuration" type="number" value="90"></div>
  </div>
  <div class="small bold mt16">题型与题量（填 0 表示该卷不含此题型）<span class="muted ml8">题量填 0 则跳过该题型</span></div>
  <div class="qtype-grid mt8" id="qtypeGrid">
    ${PAPER_TYPES.map(t=>`<div class="qtype-item" id="qt_${t.key}"><label id="lbl_${t.key}">${t.no}、${t.name}</label><div class="qtype-inputs"><span>题量</span><input id="cnt_${t.key}" type="number" min="0" max="20" value="${({single:10,multi:5,blank:5,judge:10,short:4,essay:2})[t.key]}" oninput="refreshQtypeLabels()"><span>每题分</span><input id="score_${t.key}" type="number" min="0" max="50" value="${({single:2,multi:3,blank:2,judge:1,short:5,essay:10})[t.key]}"></div></div>`).join('')}
  </div>
  <div class="form-row mt16">
    <div class="auth-field"><label>核心考点占比（%）</label><input id="pRatio" type="number" min="0" max="100" value="60"></div>
    <div class="auth-field"><label>卷别</label><select id="pPaper"><option>A卷</option><option>B卷</option></select></div>
  </div>
  <button class="btn btn-primary mt16" onclick="generatePaperUI()">${ico('spark')}生成试卷</button>
</div></div>
<div class="panel" id="paperResult" style="display:none"><div class="panel-head"><div class="panel-title"><span class="dot"></span>试卷预览<span class="sub" id="paperMeta"></span></div>
  <div class="head-actions"><button class="btn btn-ghost" onclick="analyzeCurrentPaper()">${ico('spark')}AI 验收</button><button class="btn btn-ghost" onclick="exportPaperWord()">${ico('download')}导出 Word</button><button class="btn btn-ghost" onclick="savePaper()">${ico('check')}保存</button></div></div>
  <div class="panel-body"><div id="paperPreview" class="paper-preview"></div></div></div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>我的试卷<span class="sub">共 ${(teacherCourseRows('papers')).length} 份 · 整卷单独存放</span></div></div><div class="panel-body tight" id="savedPapersBody">
  ${savedPaperListHTML()}
</div></div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>题库一 · 我的题目库<span class="sub">共 ${(teacherCourseRows('question_bank')).length} 题</span></div></div><div class="panel-body tight">
  ${(teacherCourseRows('question_bank')).length?(teacherCourseRows('question_bank')).map(q=>`<div class="list-row clickable" onclick="openBankQuestion('${q.id}',this)"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">${esc(q.stem)}</div><div class="lr-sub">${esc(q.qtype||'—')} · ${esc(q.knowledge||'—')} · ${esc(q.answer||'')}</div></div><button class="btn btn-sm btn-ghost" onclick="event.stopPropagation();openBankQuestion('${q.id}',this)">查看/编辑</button></div>`).join(''):`<div class="small muted" style="padding:22px;text-align:center">暂无题目，可手动录入</div>`}
</div></div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>题库二 · 我的素材库<span class="sub">共 ${(teacherCourseRows('materials')).length} 条 · 采用 ${(teacherCourseRows('materials')).filter(m=>m.adopted).length} 条 · 点开看全文</span></div></div><div class="panel-body tight">
  ${materialBankHTML()}
</div></div>`;};
AFTER['t-bank']=function(){ refreshQtypeLabels(); renderSavedPapers(); };

const TEACHER_CHAT_STARTERS=[
  '为本章设计一个课堂导入',
  '生成三道课堂讨论题',
  '根据学情给出分层教学建议',
  '把本章知识点改写成案例分析题',
];
const SYSTEM_TEACHER_CHAT='你是高校马克思主义学院思政课教师教学助手“AI教研”。服务对象是承担《习近平新时代中国特色社会主义思想概论》课程的教师。请围绕教学设计、课堂导入、讨论题、案例分析、分层教学、作业反馈、命题与评价，给出准确、可执行的中文建议。涉及教材原文、政策表述与数据不得编造，无法确认时明确提示教师核对。回答只输出正文，不使用 HTML。';
function teacherChatPrompt(){
  const course=currentCourse()||{};
  const classes=(state.data.classes||[]).filter(item=>String(item.course_id)===String(course.id)).map(item=>item.name).filter(Boolean);
  const context=[course.name?`当前课程：${course.name}${course.term?`（${course.term}）`:''}`:'',classes.length?`教学班：${classes.join('、')}`:''].filter(Boolean).join('；');
  return `${SYSTEM_TEACHER_CHAT}${context?`\n${context}。`:''}`;
}
PAGES_T['t-ai']=function(){
  const model=ensureChatModel(),models=chatModelList(),course=currentCourse()||{};
  return `
${head('AI教研',course.name?`当前课程：${esc(course.name)}`:'')}
<div class="teacher-ai-tools" role="group" aria-label="教师 AI 教学工具">
  <button type="button" onclick="openTeacherKnowledgeTool()">${ico('book')}知识库整理</button>
  <button type="button" onclick="openTeacherMaterialTool()">${ico('news')}素材检索入库</button>
  <button type="button" onclick="openTeacherAnalyticsTool()">${ico('chart')}学情分析</button>
  <button type="button" onclick="openTeacherQuestionTool()">${ico('quiz')}AI出题入库</button>
  <button type="button" onclick="openTeacherScheduleTool()">${ico('calendar')}课表内容</button>
</div>
<div class="chat-shell${state.chatSessionsOpen?'':' sessions-collapsed'}" id="chatLayout">
  <aside class="chat-sessions" id="chatSessionsPane" aria-label="AI教研历史会话">
    <div class="chat-sessions-head">
      <div class="chat-sessions-title"><span class="dot"></span>历史会话</div>
      <div class="chat-sessions-actions">
        <button type="button" class="chat-icon-btn" onclick="newChatSession('teacher')" aria-label="新建对话" title="新建对话">${ico('plus')}</button>
        <button type="button" class="chat-icon-btn chat-sessions-toggle" data-chat-sessions-toggle aria-expanded="${state.chatSessionsOpen}" aria-controls="chatSessionsList" aria-label="${state.chatSessionsOpen?'收起历史会话':'展开历史会话'}" title="${state.chatSessionsOpen?'收起历史会话':'展开历史会话'}" onclick="toggleChatSessions()">${ico('chevron')}</button>
      </div>
    </div>
    <div class="chat-sessions-list" id="chatSessionsList"><div class="chat-sessions-empty">正在加载…</div></div>
  </aside>
  <div class="chat-main">
    <div class="chat-head">
      <div class="chat-avatar">${ico('spark')}</div>
      <div class="chat-head-info"><div class="chat-head-t">AI教研</div></div>
      ${models.length?`<label class="chat-model-picker"><span class="chat-model-label">模型</span><select id="chatModelSelect" aria-label="选择模型" onchange="setChatModel(this.value)">${models.map(item=>`<option value="${esc(item)}" ${item===model?'selected':''}>${esc(item)}</option>`).join('')}</select></label>`:''}
    </div>
    <div class="chat-body" id="chatBody">
      ${chatHistoryHTML('teacher')||'<div class="msg"><div class="m-av">研</div><div class="msg-bubble">你好！我是 AI 教研助手，可协助教学设计、课堂导入、讨论题、案例分析、分层教学、作业反馈和命题评价。可以直接提问，也可从下方快捷任务开始。</div></div>'}
    </div>
    <div class="quick-q" id="chatSuggestions">${chatSuggestionsHTML('teacher',TEACHER_CHAT_STARTERS)}</div>
    <div class="chat-input"><input id="chatInput" placeholder="输入教学问题或任务" onkeydown="if(event.key==='Enter')sendTeacherChat()"><button class="btn btn-primary" onclick="sendTeacherChat()">${ico('send')}发送</button></div>
  </div>
</div>`;
};
AFTER['t-ai']=()=>{
  ensureChatModel();
  toggleChatSessions(state.chatSessionsOpen);
  void loadChatSessions('teacher');
  const sessionId=currentChatSessionId('teacher');
  if(sessionId)void refreshChatSuggestions(sessionId,{kind:'teacher',fallback:TEACHER_CHAT_STARTERS});
};
async function sendTeacherChat(){
  const inp=$('#chatInput');const q=inp.value.trim();if(!q)return;
  const body=$('#chatBody');
  body.insertAdjacentHTML('beforeend',`<div class="msg user"><div class="m-av">${esc(state.user.name[0]||'我')}</div><div class="msg-bubble">${esc(q)}</div></div>`);
  inp.value='';body.scrollTop=body.scrollHeight;
  const holder=document.createElement('div');
  holder.className='msg';holder.innerHTML=`<div class="m-av">研</div><div class="msg-bubble"><span class="typing">正在思考…</span></div>`;
  body.appendChild(holder);body.scrollTop=body.scrollHeight;
  try{
    const history=activeChatMessages('teacher').slice(-8).map(x=>({role:x.role==='user'?'user':'assistant',content:x.content}));
    let answer='';
    const result=await askLLMResult(withKB(teacherChatPrompt(),q,5),[...history,{role:'user',content:q}],(d)=>{
      answer+=d;
      holder.querySelector('.msg-bubble').innerHTML=renderChatMarkdown(answer)+'<span class="typing"> ▍</span>';
      body.scrollTop=body.scrollHeight;
    },'teacher');
    const srcs=Array.isArray(result.sources)?result.sources:[];
    const thinking=String(result.thinking||'');
    holder.querySelector('.msg-bubble').innerHTML=chatThinkingHTML(thinking)+renderChatMarkdown(answer)+chatSourcesHTML(srcs);
    (state.data.chat_logs||(state.data.chat_logs=[])).unshift({session_id:result.sessionId,kind:'teacher',role:'assistant',content:answer,thinking,sources:srcs},{session_id:result.sessionId,kind:'teacher',role:'user',content:q});
    if(state.chatLoadedMessages&&state.chatLoadedMessages.kind==='teacher'&&String(state.chatLoadedMessages.sessionId)===String(result.sessionId)){
      state.chatLoadedMessages.messages.push({role:'user',content:q,created_at:new Date().toISOString()},{role:'assistant',content:answer,thinking,sources:srcs,created_at:new Date().toISOString()});
    }
    void loadChatSessions('teacher');
    void refreshChatSuggestions(result.sessionId,{force:true,kind:'teacher',fallback:TEACHER_CHAT_STARTERS});
  }catch(e){
    holder.querySelector('.msg-bubble').innerHTML='<span style="color:#b00">AI教研暂时不可用：'+esc(e.message||'请稍后重试')+'</span>';
  }
  body.scrollTop=body.scrollHeight;
}

let teacherAiToolDraft=null;
function teacherAiCourseOrToast(){
  const course=currentCourse();
  if(!course?.id){toast('请先选择当前课程');return null;}
  return course;
}
function teacherAiChapterOptions(selected=''){
  return `<option value="">整门课程</option>${(COURSE_CHAPTERS||[]).map(item=>`<option value="${esc(item)}" ${item===selected?'selected':''}>${esc(item)}</option>`).join('')}`;
}
function teacherAiShowError(id,message){
  const el=document.getElementById(id);
  if(el)el.textContent=message||'';
}
async function saveTeacherAiKnowledge(draft){
  if(!draft)return;
  try{
    const note=await api('/api/knowledge/notes',{method:'POST',body:JSON.stringify({
      courseId:draft.courseId,title:draft.title,content:draft.content_md,folder:draft.folder,tags:draft.tags||[],
    })});
    let sourceFailures=0;
    for(const source of Array.isArray(draft.sourceRefs)?draft.sourceRefs.slice(0,8):[]){
      try{
        await api(`/api/knowledge/notes/${encodeURIComponent(note.id)}/sources`,{method:'POST',body:JSON.stringify({sourceType:source.sourceType,sourceId:source.sourceId,label:source.label||''})});
      }catch(error){sourceFailures+=1;}
    }
    state.data=await DB.loadAll();
    state.knowledge=null;
    closeModal();
    toast(sourceFailures?`已保存到课程知识库，${sourceFailures} 条来源关联失败`:'已保存到课程知识库并关联资料来源');
    navigateTo('t-knowledge');
    return note;
  }catch(error){toast('保存知识库失败：'+(error.message||'请重试'));}
}
async function saveTeacherReportDraft(){
  if(!teacherAiToolDraft?.content_md)return;
  await saveTeacherAiKnowledge(teacherAiToolDraft);
}

function openTeacherKnowledgeTool(){
  const course=teacherAiCourseOrToast();if(!course)return;
  teacherAiToolDraft=null;
  openModal('AI整理知识库',`
    <div class="auth-tip">AI 会检索当前课程知识库、已有笔记和素材，整理成可编辑的知识点笔记；确认后写入课程知识库并生成版本记录。</div>
    <div class="auth-field"><label>章节范围</label><select id="taiKChapter">${teacherAiChapterOptions()}</select></div>
    <div class="auth-field"><label>整理重点</label><textarea id="taiKInstruction" rows="3" placeholder="如：把第六章核心概念、逻辑关系、课堂重点和易错点整理成结构化笔记"></textarea></div>
    <div class="auth-error" id="taiKError" role="alert"></div>
    <div id="taiKResult"></div>`,
  `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" id="taiKRun" onclick="runTeacherKnowledgeTool()">${ico('spark')}开始整理</button>`,{size:'lg'});
}
async function runTeacherKnowledgeTool(){
  const course=teacherAiCourseOrToast();if(!course)return;
  const error=$('#taiKError'),result=$('#taiKResult'),button=$('#taiKRun');
  if(error)error.textContent='';if(button)button.disabled=true;
  if(result)result.innerHTML='<div class="small muted" style="padding:12px 0">正在检索课程资料并生成知识笔记…</div>';
  try{
    const data=await api('/api/teacher-ai/knowledge-organize',{method:'POST',timeoutMs:90000,body:JSON.stringify({
      courseId:course.id,chapter:$('#taiKChapter')?.value||'',instruction:$('#taiKInstruction')?.value.trim()||'',
    })});
    teacherAiToolDraft={courseId:course.id,...data.draft,sourceRefs:data.sourceRefs||[]};
    result.innerHTML=`<div class="teacher-tool-result">
      <div class="small bold mb8">AI 整理预览 · ${esc(data.provider||'AI')}${data.model?` · ${esc(data.model)}`:''}</div>
      <div class="auth-field"><label>标题</label><input id="taiKTitle" value="${esc(data.draft.title)}"></div>
      <div class="grid-2">
        <div class="auth-field"><label>文件夹</label><input id="taiKFolder" value="${esc(data.draft.folder)}"></div>
        <div class="auth-field"><label>标签（逗号分隔）</label><input id="taiKTags" value="${esc((data.draft.tags||[]).join('，'))}"></div>
      </div>
      <div class="auth-field"><label>正文（Markdown，可修改）</label><textarea id="taiKContent" rows="14">${esc(data.draft.content_md)}</textarea></div>
      ${(data.sources||[]).length?`<div class="small muted">资料依据：${data.sources.map(esc).join(' · ')}</div>`:''}
      <div class="mt12"><button class="btn btn-primary" onclick="saveTeacherKnowledgeDraft()">${ico('check')}保存到课程知识库</button></div>
    </div>`;
  }catch(err){if(result)result.innerHTML='';teacherAiShowError('taiKError',err.message||'整理失败，请重试');}
  finally{if(button)button.disabled=false;}
}
async function saveTeacherKnowledgeDraft(){
  if(!teacherAiToolDraft)return;
  const title=$('#taiKTitle')?.value.trim()||'',content=$('#taiKContent')?.value.trim()||'';
  if(!title||!content)return toast('请填写标题和正文');
  const tags=($('#taiKTags')?.value||'').split(/[,，]/).map(item=>item.trim()).filter(Boolean).slice(0,8);
  await saveTeacherAiKnowledge({...teacherAiToolDraft,title,content_md:content,folder:$('#taiKFolder')?.value.trim()||'AI整理',tags});
}

function openTeacherMaterialTool(){
  const course=teacherAiCourseOrToast();if(!course)return;
  teacherAiToolDraft=null;
  openModal('AI检索备课素材',`
    <div class="auth-tip">AI 只从平台近 72 小时采集的官方要闻中检索，并生成课堂讨论角度；确认后写入“我的素材库”。不会编造新闻链接。</div>
    <div class="auth-field"><label>检索关键词</label><input id="taiMQuery" placeholder="如：高质量发展、科技创新、乡村振兴"></div>
    <div class="grid-2">
      <div class="auth-field"><label>适配章节</label><select id="taiMChapter">${teacherAiChapterOptions()}</select></div>
      <div class="auth-field"><label>素材数量</label><select id="taiMCount"><option value="3">3 条</option><option value="5" selected>5 条</option></select></div>
    </div>
    <div class="auth-error" id="taiMError" role="alert"></div>
    <div id="taiMResult"></div>`,
  `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" id="taiMRun" onclick="runTeacherMaterialTool()">${ico('spark')}检索并生成</button>`,{size:'lg'});
}
async function runTeacherMaterialTool(){
  const course=teacherAiCourseOrToast();if(!course)return;
  const error=$('#taiMError'),result=$('#taiMResult'),button=$('#taiMRun');
  if(error)error.textContent='';if(button)button.disabled=true;
  if(result)result.innerHTML='<div class="small muted" style="padding:12px 0">正在检索官方要闻并生成课堂素材…</div>';
  try{
    const data=await api('/api/teacher-ai/materials',{method:'POST',timeoutMs:90000,body:JSON.stringify({
      courseId:course.id,query:$('#taiMQuery')?.value.trim()||'',chapter:$('#taiMChapter')?.value||'',limit:Number($('#taiMCount')?.value)||5,
    })});
    const items=data.items||[];
    if(!items.length){result.innerHTML=`<div class="learning-state">${esc(data.message||'没有找到可入库的素材')}</div>`;return;}
    teacherAiToolDraft={type:'materials',courseId:course.id,items};
    result.innerHTML=`<div class="teacher-tool-result"><div class="small bold mb8">检索到 ${items.length} 条素材草稿，请选择后入库</div>
      ${items.map((item,index)=>`<label class="teacher-tool-item"><input type="checkbox" data-tai-material="${index}" checked><div><div class="bold">${esc(item.title)}</div><div class="small muted">${esc(item.source||'官方媒体')} · ${esc(chatSessionTime(item.publishedAt))} · ${esc(item.chapter||'')}</div><div class="small">讨论角度：${esc(item.angle)}</div><div class="small muted teacher-tool-pre">${esc(item.content)}</div>${item.url?`<a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer" class="small">查看原文</a>`:''}</div></label>`).join('')}
      <div class="mt12"><button class="btn btn-primary" onclick="saveTeacherMaterialDrafts()">${ico('check')}保存选中素材</button></div></div>`;
  }catch(err){if(result)result.innerHTML='';teacherAiShowError('taiMError',err.message||'检索失败，请重试');}
  finally{if(button)button.disabled=false;}
}
async function saveTeacherMaterialDrafts(){
  if(!teacherAiToolDraft?.items?.length)return;
  const picks=[...document.querySelectorAll('[data-tai-material]:checked')]
    .map(input=>teacherAiToolDraft.items[Number(input.dataset.taiMaterial)]).filter(Boolean);
  if(!picks.length)return toast('请至少选择一条素材');
  let saved=0,failed=0;
  for(const item of picks){
    try{
      await DB.add('materials',{title:item.title,chapter:item.chapter,angle:item.angle,content:item.content,url:item.url,source:item.source,adopted:false,course_id:teacherAiToolDraft.courseId});
      saved+=1;
    }catch(error){failed+=1;}
  }
  if(!saved)return toast('素材保存失败，请重试');
  state.data=await DB.loadAll();
  closeModal();
  toast(`已保存 ${saved} 条素材${failed?`，${failed} 条失败`:''}`);
  navigateTo('t-material');
}

function openTeacherAnalyticsTool(){
  const course=teacherAiCourseOrToast();if(!course)return;
  teacherAiToolDraft=null;
  openModal('AI学情分析',`
    <div class="auth-tip">AI 将读取当前课程的真实教学班、学生人数、考勤、提问和学习事件统计，生成学情分析；可保存为知识库分析记录。</div>
    <div class="auth-field"><label>分析关注点（可选）</label><textarea id="taiAInstruction" rows="3" placeholder="如：重点关注到课率变化、学生提问分布和下一步分层教学"></textarea></div>
    <div class="auth-error" id="taiAError" role="alert"></div>
    <div id="taiAResult"></div>`,
  `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" id="taiARun" onclick="runTeacherAnalyticsTool()">${ico('spark')}生成分析</button>`,{size:'lg'});
}
async function runTeacherAnalyticsTool(){
  const course=teacherAiCourseOrToast();if(!course)return;
  const error=$('#taiAError'),result=$('#taiAResult'),button=$('#taiARun');
  if(error)error.textContent='';if(button)button.disabled=true;
  if(result)result.innerHTML='<div class="small muted" style="padding:12px 0">正在汇总真实学情数据并生成分析…</div>';
  try{
    const data=await api('/api/teacher-ai/analytics',{method:'POST',timeoutMs:90000,body:JSON.stringify({
      courseId:course.id,instruction:$('#taiAInstruction')?.value.trim()||'',
    })});
    teacherAiToolDraft={courseId:course.id,...data.draft};
    const c=data.context||{};
    result.innerHTML=`<div class="teacher-tool-result">
      <div class="pill-row"><span class="tag gray">教学班 ${esc(String((c.classes||[]).length))}</span><span class="tag gray">学生 ${esc(String(c.studentCount||0))}</span><span class="tag gray">到课率 ${esc(String(c.attendance?.rate??0))}%</span><span class="tag gray">提问 ${esc(String(c.questions?.total||0))}</span></div>
      <div class="teacher-tool-report">${renderChatMarkdown(data.draft.content_md)}</div>
      <div class="mt12"><button class="btn btn-primary" onclick="saveTeacherReportDraft()">${ico('book')}保存为学情分析记录</button></div>
    </div>`;
  }catch(err){if(result)result.innerHTML='';teacherAiShowError('taiAError',err.message||'分析失败，请重试');}
  finally{if(button)button.disabled=false;}
}

function openTeacherQuestionTool(){
  const course=teacherAiCourseOrToast();if(!course)return;
  teacherAiToolDraft=null;
  openModal('AI出题入库',`
    <div class="auth-tip">AI 依据当前课程知识库生成题目；确认后写入“我的题目库”，可在出题与题库中继续编辑或组卷。</div>
    <div class="grid-2">
      <div class="auth-field"><label>题型</label><select id="taiQQtype">${PAPER_TYPES.map(item=>`<option value="${esc(item.name)}">${esc(item.name)}</option>`).join('')}</select></div>
      <div class="auth-field"><label>题量</label><input id="taiQCount" type="number" min="1" max="8" value="3"></div>
    </div>
    <div class="auth-field"><label>章节</label><select id="taiQChapter">${teacherAiChapterOptions()}</select></div>
    <div class="auth-field"><label>命题要求</label><textarea id="taiQInstruction" rows="3" placeholder="如：围绕新发展理念，设置一道材料理解题，难度中等"></textarea></div>
    <div class="auth-error" id="taiQError" role="alert"></div>
    <div id="taiQResult"></div>`,
  `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" id="taiQRun" onclick="runTeacherQuestionTool()">${ico('spark')}生成题目</button>`,{size:'lg'});
}
async function runTeacherQuestionTool(){
  const course=teacherAiCourseOrToast();if(!course)return;
  const error=$('#taiQError'),result=$('#taiQResult'),button=$('#taiQRun');
  if(error)error.textContent='';if(button)button.disabled=true;
  if(result)result.innerHTML='<div class="small muted" style="padding:12px 0">正在依据课程知识库命题…</div>';
  try{
    const data=await api('/api/teacher-ai/questions',{method:'POST',timeoutMs:90000,body:JSON.stringify({
      courseId:course.id,qtype:$('#taiQQtype')?.value||'',count:Number($('#taiQCount')?.value)||3,
      chapter:$('#taiQChapter')?.value||'',instruction:$('#taiQInstruction')?.value.trim()||'',
    })});
    const items=data.items||[];
    teacherAiToolDraft={type:'questions',courseId:course.id,items};
    result.innerHTML=`<div class="teacher-tool-result"><div class="small bold mb8">生成 ${items.length} 道${esc(data.qtype?.name||'题目')}，请选择后入库</div>
      ${items.map((item,index)=>`<label class="teacher-tool-item"><input type="checkbox" data-tai-question="${index}" checked><div><div class="bold">${index+1}. ${esc(item.stem)}</div>${item.options?`<div class="small muted teacher-tool-pre">${esc(item.options)}</div>`:''}<div class="small">答案：${esc(item.answer)}</div><div class="small muted">知识点：${esc(item.knowledge)}</div></div></label>`).join('')}
      <div class="small muted">依据：${(data.sources||[]).map(esc).join(' · ')||'课程知识库'}</div>
      <div class="mt12"><button class="btn btn-primary" onclick="saveTeacherQuestionDrafts()">${ico('check')}保存选中题目</button></div></div>`;
  }catch(err){if(result)result.innerHTML='';teacherAiShowError('taiQError',err.message||'命题失败，请重试');}
  finally{if(button)button.disabled=false;}
}
async function saveTeacherQuestionDrafts(){
  if(!teacherAiToolDraft?.items?.length)return;
  const picks=[...document.querySelectorAll('[data-tai-question]:checked')]
    .map(input=>teacherAiToolDraft.items[Number(input.dataset.taiQuestion)]).filter(Boolean);
  if(!picks.length)return toast('请至少选择一道题目');
  let saved=0,failed=0;
  for(const item of picks){
    try{await DB.add('question_bank',{...item,course_id:teacherAiToolDraft.courseId});saved+=1;}
    catch(error){failed+=1;}
  }
  if(!saved)return toast('题目保存失败，请重试');
  state.data=await DB.loadAll();
  closeModal();
  toast(`已保存 ${saved} 道题目${failed?`，${failed} 道失败`:''}`);
  navigateTo('t-bank');
}

function openTeacherScheduleTool(){
  const course=teacherAiCourseOrToast();if(!course)return;
  teacherAiToolDraft=null;
  openModal('AI课表内容',`
    <div class="auth-tip">AI 将读取当前课程真实课次与考试安排，生成每次课的课前准备、课堂活动和课后任务；可保存为“教学安排”知识记录。</div>
    <div class="grid-2">
      <div class="auth-field"><label>规划范围</label><select id="taiSDays"><option value="7">未来 7 天</option><option value="14" selected>未来 14 天</option><option value="30">未来 30 天</option></select></div>
      <div class="auth-field"><label>指定章节（可选）</label><select id="taiSChapter"><option value="">由 AI 按教学进度选择</option>${(COURSE_CHAPTERS||[]).map(item=>`<option value="${esc(item)}">${esc(item)}</option>`).join('')}</select></div>
    </div>
    <div class="auth-field"><label>教学要求（可选）</label><textarea id="taiSInstruction" rows="3" placeholder="如：每次课安排 10 分钟时政讨论，并为下一次课准备复习"></textarea></div>
    <div class="auth-error" id="taiSError" role="alert"></div>
    <div id="taiSResult"></div>`,
  `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" id="taiSRun" onclick="runTeacherScheduleTool()">${ico('spark')}生成安排</button>`,{size:'lg'});
}
async function runTeacherScheduleTool(){
  const course=teacherAiCourseOrToast();if(!course)return;
  const error=$('#taiSError'),result=$('#taiSResult'),button=$('#taiSRun');
  if(error)error.textContent='';if(button)button.disabled=true;
  if(result)result.innerHTML='<div class="small muted" style="padding:12px 0">正在读取真实课表并生成教学安排…</div>';
  try{
    const data=await api('/api/teacher-ai/schedule',{method:'POST',timeoutMs:90000,body:JSON.stringify({
      courseId:course.id,days:Number($('#taiSDays')?.value)||14,chapter:$('#taiSChapter')?.value||'',instruction:$('#taiSInstruction')?.value.trim()||'',
    })});
    teacherAiToolDraft={courseId:course.id,...data.draft};
    result.innerHTML=`<div class="teacher-tool-result">
      <div class="pill-row"><span class="tag gray">真实课次 ${esc(String((data.sessions||[]).length))} 次</span><span class="tag gray">考试 ${esc(String((data.exams||[]).length))} 场</span><span class="tag gray">${esc(data.provider||'AI')}</span></div>
      <div class="teacher-tool-report">${renderChatMarkdown(data.draft.content_md)}</div>
      <div class="mt12"><button class="btn btn-primary" onclick="saveTeacherReportDraft()">${ico('book')}保存为教学安排记录</button><button class="btn btn-ghost ml8" onclick="closeModal();navigateTo('t-calendar')">打开课表</button></div>
    </div>`;
  }catch(err){if(result)result.innerHTML='';teacherAiShowError('taiSError',err.message||'生成失败，请重试');}
  finally{if(button)button.disabled=false;}
}

PAGES_T['t-summary']=function(){
  const students=state.data.students||[];
  const attends=state.data.attendance||[];
  const logs=(state.data.chat_logs||[]).length;
  const seats=attends.reduce((s,a)=>s+a.a,0),present=attends.reduce((s,a)=>s+a.p,0);
  const rate=seats?(present/seats*100).toFixed(1):'0';
  const topics=state.data.analytics?.topics||[];
  const maxTopic=Math.max(1,...topics.map(topic=>topic.count));
  return `${head('学期总结','',`
  <button class="btn btn-ghost" onclick="refreshTermStats()">${ico('refresh')}刷新数据</button>
  <button class="btn btn-primary" onclick="exportTermReport()">${ico('download')}导出学期报告</button>`)}
<div class="stat-grid">
  <div class="stat-card"><div class="stat-top"><span class="stat-label">在读学生</span><span class="stat-ico">${ico('users')}</span></div><div class="stat-value">${students.length}<small>人</small></div><div class="stat-trend">${attendClasses().length} 个班</div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">累计答疑</span><span class="stat-ico">${ico('chat')}</span></div><div class="stat-value">${logs}<small>次</small></div><div class="stat-trend">当前账号课程问答记录</div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">考勤人次</span><span class="stat-ico">${ico('calendar')}</span></div><div class="stat-value">${seats}<small>人次</small></div><div class="stat-trend">${attends.length} 次签到累计</div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">平均到课率</span><span class="stat-ico">${ico('check')}</span></div><div class="stat-value">${rate}<small>%</small></div><div class="stat-trend">实到 ${present} / 应到 ${seats}</div></div>
</div>
<div class="grid-2">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>各专题提问热度</div></div><div class="panel-body">
    ${topics.length?`<div id="summaryTopicsChart" class="workspace-chart" role="img" aria-label="各专题提问热度"></div>`:'<div class="small muted" style="padding:40px;text-align:center">暂无问题数据</div>'}
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>高频问题</div></div><div class="panel-body">
    <div class="notice" style="margin-bottom:${topics.length?'12px':'0'}">${ico('spark','ni')}<div><div class="notice-d">${topics.length?`提问最多：${esc(topics[0].name)}（${topics[0].count} 条）`:'暂无提问统计'}</div></div></div>
    ${topics.slice(0,5).map((topic,index)=>`<div class="list-row"><span class="q-rank ${index===0?'':'gray'}">${index+1}</span><div class="lr-main"><div class="lr-title">${esc(topic.name)}</div><div class="lr-sub">占全部提问 ${Math.round((Number(topic.count)||0)/Math.max(1,topics.reduce((sum,item)=>sum+(Number(item.count)||0),0))*100)}%</div></div><span class="tag ${index===0?'red':'gray'}">${topic.count} 条</span></div>`).join('')}
  </div></div>
</div>`;};
function mountSummaryTopicsChart(){
  const topics=[...(state.data.analytics?.topics||[])].sort((a,b)=>(Number(b.count)||0)-(Number(a.count)||0)).slice(0,6);
  if(!topics.length)return;
  mountWorkspaceChart('summaryTopicsChart',{
    animationDuration:500,
    animationEasing:'cubicOut',
    grid:{left:8,right:8,top:28,bottom:8,containLabel:true},
    tooltip:vizTooltip({trigger:'axis',valueFormatter:value=>value+' 条提问'}),
    xAxis:{type:'category',data:topics.map(item=>item.name),axisTick:{show:false},axisLine:{lineStyle:{color:VIZ_THEME.axis}},axisLabel:{color:VIZ_THEME.ink2,fontSize:12,margin:12,interval:0,overflow:'truncate',width:84}},
    yAxis:{type:'value',minInterval:1,axisLine:{show:false},axisTick:{show:false},axisLabel:{color:VIZ_THEME.ink3,fontSize:12},splitLine:{lineStyle:{color:VIZ_THEME.grid,type:'solid'}}},
    series:[{name:'提问热度',type:'bar',barMaxWidth:22,showBackground:true,backgroundStyle:{color:VIZ_THEME.track,borderRadius:[4,4,0,0]},data:topics.map((item,index)=>({value:Number(item.count)||0,itemStyle:{color:index===0?VIZ_THEME.primary:'#cfc8bc',borderRadius:[4,4,0,0]}})),label:{show:true,position:'top',distance:6,color:VIZ_THEME.ink,fontSize:12,fontWeight:600}}]
  });
}
AFTER['t-summary']=mountSummaryTopicsChart;
