import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const schedule = readFileSync(new URL('../scripts/news/schedule.ps1', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('每日要闻计划任务每天北京时间 07:00 和 12:00 自动执行', () => {
  assert.match(schedule, /New-ScheduledTaskTrigger -Daily -At '7:00AM'/);
  assert.match(schedule, /New-ScheduledTaskTrigger -Daily -At '12:00PM'/);
  assert.match(schedule, /-Trigger \$triggers/);
  assert.doesNotMatch(schedule, /-At '8:00AM'/);
  assert.match(schedule, /StartWhenAvailable/);
  assert.match(schedule, /MultipleInstances IgnoreNew/);
});

test('新闻采集提供计划任务安装、移除和诊断入口', () => {
  assert.match(pkg.scripts['news:schedule:install'], /schedule\.ps1 -Action Install/);
  assert.match(pkg.scripts['news:schedule:remove'], /schedule\.ps1 -Action Remove/);
  assert.match(pkg.scripts['news:fetch'], /scripts\/news\/fetch\.mjs/);
});
