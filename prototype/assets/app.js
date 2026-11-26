/* ================= 新思智教 · 界面原型 ================= */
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
  edit:'<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/>',
  refresh:'<path d="M21 12a9 9 0 1 1-3-6.7M21 3v6h-6"/>',
  lock:'<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4"/>',
  upload:'<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  qr:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v1M14 20h1M18 18h3v3h-3z"/>',
  close:'<path d="M18 6 6 18M6 6l12 12"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4.3 1.7c-1 .7-1.8 1.2-1.8 2.8"/><path d="M12 17h.01"/>',
  settings:'<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
  external:'<path d="M15 3h6v6M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
};
function ico(n,cls=''){return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${I[n]||''}</svg>`}

/* ================= 导航配置 ================= */
const NAV = {
  teacher:[
    {group:'教学概览'},
    {id:'t-home',name:'教学工作台',icon:'home'},
    {id:'t-class',name:'班级与教学提醒',icon:'bell',badge:'3'},
    {group:'教与学闭环'},
    {id:'t-preview',name:'课前预习管理',icon:'prep'},
    {id:'t-calendar',name:'教学日历与进度',icon:'calendar'},
    {id:'t-attend',name:'课中考勤追踪',icon:'check'},
    {group:'数据与评价'},
    {id:'t-analytics',name:'学情追踪与画像',icon:'chart'},
    {id:'t-practice',name:'AI实践流程编排',icon:'flow'},
    {group:'资源与工具'},
    {id:'t-material',name:'素材推荐与备课',icon:'news',badge:'5'},
    {id:'t-bank',name:'AI出题与双题库',icon:'quiz'},
    {id:'t-summary',name:'学期总结统计',icon:'user'},
  ],
  student:[
    {group:'学习空间'},
    {id:'s-home',name:'我的学习首页',icon:'home'},
    {id:'s-preview',name:'课前预习与问题清单',icon:'prep',badge:'2'},
    {id:'s-progress',name:'学习进度与知识图谱',icon:'calendar'},
    {group:'练习与提升'},
    {id:'s-review',name:'复习与考试支持',icon:'book'},
    {id:'s-practice',name:'AI实践 · 反驳式问答',icon:'flow'},
    {id:'s-chat',name:'智能答疑代理',icon:'chat'},
    {group:'我的档案'},
    {id:'s-portrait',name:'我的思想动态画像',icon:'chart'},
  ]
};

/* ================= 状态 ================= */
const state={
  auth:false,
  user:{name:'王老师',email:'teacher@xszj.edu.cn',roles:['teacher','student'],dept:'马克思主义学院',classes:['机制2401班','机制2402班','软件2403班']},
  role:'teacher',page:'t-home',tab:{},
  authPage:'login',regRoles:['teacher'],codeSent:false
};
const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>[...r.querySelectorAll(s)];

/* ================= 渲染框架 ================= */
function renderNav(){
  const items=NAV[state.role];
  $('#navMenu').innerHTML=items.map(it=>{
    if(it.group) return `<div class="nav-group-title">${it.group}</div>`;
    return `<button class="nav-item ${it.id===state.page?'active':''}" data-page="${it.id}">${ico(it.icon)}<span>${it.name}</span>${it.badge?`<span class="badge">${it.badge}</span>`:''}</button>`;
  }).join('');
  $$('.nav-item').forEach(b=>b.onclick=()=>{state.page=b.dataset.page;render();});
}
function setUser(){
  const t=state.role==='teacher';
  $('#userName').textContent=state.user.name+(t?' 老师':' 同学');
  $('#userRole').textContent=t?(state.user.dept||'教师'):'我的学习空间';
  $('#userAvatar').textContent=state.user.name[0];
  if($('#umName'))$('#umName').textContent=state.user.name;
  if($('#umEmail'))$('#umEmail').textContent=state.user.email;
}
function head(title,desc,actions=''){
  return `<div class="page-head"><div><div class="page-title"><span class="pt-bar"></span>${title}</div><div class="page-desc">${desc}</div></div><div class="head-actions">${actions}</div></div>`;
}
function render(){
  if(!state.auth){renderAuth();return;}
  document.body.classList.remove('auth-mode');
  renderNav();setUser();
  const map={...PAGES_T,...PAGES_S};
  const t=state.role==='teacher';
  const scope=t
    ? `当前身份：<b>教师 · ${state.user.name}</b>　|　数据范围：仅您主讲的 ${Math.max(state.user.classes.length,1)} 门课程及其关联数据，其他课程数据不可见`
    : `当前身份：<b>学生 · ${state.user.name}</b>　|　数据范围：仅您本人的学习数据，不显示他人信息`;
  const bar=`<div class="scope-bar">${ico('lock')}<span>${scope}</span><span class="scope-tag">${t?'课程级隔离':'个人级隔离'}</span></div>`;
  $('#main').innerHTML=bar+(map[state.page]||PAGES_T['t-home'])();
  bindCommon();
  const after=AFTER[state.page]; if(after) after();
  window.scrollTo({top:0});
}
/* ================= 认证与数据权限 ================= */
function renderAuth(){
  document.body.classList.add('auth-mode');
  const reg=state.authPage==='register';
  const brand=`<div class="auth-brand"><div class="brand-logo">${ico('book')}</div><div class="bt"><b>新思智教</b><span>思政课课程教学智能体</span></div></div>`;
  $('#authRoot').innerHTML=`<div class="auth-card">${brand}
    ${reg?`
      <div class="auth-h">注册新账号</div>
      <div class="auth-tip">同一账号可同时拥有教师与学生身份。注册需邮箱验证；教师身份须绑定主讲课程后，方可查看与操作该课程数据。</div>
      <div class="auth-field"><label>姓名</label><input id="regName" placeholder="请输入真实姓名"></div>
      <div class="auth-field"><label>邮箱</label><input id="regEmail" type="email" placeholder="name@school.edu.cn"></div>
      <div class="auth-code"><input id="regCode" placeholder="邮箱验证码"><button onclick="sendCode()">${state.codeSent?'已发送':'发送验证码'}</button></div>
      ${state.codeSent?`<div class="auth-tip" id="codeTip" style="margin-top:-6px">演示验证码：<strong>123456</strong>（模拟验证邮件已发送至邮箱）</div>`:''}
      <div class="auth-field"><label>密码</label><input id="regPwd" type="password" placeholder="至少6位"></div>
      <div class="auth-role-row">
        <div class="auth-role ${state.regRoles.includes('teacher')?'on':''}" onclick="toggleRegRole('teacher',this)">教师身份</div>
        <div class="auth-role ${state.regRoles.includes('student')?'on':''}" onclick="toggleRegRole('student',this)">学生身份</div>
      </div>
      <div class="auth-error" id="authError"></div>
      <button class="btn btn-primary auth-btn" onclick="doRegister()">注册并登录</button>
      <div class="auth-foot">已有账号？<a onclick="goAuth('login')">返回登录</a></div>
    `:`
      <div class="auth-h">账号登录</div>
      <div class="auth-tip">演示账号：teacher@xszj.edu.cn ／ 密码 123456（教师+学生双身份）<br>系统按账号隔离数据：教师仅见本人主讲课程，学生仅见本人学习数据。</div>
      <div class="auth-field"><label>邮箱</label><input id="loginEmail" type="email" value="teacher@xszj.edu.cn"></div>
      <div class="auth-field"><label>密码</label><input id="loginPwd" type="password" value="123456"></div>
      <div class="auth-error" id="authError"></div>
      <button class="btn btn-primary auth-btn" onclick="doLogin()">登录</button>
      <div class="auth-foot">没有账号？<a onclick="goAuth('register')">邮箱注册</a></div>
    `}
  </div>`;
}
function goAuth(p){state.authPage=p;state.codeSent=false;renderAuth();}
function sendCode(){
  state.codeSent=true;
  const btn=$('.auth-code button');if(btn)btn.textContent='已发送';
  if(!$('#codeTip')){
    const box=$('.auth-code');
    if(box)box.insertAdjacentHTML('afterend','<div class="auth-tip" id="codeTip" style="margin-top:-6px">演示验证码：<strong>123456</strong>（模拟验证邮件已发送至邮箱）</div>');
  }
  toast('验证码已发送至邮箱（演示：123456）');
}
function toggleRegRole(r,el){
  const i=state.regRoles.indexOf(r);
  if(i>=0){
    if(state.regRoles.length===1){toast('至少选择一种身份');return;}
    state.regRoles.splice(i,1);
  }else state.regRoles.push(r);
  if(el)el.classList.toggle('on',state.regRoles.includes(r));
}
function doRegister(){
  const name=$('#regName').value.trim(),email=$('#regEmail').value.trim();
  const code=$('#regCode').value.trim(),pwd=$('#regPwd').value.trim();
  const err=$('#authError');
  if(!name||!email||!code||!pwd){err.textContent='请填写完整信息';return;}
  if(!/^\S+@\S+\.\S+$/.test(email)){err.textContent='邮箱格式不正确';return;}
  if(code!=='123456'){err.textContent='验证码错误（演示验证码：123456）';return;}
  if(pwd.length<6){err.textContent='密码至少6位';return;}
  const roles=[...state.regRoles];
  state.user={name,email,roles,dept:'新注册用户',classes:roles.includes('teacher')?['我主讲的课程']:[]};
  state.role=roles.includes('teacher')?'teacher':'student';
  state.auth=true;state.page=state.role==='teacher'?'t-home':'s-home';
  document.body.classList.remove('auth-mode');render();
  toast('注册成功，已自动登录');
}
function doLogin(){
  const email=$('#loginEmail').value.trim(),pwd=$('#loginPwd').value.trim();
  const err=$('#authError');
  if(!email||!pwd){err.textContent='请输入邮箱和密码';return;}
  if(!/^\S+@\S+\.\S+$/.test(email)){err.textContent='邮箱格式不正确';return;}
  if(email!==state.user.email&&email!=='teacher@xszj.edu.cn'){
    state.user={name:email.split('@')[0],email,roles:['teacher','student'],dept:'演示用户',classes:['我主讲的课程']};
  }
  state.auth=true;
  state.role=state.user.roles.includes('teacher')?'teacher':'student';
  state.page=state.role==='teacher'?'t-home':'s-home';
  document.body.classList.remove('auth-mode');render();
  toast('登录成功，欢迎回来');
}
function doLogout(){
  state.auth=false;state.authPage='login';state.codeSent=false;
  state.role='teacher';state.page='t-home';
  render();toast('已安全退出登录');
}
function showPerm(){
  const menu=$('#userMenu');if(menu)menu.classList.remove('show');
  toast(state.role==='teacher'?'教师身份：仅可见本人主讲课程及关联数据':'学生身份：仅可见本人学习数据');
}

function toast(msg){
  const el=document.createElement('div');el.className='toast';
  el.innerHTML=ico('check')+`<span>${msg}</span>`;document.body.appendChild(el);
  setTimeout(()=>el.remove(),2400);
}

/* 通用交互绑定 */
function bindCommon(){
  $$('.tab').forEach(t=>t.onclick=()=>{
    const box=t.closest('.panel');const target=t.dataset.tab;
    $$('.tab',box).forEach(x=>x.classList.toggle('active',x===t));
    $$('.tab-pane',box).forEach(p=>p.classList.toggle('active',p.dataset.pane===target));
  });
  $$('[data-toast]').forEach(b=>b.onclick=()=>toast(b.dataset.toast));
}

/* 占位：页面对象在下方定义 */
const PAGES_T={},PAGES_S={},AFTER={};

/* ================= 教师端页面 ================= */
PAGES_T['t-home']=function(){return `
${head('教学工作台','早上好，王老师 · 今天是 2026年11月22日 星期一，第12周',`
  <button class="btn btn-ghost" data-toast="已刷新今日数据">${ico('refresh')}刷新</button>
  <button class="btn btn-primary" data-toast="已为您生成今日授课提醒">${ico('spark')}生成今日提醒</button>`)}
<div class="notice">${ico('bell','ni')}<div><div class="notice-t">智能体为您整理了 3 条课前提醒</div><div class="notice-d">Three班的学生共提出 18 个预习问题，其中"中国式现代化的本质要求"被提及 7 次，建议本节课重点讲解。</div></div><button class="btn btn-sm btn-ghost" data-toast="已跳转">查看详情 →</button></div>
<div class="stat-grid">
  <div class="stat-card"><div class="stat-top"><span class="stat-label">今日课程</span><span class="stat-ico red">${ico('calendar')}</span></div><div class="stat-value">2<small>节</small></div><div class="stat-trend">第3-4节 · 机制2401班</div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">预习完成率</span><span class="stat-ico blue">${ico('prep')}</span></div><div class="stat-value">86<small>%</small></div><div class="stat-trend">较上周 <b>↑ 5.2%</b></div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">待答疑问题</span><span class="stat-ico gold">${ico('chat')}</span></div><div class="stat-value">7<small>条</small></div><div class="stat-trend">其中 <span class="red bold">2 条高优先级</span></div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">本周教学进度</span><span class="stat-ico green">${ico('chart')}</span></div><div class="stat-value">78<small>%</small></div><div class="stat-trend">实际进度领先计划 <b>2.1%</b></div></div>
</div>
<div class="grid-7-5">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>今日任务清单<span class="sub">智能体自动编排</span></div><button class="btn btn-sm btn-ghost" data-toast="任务已重新排序">重排</button></div>
    <div class="panel-body tight">
      <div class="list-row"><span class="lr-mark red"></span><div class="lr-main"><div class="lr-title">课前推送：第12周复习计划至 Three班</div><div class="lr-sub">已定时 07:30 自动发送 · 覆盖 42 人</div></div><span class="tag green">已完成</span></div>
      <div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">查看"中国式现代化"专题预习问题汇总</div><div class="lr-sub">18 个问题 · 高频困惑点 3 个</div></div><span class="tag red">待处理</span></div>
      <div class="list-row"><span class="lr-mark blue"></span><div class="lr-main"><div class="lr-title">录制 AI 实践环节讲解微视频</div><div class="lr-sub">建议时长 5 分钟 · 配套反驳式问答</div></div><span class="tag blue">进行中</span></div>
      <div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">批阅实践报告（机制2402班）</div><div class="lr-sub">待批 15 份 · 智能体已前置形式审查</div></div><span class="tag red">待处理</span></div>
      <div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">记录本次课教学进度</div><div class="lr-sub">下课后语音说一句即可自动入库</div></div><button class="btn btn-sm btn-ghost" data-toast="语音记录已开始">${ico('mic')} 语音记录</button></div>
    </div>
  </div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学情速览<span class="sub">实时</span></div></div>
    <div class="panel-body">
      <div class="small muted">班级整体学习活跃度</div>
      <div class="metric-inline mt8"><b>4.6</b><span>/ 5.0 分</span><span class="tag green">优秀</span></div>
      <div class="mt16"></div>
      ${[['按时预习率',86,'red'],['课堂参与率',74,'blue'],['实践完成率',68,'green'],['知识掌握率',81,'']].map(([n,v,c])=>`<div class="progress-row"><span class="pr-name">${n}</span><div class="progress ${c}"><i style="width:${v}%"></i></div><span class="pr-val">${v}%</span></div>`).join('')}
      <div class="divider"></div>
      <div class="notice g" style="margin-bottom:0">${ico('spark','ni')}<div><div class="notice-d">本周有 <strong>6 名同学</strong>学习活跃度下降，建议关注。智能体已生成个性化提醒方案。</div></div></div>
    </div>
  </div>
</div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>快捷入口<span class="sub">常用功能一键直达</span></div></div><div class="panel-body"><div class="pill-row">
  ${[['t-preview','prep','课前预习管理'],['t-calendar','calendar','教学日历'],['t-bank','quiz','AI 出题组卷'],['t-analytics','chart','学情画像'],['t-material','news','时政速览'],['t-practice','flow','实践编排']].map(([p,i,n])=>`<button class="chip-btn" onclick="state.page='${p}';render()">${ico(i)} ${n}</button>`).join('')}
</div></div></div>`;};

PAGES_T['t-class']=function(){return `
${head('班级与教学提醒','多班进度一目了然，智能体自动记录与提醒',`
  <button class="btn btn-primary" data-toast="已进入语音记录模式">${ico('mic')}语音记录进度</button>`)}
<div class="notice b">${ico('spark','ni')}<div><div class="notice-t">进度智能提醒</div><div class="notice-d">检测到 机制2401班 实际进度已讲至"中国式现代化的特征"，机制2402班 仍差"特征"后半部分。建议下次课优先补齐 机制2402班。</div></div></div>
<div class="grid-3">
  ${[['机制2401班','三班 · 周一3-4节','第二章 中国式现代化','85%','red'],['机制2402班','四班 · 周三1-2节','第二章 特征（后半）','72%','blue'],['软件2403班','实训班 · 隔周上课','第六章 推动高质量发展','60%','gold']].map(([n,s,ch,p,c])=>`
  <div class="panel"><div class="panel-body">
    <div style="display:flex;justify-content:space-between;align-items:center"><div class="bold" style="font-size:15px">${n}</div><span class="tag ${c}">在讲</span></div>
    <div class="small muted mt8">${s}</div>
    <div class="divider"></div>
    <div class="small muted">当前进度</div><div class="bold mt8">${ch}</div>
    <div class="progress ${c} mt8"><i style="width:${p}"></i></div>
    <div class="small muted mt8">完成 ${p} · 应有进度 ${c==='gold'?'55':'80'}%</div>
  </div></div>`).join('')}
</div>
<div class="grid-2">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>定时提醒设置</div></div><div class="panel-body">
    <div class="list-row"><span class="lr-mark red"></span><div class="lr-main"><div class="lr-title">课前 30 分钟推送复习计划</div><div class="lr-sub">每周一、三 07:30 · 推送至所授班级</div></div><span class="tag green">已开启</span></div>
    <div class="list-row"><span class="lr-mark blue"></span><div class="lr-main"><div class="lr-title">考试周复习提醒</div><div class="lr-sub">第16周起每日一次 · 按班级定制</div></div><span class="tag green">已开启</span></div>
    <div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">每周一时政速览推送</div><div class="lr-sub">每周一 08:00 · 仅教师可见</div></div><span class="tag green">已开启</span></div>
    <div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">进度偏差预警</div><div class="lr-sub">实际进度落后计划 5% 时触发</div></div><span class="tag gray">已暂停</span></div>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>对话式记录<span class="sub">试试说一句话</span></div></div><div class="panel-body">
    <div class="notice g">${ico('mic','ni')}<div class="notice-d">"三班今天讲完了中国式现代化的特征，下节课开始讲本质要求，四班还差特征的后半部分"</div></div>
    <div class="small muted">智能体将自动提取并结构化入库：</div>
    <table class="mt8"><thead><tr><th>班级</th><th>章节</th><th>状态</th></tr></thead><tbody>
      <tr><td><strong>机制2401班</strong></td><td>中国式现代化的特征</td><td><span class="tag green">已完成</span></td></tr>
      <tr><td><strong>机制2401班</strong></td><td>本质要求</td><td><span class="tag blue">下次课</span></td></tr>
      <tr><td><strong>机制2402班</strong></td><td>特征（后半部分）</td><td><span class="tag red">待补齐</span></td></tr>
    </tbody></table>
    <button class="btn btn-primary mt16" data-toast="进度记录已保存">${ico('check')}确认入库</button>
  </div></div>
</div>`;};

PAGES_T['t-preview']=function(){return `
${head('课前预习管理','掌握学生预习情况，有的放矢组织课堂讲解',`
  <button class="btn btn-ghost" data-toast="已导出预习报告">${ico('download')}导出报告</button>
  <button class="btn btn-primary" data-toast="已推送至 机制2401班">${ico('send')}推送讲解重点</button>`)}
<div class="stat-grid">
  <div class="stat-card"><div class="stat-top"><span class="stat-label">预习参与人数</span><span class="stat-ico red">${ico('users')}</span></div><div class="stat-value">38<small>/42</small></div><div class="stat-trend">完成率 <b>90.5%</b></div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">累计提问</span><span class="stat-ico blue">${ico('chat')}</span></div><div class="stat-value">18<small>个</small></div><div class="stat-trend">匿名提问 <b>5 个</b></div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">高频困惑点</span><span class="stat-ico gold">${ico('target')}</span></div><div class="stat-value">3<small>个</small></div><div class="stat-trend">集中在第二章 中国式现代化</div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">平均理解深度</span><span class="stat-ico green">${ico('chart')}</span></div><div class="stat-value">3.9<small>/5</small></div><div class="stat-trend">较上次课 <b>↑ 0.3</b></div></div>
</div>
<div class="grid-7-5">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学生问题清单<span class="sub">按热度排序 · 第12周</span></div></div><div class="panel-body tight">
    ${[['中国式现代化的本质要求具体是哪五方面？','被 7 名同学提及',7,'red'],['为什么说中国式现代化是人口规模巨大的现代化？','被 5 名同学提及',5,'red'],['高质量发展与新发展理念是什么关系？','被 4 名同学提及',4,'gold'],['共同富裕是不是"平均主义"？','被 3 名同学提及',3,''],['如何实现高水平科技自立自强？','匿名提问 · 2 次',2,'blue'],['中国式现代化与西方现代化有何本质不同？','被 2 名同学提及',2,'blue']].map(([q,s,n,c],i)=>`
    <div class="list-row"><span class="q-rank ${i<2?'':'gray'}">${i+1}</span><div class="lr-main"><div class="lr-title">${q}</div><div class="lr-sub">${s}</div></div><span class="tag ${c}">${n} 次</span></div>`).join('')}
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>智能体分析</div></div><div class="panel-body">
    <div class="notice">${ico('spark','ni')}<div><div class="notice-t">课前讲解建议</div><div class="notice-d">学生对"中国式现代化本质要求"记忆模糊，建议在课堂前 15 分钟用对比方式讲解五方面要求，并回应"共同富裕≠平均主义"的典型误区。</div></div></div>
    <div class="small bold">问题类型分布</div>
    ${[['基础理解题',11,'red'],['时政关联题',5,'blue'],['思辨讨论题',2,'green']].map(([n,v,c])=>`<div class="progress-row"><span class="pr-name">${n}</span><div class="progress ${c}"><i style="width:${v/18*100}%"></i></div><span class="pr-val">${v}</span></div>`).join('')}
    <div class="divider"></div>
    <div class="small bold">匿名提问（教师可见）</div>
    <div class="list-row"><span class="lr-mark red"></span><div class="lr-main"><div class="lr-title">"身边有些人觉得理论离生活很远，该怎么回应？"</div><div class="lr-sub">匿名 · 价值观困惑 · 建议课堂正面引导</div></div><span class="tag red">高关注</span></div>
  </div></div>
</div>`;};

PAGES_T['t-calendar']=function(){return `
${head('教学日历与进度管理','系统内录入大纲自动生成日历，实时对比计划与实际进度',`
  <button class="btn btn-ghost" data-toast="大纲已解析并入库">${ico('upload')}上传大纲</button>
  <button class="btn btn-primary" data-toast="教学日历已更新">${ico('calendar')}生成日历</button>`)}
<div class="notice b">${ico('calendar','ni')}<div><div class="notice-t">实训班进度建议</div><div class="notice-d">软件2403班因隔周上课，按课时比例建议：压缩"文化自信"专题 1 课时，保证"中国式现代化"专题 4 课时。智能体已生成调整方案供确认。</div></div><button class="btn btn-sm btn-ghost" data-toast="方案已采纳">采纳方案</button></div>
<div class="grid-7-5">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>12月教学日历<span class="sub">第13-16周</span></div><div class="pill-row"><button class="chip-btn" data-toast="已切换到11月">‹ 上月</button><button class="chip-btn on">12月</button><button class="chip-btn" data-toast="已切换到1月">下月 ›</button></div></div>
    <div class="panel-body">
      <div class="calendar">
        ${['一','二','三','四','五','六','日'].map(d=>`<div class="cal-h">${d}</div>`).join('')}
        ${Array.from({length:35},(_,i)=>{
          const day=i-1; // 12月1日为周二
          if(day<0||day>30) return `<div class="cal-cell muted"><div class="cal-day">${day<0?30+day:''}</div></div>`;
          const d=day+1;let ev='';let today='';
          if(d===1)ev='<div class="cal-ev">第13周 开始</div>';
          if(d===3)ev='<div class="cal-ev">机制2401 第六章</div>';
          if(d===8)ev='<div class="cal-ev b">时政速览推送</div>';
          if(d===10)ev='<div class="cal-ev">机制2402 第六章</div>';
          if(d===15)ev='<div class="cal-ev g">实践报告截止</div>';
          if(d===22)ev='<div class="cal-ev">exam周 复习</div>';
          if(d===22)today='today';
          return `<div class="cal-cell ${today}"><div class="cal-day">${d}</div>${ev}</div>`;
        }).join('')}
      </div>
    </div>
  </div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>进度对比</div></div><div class="panel-body">
    ${[['机制2401班',85,80,'red'],['机制2402班',72,80,'blue'],['软件2403班',60,55,'gold']].map(([n,a,p,c])=>`
    <div style="margin-bottom:16px"><div style="display:flex;justify-content:space-between"><span class="bold small">${n}</span><span class="tag ${a>=p?'green':'red'}">${a>=p?'领先'+(a-p)+'%':'落后'+(p-a)+'%'}</span></div>
      <div class="progress-row" style="margin:8px 0 4px"><span class="pr-name" style="width:52px">实际</span><div class="progress ${c}"><i style="width:${a}%"></i></div><span class="pr-val">${a}%</span></div>
      <div class="progress-row" style="margin:4px 0"><span class="pr-name" style="width:52px">计划</span><div class="progress"><i style="width:${p}%;background:#c8ced8"></i></div><span class="pr-val">${p}%</span></div>
    </div>`).join('')}
    <div class="divider"></div>
    <div class="small bold">弹性学时建议</div>
    <div class="small muted mt8">重点专题"中国式现代化"建议保证 4 课时；"文化自信"可压缩至 2 课时；新增时政专题预留 1 课时。</div>
    <button class="btn btn-primary btn-sm mt16" data-toast="调课方案已应用">应用调课方案</button>
  </div></div>
</div>`;};

PAGES_T['t-attend']=function(){return `
${head('课中考勤追踪','点名与课堂互动合二为一，缺席自动推送补学材料',`
  <button class="btn btn-ghost" data-toast="已生成签到二维码">${ico('qr')}生成签到码</button>
  <button class="btn btn-primary" data-toast="开始点名">${ico('check')}开始点名</button>`)}
<div class="notice g">${ico('check','ni')}<div><div class="notice-t">本次课到课情况 · 机制2401班</div><div class="notice-d">应到 42 人，实到 39 人，到课率 92.9%。3 名缺席学生已自动推送本次课知识框架与课堂讨论要点。</div></div></div>
<div class="stat-grid">
  <div class="stat-card"><div class="stat-top"><span class="stat-label">应到人数</span><span class="stat-ico blue">${ico('users')}</span></div><div class="stat-value">42</div><div class="stat-trend">机制2401班</div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">实到人数</span><span class="stat-ico green">${ico('check')}</span></div><div class="stat-value">39</div><div class="stat-trend">到课率 <b>92.9%</b></div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">参与互动</span><span class="stat-ico red">${ico('chat')}</span></div><div class="stat-value">34</div><div class="stat-trend">"到课且参与" <b>81%</b></div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">缺席补学</span><span class="stat-ico gold">${ico('prep')}</span></div><div class="stat-value">3<small>人</small></div><div class="stat-trend">材料已自动推送</div></div>
</div>
<div class="grid-2">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>随机课堂互动<span class="sub">点名后抽问</span></div><button class="btn btn-sm btn-ghost" data-toast="已随机抽取 3 名同学">${ico('refresh')}随机抽取</button></div><div class="panel-body tight">
    ${[['张明','中国式现代化的特征','已作答 · 92分','green'],['李思远','高质量发展的首要任务','已作答 · 85分','green'],['王小雨','共同富裕的内涵','未作答 · 已提醒','red']].map(([n,q,s,c])=>`
    <div class="list-row"><div class="avatar" style="width:30px;height:30px;background:#eef0f4;color:${c==='green'?'var(--green)':'var(--red)'};font-size:12px">${n[0]}</div><div class="lr-main"><div class="lr-title">${n}</div><div class="lr-sub">${q}</div></div><span class="tag ${c}">${s}</span></div>`).join('')}
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>缺席补学推送</div></div><div class="panel-body">
    <div class="small muted">已向 3 名缺席同学自动推送：</div>
    <div class="list-row"><span class="lr-mark red"></span><div class="lr-main"><div class="lr-title">第二章知识框架图</div><div class="lr-sub">含核心概念推导链条</div></div><span class="tag green">已送达</span></div>
    <div class="list-row"><span class="lr-mark blue"></span><div class="lr-main"><div class="lr-title">课堂讨论要点与典型案例</div><div class="lr-sub">教师录入 · 关于"共同富裕"的3种观点</div></div><span class="tag green">已送达</span></div>
    <div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">针对性补学小测（5题）</div><div class="lr-sub">检验补学效果 · 自动批改</div></div><span class="tag blue">待完成</span></div>
    <button class="btn btn-ghost mt16" data-toast="补学提醒已再次发送">再次提醒</button>
  </div></div>
</div>`;};

PAGES_T['t-analytics']=function(){return `
${head('学情追踪与学生画像','四维描述性标签，精准把握学生思想动态',`
  <button class="btn btn-ghost" data-toast="画像已刷新">${ico('refresh')}刷新画像</button>
  <button class="btn btn-primary" data-toast="已生成学期统计表">${ico('download')}生成统计表</button>`)}
<div class="grid-5-7">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>班级思想动态指数</div></div><div class="panel-body">
    <div class="small muted">基于全班交互数据的整体画像</div>
    ${[['理论认同度',82,'red'],['思辨活跃度',71,'gold'],['时政关注度',76,'blue'],['价值稳定性',88,'green']].map(([n,v])=>`<div class="dim-row"><span class="dim-name">${n}</span><div class="dim-track"><i style="width:${v}%"></i></div><span class="dim-val">${v}</span></div>`).join('')}
    <div class="divider"></div>
    <div class="notice">${ico('spark','ni')}<div class="notice-d">整体画像：<strong>理论认同度高、价值立场稳定</strong>，思辨活跃度有待提升，建议在课堂增加反驳式讨论环节。</div></div>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>个体画像示例<span class="sub">描述性标签而非简单打分</span></div></div><div class="panel-body tight">
    ${[['张明','理论认同度高 · 思辨活跃','在"共同富裕"议题上能结合理论分析，但对具体政策细节了解不足。近期开始关注时政，立场稳定。','green'],['李思远','思辨活跃度高 · 价值稳定','反驳式对话中回应质量高，愿意调整观点。能引用近期时政案例，论证链条完整。','blue'],['王小雨','时政关注度高 · 理论待加强','常引用新闻热点但理论依据不足，需加强概念辨析。价值观表达积极。','gold'],['陈晨','参与度较低 · 需关注','近3周预习与互动明显减少，建议私下了解原因并推送个性化学习计划。','red']].map(([n,t,d,c])=>`
    <div class="list-row"><div class="avatar" style="width:34px;height:34px;background:${c==='green'?'#e9f7f0':c==='blue'?'#eaf2fb':c==='gold'?'#fbf4e4':'var(--red-soft)'};color:${c==='green'?'var(--green)':c==='blue'?'var(--blue)':c==='gold'?'#9a7326':'var(--red)'};font-size:13px">${n[0]}</div><div class="lr-main"><div class="lr-title">${n} <span class="tag ${c}" style="margin-left:6px">${t}</span></div><div class="lr-sub">${d}</div></div></div>`).join('')}
  </div></div>
</div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>专题教学效果自评<span class="sub">一页纸摘要</span></div><button class="btn btn-sm btn-ghost" data-toast="摘要已导出">${ico('download')}导出</button></div><div class="panel-body">
  <table><thead><tr><th>专题</th><th>提问数</th><th>高频困惑点</th><th>典型立场分布</th><th>教学建议</th></tr></thead><tbody>
    <tr><td><strong>中国式现代化</strong></td><td>42</td><td>本质要求记忆模糊</td><td>认同为主，少量疑问</td><td>增加对比讲解</td></tr>
    <tr><td><strong>高质量发展</strong></td><td>28</td><td>与新发展理念关系</td><td>理解较清晰</td><td>补充案例</td></tr>
    <tr><td><strong>共同富裕</strong></td><td>35</td><td>是否等于平均主义</td><td>思辨分歧明显</td><td>组织课堂辩论</td></tr>
  </tbody></table>
</div></div>`;};

PAGES_T['t-practice']=function(){return `
${head('AI实践环节流程编排','把分散的评分、讨论、提交功能串成完整闭环',`
  <button class="btn btn-primary" data-toast="新任务已创建">${ico('plus')}创建实践任务</button>`)}
<div class="panel"><div class="panel-body">
  <div class="panel-title" style="margin-bottom:20px"><span class="dot"></span>实践报告任务编排 · 以"共同富裕"专题为例</div>
  <div class="steps">
    ${[['1','设置评分维度','理论依据/结合材料/论证逻辑'],['2','发布任务','小组讨论或个人提交'],['3','学生提交','AI前置形式审查'],['4','智能批阅','标注问题+生成思维链'],['5','教师复核','聚焦内容判断']].map(([n,t,d],i)=>`<div class="step ${i<2?'done':i===2?'active':''}"><div class="step-num">${i<2?ico('check').replace('width:20px;height:20px',''):n}</div><div class="step-title">${t}</div><div class="step-desc">${d}</div></div>`).join('')}
  </div>
  <div class="notice b mt16">${ico('spark','ni')}<div><div class="notice-t">当前步骤：学生提交中</div><div class="notice-d">智能体已对 15 份报告完成前置形式审查，自动过滤 4 份形式问题（选题过宽、缺理论框架），已推送修改建议给对应学生。教师可集中精力批阅内容质量。</div></div></div>
</div></div>
<div class="grid-2">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>评分维度设置</div><button class="btn btn-sm btn-ghost" data-toast="评分维度已保存">保存</button></div><div class="panel-body">
    ${[['理论依据运用',30,'red'],['材料结合度',25,'blue'],['论证逻辑',25,'gold'],['观点创新性',20,'green']].map(([n,v,c])=>`<div class="progress-row"><span class="pr-name">${n}</span><div class="progress ${c}"><i style="width:${v*2.5}%"></i></div><span class="pr-val">${v}%</span></div>`).join('')}
    <div class="small muted mt8">已内置评分量规模板，无需重复创建；提交与批阅均在本系统完成。</div>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>学生报告智能批阅</div></div><div class="panel-body tight">
    ${[['张明','已批阅 · 92分','论证链条完整','green'],['李思远','已批阅 · 88分','结合材料充分','green'],['王小雨','待修改','缺少理论框架','red'],['赵可','待修改','选题过于宽泛','red']].map(([n,s,d,c])=>`
    <div class="list-row"><div class="avatar" style="width:30px;height:30px;background:#eef0f4;color:${c==='green'?'var(--green)':'var(--red)'};font-size:12px">${n[0]}</div><div class="lr-main"><div class="lr-title">${n}</div><div class="lr-sub">${d}</div></div><span class="tag ${c}">${s}</span></div>`).join('')}
  </div></div>
</div>`;};

PAGES_T['t-material']=function(){return `
${head('素材推荐与备课辅助','每周时政速览，精准适配课程章节',`
  <button class="btn btn-ghost" data-toast="已刷新素材库">${ico('refresh')}刷新素材</button>
  <button class="btn btn-primary" data-toast="速览设置已更新">${ico('bell')}推送设置</button>`)}
<div class="notice">${ico('news','ni')}<div><div class="notice-t">本周时政速览 · 11月17日—23日</div><div class="notice-d">智能体从权威渠道筛选 5 条值得关注的时政事件，并标注对应课程章节与讨论角度。勾选采用后可归入"待用素材库"，备课时直接调用。</div></div></div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>时政素材推荐</div><div class="pill-row"><button class="chip-btn on" data-toast="已筛选全部">全部</button><button class="chip-btn" data-toast="已筛选">中国式现代化</button><button class="chip-btn" data-toast="已筛选">高质量发展</button><button class="chip-btn" data-toast="已筛选">共同富裕</button></div></div><div class="panel-body tight">
  ${[['某重要会议提出"以高质量发展推进中国式现代化"','第六章 推动高质量发展','如何体现新发展理念？','gold'],['国家公布共同富裕示范区最新建设成效','第四章 坚持以人民为中心','共同富裕与平均主义的区别','red'],['关于高水平科技自立自强的最新部署','第七章 教育、科技、人才战略','科技自立自强的现实路径','blue'],['某国际论坛讨论现代化道路多样性','第二章 以中国式现代化全面推进中华民族伟大复兴','与西方现代化模式的比较','green'],['民生保障政策新举措发布','第四章 坚持以人民为中心','以人民为中心的发展思想','']].map(([t,ch,q,c],i)=>`
  <div class="list-row"><span class="lr-mark ${c}"></span><div class="lr-main"><div class="lr-title">${t}</div><div class="lr-sub">适配章节：${ch} · 讨论角度：${q}</div></div><button class="chip-btn ${i<2?'on':''}" data-toast="${i<2?'已取消采用':'已加入待用素材库'}">${i<2?'✓ 已采用':'+ 采用'}</button></div>`).join('')}
</div></div>
<div class="grid-2">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>新旧课件对比</div></div><div class="panel-body">
    <div class="small muted">本学期课件相较上学期的改动：</div>
    <div class="list-row"><span class="lr-mark red"></span><div class="lr-main"><div class="lr-title">第二章新增 3 页时政案例</div><div class="lr-sub">关于中国式现代化最新论述</div></div><span class="tag red">新增</span></div>
    <div class="list-row"><span class="lr-mark blue"></span><div class="lr-main"><div class="lr-title">第六章数据更新至2026年</div><div class="lr-sub">高质量发展相关指标</div></div><span class="tag blue">更新</span></div>
    <div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">第三章内容无变化</div><div class="lr-sub">无需重新备课</div></div><span class="tag gray">未变</span></div>
    <button class="btn btn-ghost mt16" data-toast="对比报告已生成">${ico('eye')}查看完整对比</button>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>习语索引库<span class="sub">可信溯源</span></div></div><div class="panel-body">
    <div class="small muted">智能体引用习近平总书记重要论述时，自动标注出处、时间、语境，避免 AI 臆造。</div>
    <div class="notice g mt16">${ico('check','ni')}<div class="notice-d">本轮共检索 <strong>12 条</strong>相关论述，均已匹配到索引库原文，可溯源率 <strong>100%</strong>。</div></div>
    <button class="btn btn-ghost mt16" data-toast="索引库已打开">${ico('book')}浏览索引库</button>
  </div></div>
</div>`;};

PAGES_T['t-bank']=function(){return `
${head('AI出题与双题库','素材智能出题，双题库分层组卷',`
  <button class="btn btn-ghost" data-toast="请输入出题素材">${ico('spark')}素材出题</button>
  <button class="btn btn-primary" data-toast="组卷完成">${ico('quiz')}智能组卷</button>`)}
<div class="notice b">${ico('quiz','ni')}<div><div class="notice-t">双题库结构</div><div class="notice-d">"自己的题库"沉淀核心考点，适合期中期末论述题；"更新素材题库"从新素材持续出题，适合平时测验与课堂训练。组卷时智能体提示两类题目比例是否均衡。</div></div></div>
<div class="panel"><div class="tabs">
  <button class="tab active" data-tab="bank1">自己的题库 <span class="tag red" style="margin-left:6px">124 题</span></button>
  <button class="tab" data-tab="bank2">更新素材题库 <span class="tag blue" style="margin-left:6px">86 题</span></button>
  <button class="tab" data-tab="bank3">组卷记录</button>
</div>
  <div class="tab-pane active" data-pane="bank1"><div class="panel-body tight">
    <table><thead><tr><th>题目</th><th>题型</th><th>知识点</th><th>难度</th><th>来源</th></tr></thead><tbody>
      <tr><td><strong>中国式现代化的本质要求与西方现代化的根本区别</strong></td><td>论述题</td><td>中国式现代化</td><td><span class="tag red">较难</span></td><td>教师确认考点</td></tr>
      <tr><td><strong>如何理解新发展理念之间的内在联系</strong></td><td>分析题</td><td>高质量发展</td><td><span class="tag gold">中等</span></td><td>教师确认考点</td></tr>
      <tr><td><strong>共同富裕的科学内涵及其实现路径</strong></td><td>论述题</td><td>共同富裕</td><td><span class="tag gold">中等</span></td><td>教师确认考点</td></tr>
      <tr><td><strong>为什么说人民性是马克思主义的本质属性</strong></td><td>辨析题</td><td>理论根基</td><td><span class="tag green">较易</span></td><td>教材原题</td></tr>
    </tbody></table>
  </div></div>
  <div class="tab-pane" data-pane="bank2"><div class="panel-body tight">
    <table><thead><tr><th>题目</th><th>题型</th><th>素材来源</th><th>更新于</th></tr></thead><tbody>
      <tr><td><strong>结合最新会议精神，分析高质量发展的着力点</strong></td><td>材料分析</td><td>时政速览 11.17</td><td>3天前</td></tr>
      <tr><td><strong>运用课程理论解读共同富裕示范区建设成效</strong></td><td>材料分析</td><td>时政速览 11.19</td><td>1天前</td></tr>
      <tr><td><strong>从现代化多样性视角评析相关国际观点</strong></td><td>论述题</td><td>时政速览 11.21</td><td>今天</td></tr>
    </tbody></table>
  </div></div>
  <div class="tab-pane" data-pane="bank3"><div class="panel-body tight">
    <div class="list-row"><span class="lr-mark red"></span><div class="lr-main"><div class="lr-title">第12周课堂限时训练卷</div><div class="lr-sub">核心考点 6 题 + 时政材料 4 题 · 比例均衡 ✓</div></div><span class="tag green">已生成</span></div>
    <div class="list-row"><span class="lr-mark blue"></span><div class="lr-main"><div class="lr-title">期中考试模拟卷 A</div><div class="lr-sub">核心考点 12 题 + 时政材料 3 题 · 偏重理论</div></div><span class="tag green">已生成</span></div>
  </div></div>
</div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>智能组卷配置</div></div><div class="panel-body">
  <div class="grid-3">
    <div><div class="small bold">试卷类型</div><div class="pill-row mt8"><button class="chip-btn on" data-toast="已选择">课堂训练</button><button class="chip-btn" data-toast="已选择">期中</button><button class="chip-btn" data-toast="已选择">期末</button></div></div>
    <div><div class="small bold">题目数量</div><div class="pill-row mt8"><button class="chip-btn" data-toast="已选择">5题</button><button class="chip-btn on" data-toast="已选择">10题</button><button class="chip-btn" data-toast="已选择">15题</button></div></div>
    <div><div class="small bold">双题库比例</div><div class="mt8 small">核心考点 <strong class="red">60%</strong> · 时政素材 <strong>40%</strong></div><div class="progress mt8"><i style="width:60%"></i></div></div>
  </div>
  <button class="btn btn-primary mt16" data-toast="试卷已生成，可导出">${ico('spark')}生成试卷</button>
</div></div>`;};

PAGES_T['t-summary']=function(){return `
${head('学期总结统计','全程无纸化，自动生成学期教学统计',`
  <button class="btn btn-ghost" data-toast="统计表已刷新">${ico('refresh')}刷新数据</button>
  <button class="btn btn-primary" data-toast="学期报告已导出">${ico('download')}导出学期报告</button>`)}
<div class="stat-grid">
  <div class="stat-card"><div class="stat-top"><span class="stat-label">授课计划执行率</span><span class="stat-ico red">${ico('calendar')}</span></div><div class="stat-value">96<small>%</small></div><div class="stat-trend">实际 48 节 / 计划 50 节</div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">累计答疑</span><span class="stat-ico blue">${ico('chat')}</span></div><div class="stat-value">327<small>次</small></div><div class="stat-trend">助教解决率 <b>78%</b></div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">实践报告批阅</span><span class="stat-ico green">${ico('edit')}</span></div><div class="stat-value">142<small>份</small></div><div class="stat-trend">节省时间约 <b>18 小时</b></div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">学生积极参与</span><span class="stat-ico gold">${ico('users')}</span></div><div class="stat-value">36<small>人</small></div><div class="stat-trend">占班级 <b>86%</b></div></div>
</div>
<div class="grid-2">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>各专题提问热度</div></div><div class="panel-body">
    <div class="bars">
      ${[[62,'中国式现代化'],[44,'共同富裕'],[38,'高质量发展'],[26,'新发展理念'],[20,'文化自信']].map(([h,n])=>`<div class="bar"><b>${h}</b><i style="height:${h/62*100}%"></i><span>${n.slice(0,3)}</span></div>`).join('')}
    </div>
    <div class="small muted center mt8">依次为：中国式现代化 / 共同富裕 / 高质量发展 / 新发展理念 / 文化自信</div>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>教学改进建议</div></div><div class="panel-body">
    <div class="notice">${ico('spark','ni')}<div><div class="notice-t">基于全学期数据的智能总结</div><div class="notice-d">"中国式现代化"专题学生提问最多且困惑集中，建议下学期增加课时至 4 节并补充对比案例；"共同富裕"专题思辨分歧明显，宜组织课堂辩论；实践环节形式问题前置过滤效果良好，建议保留。</div></div></div>
    <div class="list-row"><span class="lr-mark green"></span><div class="lr-main"><div class="lr-title">高效环节</div><div class="lr-sub">答疑代理、考勤互动、进度提醒获得师生好评</div></div><span class="tag green">保留</span></div>
    <div class="list-row"><span class="lr-mark gold"></span><div class="lr-main"><div class="lr-title">待优化</div><div class="lr-sub">实训班进度衔接、素材库分类可进一步完善</div></div><span class="tag gold">优化</span></div>
  </div></div>
</div>`;};

/* ================= 学生端页面 ================= */
PAGES_S['s-home']=function(){return `
${head('我的学习首页','李同学 · 第12周 · 本周学习状态良好',`
  <button class="btn btn-primary" data-toast="开始今日学习">${ico('spark')}开始今日学习</button>`)}
<div class="notice g">${ico('spark','ni')}<div><div class="notice-t">智能体学习建议</div><div class="notice-d">你在"共同富裕"专题的思辨表现很棒！建议今天复习"中国式现代化的本质要求"，这是下节课的重点，也是多数同学的困惑点。</div></div></div>
<div class="stat-grid">
  <div class="stat-card"><div class="stat-top"><span class="stat-label">学习进度</span><span class="stat-ico red">${ico('book')}</span></div><div class="stat-value">78<small>%</small></div><div class="stat-trend">学到第二章 中国式现代化 · 领先班级 <b>3%</b></div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">本周预习</span><span class="stat-ico blue">${ico('prep')}</span></div><div class="stat-value">4<small>/5</small></div><div class="stat-trend">还差 1 次达标</div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">我的提问</span><span class="stat-ico gold">${ico('chat')}</span></div><div class="stat-value">12<small>个</small></div><div class="stat-trend">获教师解答 <b>9 个</b></div></div>
  <div class="stat-card"><div class="stat-top"><span class="stat-label">连续学习</span><span class="stat-ico green">${ico('target')}</span></div><div class="stat-value">8<small>天</small></div><div class="stat-trend">保持好习惯！</div></div>
</div>
<div class="grid-7-5">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>今日学习任务</div></div><div class="panel-body tight">
    <div class="list-row"><span class="lr-mark red"></span><div class="lr-main"><div class="lr-title">预习第六章：推动高质量发展</div><div class="lr-sub">预计 15 分钟 · 含 3 道预习检测</div></div><span class="tag red">待完成</span></div>
    <div class="list-row"><span class="lr-mark blue"></span><div class="lr-main"><div class="lr-title">完成"共同富裕"专题反驳式问答</div><div class="lr-sub">上轮你提出了一个很好的观点，继续深化</div></div><span class="tag blue">进行中</span></div>
    <div class="list-row"><span class="lr-mark"></span><div class="lr-main"><div class="lr-title">复习：中国式现代化的本质要求</div><div class="lr-sub">你的薄弱点 · 智能体已生成复习卡</div></div><button class="btn btn-sm btn-ghost" onclick="state.page='s-review';render()">去复习</button></div>
    <div class="list-row"><span class="lr-mark green"></span><div class="lr-main"><div class="lr-title">观看线上课程：第二章第3节</div><div class="lr-sub">已观看 65%</div></div><span class="tag green">已完成</span></div>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>我的学习画像</div></div><div class="panel-body">
    <div class="small muted">思想动态指数（描述性标签）</div>
    <div class="pill-row mt8"><span class="tag green">理论认同度高</span><span class="tag blue">思辨活跃</span><span class="tag gold">关注时政</span></div>
    <div class="divider"></div>
    ${[['理论认同度',85,'red'],['思辨活跃度',78,'gold'],['时政关注度',72,'blue'],['价值稳定性',90,'green']].map(([n,v])=>`<div class="dim-row"><span class="dim-name">${n}</span><div class="dim-track"><i style="width:${v}%"></i></div><span class="dim-val">${v}</span></div>`).join('')}
    <button class="btn btn-ghost btn-sm mt16" onclick="state.page='s-portrait';render()">查看完整画像 →</button>
  </div></div>
</div>
<div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>快捷入口</div></div><div class="panel-body"><div class="pill-row">
  ${[['s-preview','prep','课前预习'],['s-chat','chat','问助教'],['s-progress','calendar','知识图谱'],['s-practice','flow','反驳式问答'],['s-review','book','复习备考']].map(([p,i,n])=>`<button class="chip-btn" onclick="state.page='${p}';render()">${ico(i)} ${n}</button>`).join('')}
</div></div></div>`;};

PAGES_S['s-preview']=function(){return `
${head('课前预习与问题清单','第六章 推动高质量发展 · 完成预习并提出你的问题',`
  <button class="btn btn-ghost" data-toast="已保存草稿">保存草稿</button>
  <button class="btn btn-primary" data-toast="预习已提交，老师课前会看到你的问题">${ico('send')}提交预习</button>`)}
<div class="notice b">${ico('prep','ni')}<div><div class="notice-t">预习引导</div><div class="notice-d">先想一想：通过这一章你想弄明白什么问题？可以从下方清单中选择，也可以让智能体引导你提出自己的问题。你选择的问题排序会推送给老师，帮助老师有针对性备课。</div></div></div>
<div class="grid-7-5">
  <div class="panel"><div class="tabs">
    <button class="tab active" data-tab="pq1">基础理解题</button>
    <button class="tab" data-tab="pq2">时政关联题</button>
    <button class="tab" data-tab="pq3">思辨讨论题</button>
  </div>
  <div class="tab-pane active" data-pane="pq1"><div class="panel-body">
    <div class="small muted" style="margin-bottom:12px">点击勾选你最想弄明白的问题，选中后可排序。<span class="red bold">已选 2 题</span></div>
    ${[['什么是高质量发展？它和高速增长有何不同？','基础 · 概念理解',true],['新发展理念包含哪五个方面？','基础 · 概念记忆',false],['为什么创新是引领发展的第一动力？','基础 · 原理理解',true],['高质量发展首要任务是什么？','基础 · 概念记忆',false]].map(([q,s,sel],i)=>`
    <div class="q-card ${sel?'sel':''}" onclick="this.classList.toggle('sel');toast(this.classList.contains('sel')?'已加入问题清单':'已移出问题清单')">
      <div class="q-check">${ico('check')}</div><div class="q-body"><div class="q-text">${q}</div><div class="q-meta"><span class="tag gray">${s}</span></div></div>
      ${sel?`<span class="q-rank">${i+1}</span>`:''}
    </div>`).join('')}
    <button class="btn btn-ghost btn-sm mt8" data-toast="智能体正在引导你提问…">${ico('spark')}让智能体引导我提新问题</button>
  </div></div>
  <div class="tab-pane" data-pane="pq2"><div class="panel-body">
    ${[['结合最近的新闻，高质量发展体现在哪些民生领域？','时政 · 材料分析',false],['"新质生产力"与高质量发展是什么关系？','时政 · 概念关联',false],['如何看待当前经济形势与高质量发展方向？','时政 · 综合分析',false]].map(([q,s,sel])=>`
    <div class="q-card ${sel?'sel':''}" onclick="this.classList.toggle('sel')"><div class="q-check">${ico('check')}</div><div class="q-body"><div class="q-text">${q}</div><div class="q-meta"><span class="tag blue">${s}</span></div></div></div>`).join('')}
  </div></div>
  <div class="tab-pane" data-pane="pq3"><div class="panel-body">
    ${[['高质量发展会不会牺牲公平？','思辨 · 价值讨论',false],['为什么说高质量发展是全面建设社会主义现代化国家的首要任务？','思辨 · 理论论证',false]].map(([q,s,sel])=>`
    <div class="q-card ${sel?'sel':''}" onclick="this.classList.toggle('sel')"><div class="q-check">${ico('check')}</div><div class="q-body"><div class="q-text">${q}</div><div class="q-meta"><span class="tag green">${s}</span></div></div></div>`).join('')}
  </div></div>
  </div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>我的问题清单</div></div><div class="panel-body">
    <div class="small muted">按重视程度排序（可拖动调整）</div>
    <div class="list-row mt8"><span class="q-rank">1</span><div class="lr-main"><div class="lr-title">什么是高质量发展？与高速增长有何不同？</div><div class="lr-sub">基础理解题</div></div><button class="btn btn-sm btn-ghost" data-toast="已上移">↑</button></div>
    <div class="list-row"><span class="q-rank">2</span><div class="lr-main"><div class="lr-title">为什么创新是引领发展的第一动力？</div><div class="lr-sub">基础理解题</div></div><button class="btn btn-sm btn-ghost" data-toast="已下移">↓</button></div>
    <div class="divider"></div>
    <div class="small bold">匿名提问</div>
    <div class="small muted mt8">涉及价值观的困惑可匿名提出，老师仍能收到并给予引导。</div>
    <label style="display:flex;align-items:center;gap:8px;margin-top:10px;cursor:pointer"><input type="checkbox" onchange="toast(this.checked?'已开启匿名提问':'已关闭匿名提问')"> <span class="small">以匿名方式提交我的问题</span></label>
    <div class="notice g mt16" style="margin-bottom:0">${ico('check','ni')}<div class="notice-d">提交后，老师将在课前收到你的问题清单，课堂讲解更有针对性。</div></div>
  </div></div>
</div>`;};

PAGES_S['s-progress']=function(){return `
${head('学习进度与知识图谱','追踪学习过程，用知识图谱加深理解',`
  <button class="btn btn-primary" data-toast="学习报告已更新">${ico('chart')}生成学习报告</button>`)}
<div class="grid-5-7">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>章节学习进度</div></div><div class="panel-body">
    ${[['第一章 新时代',100,'green'],['第二章 中国式现代化',65,'red'],['第三章 党的领导',100,'green'],['第四章 人民为中心',100,'green'],['第六章 高质量发展',92,'blue'],['第七章 教育科技人才',0,'']].map(([n,v,c])=>`<div class="progress-row"><span class="pr-name" style="width:130px">${n}</span><div class="progress ${c}"><i style="width:${v}%"></i></div><span class="pr-val">${v}%</span></div>`).join('')}
    <div class="divider"></div>
    <div class="small bold">线上课程观看</div>
    <div class="small muted mt8">第二章第3节 · 已观看 65%</div>
    <div class="progress blue mt8"><i style="width:65%"></i></div>
    <button class="btn btn-ghost btn-sm mt16" data-toast="继续播放课程">${ico('arrow')}继续观看</button>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>核心概念知识图谱<span class="sub">点击节点查看解读</span></div></div><div class="panel-body">
    <div class="kg">
      <svg class="lines" viewBox="0 0 600 280" preserveAspectRatio="none">
        <line x1="90" y1="48" x2="280" y2="30" stroke="#e0b8b8" stroke-width="2"/>
        <line x1="300" y1="42" x2="390" y2="128" stroke="#b8cfe8" stroke-width="2"/>
        <line x1="390" y1="150" x2="200" y2="182" stroke="#b8e0cd" stroke-width="2"/>
        <line x1="200" y1="190" x2="340" y2="218" stroke="#e0d0a8" stroke-width="2"/>
        <line x1="90" y1="48" x2="200" y2="182" stroke="#d4bce4" stroke-width="2" stroke-dasharray="4 3"/>
      </svg>
      <div class="kg-node n1 done" onclick="toast('新时代主要矛盾：人民日益增长的美好生活需要和不平衡不充分的发展之间的矛盾')">新时代主要矛盾</div>
      <div class="kg-node n2 done" onclick="toast('中国式现代化：人口规模巨大、全体人民共同富裕、物质文明和精神文明相协调…')">中国式现代化</div>
      <div class="kg-node n3" onclick="toast('高质量发展：全面建设社会主义现代化国家的首要任务')">高质量发展</div>
      <div class="kg-node n4" onclick="toast('共同富裕：中国式现代化的本质特征')">共同富裕</div>
      <div class="kg-node n5" onclick="toast('新发展理念：创新、协调、绿色、开放、共享')">新发展理念</div>
    </div>
    <div class="notice b mt16" style="margin-bottom:0">${ico('spark','ni')}<div class="notice-d"><strong>概念关联追问：</strong>你觉得"中国式现代化"和"高质量发展"之间有什么关系？<button class="btn btn-sm btn-primary" style="margin-left:8px" onclick="state.page='s-chat';render()">我来回答</button></div></div>
  </div></div>
</div>`;};

PAGES_S['s-review']=function(){return `
${head('复习与考试支持','针对薄弱点精准复习，训练答题框架',`
  <button class="btn btn-primary" data-toast="复习计划已生成">${ico('calendar')}生成复习计划</button>`)}
<div class="notice">${ico('bell','ni')}<div><div class="notice-t">考试提醒</div><div class="notice-d">本学期考试周为第16周（12月22日起）。智能体已为你生成个性化复习计划，并将在考前多次提醒。</div></div></div>
<div class="grid-7-5">
  <div class="panel"><div class="tabs">
    <button class="tab active" data-tab="rv1">我的薄弱点</button>
    <button class="tab" data-tab="rv2">答题框架训练</button>
  </div>
  <div class="tab-pane active" data-pane="rv1"><div class="panel-body tight">
    ${[['中国式现代化的本质要求','掌握度 52% · 概念记忆模糊','red'],['新发展理念的内在联系','掌握度 64% · 需加强辨析','gold'],['高质量发展的首要任务','掌握度 71% · 基本掌握','blue']].map(([t,d,c])=>`
    <div class="list-row"><span class="lr-mark ${c}"></span><div class="lr-main"><div class="lr-title">${t}</div><div class="lr-sub">${d}</div></div><button class="btn btn-sm btn-ghost" onclick="state.page='s-chat';render()">去复习</button></div>`).join('')}
    <div class="notice g mt16" style="margin-bottom:0">${ico('spark','ni')}<div class="notice-d">智能体已针对以上薄弱点生成 3 张复习卡片和 9 道针对性练习，预计 20 分钟完成。</div></div>
  </div></div>
  <div class="tab-pane" data-pane="rv2"><div class="panel-body">
    <div class="small bold">材料分析题 · 实战训练</div>
    <div class="notice b mt8">${ico('book','ni')}<div class="notice-d">材料：某地推进高质量发展，在保持经济增长的同时，大力推动绿色转型与民生改善。请列出你的分析要点。</div></div>
    <div class="small muted">智能体将按评分维度给出即时反馈：是否点出理论依据、是否结合材料、论证逻辑是否完整。</div>
    <button class="btn btn-primary mt16" onclick="state.page='s-chat';render()">${ico('edit')}开始作答训练</button>
  </div></div>
  </div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>我的复习计划</div></div><div class="panel-body">
    <div class="timeline">
      <div class="tl-item"><div class="tl-time">现在 — 12月10日</div><div class="tl-title">第一轮：薄弱点攻坚</div><div class="tl-desc">完成 3 个薄弱专题的复习卡与练习</div></div>
      <div class="tl-item blue"><div class="tl-time">12月11日 — 12月20日</div><div class="tl-title">第二轮：框架训练</div><div class="tl-desc">每天 1 道材料分析题，训练答题框架</div></div>
      <div class="tl-item gold"><div class="tl-time">12月21日 — 考前</div><div class="tl-title">第三轮：模拟冲刺</div><div class="tl-desc">2 套模拟卷 + 错题回顾</div></div>
    </div>
    <div class="divider"></div>
    <div class="small muted">系统将在每天 19:00 提醒你复习，考前 3 天加密提醒。</div>
  </div></div>
</div>`;};

PAGES_S['s-practice']=function(){return `
${head('AI实践 · 反驳式问答','通过正反多轮反驳，深化对问题的理解',`
  <button class="btn btn-ghost" data-toast="已切换辩题">${ico('refresh')}换一个辩题</button>`)}
<div class="notice g">${ico('flow','ni')}<div><div class="notice-t">本轮辩题 · 共同富裕专题</div><div class="notice-d"><strong>"效率与公平在当前阶段哪个更应优先？"</strong> 请先给出你的立论，智能体将基于理论逻辑和事实依据与你多轮探讨。你的观点与调整会被记录，用于生成思想分析。</div></div></div>
<div class="panel"><div class="chat-wrap">
  <div class="chat-head"><div class="chat-avatar">${ico('spark')}</div><div><div class="chat-head-t">思辨助教</div><div class="chat-head-s">在线 · 随时回应</div></div><span class="tag gold" style="margin-left:auto">第 2 / 5 轮</span></div>
  <div class="chat-body" id="debateBody">
    <div class="msg"><div class="m-av">思</div><div class="msg-bubble">你好！关于"效率与公平哪个更应优先"，请先用 2-3 句话说明你的初始立场和理由。<span class="src">${ico('book')}引自：第四章 坚持以人民为中心</span></div></div>
    <div class="msg user"><div class="m-av">李</div><div class="msg-bubble">我认为当前应该效率优先，因为只有先把"蛋糕"做大，才有条件谈分配公平。</div></div>
    <div class="msg"><div class="m-av">思</div><div class="msg-bubble">这是一个常见且有道理的观点。不过请思考：如果效率优先的过程中出现了明显的收入差距拉大，会不会反过来影响社会稳定和长期效率？党的二十大报告强调"在高质量发展中促进共同富裕"，这里的"共同"二字你怎么理解？<span class="src">${ico('book')}引自：习近平总书记重要论述索引库</span></div></div>
  </div>
  <div class="quick-q"><button onclick="fillDebate(this)">共同富裕不是同步富裕</button><button onclick="fillDebate(this)">要把蛋糕做大分好</button><button onclick="fillDebate(this)">效率与公平应兼顾</button></div>
  <div class="chat-input"><input id="debateInput" placeholder="输入你的观点，与智能体深入探讨…" onkeydown="if(event.key==='Enter')sendDebate()"><button class="btn btn-primary" onclick="sendDebate()">${ico('send')}发送</button></div>
</div></div>`;};

PAGES_S['s-chat']=function(){return `
${head('智能答疑代理','先问助教，助教答不了再转老师',`
  <button class="btn btn-ghost" data-toast="已清空对话">${ico('refresh')}新对话</button>`)}
<div class="panel"><div class="chat-wrap">
  <div class="chat-head"><div class="chat-avatar">${ico('chat')}</div><div><div class="chat-head-t">新思助教</div><div class="chat-head-s">在线 · 7×24小时应答</div></div><span class="tag green" style="margin-left:auto">知识库已连接</span></div>
  <div class="chat-body" id="chatBody">
    <div class="msg"><div class="m-av">助</div><div class="msg-bubble">你好！我是新思助教，可以帮你解答课程相关问题，也可以回答实践报告要求、提交规范等事务性问题。有什么想问的？</div></div>
  </div>
  <div class="quick-q">
    <button onclick="fillChat(this)">实践报告有什么要求？</button>
    <button onclick="fillChat(this)">什么时候提交报告？</button>
    <button onclick="fillChat(this)">中国式现代化的本质要求是什么？</button>
    <button onclick="fillChat(this)">如何区分高质量发展与高速增长？</button>
  </div>
  <div class="chat-input"><input id="chatInput" placeholder="输入你的问题…" onkeydown="if(event.key==='Enter')sendChat()"><button class="btn btn-primary" onclick="sendChat()">${ico('send')}发送</button></div>
</div></div>`;};

PAGES_S['s-portrait']=function(){return `
${head('我的思想动态画像','记录你在学习过程中的思考与成长',`
  <button class="btn btn-primary" data-toast="画像报告已导出">${ico('download')}导出我的画像</button>`)}
<div class="notice b">${ico('spark','ni')}<div><div class="notice-t">关于这份画像</div><div class="notice-d">基于你在预习、问答、实践、反驳式对话中的真实表现生成，采用描述性标签而非简单打分，帮助你了解自己的学习特点。</div></div></div>
<div class="grid-5-7">
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>四维指数</div></div><div class="panel-body">
    ${[['理论认同度',85,'red'],['思辨活跃度',78,'gold'],['时政关注度',72,'blue'],['价值稳定性',90,'green']].map(([n,v])=>`<div class="dim-row"><span class="dim-name">${n}</span><div class="dim-track"><i style="width:${v}%"></i></div><span class="dim-val">${v}</span></div>`).join('')}
    <div class="divider"></div>
    <div class="pill-row"><span class="tag green">理论认同度高</span><span class="tag blue">思辨活跃</span><span class="tag gold">关注时政</span><span class="tag green">立场稳定</span></div>
  </div></div>
  <div class="panel"><div class="panel-head"><div class="panel-title"><span class="dot"></span>教师眼中的我</div></div><div class="panel-body">
    <div class="notice g">${ico('user','ni')}<div class="notice-d">"该生在'共同富裕'议题上能结合理论分析，并在反驳式对话中主动调整观点，展现出良好的思辨能力。近期开始关注时政并与课程理论联系，理论认同度高。建议进一步加强概念辨析的精确性。"</div></div>
    <div class="small bold">成长轨迹</div>
    <div class="timeline mt8">
      <div class="tl-item"><div class="tl-time">第4周</div><div class="tl-title">初次参与反驳式问答</div><div class="tl-desc">立场坚定但论证较单一</div></div>
      <div class="tl-item blue"><div class="tl-time">第8周</div><div class="tl-title">开始引用理论概念</div><div class="tl-desc">能运用课程概念分析问题</div></div>
      <div class="tl-item gold"><div class="tl-time">第12周</div><div class="tl-title">观点更趋成熟</div><div class="tl-desc">愿意倾听并调整立场，思辨活跃度提升</div></div>
    </div>
  </div></div>
</div>`;};

/* ================= 对话交互 ================= */
function fillChat(btn){$('#chatInput').value=btn.textContent;}
function fillDebate(btn){$('#debateInput').value=btn.textContent;}
function now(){const d=new Date();return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`}

