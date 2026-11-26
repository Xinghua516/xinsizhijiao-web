param(
  [Parameter(Mandatory = $true)][string]$Path
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$Word = New-Object -ComObject Word.Application
$Word.Visible = $false
$Word.DisplayAlerts = 0
$Word.AutomationSecurity = 3
$Document = $null
try {
  $FullPath = [System.IO.Path]::GetFullPath($Path)
  $Document = $Word.Documents.Open($FullPath, $false, $true, $false)
  foreach ($Paragraph in $Document.Paragraphs) {
    $Text = $Paragraph.Range.Text.Trim()
    if ($Text) { [Console]::WriteLine("[P]" + $Text) }
  }
  foreach ($Table in $Document.Tables) {
    foreach ($Row in $Table.Rows) {
      $Cells = @()
      foreach ($Cell in $Row.Cells) {
        $Text = $Cell.Range.Text.Trim()
        if ($Text) { $Cells += ($Text -replace '\s+', ' ') }
      }
      if ($Cells.Count) { [Console]::WriteLine("[T]" + ($Cells -join ' | ')) }
    }
  }
  [Console]::WriteLine('[END]')
} finally {
  if ($null -ne $Document) { $Document.Close(0) }
  $Word.Quit()
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($Word) | Out-Null
}
