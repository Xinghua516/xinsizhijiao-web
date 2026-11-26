param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Install', 'Remove', 'RunNow')]
  [string]$Action
)
$ErrorActionPreference = 'Stop'
$taskName = '新思智教-每日时政采集'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$scriptPath = Join-Path $projectRoot 'scripts\news\fetch.mjs'

switch ($Action) {
  'Install' {
    if ([TimeZoneInfo]::Local.Id -ne 'China Standard Time') {
      throw "当前系统时区是 $([TimeZoneInfo]::Local.Id)，计划任务按系统本地时间执行。请先设置为中国标准时间（UTC+08:00）。"
    }
    $nodePath = (Get-Command node -ErrorAction Stop).Source
    $arguments = '"' + $scriptPath + '"'
    $actionTask = New-ScheduledTaskAction -Execute $nodePath -Argument $arguments -WorkingDirectory $projectRoot
    $triggers = @(
      (New-ScheduledTaskTrigger -Daily -At '7:00AM'),
      (New-ScheduledTaskTrigger -Daily -At '12:00PM')
    )
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $taskName -Action $actionTask -Trigger $triggers -Settings $settings -Principal $principal -Description '每天北京时间 07:00 和 12:00 自动采集权威来源的时政、青年学习与大学生活要闻' -Force | Out-Null
    Write-Output "已安装计划任务：$taskName（每天北京时间 07:00 和 12:00；需要此 Windows 用户已登录，电脑关机时会在下次开机后补跑）"
  }
  'Remove' {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Output "已移除计划任务：$taskName（若任务不存在则不做处理）"
  }
  'RunNow' {
    Start-ScheduledTask -TaskName $taskName
    Write-Output "已触发计划任务：$taskName"
  }
}