const CHAT_REPLIES={
  '实践报告有什么要求？':`实践研究报告一般包含四个部分：①选题背景与意义；②理论依据（需引用课程相关概念）；③结合材料的具体分析；④个人结论与反思。字数建议 2000-3000 字，需有明确的理论框架，避免单纯材料堆砌。`,
  '什么时候提交报告？':`实践报告提交截止时间为第15周周日（12月20日）24:00，直接在本系统"作业与实践"模块在线提交即可，无需跳转其他平台。建议提前 2 天提交，避免因格式问题来不及修改。`,
  '中国式现代化的本质要求是什么？':`中国式现代化的本质要求是：坚持中国共产党领导，坚持中国特色社会主义，实现高质量发展，发展全过程人民民主，丰富人民精神世界，实现全体人民共同富裕，促进人与自然和谐共生，推动构建人类命运共同体，创造人类文明新形态。<span class="src">${ico('book')}引自：第二章 以中国式现代化全面推进中华民族伟大复兴 / 习近平总书记重要论述索引库</span>`,
  '如何区分高质量发展与高速增长？':`高速增长侧重"量"的扩张，追求速度和规模；高质量发展侧重"质"的提升，强调创新成为第一动力、协调成为内生特点、绿色成为普遍形态、开放成为必由之路、共享成为根本目的。<span class="src">${ico('book')}引自：第六章 推动高质量发展</span>`
};
function sendChat(){
  const inp=$('#chatInput');const q=inp.value.trim();if(!q)return;
  const body=$('#chatBody');
  body.insertAdjacentHTML('beforeend',`<div class="msg user"><div class="m-av">李</div><div class="msg-bubble">${q}</div></div>`);
  inp.value='';
  const reply=CHAT_REPLIES[q]||'这个问题很好。根据课程知识库，我可以为你详细解答——简单说，这属于本课程的核心概念，建议你结合教材相关章节理解。如果需要，我也可以转给老师进一步解答。';
  setTimeout(()=>{
    body.insertAdjacentHTML('beforeend',`<div class="msg"><div class="m-av">助</div><div class="msg-bubble">${reply}</div></div>`);
    body.scrollTop=body.scrollHeight;
  },450);
  body.scrollTop=body.scrollHeight;
}
function sendDebate(){
  const inp=$('#debateInput');const q=inp.value.trim();if(!q)return;
  const body=$('#debateBody');
  body.insertAdjacentHTML('beforeend',`<div class="msg user"><div class="m-av">李</div><div class="msg-bubble">${q}</div></div>`);
  inp.value='';
  const replies=[
    `你提到了一个关键点。不过请注意，"做大蛋糕"与"分好蛋糕"并非先后关系，而是要在发展中同步推进。如果只看效率而忽视分配，可能出现"有增长无发展"的问题。你怎么看"在高质量发展中促进共同富裕"这一提法？<span class="src">${ico('book')}引自：习近平总书记重要论述索引库</span>`,
    `很好，你的观点开始兼顾两方面了。请你再进一步思考：强调"共同"是否意味着"同步"？我国地域发展差异较大，如何在实践中把握"尽力而为、量力而行"的尺度？<span class="src">${ico('book')}引自：第四章 坚持以人民为中心</span>`,
    `你的论证越来越完整了。注意到你已经能从理论依据出发回应问题。作为本轮小结：你的立场从"效率优先"逐步调整为"效率与公平兼顾并重的动态平衡"，这是一个可喜的思考深化。继续下一个辩题？`
  ];
  const badge=$('#debateBody').closest('.panel').querySelector('.tag.gold');
  const roundMatch=badge?badge.textContent.match(/\d+/):null;
  const round=roundMatch?parseInt(roundMatch[0]):2;
  if(badge)badge.textContent=`第 ${Math.min(round+1,5)} / 5 轮`;
  setTimeout(()=>{
    body.insertAdjacentHTML('beforeend',`<div class="msg"><div class="m-av">思</div><div class="msg-bubble">${replies[Math.min(round-2,replies.length-1)]}</div></div>`);
    body.scrollTop=body.scrollHeight;
  },500);
  body.scrollTop=body.scrollHeight;
}

/* ================= 初始化 ================= */
function initFromUrl(){
  const p=new URLSearchParams(location.search);
  const role=p.get('role');const page=p.get('page');
  if(role==='student'||role==='teacher'){
    state.auth=true;state.role=role;
    state.page=(page&&NAV[role].some(x=>x.id===page))?page:(role==='teacher'?'t-home':'s-home');
  }
}
window.addEventListener('DOMContentLoaded',()=>{
  initFromUrl();render();
  $('#userChip').onclick=e=>{e.stopPropagation();$('#userMenu').classList.toggle('show');};
  document.addEventListener('click',e=>{
    const menu=$('#userMenu');
    if(menu&&!menu.contains(e.target)&&!e.target.closest('#userChip'))menu.classList.remove('show');
  });
});
