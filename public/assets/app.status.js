/* Shared user-facing labels for persisted status codes and roles. */
const STATUS_LABELS = Object.freeze({
  active: '启用',
  inactive: '停用',
  disabled: '停用',
  draft: '草稿',
  published: '已发布',
  withdrawn: '已撤回',
  archived: '已归档',
  answered: '已回答',
  pending: '待处理',
  in_progress: '进行中',
  submitted: '已提交',
  reviewed: '已复核',
  needs_revision: '待补充',
  not_submitted: '未提交',
  completed: '已完成',
  cancelled: '已取消',
  overdue: '已逾期',
  open: '开放中',
  closed: '已关闭',
  expired: '已过期',
  present: '出勤',
  late: '迟到',
  leave: '请假',
  absent: '缺席',
  unknown: '未确认',
  exempt: '免考',
  not_entered: '未录入',
  scored: '已评分',
  ready: '可用',
  processing: '处理中',
  uploading: '上传中',
  uploaded: '已上传',
  quarantined: '已隔离',
  success: '成功',
  error: '失败',
  ok: '正常',
  failed: '失败',
  not_started: '未开始',
  validated: '待确认',
  confirmed: '已确认',
  superseded: '已被替代',
  approved: '已通过',
  rejected: '已拒绝',
  not_configured: '未配置',
  not_assigned: '未安排',
  none: '无',
  delivered: '已送达',
  sent: '已发送',
  scheduled: '待执行',
});
const USER_ROLE_LABELS = Object.freeze({
  teacher: '教师',
  ta: '助教',
  student: '学生',
  admin: '管理员',
});
function statusLabel(value, { fallback = '状态待确认' } = {}) {
  const key = String(value ?? '').trim();
  if (!key) return fallback;
  if (STATUS_LABELS[key]) return STATUS_LABELS[key];
  return /[\u4e00-\u9fff]/.test(key) ? key : fallback;
}
function statusTone(value) {
  const key = String(value ?? '').trim();
  if (['active', 'completed', 'reviewed', 'approved', 'confirmed', 'present', 'scored', 'ready', 'published'].includes(key)
    || ['已完成', '已回答', '已通过', '已确认', '已复核', '已送达', '正常', '出勤', '已评分', '已开启'].includes(key)) return 'green';
  if (['disabled', 'inactive', 'needs_revision', 'absent', 'overdue', 'rejected', 'failed', 'cancelled'].includes(key)
    || ['待回答', '待补充', '缺席', '已逾期'].includes(key)) return 'red';
  if (['pending', 'submitted', 'in_progress', 'open', 'processing', 'uploading', 'late', 'leave', 'validated'].includes(key)
    || ['待处理', '待完成', '待补齐', '下次课'].includes(key)) return 'gold';
  return 'gray';
}
function statusBadge(value, { fallback = '状态待确认', tone = '' } = {}) {
  return `<span class="tag ${tone || statusTone(value)}">${esc(statusLabel(value, { fallback }))}</span>`;
}
function userRoleLabel(value) {
  return USER_ROLE_LABELS[value] || '成员';
}
