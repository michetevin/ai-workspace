$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (!$IsWindows -or [System.Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture -ne 'X64') {
  throw 'Build the Windows x64 companion runtimes in x64 PowerShell on Windows.'
}
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$runtimeRoot = Join-Path $repo 'runtimes'
$manifestPath = Join-Path $runtimeRoot 'windows-x64.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$manifestHash = (Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash
$cache = Join-Path $runtimeRoot 'cache'
$ready = Join-Path $runtimeRoot 'ready'
$buildRoot = Join-Path $runtimeRoot ('stage-' + [guid]::NewGuid().ToString('N'))

$marker = Join-Path $ready 'manifest.sha256'
if ((Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker) -eq $manifestHash)) {
  Copy-Item -LiteralPath (Join-Path $repo 'python/images.py') -Destination (Join-Path $ready 'workers/images.py') -Force
  return
}
New-Item -ItemType Directory -Force -Path $cache, $buildRoot | Out-Null

function Get-VerifiedRuntime($pin) {
  $target = Join-Path $cache $pin.file
  if ((Test-Path -LiteralPath $target) -and ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq $pin.sha256)) { return $target }
  $temporary = Join-Path $buildRoot $pin.file
  curl.exe --fail --location --silent --show-error --retry 3 --max-time 900 --proto '=https' --proto-redir '=https' $pin.url --output $temporary
  if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash -ne $pin.sha256) {
    throw "Runtime download verification failed for $($pin.file)."
  }
  Move-Item -LiteralPath $temporary -Destination $target -Force
  return $target
}

$pythonZip = Get-VerifiedRuntime $manifest.python
$pillowZip = Get-VerifiedRuntime $manifest.pillow
$ffmpegZip = Get-VerifiedRuntime $manifest.ffmpeg
$officeMsi = Get-VerifiedRuntime $manifest.libreoffice
$stage = Join-Path $buildRoot 'ready'
$python = Join-Path $stage 'python'
Expand-Archive -LiteralPath $pythonZip -DestinationPath $python
Expand-Archive -LiteralPath $pillowZip -DestinationPath (Join-Path $python 'Lib/site-packages')
Set-Content -LiteralPath (Join-Path $python 'python313._pth') -Value @('python313.zip', '.', 'Lib/site-packages') -Encoding ascii

$ffmpeg = Join-Path $buildRoot 'ffmpeg'
Expand-Archive -LiteralPath $ffmpegZip -DestinationPath $ffmpeg
$ffRoot = Get-ChildItem -LiteralPath $ffmpeg -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'bin/ffmpeg.exe') }
if (@($ffRoot).Count -ne 1) { throw 'Unexpected FFmpeg build layout.' }
Move-Item -LiteralPath $ffRoot.FullName -Destination (Join-Path $stage 'ffmpeg')

$office = Join-Path $buildRoot 'office-admin'
New-Item -ItemType Directory -Path $office | Out-Null
$msiLog = Join-Path $buildRoot 'libreoffice-msi.log'
$result = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32/msiexec.exe') -ArgumentList (
  "/a `"$officeMsi`" TARGETDIR=`"$office`" /qn /norestart /l*v `"$msiLog`""
) -Wait -PassThru -WindowStyle Hidden
if ($result.ExitCode -notin 0, 3010) { throw "LibreOffice administrative extraction failed with exit code $($result.ExitCode). See $msiLog." }
$soffice = Get-ChildItem -LiteralPath $office -Recurse -Filter 'soffice.exe' -File
if (@($soffice).Count -ne 1) { throw 'Unexpected LibreOffice administrative image layout.' }
Move-Item -LiteralPath $soffice.Directory.Parent.FullName -Destination (Join-Path $stage 'libreoffice')

$workers = Join-Path $stage 'workers'
New-Item -ItemType Directory -Path $workers | Out-Null
Copy-Item -LiteralPath (Join-Path $repo 'python/images.py') -Destination $workers
Copy-Item -LiteralPath $manifestPath -Destination $stage
Set-Content -LiteralPath (Join-Path $stage 'manifest.sha256') -Value $manifestHash -Encoding ascii
if (Test-Path -LiteralPath $ready) {
  $resolved = (Resolve-Path -LiteralPath $ready).Path
  if ($resolved -ne $ready) { throw 'Unexpected runtime destination.' }
  Move-Item -LiteralPath $resolved -Destination (Join-Path $buildRoot 'previous')
}
Move-Item -LiteralPath $stage -Destination $ready
Write-Host "Windows runtime bundle prepared at $ready"
