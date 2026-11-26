param(
  [Parameter(Mandatory = $true)][string]$Path
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$Methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$AsTaskGeneric = $Methods | Where-Object { $_.IsGenericMethod } | Select-Object -First 1
$AsTaskAction = $Methods | Where-Object { -not $_.IsGenericMethod } | Select-Object -First 1

function Await-Task($Operation, [Type]$ResultType) {
  $Task = $AsTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
  $Task.Wait()
  return $Task.Result
}

function Await-Action($Operation) {
  $Task = $AsTaskAction.Invoke($null, @($Operation))
  $Task.Wait()
}

[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$Engine = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]::TryCreateFromUserProfileLanguages()
if ($null -eq $Engine) { throw 'OCR language not available for user profile' }
$File = Await-Task ([Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]::GetFileFromPathAsync([System.IO.Path]::GetFullPath($Path))) ([Windows.Storage.StorageFile])
$Document = Await-Task ([Windows.Data.Pdf.PdfDocument, Windows.Foundation, ContentType = WindowsRuntime]::LoadFromFileAsync($File)) ([Windows.Data.Pdf.PdfDocument])
for ($Index = 0; $Index -lt $Document.PageCount; $Index += 1) {
  $Page = $Document.GetPage($Index)
  $Stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  try {
    $RenderOptions = New-Object Windows.Data.Pdf.PdfPageRenderOptions
    $RenderOptions.DestinationWidth = [uint32]($Page.Size.Width * 2)
    $RenderOptions.DestinationHeight = [uint32]($Page.Size.Height * 2)
    Await-Action ($Page.RenderToStreamAsync($Stream, $RenderOptions))
    $Stream.Seek(0)
    $Decoder = Await-Task ([Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]::CreateAsync($Stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $Bitmap = Await-Task ($Decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $Result = Await-Task ($Engine.RecognizeAsync($Bitmap)) ([Windows.Media.Ocr.OcrResult])
    [Console]::WriteLine("[PAGE]" + ($Index + 1))
    [Console]::WriteLine($Result.Text)
    $Bitmap.Dispose()
  } finally {
    $Stream.Dispose()
    $Page.Dispose()
  }
}
