/* ================= 新思智教 · 管理员控制台 ================= */

PAGES_T['admin-console']=function(){return `
${head('管理员控制台','在线状态、组织与平台数据',`
  <button class="btn btn-ghost" onclick="navigateTo('t-knowledge')">${ico('book')}知识库管理</button>
  <button class="btn btn-ghost" aria-label="刷新管理员控制台" title="刷新" onclick="loadAdminConsole(true)">${ico('refresh')}</button>`)}
<div id="adminContent" role="tabpanel" aria-label="管理员控制台内容"></div>`;};
AFTER['admin-console']=()=>loadAdminConsole();

function adminSections(){
  return (NAV.admin||[]).find(item=>item.id==='admin-console')?.sections||[];
}
function adminSectionMeta(id){
  return adminSections().find(section=>section.id===id)||adminSections()[0]||{id:'overview',name:'概览',desc:''};
}
function adminGoSection(tab){
  if(!state.auth||state.role!=='admin'||!tab)return;
  state.adminTab=tab;
  if(state.page!=='admin-console'){navigateTo('admin-console');return;}
  switchAdminTab(tab);
}
function adminSyncNav(){
  if(state.role!=='admin')return;
  const sectionId=state.adminTab||'overview';
  $$('#navMenu [data-admin-section]').forEach(button=>{
    const selected=state.page==='admin-console'&&button.dataset.adminSection===sectionId;
    button.classList.toggle('active',selected);
    if(selected)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  const parent=$('#navMenu .nav-item[data-page="admin-console"]');
  if(parent){
    const active=state.page==='admin-console';
    parent.classList.toggle('active',active);
    if(active)parent.setAttribute('aria-current','page');
    else parent.removeAttribute('aria-current');
  }
  if(state.page==='admin-console'){
    const section=adminSectionMeta(sectionId);
    const title=$('.page-title');if(title)title.textContent=section.id==='overview'?'管理员控制台':section.name;
    const desc=$('.page-desc');if(desc)desc.textContent=section.desc||'';
    const crumb=$('#workspacePage');if(crumb)crumb.textContent='管理员控制台 · '+(section.id==='overview'?'概览':section.name);
  }
  updateAdminOnlineBadge();
  updateAdminAccessBadge();
}

async function loadAdminConsole(force=false){
  const tab=state.adminTab||'overview';
  if(!state.admin||force){
    const [overview,tables,colleges]=await Promise.all([api('/api/admin/overview'),api('/api/admin/tables'),api('/api/admin/colleges')]);
    state.admin={tab,overview:overview,tables:tables.tables,colleges:colleges.items||[],currentTable:null,rows:[],columns:[],primaryKeys:[],offset:0,query:'',users:[],accessRequests:[],sqlResult:null,online:null,onlineTimer:null,onlineLoading:false,onlineFilter:'active'};
    updateAdminOnlineBadge(Number(overview.onlineUsers)||0);
    updateAdminAccessBadge(Number(overview.pendingAccessRequests)||0);
  }
  switchAdminTab(state.adminTab||'overview');
}

function updateAdminOnlineBadge(value){
  const badge=$('#navAdminOnlineBadge');if(!badge)return;
  const count=value!==undefined?Number(value)||0:Number(state.admin?.online?.summary?.onlineUsers??state.admin?.overview?.onlineUsers??0)||0;
  badge.textContent=count>999?'999+':String(count);
  badge.hidden=count<=0;
}
function updateAdminAccessBadge(value){
  const badge=$('#navAdminAccessBadge');if(!badge)return;
  const count=value!==undefined?Number(value)||0:Number(state.admin?.overview?.pendingAccessRequests??0)||0;
  badge.textContent=count>999?'999+':String(count);
  badge.hidden=count<=0;
}

function renderAdminOverview(){
  const box=$('#adminContent');if(!box)return;
  const data=state.admin?.overview||{};
  const provider=data.provider||{};
  const pending=Number(data.pendingAccessRequests)||0;
  const users=Number(data.users)||0;
  const online=Number(data.onlineUsers)||0;
  const auditLogs=Number(data.auditLogs)||0;
  const aiRequests=Number(data.aiRequests)||0;
  const aiErrors=Number(data.aiErrors)||0;
  updateAdminAccessBadge(pending);
  const governance=data.governance||{},storage=governance.storage||{},notifications=governance.notifications||{},grades=governance.grades||{};
  const jobs=notifications.jobsByStatus||{},batches=grades.batchesByStatus||{},exams=Array.isArray(grades.exams)?grades.exams:[];
  const batchTotal=Object.values(batches).reduce((sum,value)=>sum+Number(value||0),0);
  box.innerHTML=`
    <div class="stat-grid stat-grid-compact">
      <button type="button" class="stat-card clickable" aria-label="账号管理，${users} 个账号" onclick="switchAdminTab('users')"><span class="stat-label">账号</span><span class="stat-value">${users}<small>个</small></span><span class="stat-trend">管理员统一发放</span></button>
      <button type="button" class="stat-card clickable" aria-label="在线账号 ${online} 个" onclick="switchAdminTab('online')"><span class="stat-label">在线账号</span><span class="stat-value">${online}<small>个</small></span><span class="stat-trend">2 分钟内有活动</span></button>
      <button type="button" class="stat-card clickable" aria-label="待处理申请 ${pending} 条" onclick="switchAdminTab('access-requests')"><span class="stat-label">待处理申请</span><span class="stat-value">${pending}<small>条</small></span><span class="stat-trend">学生加入课程</span></button>
      <button type="button" class="stat-card clickable" aria-label="审计记录 ${auditLogs} 条" onclick="adminOpenTable('audit_logs')"><span class="stat-label">审计记录</span><span class="stat-value">${auditLogs}<small>条</small></span><span class="stat-trend">后台写操作</span></button>
    </div>
    <div class="grid-2">
      <section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>问答服务<span class="sub">${esc(qaServiceStatus(provider))}</span></div><button class="btn btn-sm btn-ghost" onclick="switchAdminTab('ai')">查看服务状态</button></div><div class="panel-body tight">
        <div class="list-row"><span class="lr-mark ${aiErrors?'red':''}"></span><div class="lr-main"><div class="lr-title">问答请求</div><div class="lr-sub">课程知识库检索与外部模型调用</div></div><b>${aiRequests}</b></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">失败问答</div><div class="lr-sub">仅统计真实失败请求</div></div><span class="tag ${aiErrors?'red':'green'}">${aiErrors}</span></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">审计记录</div><div class="lr-sub">后台写操作留痕</div></div><b>${auditLogs}</b></div>
      </div></section>
      <section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>教学文件<span class="sub">存储与媒体</span></div></div><div class="panel-body tight">
        <div class="list-row"><div class="lr-main"><div class="lr-title">已就绪文件</div><div class="lr-sub">${storage.files||0} 个 · ${esc(knowledgeFileSize(storage.bytes||0))}</div></div></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">配额占用</div><div class="lr-sub">${esc(knowledgeFileSize(storage.usedBytes||0))} / ${esc(knowledgeFileSize(storage.limitBytes||0))}</div></div></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">媒体处理失败</div></div><b>${storage.failedMedia||0}</b></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">存储后端</div><div class="lr-sub">${(storage.byBackend||[]).map(item=>`${esc(item.backend)} ${item.files||0}`).join(' · ')||'—'}</div></div></div>
      </div></section>
      <section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>通知投递</div><button class="btn btn-sm btn-ghost" onclick="adminOpenTable('notification_jobs')">查看任务状态</button></div><div class="panel-body tight">
        <div class="list-row"><div class="lr-main"><div class="lr-title">待处理</div></div><b>${jobs.pending||0}</b></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">处理中</div></div><b>${jobs.processing||0}</b></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">已投递</div></div><b>${jobs.delivered||0}</b></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">失败</div></div><b>${jobs.failed||0}</b></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">已取消</div></div><b>${jobs.cancelled||0}</b></div>
      </div></section>
      <section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>成绩治理</div></div><div class="panel-body tight">
        <div class="list-row"><div class="lr-main"><div class="lr-title">已发布考试</div></div><b>${grades.publishedExams||0}</b></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">导入批次</div></div><b>${batchTotal}</b></div>
        <div class="list-row"><div class="lr-main"><div class="lr-title">成绩更正</div></div><b>${grades.corrections||0}</b></div>
        ${exams.length?`<div class="learning-table-wrap mt8"><table class="learning-table"><thead><tr><th>考试</th><th>发布状态</th><th>导出</th></tr></thead><tbody>${exams.map(exam=>`<tr><td>${esc(exam.label||exam.id)}</td><td>${exam.publishedAt?'<span class="tag green">已发布</span>':'<span class="tag gray">未发布</span>'}</td><td><button class="btn btn-ghost btn-sm" onclick="adminExportExam('${esc(exam.id)}')">CSV</button></td></tr>`).join('')}</tbody></table></div>`:emptyState({icon:'quiz',title:'暂无考试',description:'创建考试后，可在这里查看发布状态并导出成绩。'})}
      </div></section>
    </div>`;
}
function adminExportExam(id){
  const link=document.createElement('a');link.href=withTabSession('/api/admin/exams/'+encodeURIComponent(id)+'/export.csv');link.download='';
  document.body.appendChild(link);link.click();link.remove();
}
function adminOpenTable(table){
  state.admin.currentTable=table;
  switchAdminTab('tables');
}

function switchAdminTab(tab){
  if(!state.admin)return;
  state.admin.tab=tab;
  state.adminTab=tab;
  if(tab!=='online')adminStopOnlineTimer();
  adminSyncNav();
  if(tab==='overview')renderAdminOverview();
  if(tab==='tables')renderAdminTables();
  if(tab==='sql')renderAdminSql();
  if(tab==='users')loadAdminUsers();
  if(tab==='colleges')loadAdminColleges();
  if(tab==='access-requests')loadAdminAccessRequests();
  if(tab==='online')loadAdminOnline(true);
  if(tab==='ai')renderAdminAi();
  if(tab==='platform-settings')loadAdminPlatformSettings();
}

function adminStopOnlineTimer(){
  if(state.admin?.onlineTimer){clearInterval(state.admin.onlineTimer);state.admin.onlineTimer=null;}
}
function adminStartOnlineTimer(){
  adminStopOnlineTimer();
  if(!state.admin)return;
  state.admin.onlineTimer=setInterval(()=>{
    if(!state.admin||state.admin.tab!=='online'||!$('#adminOnlineStats')){adminStopOnlineTimer();return;}
    if(document.hidden)return;
    loadAdminOnline(false).catch(()=>{});
  },15000);
}
async function loadAdminOnline(showLoading){
  const box=$('#adminContent');if(!box||state.admin?.tab!=='online')return;
  if(state.admin.onlineLoading)return;
  state.admin.onlineLoading=true;
  if(showLoading||!state.admin.online)box.innerHTML='<div class="small muted">正在读取在线状态…</div>';
  try{
    const data=await api('/api/admin/online');
    if(state.admin.tab!=='online')return;
    state.admin.online=data;
    updateAdminOnlineBadge(Number(data.summary?.onlineUsers)||0);
    renderAdminOnline();
    adminStartOnlineTimer();
  }catch(error){
    if(state.admin.tab!=='online')return;
    box.innerHTML='<div class="learning-state is-error">在线状态读取失败：'+esc(error.message||'请重试')+'</div><button class="btn btn-ghost mt16" onclick="loadAdminOnline(true)">重新加载</button>';
  }finally{
    if(state.admin)state.admin.onlineLoading=false;
  }
}
function adminRelativeTime(value){
  const ms=Date.parse(value);if(!Number.isFinite(ms))return '从未登录';
  const diff=Math.max(0,Date.now()-ms);
  if(diff<60_000)return '刚刚';
  if(diff<3_600_000)return `${Math.floor(diff/60_000)} 分钟前`;
  if(diff<86_400_000)return `${Math.floor(diff/3_600_000)} 小时前`;
  return `${Math.floor(diff/86_400_000)} 天前`;
}
function adminDeviceLabel(userAgent){
  if(!userAgent)return '未知设备';
  const browser=/Edg\//.test(userAgent)?'Edge':/Chrome\//.test(userAgent)?'Chrome':/Firefox\//.test(userAgent)?'Firefox':/Safari\//.test(userAgent)?'Safari':'浏览器';
  const os=/Windows/.test(userAgent)?'Windows':/Mac OS X/.test(userAgent)?'macOS':/Android/.test(userAgent)?'Android':/iPhone|iPad/.test(userAgent)?'iOS':/Linux/.test(userAgent)?'Linux':'';
  return [browser,os].filter(Boolean).join(' · ');
}
function adminOnlineStatusChip(item){
  const map={online:['green','在线'],idle:['blue','空闲'],offline:['gray','离线']};
  const tone=map[item.state]||map.offline;
  return `<span class="tag ${tone[0]}">${tone[1]}</span>`;
}
function adminSetOnlineFilter(mode){
  if(!state.admin)return;
  state.admin.onlineFilter=mode==='all'?'all':'active';
  renderAdminOnline();
}
function renderAdminOnline(){
  const box=$('#adminContent');const data=state.admin?.online;if(!box||!data)return;
  const summary=data.summary||{},allItems=Array.isArray(data.items)?data.items:[];
  const filter=state.admin.onlineFilter==='all'?'all':'active';
  const items=filter==='all'?allItems:allItems.filter(item=>item.state!=='offline');
  const activeCount=(summary.onlineUsers||0)+(allItems.filter(item=>item.state==='idle').length||0);
  const generated=Date.parse(data.generatedAt||'');
  const generatedLabel=Number.isFinite(generated)?new Date(generated).toLocaleTimeString('zh-CN',{hour12:false}):'—';
  box.innerHTML=`
    <section class="panel">
      <div class="panel-head">
        <div class="panel-title"><span class="dot"></span>账号在线状态<span class="sub">每 15 秒自动刷新 · 生成于 ${esc(generatedLabel)}</span></div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm ${filter==='active'?'btn-primary':'btn-ghost'}" aria-pressed="${filter==='active'}" onclick="adminSetOnlineFilter('active')">在线与空闲 ${activeCount}</button>
          <button type="button" class="btn btn-sm ${filter==='all'?'btn-primary':'btn-ghost'}" aria-pressed="${filter==='all'}" onclick="adminSetOnlineFilter('all')">全部账号 ${summary.totalUsers||0}</button>
          <button type="button" class="btn btn-sm btn-ghost" onclick="loadAdminOnline(true)">${ico('refresh')}刷新</button>
        </div>
      </div>
      <div class="panel-body">
        <div class="stat-grid stat-grid-compact" id="adminOnlineStats">
          <div class="stat-card"><span class="stat-label">在线账号</span><span class="stat-value">${summary.onlineUsers||0}<small>个</small></span><span class="stat-trend">实时连接或 2 分钟内有请求</span></div>
          <div class="stat-card"><span class="stat-label">实时连接</span><span class="stat-value">${summary.connectedUsers||0}<small>个</small></span><span class="stat-trend">SSE 通知通道在线</span></div>
          <div class="stat-card"><span class="stat-label">活跃会话</span><span class="stat-value">${summary.activeSessions||0}<small>个</small></span><span class="stat-trend">30 分钟内有活动的登录会话</span></div>
          <div class="stat-card"><span class="stat-label">账号总数</span><span class="stat-value">${summary.totalUsers||0}<small>个</small></span><span class="stat-trend">本租户全部账号</span></div>
        </div>
        <div class="small muted mb8">在线 = 已建立实时通知连接，或 2 分钟内有请求；空闲 = 30 分钟内有活动。数据来自登录会话表与实时通知连接，不使用模拟状态。</div>
        <div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>账号</th><th>学院</th><th>类型</th><th>状态</th><th>最近活动</th><th>登录设备</th><th>有效会话</th><th>操作</th></tr></thead><tbody>
          ${items.length?items.map(item=>`<tr>
            <td><strong>${esc(item.name||'')}</strong><div class="small muted">${esc(item.email||'')}</div></td>
            <td>${esc(item.collegeName||'—')}</td>
            <td><span class="tag ${item.accountType==='admin'?'red':'gray'}">${ACCOUNT_TYPE_LABELS[item.accountType]||'未知类型'}</span></td>
            <td>${adminOnlineStatusChip(item)}</td>
            <td><span title="${esc(item.lastSeenAt||'')}">${esc(adminRelativeTime(item.lastSeenAt))}</span><div class="small muted">${esc(item.lastSeenAt?formatDateTime(item.lastSeenAt):'—')}</div></td>
            <td><span title="${esc(item.userAgent||'')}">${esc(adminDeviceLabel(item.userAgent))}</span><div class="small muted">${esc(item.clientIp||'—')}</div></td>
            <td>${Number(item.sessionCount)||0}</td>
            <td><button type="button" class="btn btn-sm btn-ghost" onclick="switchAdminTab('users')">管理账号</button></td>
          </tr>`).join(''):`<tr><td colspan="8" class="empty">${filter==='active'?'当前没有在线或空闲账号，可切换到“全部账号”查看离线名单。':'暂无账号'}</td></tr>`}
        </tbody></table></div>
      </div>
    </section>`;
}

function renderAdminTables(){
  const box=$('#adminContent');if(!box)return;
  const tables=state.admin.tables||[];
  const preferred=tables.find(table=>table.name==='courses')||tables.find(table=>table.name==='users')||tables.find(table=>!table.protected);
  if(!state.admin.currentTable)state.admin.currentTable=(preferred||tables.find(table=>!table.protected)||tables[0]||{}).name||null;
  box.innerHTML=`<div class="admin-split">
    <section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>数据表<span class="sub">${tables.length} 张</span></div></div><div class="panel-body tight admin-table-list">${tables.map(table=>`<button type="button" class="list-row clickable ${state.admin.currentTable===table.name?'active':''}" onclick="adminSelectTable('${table.name}')"><div class="lr-main"><div class="lr-title">${esc(table.name)}</div><div class="lr-sub">${table.count} 条记录</div></div></button>`).join('')}</div></section>
    <section class="panel" id="adminTableMain"><div class="panel-body"><div class="small muted">选择左侧数据表查看结构与记录</div></div></section>
  </div>`;
  requestAnimationFrame(()=>$('#adminContent .admin-table-list .list-row.active')?.scrollIntoView({block:'nearest'}));
  if(state.admin.currentTable)adminSelectTable(state.admin.currentTable);
}

async function adminSelectTable(table){
  state.admin.currentTable=table;state.admin.offset=0;state.admin.query='';
  await adminLoadRows();
}
async function adminLoadRows(){
  const table=state.admin.currentTable;if(!table)return;
  const requestId=state.admin.tableRequestId=(state.admin.tableRequestId||0)+1;
  const offset=state.admin.offset;
  const query=state.admin.query;
  const params=new URLSearchParams({limit:'50',offset:String(offset)});
  if(query)params.set('q',query);
  const main=$('#adminTableMain');
  if(main)main.innerHTML='<div class="panel-body"><div class="learning-state">正在读取 '+esc(table)+'…</div></div>';
  try{
    const data=await api('/api/admin/tables/'+encodeURIComponent(table)+'?'+params);
    if(requestId!==state.admin.tableRequestId||state.admin.currentTable!==table||state.admin.tab!=='tables')return;
    state.admin.columns=data.columns;state.admin.rows=data.rows;state.admin.limit=data.limit;state.admin.offset=data.offset;
    state.admin.primaryKeys=data.columns.filter(column=>column.primaryKey).map(column=>column.name);
    const info=(state.admin.tables||[]).find(item=>item.name===table);
    renderAdminTableMain(info);
  }catch(error){
    if(requestId!==state.admin.tableRequestId||state.admin.currentTable!==table||state.admin.tab!=='tables')return;
    const current=$('#adminTableMain');
    if(current)current.innerHTML='<div class="panel-body"><div class="learning-state is-error">记录读取失败：'+esc(error.message||'请求失败')+'</div><button class="btn btn-ghost btn-sm mt8" onclick="adminLoadRows()">重试</button></div>';
  }
}
function adminTableValue(column,value){
  if(value===null||value===undefined||value==='')return '';
  const key=String(column.name||'').toLowerCase(),text=String(value);
  if(/(status|state)$/.test(key))return statusLabel(text,{fallback:text});
  if(key==='role')return userRoleLabel(text);
  if(key==='account_type')return ACCOUNT_TYPE_LABELS[text]||text;
  if(key==='source_type')return KNOWLEDGE_SOURCE_TYPE_LABELS[text]||text;
  return text;
}
function renderAdminTableMain(info){
  const box=$('#adminTableMain');if(!box)return;
  const columns=state.admin.columns||[];
  const rows=state.admin.rows||[];
  const protectedTable=info?.protected;
  box.innerHTML=`
    <div class="panel-head">
      <div class="panel-title"><span class="dot"></span>${esc(state.admin.currentTable)}<span class="sub">${columns.length} 个字段 · ${info?.count||0} 条记录${protectedTable?' · 系统/审计表只读':''}</span></div>
      <div class="head-actions">
        <input id="adminTableQuery" class="kb-search" placeholder="搜索文本字段" value="${esc(state.admin.query||'')}" onkeydown="if(event.key==='Enter')adminSearchRows()">
        <button class="btn btn-ghost btn-sm" onclick="adminSearchRows()">${ico('eye')}查询</button>
        ${protectedTable?'':`<button class="btn btn-primary btn-sm" onclick="adminNewRow()">${ico('plus')}新增记录</button>`}
      </div>
    </div>
    <div class="panel-body">
      ${protectedTable?'<div class="small muted mb8">该表为只读视图；课程、账号、考勤、成绩、作业等数据请从对应业务页面维护。</div>':''}
      <div class="admin-schema mb8">${columns.map(column=>`<span class="tag ${column.primaryKey?'red':'gray'}">${esc(column.name)} <small>${esc(column.type||'')}${column.primaryKey?' · PK':''}</small></span>`).join('')}</div>
      <div class="learning-table-wrap"><table class="learning-table"><thead><tr>${columns.map(column=>`<th>${esc(column.name)}</th>`).join('')}${protectedTable?'':'<th>操作</th>'}</tr></thead><tbody>
        ${rows.length?rows.map(row=>{
          const keys=Object.fromEntries(state.admin.primaryKeys.map(key=>[key,row[key]]));
          const encoded=encodeURIComponent(JSON.stringify(keys));
          return `<tr>${columns.map(column=>`<td><span title="${esc(row[column.name])}">${esc(adminTableValue(column,row[column.name]))}</span></td>`).join('')}${protectedTable?'':`<td><button class="btn btn-sm btn-ghost" onclick="adminEditRow('${encoded}')">编辑</button><button class="btn btn-sm btn-ghost" onclick="adminDeleteRow('${encoded}')">删除</button></td>`}</tr>`;
        }).join(''):'<tr><td colspan="'+(columns.length+(protectedTable?0:1))+'" class="empty">暂无记录</td></tr>'}
      </tbody></table></div>
      <div class="learning-actions"><button class="btn btn-ghost btn-sm" ${state.admin.offset<=0?'disabled':''} onclick="adminPage(-1)">上一页</button><span class="small muted">第 ${Math.floor(state.admin.offset/50)+1} 页</span><button class="btn btn-ghost btn-sm" ${rows.length<50?'disabled':''} onclick="adminPage(1)">下一页</button></div>
    </div>`;
}
async function adminSearchRows(){state.admin.query=$('#adminTableQuery')?.value.trim()||'';state.admin.offset=0;await adminLoadRows();}
async function adminPage(delta){state.admin.offset=Math.max(0,state.admin.offset+delta*50);await adminLoadRows();}
function adminRowKeys(encoded){try{return JSON.parse(decodeURIComponent(encoded));}catch{return {};}}
function adminFindRow(encoded){const keys=adminRowKeys(encoded);return (state.admin.rows||[]).find(row=>state.admin.primaryKeys.every(key=>String(row[key])===String(keys[key])));}
function adminNewRow(){adminEditRow('',true);}
function adminEditRow(encoded,isNew=false){
  const row=isNew?{}:adminFindRow(encoded);if(!isNew&&!row)return;
  const fields=(state.admin.columns||[]).filter(column=>!column.primaryKey||isNew);
  const body=`<div class="learning-form-grid">${fields.map(column=>`<label><span>${esc(column.name)} <small>${esc(column.type||'')}</small></span><input data-admin-field="${esc(column.name)}" value="${esc(isNew?(column.defaultValue??''):(row[column.name]??''))}" ${column.notNull?'required':''}></label>`).join('')}</div>`;
  openModal(`${isNew?'新增':'编辑'} ${state.admin.currentTable}`,body,`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="adminSaveRow('${encoded}',${isNew})">保存</button>`,{size:fields.length>10?'xl':fields.length>5?'lg':'sm'});
}
async function adminSaveRow(encoded,isNew){
  const values={};$$('[data-admin-field]').forEach(input=>{values[input.dataset.adminField]=input.value;});
  const table=state.admin.currentTable;
  if(isNew)await api(`/api/admin/tables/${encodeURIComponent(table)}`,{method:'POST',body:JSON.stringify(values)});
  else await api(`/api/admin/tables/${encodeURIComponent(table)}`,{method:'PATCH',body:JSON.stringify({keys:adminRowKeys(encoded),values})});
  closeModal();await adminLoadRows();toast('记录已保存');
}
async function adminDeleteRow(encoded){
  if(!await appConfirm({title:'删除记录',message:'此操作不可恢复。确定删除这条记录吗？',confirmText:'删除',danger:true}))return;
  await api(`/api/admin/tables/${encodeURIComponent(state.admin.currentTable)}`,{method:'DELETE',body:JSON.stringify({keys:adminRowKeys(encoded)})});
  await adminLoadRows();toast('记录已删除');
}

function adminTenantId(){
  const tenantId=state.user?.tenantId||state.session?.user?.tenantId||document.querySelector('meta[name="tenant-id"]')?.content||(typeof TENANT_ID!=='undefined'?TENANT_ID:'');
  return String(tenantId);
}
function adminSqlTenantLiteral(){return adminTenantId().replace(/'/g,"''");}
function renderAdminSql(){
  const box=$('#adminContent');if(!box)return;
  const example=`SELECT * FROM courses WHERE tenant_id = '${adminSqlTenantLiteral()}' ORDER BY created_at DESC LIMIT 20;`;
  box.innerHTML=`<div class="grid-2">
    <section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>SQL 控制台<span class="sub">仅支持单条 SELECT</span></div></div><div class="panel-body">
      <div class="small muted mb8">当前租户：<strong>${esc(adminTenantId())}</strong>。租户表必须带 tenant_id = 当前租户条件，系统/审计表只读；数据变更请使用数据表 CRUD。</div>
      <label class="learning-field"><span>SQL</span><textarea id="adminSql" spellcheck="false">${esc(example)}</textarea></label>
      <label class="learning-field"><span>参数 JSON 数组</span><input id="adminSqlParams" placeholder='例如 ["2026"]'></label>
      <div class="learning-actions"><button class="btn btn-ghost btn-sm" onclick="fillAdminSql(&quot;SELECT * FROM knowledge_notes WHERE tenant_id = '${esc(adminSqlTenantLiteral())}' ORDER BY updated_at DESC LIMIT 20;&quot;)">知识库查询</button><button class="btn btn-ghost btn-sm" onclick="fillAdminSql(&quot;SELECT id, name, code, term FROM courses WHERE tenant_id = '${esc(adminSqlTenantLiteral())}';&quot;)">课程查询</button><button class="btn btn-primary btn-sm" onclick="runAdminSql()">${ico('play')}执行 SQL</button></div>
    </div></section>
    <section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>执行结果</div></div><div class="panel-body" id="adminSqlResult">${renderAdminSqlResult()}</div></section>
  </div>`;
}
function fillAdminSql(sql){const input=$('#adminSql');if(input)input.value=sql;}
async function runAdminSql(){
  const resultBox=$('#adminSqlResult');if(resultBox)resultBox.innerHTML='<div class="small muted">正在执行…</div>';
  try{
    const result=await api('/api/admin/sql',{method:'POST',body:JSON.stringify({sql:$('#adminSql')?.value||'',params:$('#adminSqlParams')?.value||''})});
    state.admin.sqlResult=result;if(resultBox)resultBox.innerHTML=renderAdminSqlResult();toast(`返回 ${result.rowCount} 行`);
  }catch(e){if(resultBox)resultBox.innerHTML=`<div class="auth-error">${esc(e.message)}</div>`;}
}
function renderAdminSqlResult(){
  const result=state.admin?.sqlResult;if(!result)return '<div class="small muted">执行结果将显示在这里</div>';
  if(!result.rows?.length)return '<div class="small muted">查询成功，无返回数据</div>';
  const columns=Object.keys(result.rows[0]);
  return `<div class="learning-table-wrap"><table class="learning-table"><thead><tr>${columns.map(column=>`<th>${esc(column)}</th>`).join('')}</tr></thead><tbody>${result.rows.map(row=>`<tr>${columns.map(column=>`<td>${esc(row[column])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${result.truncated?'<div class="small muted mt8">结果已截断为 200 行</div>':''}`;
}

const ACCOUNT_TYPE_LABELS={student:'学生',teacher:'教师',admin:'管理员'};
function adminUserAccountType(user){
  const declared=user.accountType||user.account_type;
  if(ACCOUNT_TYPE_LABELS[declared])return declared;
  const roles=Array.isArray(user.roles)?user.roles:[];
  return ['admin','teacher','student'].find(type=>roles.includes(type))||'student';
}
function adminCollegeOptions(selectedId = '') {
  const rows = (state.admin?.colleges || []).filter((row) => row.status === 'active' || String(row.id) === String(selectedId));
  return `<option value="">未指定学院</option>${rows.map((row) => `<option value="${esc(row.id)}" ${String(row.id) === String(selectedId) ? 'selected' : ''}>${esc(row.name)}${row.code ? `（${esc(row.code)}）` : ''}</option>`).join('')}`;
}

async function loadAdminColleges() {
  const box = $('#adminContent'); if (!box) return;
  box.innerHTML = '<div class="small muted">正在加载学院…</div>';
  try {
    const data = await api('/api/admin/colleges');
    if (state.admin.tab !== 'colleges') return;
    state.admin.colleges = data.items || [];
    box.innerHTML = `<section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学院列表<span class="sub">${state.admin.colleges.length} 个学院</span></div><button class="btn btn-primary btn-sm" onclick="openAdminCollegeForm()">${ico('plus')}新增学院</button></div><div class="panel-body tight"><div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>学院名称</th><th>代码</th><th>账号数</th><th>状态</th><th>操作</th></tr></thead><tbody>${state.admin.colleges.map((row) => `<tr><td><strong>${esc(row.name)}</strong></td><td>${esc(row.code || '—')}</td><td>${Number(row.userCount) || 0}</td><td><span class="tag ${row.status === 'active' ? 'green' : 'red'}">${row.status === 'active' ? '启用' : '停用'}</span></td><td><div class="admin-user-actions"><button class="btn btn-sm btn-ghost" onclick="openAdminCollegeForm('${esc(row.id)}')">编辑</button><button class="btn btn-sm btn-ghost" onclick="removeAdminCollege('${esc(row.id)}')">删除</button></div></td></tr>`).join('') || '<tr><td colspan="5" class="empty">暂无学院</td></tr>'}</tbody></table></div></div></section>`;
  } catch (error) {
    if (state.admin.tab !== 'colleges') return;
    box.innerHTML = '<div class="learning-state is-error">学院读取失败：' + esc(error.message || '请重试') + '</div>';
  }
}

function openAdminCollegeForm(id = '') {
  const row = (state.admin?.colleges || []).find((item) => item.id === id);
  openModal(row ? '编辑学院' : '新增学院',
    `<div class="learning-form-grid"><label><span>学院名称</span><input id="adminCollegeName" maxlength="120" value="${esc(row?.name || '')}" required></label><label><span>学院代码</span><input id="adminCollegeCode" maxlength="40" value="${esc(row?.code || '')}" placeholder="如：MARX"></label><label><span>状态</span><select id="adminCollegeStatus"><option value="active" ${row?.status !== 'disabled' ? 'selected' : ''}>启用</option><option value="disabled" ${row?.status === 'disabled' ? 'selected' : ''}>停用</option></select></label></div><div class="auth-error" id="adminCollegeError"></div>`,
    `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="saveAdminCollege('${esc(id)}')">保存</button>`, { size: 'sm' });
}

async function saveAdminCollege(id = '') {
  const name = $('#adminCollegeName')?.value.trim() || '';
  const code = $('#adminCollegeCode')?.value.trim() || '';
  const status = $('#adminCollegeStatus')?.value || 'active';
  const errorBox = $('#adminCollegeError');
  if (!name) { errorBox.textContent = '请填写学院名称'; return; }
  try {
    await api(id ? `/api/admin/colleges/${encodeURIComponent(id)}` : '/api/admin/colleges', {
      method: id ? 'PATCH' : 'POST', body: JSON.stringify({ name, code, status }),
    });
    closeModal();
    await NotificationStream.refreshWorkspace();
    await loadAdminColleges();
    toast(id ? '学院已更新' : '学院已创建');
  } catch (error) { errorBox.textContent = error.message || '保存失败'; }
}

async function removeAdminCollege(id) {
  const college = (state.admin?.colleges || []).find((row) => row.id === id);
  if (!college) return;
  if (!await appConfirm({ title: '删除学院', message: `删除“${college.name}”后，${college.userCount || 0} 个账号将变为未指定学院。确定删除吗？`, confirmText: '删除学院', danger: true })) return;
  try {
    await api(`/api/admin/colleges/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await NotificationStream.refreshWorkspace();
    await loadAdminColleges();
    toast('学院已删除');
  } catch (error) { toast(error.message || '删除失败'); }
}

const ADMIN_USERS_PAGE_SIZE=25;
function adminFilteredUsers(){
  const query=String(state.admin?.userQuery||'').trim().toLowerCase();
  const users=state.admin?.users||[];
  if(!query)return users;
  return users.filter(user=>[user.name,user.email,user.studentNo,user.collegeName,adminUserAccountType(user)]
    .filter(Boolean).join(' ').toLowerCase().includes(query));
}
function adminUserPage(delta){
  const filtered=adminFilteredUsers();
  const pages=Math.max(1,Math.ceil(filtered.length/ADMIN_USERS_PAGE_SIZE));
  state.admin.userPage=Math.min(pages-1,Math.max(0,Number(state.admin.userPage||0)+delta));
  adminRenderUsers();
}
function adminFilterUsers(value){
  if(!state.admin)return;
  state.admin.userQuery=String(value||'');
  state.admin.userPage=0;
  adminRenderUsers();
  const search=$('#adminUserSearch');
  if(search){const end=search.value.length;search.focus();search.setSelectionRange(end,end);}
}
function adminRenderUsers(){
  const box=$('#adminContent');if(!box||!state.admin)return;
  const all=state.admin.users||[],filtered=adminFilteredUsers();
  const pages=Math.max(1,Math.ceil(filtered.length/ADMIN_USERS_PAGE_SIZE));
  const page=Math.min(pages-1,Math.max(0,Number(state.admin.userPage||0)));
  state.admin.userPage=page;
  const rows=filtered.slice(page*ADMIN_USERS_PAGE_SIZE,(page+1)*ADMIN_USERS_PAGE_SIZE);
  const selfId=String(state.session?.user?.id||state.data?.user?.id||'');
  box.innerHTML=`<section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>账号列表<span class="sub">${filtered.length} / ${all.length} 个账号</span></div><div class="head-actions"><input id="adminUserSearch" class="kb-search" placeholder="搜索姓名、邮箱、学号或学院" value="${esc(state.admin.userQuery||'')}" oninput="adminFilterUsers(this.value)"><button class="btn btn-primary btn-sm" onclick="adminOpenNewUser()">${ico('plus')}发放账号</button></div></div><div class="panel-body tight"><div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>账号</th><th>学号</th><th>学院</th><th>账号类型</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows.map(user=>{const type=adminUserAccountType(user);return `<tr><td><strong>${esc(user.name||'')}</strong><div class="small muted"><span class="admin-user-cell" title="${esc(user.email||'')}">${esc(user.email||'')}</span></div></td><td><span class="admin-user-cell" title="${esc(user.studentNo||'')}">${esc(user.studentNo||'—')}</span></td><td>${esc(user.collegeName||'—')}</td><td><span class="tag ${type==='admin'?'red':'gray'}">${ACCOUNT_TYPE_LABELS[type]}</span></td><td><span class="tag ${user.status==='active'?'green':'red'}">${user.status==='active'?'正常':'禁用'}</span></td><td><div class="admin-user-actions"><button class="btn btn-sm btn-ghost" onclick="adminEditUser('${esc(user.id)}')">编辑</button><button class="btn btn-sm btn-ghost" onclick="adminResetUserPassword('${esc(user.id)}')">重置密码</button>${type==='student'&&user.activationRequired===true?`<button class="btn btn-sm btn-primary" data-student-activation="${esc(user.id)}" onclick="adminCreateStudentActivation('${esc(user.id)}')">生成激活码</button>`:''}${user.id!==selfId?`<button class="btn btn-sm btn-ghost" onclick="adminDeleteUserAccount('${esc(user.id)}')">删除</button>`:''}</div></td></tr>`;}).join('')||'<tr><td colspan="6" class="empty">没有匹配的账号</td></tr>'}</tbody></table></div><div class="learning-actions"><button class="btn btn-ghost btn-sm" ${page<=0?'disabled':''} onclick="adminUserPage(-1)">上一页</button><span class="small muted">第 ${page+1} / ${pages} 页</span><button class="btn btn-ghost btn-sm" ${page>=pages-1?'disabled':''} onclick="adminUserPage(1)">下一页</button></div></div></section>`;
}
async function loadAdminUsers(){
  const box=$('#adminContent');if(!box)return;
  box.innerHTML='<div class="small muted">正在加载账号…</div>';
  try{
    const data=await Admin.users();if(state.admin.tab!=='users')return;state.admin.users=data;
    adminRenderUsers();
  }catch(e){if(state.admin.tab!=='users')return;box.innerHTML='<div class="learning-state is-error">账号读取失败：'+esc(e.message||'请重试')+'</div>';}
}
function adminUpdateNewUserPasswordRequirement(){
  const accountType=$('#adminNewUserType')?.value,input=$('#adminNewUserPassword'),label=$('#adminNewUserPasswordLabel');
  const optional=accountType==='student';if(input)input.required=!optional;if(label)label.textContent=optional?'初始密码（留空则首次登录设置）':'初始密码';
  const studentRequired=accountType==='student',studentField=$('#adminNewUserStudentNoField'),studentInput=$('#adminNewUserStudentNo');
  if(studentField)studentField.hidden=!studentRequired;
  if(studentInput){studentInput.required=studentRequired;studentInput.disabled=!studentRequired;if(!studentRequired)studentInput.value='';}
}
function adminUpdateUserStudentNumberRequirement(){
  const studentRequired=$('#adminUserAccountType')?.value==='student',field=$('#adminUserStudentNoField'),input=$('#adminUserStudentNo');
  if(field)field.hidden=!studentRequired;
  if(input){input.required=studentRequired;input.disabled=!studentRequired;if(!studentRequired)input.value='';}
}
function adminOpenNewUser(){
  openModal('发放账号',
    '<div class="learning-form-grid"><label><span>姓名</span><input id="adminNewUserName" autocomplete="name" required></label><label><span>登录邮箱</span><input id="adminNewUserEmail" type="email" autocomplete="email" required></label><label id="adminNewUserStudentNoField"><span>学号（1–64 位）</span><input id="adminNewUserStudentNo" maxlength="64" autocomplete="off" required></label><label><span>学院</span><select id="adminNewUserCollege">'+adminCollegeOptions()+'</select></label><label><span>账号类型</span><select id="adminNewUserType" onchange="adminUpdateNewUserPasswordRequirement()"><option value="student">学生账号</option><option value="teacher">教师账号</option><option value="admin">管理员账号</option></select></label><label style="grid-column:1/-1"><span id="adminNewUserPasswordLabel">初始密码（留空则首次登录设置）</span><input id="adminNewUserPassword" type="password" autocomplete="new-password" minlength="8"></label></div><div class="auth-error" id="adminNewUserError" aria-live="polite"></div><p class="small muted mt8">账号类型决定登录后的工作区；学生须填写学号，可留空密码，由管理员另行发放激活码完成首次登录。</p>',
    '<button class="btn btn-ghost" onclick="closeModal()">取消</button><button id="adminCreateUserSubmit" class="btn btn-primary" onclick="adminCreateUser()">创建账号</button>',{size:'lg'});
  adminUpdateNewUserPasswordRequirement();
}
async function adminCreateUser(){
  const errorBox=$('#adminNewUserError'),submit=$('#adminCreateUserSubmit');
  const fail=message=>{if(errorBox)errorBox.textContent=message;toast(message);if(submit){submit.disabled=false;submit.textContent='创建账号';}};
  const name=$('#adminNewUserName')?.value.trim()||'';
  const email=$('#adminNewUserEmail')?.value.trim().toLowerCase()||'';
  const studentNo=$('#adminNewUserStudentNo')?.value.trim()||'';
  const dept=$('#adminNewUserDept')?.value.trim()||'';
  const collegeId=$('#adminNewUserCollege')?.value||'';
  const accountType=$('#adminNewUserType')?.value||'';
  const password=$('#adminNewUserPassword')?.value||'';
  if(!name||!/\S+@\S+\.\S+/.test(email)){fail('请填写姓名和有效邮箱');return;}
  if(!ACCOUNT_TYPE_LABELS[accountType]){fail('请选择账号类型');return;}
  if(accountType==='student'&&(!studentNo||Array.from(studentNo).length>64||/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(studentNo))){fail('请填写 1–64 位可读学号，不能包含控制字符');return;}
  if(password&&(password.length<8||password.length>1024)){fail('初始密码长度必须为 8 至 1024 位');return;}
  if(!password&&accountType!=='student'){fail('教师和管理员账号必须设置初始密码');return;}
  if(errorBox)errorBox.textContent='';
  if(submit){submit.disabled=true;submit.textContent='创建中…';}
  try{
    await api('/api/admin/users',{method:'POST',body:JSON.stringify({name,email,dept,accountType,password,collegeId,...(accountType==='student'?{studentNo}:{})})});
    closeModal();await loadAdminUsers();toast(accountType==='student'&&!password?'学生账号已创建，请生成并安全发放首次登录激活码':'账号已创建，请安全发放初始密码');
  }catch(e){fail('账号创建失败：'+(e.message||'请重试'));}
}
function adminEditUser(id){
  const user=state.admin.users.find(item=>item.id===id);if(!user)return;
  const accountType=adminUserAccountType(user);
  openModal('编辑账号',
    `<div class="learning-form-grid"><label><span>姓名</span><input id="adminUserName" value="${esc(user.name||'')}"></label><label id="adminUserStudentNoField"><span>学号（1–64 位）</span><input id="adminUserStudentNo" value="${esc(user.studentNo||'')}" maxlength="64" autocomplete="off" required></label><label><span>学院</span><select id="adminUserCollege">${adminCollegeOptions(user.collegeId || '')}</select></label><label><span>账号类型</span><select id="adminUserAccountType" onchange="adminUpdateUserStudentNumberRequirement()">${Object.entries(ACCOUNT_TYPE_LABELS).map(([value,label])=>`<option value="${value}" ${accountType===value?'selected':''}>${label}</option>`).join('')}</select></label><label><span>状态</span><select id="adminUserStatus"><option value="active" ${user.status==='active'?'selected':''}>正常</option><option value="disabled" ${user.status==='disabled'?'selected':''}>禁用</option></select></label></div>`,
    `<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="adminSaveUser('${esc(id)}')">保存</button>`,{size:'lg'});
  adminUpdateUserStudentNumberRequirement();
}
async function adminSaveUser(id){
  const accountType=$('#adminUserAccountType')?.value||'';
  if(!ACCOUNT_TYPE_LABELS[accountType]){toast('请选择账号类型');return;}
  const studentNo=$('#adminUserStudentNo')?.value.trim()||'';
  if(accountType==='student'&&(!studentNo||Array.from(studentNo).length>64||/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(studentNo))){toast('请填写 1–64 位可读学号，不能包含控制字符');return;}
  const patch={name:$('#adminUserName')?.value.trim(),collegeId:$('#adminUserCollege')?.value||'',status:$('#adminUserStatus')?.value,accountType,roles:[accountType],...(accountType==='student'?{studentNo}:{})};
  try{
    await api(`/api/admin/users/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(patch)});
    closeModal();await loadAdminUsers();toast('账号已更新');
  }catch(e){toast('账号更新失败：'+(e.message||'请重试'));}
}
async function adminDeleteUserAccount(id){
  const target=state.admin.users.find(item=>item.id===id);if(!target)return;
  const selfId=String(state.session?.user?.id||state.data?.user?.id||'');
  if(target.id===selfId){toast('不能删除当前登录账号');return;}
  const confirmed=await appConfirm({
    title:'删除账号',
    message:`确定永久删除 ${target.name||'该账号'}（${target.email||''}）吗？登录会话、选课成员、考勤、作业、成绩、通知等关联数据将按数据库规则一并删除，且不可恢复。如账号存在课程、资源或成绩导入等业务历史，系统会拒绝删除，请改用禁用。`,
    confirmText:'永久删除',danger:true,
  });
  if(!confirmed)return;
  try{
    await api(`/api/admin/users/${encodeURIComponent(id)}`,{method:'DELETE'});
    await loadAdminUsers();
    state.admin.overview={...state.admin.overview,users:Math.max(0,Number(state.admin.overview?.users||0)-1)};
    toast(`${target.name||'账号'} 已删除`);
  }catch(error){toast(error.message||'账号删除失败');}
}
function adminResetUserPassword(id){
  openModal('重置密码','<div class="auth-field"><label>新密码（至少 8 位）</label><input id="adminNewPassword" type="password" minlength="8"></div>',`<button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="adminSavePassword('${id}')">确认重置</button>`,{size:'sm'});
}
async function adminSavePassword(id){
  const password=$('#adminNewPassword')?.value||'';if(password.length<8){toast('密码至少 8 位');return;}
  await api(`/api/admin/users/${encodeURIComponent(id)}/password`,{method:'POST',body:JSON.stringify({password})});
  closeModal();toast('密码已重置');
}

async function adminCreateStudentActivation(id){
  const user=state.admin.users.find(item=>item.id===id);
  if(!user||adminUserAccountType(user)!=='student'||user.activationRequired!==true)return;
  const confirmed=await appConfirm({
    title:'生成学生激活码',
    message:`确定为 ${user.name||'该学生'} 生成首次登录激活码吗？激活码仅显示一次，10 分钟内有效；签发后旧激活码立即失效。请通过安全渠道交给学生。`,
    confirmText:'确认生成',
  });
  if(!confirmed)return;
  const button=$$('[data-student-activation]').find(item=>item.dataset.studentActivation===id);
  if(button)button.disabled=true;
  try{
    const result=await Admin.createStudentActivation(id);
    const activationCode=String(result.activationCode||'').trim();
    if(!/^\d{8}$/.test(activationCode))throw new Error('签发响应缺少有效激活码');
    const expiresAt=result.expiresAt?formatDateTime(result.expiresAt):'10 分钟后';
    const body=`
      <div class="auth-tip" role="status"><strong>激活码仅显示一次，请立即复制并安全发放。</strong><br>激活码 10 分钟内有效，仅可使用一次；签发后旧激活码立即失效。关闭此窗口后无法再次查看。</div>
      <div class="auth-field"><label for="studentActivationCodeDisplay">明文激活码</label><input id="studentActivationCodeDisplay" value="${esc(activationCode)}" readonly aria-describedby="studentActivationCodeHint"></div>
      <div id="studentActivationCodeHint" class="small muted">可直接选中输入框中的激活码复制。</div>
      <div class="auth-field"><label for="studentActivationExpiresAt">过期时间</label><input id="studentActivationExpiresAt" value="${esc(expiresAt)}" readonly></div>
      <div id="studentActivationCopyStatus" class="small muted" role="status" aria-live="polite"></div>`;
    openModal('学生首次登录激活码',body,`<button type="button" class="btn btn-ghost" onclick="adminSelectStudentActivationCode()">选中激活码</button><button type="button" class="btn btn-primary" onclick="adminCopyStudentActivationCode()">复制激活码</button><button type="button" class="btn btn-ghost" onclick="closeModal()">已安全保存，关闭</button>`,{size:'sm'});
    void adminCopyStudentActivationCode();
  }catch(error){
    if(button)button.disabled=false;
    toast('激活码签发失败：'+(error.message||'请重试'));
  }
}
async function adminCopyStudentActivationCode(){
  const input=$('#studentActivationCodeDisplay'),status=$('#studentActivationCopyStatus');
  const code=input?.value||'';
  if(!code){if(status)status.textContent='激活码不可用，请关闭后重新生成。';return;}
  if(status)status.textContent='';
  try{
    if(!navigator.clipboard?.writeText)throw new Error('当前浏览器不支持自动复制');
    await navigator.clipboard.writeText(code);
    if(status)status.textContent='激活码已复制，请通过安全渠道发放。';
  }catch(error){
    if(input){
      input.focus();input.select();input.setSelectionRange(0,input.value.length);
    }
    if(status)status.textContent='自动复制失败，请使用上方只读输入框手动复制；激活码仍仅显示一次。';
  }
}
function adminSelectStudentActivationCode(){
  const input=$('#studentActivationCodeDisplay');if(!input)return;
  input.focus();input.select();input.setSelectionRange(0,input.value.length);
}
function formatDateTime(value){
  const date=new Date(value);
  if(Number.isNaN(date.valueOf()))return String(value||'');
  return new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(date);
}
async function loadAdminPlatformSettings(){
  const box=$('#adminContent');if(!box)return;
  box.innerHTML='<div class="small muted">正在加载平台设置…</div>';
  try{
    const data=await api('/api/admin/platform-settings');if(state.admin.tab!=='platform-settings')return;
    state.admin.platformSettings={schoolName:data.schoolName||'',defaultRubric:data.defaultRubric||{},storageQuotaBytes:Number(data.storageQuotaBytes)||0};
    renderAdminPlatformSettings();
  }catch(error){if(state.admin.tab==='platform-settings')box.innerHTML=`<div class="learning-state is-error">${esc(error.message||'读取失败')}</div>`;}
}
function renderAdminPlatformSettings(){
  const box=$('#adminContent'),settings=state.admin.platformSettings||{schoolName:'',defaultRubric:{}};if(!box)return;
  box.innerHTML=`<section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学校与默认评分配置</div></div><div class="panel-body">
    <div class="auth-field"><label for="platformSchoolName">学校名称</label><input id="platformSchoolName" maxlength="120" value="${esc(settings.schoolName||'')}" placeholder="用于试卷抬头和平台展示"></div>
    <div class="auth-field"><label for="platformStorageQuota">租户存储配额（字节）</label><input id="platformStorageQuota" type="number" min="1048576" max="1099511627776" step="1" value="${Number(settings.storageQuotaBytes)||0}"><div class="small muted mt8">当前约 ${esc(knowledgeFileSize(Number(settings.storageQuotaBytes)||0))}；处理中与可用文件均计入占用。</div></div>
    <div class="small muted mt8">默认评分维度（合计 100%）</div>
    <div id="platformRubricRows">${Object.entries(settings.defaultRubric||{}).map(([name,value],index)=>`<div class="form-row" data-platform-rubric-row><div class="auth-field"><label>维度名称</label><input data-rubric-name maxlength="80" value="${esc(name)}"></div><div class="auth-field"><label>分值（%）</label><input data-rubric-score type="number" min="0" max="100" step="0.1" value="${Number(value)}"></div><button class="btn btn-sm btn-ghost" onclick="this.closest('[data-platform-rubric-row]').remove()">删除</button></div>`).join('')||'<div class="small muted">暂无评分维度</div>'}</div>
    <button class="btn btn-ghost mt8" onclick="adminAddPlatformRubricRow()">添加维度</button>
    <div class="mt16"><button class="btn btn-primary" onclick="adminSavePlatformSettings()">保存平台设置</button></div>
  </div></section>`;
}
function adminAddPlatformRubricRow(){
  const root=$('#platformRubricRows');if(!root)return;if(root.children>=12)return toast('最多添加 12 个评分维度');
  root.insertAdjacentHTML('beforeend','<div class="form-row" data-platform-rubric-row><div class="auth-field"><label>维度名称</label><input data-rubric-name maxlength="80"></div><div class="auth-field"><label>分值（%）</label><input data-rubric-score type="number" min="0" max="100" step="0.1"></div><button class="btn btn-sm btn-ghost" onclick="this.closest(\'[data-platform-rubric-row]\').remove()">删除</button></div>');
}
async function adminSavePlatformSettings(){
  const schoolName=$('#platformSchoolName')?.value.trim()||'';
  const storageQuotaBytes=Number($('#platformStorageQuota')?.value);
  if(!Number.isSafeInteger(storageQuotaBytes)||storageQuotaBytes<1048576||storageQuotaBytes>1099511627776)return toast('存储配额必须是 1 MiB 至 1 TiB 之间的整数字节数');
  const defaultRubric={};const rows=$$('[data-platform-rubric-row]');
  for(const row of rows){const name=row.querySelector('[data-rubric-name]')?.value.trim()||'',score=Number(row.querySelector('[data-rubric-score]')?.value);if(!name||!Number.isFinite(score)||score<0||score>100)return toast('请填写有效的评分维度名称和分值');defaultRubric[name]=score;}
  if(!Object.keys(defaultRubric).length)return toast('请至少配置一个评分维度');
  if(Math.abs(Object.values(defaultRubric).reduce((sum,value)=>sum+value,0)-100)>0.001)return toast('评分维度合计必须为 100%');
  try{state.admin.platformSettings=await api('/api/admin/platform-settings',{method:'PUT',body:JSON.stringify({schoolName,defaultRubric,storageQuotaBytes})});renderAdminPlatformSettings();toast('平台设置已保存');}
  catch(error){toast('保存失败：'+(error.message||'请重试'));}
}

async function loadAdminAccessRequests(){
  const box=$('#adminContent');if(!box||state.admin.tab!=='access-requests')return;
  box.innerHTML='<div class="small muted">正在加载权限申请…</div>';
  try{
    const data=await api('/api/admin/access-requests?status=pending');
    if(state.admin.tab!=='access-requests')return;
    state.admin.accessRequests=(data.items||[]).filter(item=>item.status==='pending'&&item.kind==='course_enrollment');
    state.admin.overview={...state.admin.overview,pendingAccessRequests:state.admin.accessRequests.length};
    updateAdminAccessBadge(state.admin.accessRequests.length);
    renderAdminAccessRequests();
  }catch(e){
    if(state.admin.tab!=='access-requests')return;
    box.innerHTML=`<div class="auth-error">${esc(e.message)}</div><button class="btn btn-ghost mt16" onclick="loadAdminAccessRequests()">重新加载</button>`;
  }
}
function renderAdminAccessRequests(){
  const box=$('#adminContent');if(!box)return;
  const items=state.admin.accessRequests||[];
  box.innerHTML=`<section class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>课程加入申请<span class="sub">待处理 ${items.length} 条</span></div><button class="btn btn-sm btn-ghost" onclick="loadAdminAccessRequests()">${ico('refresh')}刷新</button></div><div class="panel-body tight">
    ${items.length?`<div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>申请人</th><th>申请类型</th><th>课程</th><th>申请说明</th><th>申请时间</th><th>操作</th></tr></thead><tbody>${items.map(item=>{
      const encoded=encodeURIComponent(item.id);
      return `<tr><td><strong>${esc(item.user_name||'未命名用户')}</strong><div class="small muted">${esc(item.user_email||'')}</div></td><td><span class="tag gray">课程加入申请</span></td><td>${esc(item.course_name||item.course_id||'课程不存在')}</td><td><div class="lr-sub" title="${esc(item.message)}">${esc(item.message||'—')}</div></td><td>${esc(formatDateTime(item.created_at))}</td><td><div class="head-actions"><button class="btn btn-primary btn-sm" data-access-review onclick="adminReviewAccessRequest(&quot;${esc(encoded)}&quot;,'approve')">通过</button><button class="btn btn-ghost btn-sm" data-access-review onclick="adminReviewAccessRequest(&quot;${esc(encoded)}&quot;,'reject')">拒绝</button></div></td></tr>`;
    }).join('')}</tbody></table></div>`:'<div class="empty">暂无待处理的权限申请</div>'}
  </div></section>`;
}
async function adminReviewAccessRequest(encoded,action){
  if(!['approve','reject'].includes(action))return;
  const id=decodeURIComponent(encoded);
  if(!await appConfirm({title:action==='approve'?'通过课程申请':'拒绝课程申请',message:action==='approve'?'通过后，学生将加入所申请的课程。确定继续吗？':'拒绝后，学生不会加入该课程。确定拒绝吗？',confirmText:action==='approve'?'通过申请':'拒绝申请',danger:action==='reject'}))return;
  const buttons=$$('[data-access-review]');buttons.forEach(button=>button.disabled=true);
  try{
    await api(`/api/admin/access-requests/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify({action})});
    state.admin.overview={...state.admin.overview,pendingAccessRequests:Math.max(0,Number(state.admin.overview?.pendingAccessRequests||0)-1)};
    updateAdminAccessBadge(state.admin.overview.pendingAccessRequests);
    toast(action==='approve'?'申请已通过':'申请已拒绝');
    await loadAdminAccessRequests();
  }catch(e){
    buttons.forEach(button=>button.disabled=false);
    toast(e.message||'权限申请处理失败');
  }
}

function renderAdminAi(){
  const box=$('#adminContent');if(!box)return;
  const data=state.admin?.overview||{};const provider=data.provider||{};
  box.innerHTML=`<div class="grid-2">
    <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>问答服务</div></div><div class="panel-body"><div class="metric-inline"><b>${esc(qaServiceStatus(provider))}</b></div>${provider.configured&&provider.provider&&provider.provider!=='demo'&&provider.model&&provider.model!=='demo-course-assistant'?`<div class="small muted mt8">默认模型：${esc(provider.model)}</div>`:''}</div></div>
    <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>Token Plan 模型选择</div></div><div class="panel-body" id="adminAiModelPanel"><div class="small muted">正在读取模型配置…</div></div></div>
    <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>调用与审计</div></div><div class="panel-body"><div class="list-row"><div class="lr-main"><div class="lr-title">问答请求</div></div><b>${data.aiRequests||0}</b></div><div class="list-row"><div class="lr-main"><div class="lr-title">失败问答</div></div><b>${data.aiErrors||0}</b></div><div class="list-row"><div class="lr-main"><div class="lr-title">审计日志</div></div><b>${data.auditLogs||0}</b></div></div></div>
    <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>SQL 控制台策略</div></div><div class="panel-body"><span class="tag gray">只读</span><div class="small muted mt8">控制台始终只允许单条白名单 SELECT；数据变更请使用知识笔记 CRUD 或对应业务工作流。</div></div></div>
    <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>知识库</div></div><div class="panel-body"><button class="btn btn-primary" onclick="navigateTo('t-knowledge')">打开知识库管理</button></div></div>
    <div class="panel" id="adminOpsPanel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>运行状态</div></div><div class="panel-body"><div class="small muted">正在读取数据库、任务与请求指标…</div></div></div>
  </div>`;
  void loadAdminAiSettings();
  void loadAdminOps();
}
const ADMIN_AI_MODEL_LABELS={ 'MiniMax-M3.1-Flash':'最新主力 · 1M 上下文', 'MiniMax-M3':'旗舰推理', 'MiniMax-M2.7':'稳定通用', 'MiniMax-M2.7-highspeed':'极速版' };
async function loadAdminAiSettings(){
  const panel=$('#adminAiModelPanel');if(!panel)return;
  try{
    const data=await api('/api/admin/ai-settings');
    if(state.admin?.tab!=='ai'||!$('#adminAiModelPanel'))return;
    panel.innerHTML=`<div class="auth-field"><label for="adminAiModel">当前租户模型</label><select id="adminAiModel">${data.models.map(model=>`<option value="${esc(model)}" ${model===data.model?'selected':''}>${esc(model)} · ${esc(ADMIN_AI_MODEL_LABELS[model]||'')}</option>`).join('')}</select></div><div class="small muted">仅对 MiniMax Token Plan Provider 生效；密钥与端点由服务器环境安全注入。当前 Provider：${esc(data.provider.provider)}${data.provider.configured?'（已配置）':'（未配置）'}</div><div class="mt12"><button class="btn btn-primary btn-sm" onclick="saveAdminAiModel()">保存模型</button></div>`;
  }catch(error){
    if($('#adminAiModelPanel'))panel.innerHTML=`<div class="learning-state is-error">模型配置读取失败：${esc(error.message||'请重试')}</div><button class="btn btn-ghost btn-sm mt8" onclick="loadAdminAiSettings()">重试</button>`;
  }
}
async function saveAdminAiModel(){
  const model=$('#adminAiModel')?.value||'';
  try{
    await api('/api/admin/ai-settings',{method:'PUT',body:JSON.stringify({model})});
    toast('模型已更新：'+model);
    await loadAdminAiSettings();
  }catch(error){toast('模型保存失败：'+(error.message||'请重试'));}
}
async function loadAdminOps(){
  const box=$('#adminOpsPanel');if(!box)return;
  try{
    const data=await api('/api/admin/ops');
    box.innerHTML=`<div class="panel-head"><div class="panel-title"><span class="dot"></span>运行状态</div></div><div class="panel-body"><div class="list-row"><div class="lr-main"><div class="lr-title">数据库连接</div><div class="lr-sub">空闲 ${data.database?.idle||0} / 最大 ${data.database?.max||0}</div></div><b>${data.database?.waiting||0}</b></div><div class="list-row"><div class="lr-main"><div class="lr-title">API 请求</div><div class="lr-sub">平均 ${data.requests?.averageMs||0} ms · 错误 ${data.requests?.errors||0}</div></div><b>${data.requests?.total||0}</b></div><div class="list-row"><div class="lr-main"><div class="lr-title">通知任务</div><div class="lr-sub">待处理 ${data.jobs?.pending||0} · 课前汇总失败 ${data.jobs?.failedPreclassDigests||0}</div></div><b>${data.jobs?.failed||0}</b></div><div class="list-row"><div class="lr-main"><div class="lr-title">运行时间</div><div class="lr-sub">服务启动后持续运行</div></div><b>${data.uptimeSeconds||0}s</b></div></div>`;
  }catch(e){box.innerHTML='<div class="panel-head"><div class="panel-title"><span class="dot"></span>运行状态</div></div><div class="panel-body"><div class="auth-error">'+esc(e.message||'读取失败')+'</div></div>';}
}
