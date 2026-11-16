param([Parameter(Mandatory)][string]$Installer)

$ErrorActionPreference = 'Stop'
$Installer = (Resolve-Path -LiteralPath $Installer).Path
$sandbox = Join-Path $env:RUNNER_TEMP ('ai-workspace-install-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $sandbox | Out-Null
$target = Join-Path $sandbox 'program'
$install = Start-Process -FilePath $Installer -ArgumentList "/S /D=$target" -Wait -PassThru -WindowStyle Hidden
if ($install.ExitCode -ne 0) { throw "Installer exit code $($install.ExitCode)." }
if (!(Test-Path -LiteralPath (Join-Path $target 'AI Workspace.exe'))) { throw 'Application executable missing after installation.' }
$runtimes = Join-Path $target 'resources/runtimes'
$python = Join-Path $runtimes 'python/python.exe'
$ffmpeg = Join-Path $runtimes 'ffmpeg/bin/ffmpeg.exe'
$office = Join-Path $runtimes 'libreoffice/program/soffice.com'
$photo = Join-Path $runtimes 'workers/images.py'
$artifacts = Join-Path $sandbox 'test files'
New-Item -ItemType Directory -Path $artifacts | Out-Null

& $python -I -B -c "import sys; from PIL import Image; Image.new('RGB',(20,10),'red').save(sys.argv[1])" (Join-Path $artifacts 'sample.png')
if ($LASTEXITCODE) { throw 'Bundled Python or Pillow failed.' }
$job = @{
  files = @((Join-Path $artifacts 'sample.png')); output = $artifacts
  options = @{ format='webp'; width=10; height=10; fit='crop'; quality=85; contrast=1.1; sharpness=1 }
}
$jobPath = Join-Path $artifacts 'job.json'
$resultPath = Join-Path $artifacts 'results.json'
$job | ConvertTo-Json -Depth 5 -Compress | Set-Content -LiteralPath $jobPath -Encoding UTF8
& $python -I -B $photo $jobPath $resultPath
if ($LASTEXITCODE -or !(Test-Path -LiteralPath (Join-Path $artifacts '001-sample.webp'))) { throw 'Bundled photo processor failed.' }
& $python -I -B -c "import sys; from PIL import Image; im=Image.open(sys.argv[1]); assert im.size==(10,10) and im.format=='WEBP'" (Join-Path $artifacts '001-sample.webp')
if ($LASTEXITCODE) { throw 'Unexpected image processing result.' }

& $ffmpeg -v error -nostdin -f lavfi -i sine=frequency=440:duration=0.1 -c:a pcm_s16le (Join-Path $artifacts 'verification.wav')
if ($LASTEXITCODE -or !(Test-Path -LiteralPath (Join-Path $artifacts 'verification.wav'))) { throw 'Bundled FFmpeg failed.' }

$document = Join-Path $artifacts 'Workspace check.txt'
Set-Content -LiteralPath $document -Value 'AI Workspace bundled office verification.'
$profileDir = Join-Path $sandbox 'office-profile'
$profileUrl = ([uri]$profileDir).AbsoluteUri
& $office "-env:UserInstallation=$profileUrl" --headless --norestore --convert-to pdf --outdir $artifacts $document
$pdf = Join-Path $artifacts 'Workspace check.pdf'
if ($LASTEXITCODE -or !(Test-Path -LiteralPath $pdf)) { throw 'Bundled LibreOffice PDF export failed.' }
$header = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($pdf), 0, 5)
if ($header -ne '%PDF-') { throw 'Unexpected LibreOffice output.' }
Write-Host 'Clean install and bundled photo, media, and LibreOffice verification passed.'
