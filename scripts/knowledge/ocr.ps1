param(
  [Parameter(Mandatory = $true)][string]$ImagePath,
  [string]$Language = 'zh-Hans-CN'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 } |
  Select-Object -First 1

function Await-Task($Operation, [Type]$ResultType) {
  $Task = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
  $Task.Wait()
  return $Task.Result
}

$Engine = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]::TryCreateFromUserProfileLanguages()
if ($null -eq $Engine) { throw "OCR language not available for user profile: $Language" }

$File = Await-Task ([Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]::GetFileFromPathAsync($ImagePath)) ([Windows.Storage.StorageFile])
$Stream = Await-Task ($File.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$Decoder = Await-Task ([Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]::CreateAsync($Stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$Bitmap = Await-Task ($Decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$Result = Await-Task ($Engine.RecognizeAsync($Bitmap)) ([Windows.Media.Ocr.OcrResult])

[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::WriteLine($Result.Text)
$Bitmap.Dispose()
$Stream.Dispose()
