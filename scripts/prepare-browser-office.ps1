param([string]$Destination = (Join-Path $PSScriptRoot '../runtimes/browser-office'))

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$output = (New-Item -ItemType Directory -Path $Destination -Force).FullName

function Get-VerifiedFile($Uri, $Path, $Hash) {
  if ((Test-Path -LiteralPath $Path -PathType Leaf) -and (Get-FileHash -LiteralPath $Path).Hash -eq $Hash) { return }
  $download = $Path + '.download-' + [guid]::NewGuid().ToString('N')
  try {
    Invoke-WebRequest -Uri $Uri -OutFile $download
    if ((Get-FileHash -LiteralPath $download).Hash -ne $Hash) {
      throw "The pinned browser-office checksum did not match for $(Split-Path -Leaf $Path)."
    }
    Move-Item -LiteralPath $download -Destination $Path -Force
  } finally {
    if (Test-Path -LiteralPath $download -PathType Leaf) { Remove-Item -LiteralPath $download }
  }
}

# ZetaOffice 24.2, LibreOffice core build efaf0670b4d055f838a2849becb10f08aa06a257.
$runtime = [ordered]@{
  'soffice.js' = '5143E5354F470B87F86BA272BCFEF857BD13E6F07B59666E48A7CCB89643CD77'
  'soffice.wasm' = '9EBD9A487E849A24B9C69F843EBDB451709C27B7722C010E36846433474A5BD4'
  'soffice.data' = '3DAB0A5448E599DCCC1B1E69F4F86EA9EB30777C3F1ED7B9C386A5F4163E361C'
  'soffice.data.js.metadata' = '5D9D909D0B9B38443C0F19704032D0FC12D654F6C9C24C2C3B237739C4848AE3'
}
foreach ($file in $runtime.Keys) {
  Get-VerifiedFile "https://cdn.zetaoffice.net/zetaoffice_latest/$file" (Join-Path $output $file) $runtime[$file]
}
$zeta = Join-Path $output 'zeta.js'
$zetaLicense = Join-Path $output 'LICENSE.zetajs.txt'
if (!(Test-Path -LiteralPath $zeta) -or (Get-FileHash -LiteralPath $zeta).Hash -ne 'B70EE7022908822C512535BBF43C4E44C297ACC364E7542ABBA0D3071F5F9BFD' -or
    !(Test-Path -LiteralPath $zetaLicense)) {
  $archive = Join-Path $output 'zetajs-1.2.0.tgz'
  Get-VerifiedFile 'https://registry.npmjs.org/zetajs/-/zetajs-1.2.0.tgz' $archive '0CAEB32DCD11DDAC8D69CD178D7DC297B0220967BEAFE183942859F24A0D1E4E'
  & tar.exe -xf $archive -C $output package/source/zeta.js package/LICENSE
  if ($LASTEXITCODE) { throw 'Could not extract the ZetaJS bridge.' }
  Copy-Item -LiteralPath (Join-Path $output 'package/source/zeta.js') -Destination $zeta -Force
  Copy-Item -LiteralPath (Join-Path $output 'package/LICENSE') -Destination $zetaLicense -Force
}
$source = 'https://raw.githubusercontent.com/LibreOffice/core/efaf0670b4d055f838a2849becb10f08aa06a257'
foreach ($file in 'COPYING.MPL', 'COPYING.LGPL') {
  $path = Join-Path $output $file
  if (!(Test-Path -LiteralPath $path -PathType Leaf)) { Invoke-WebRequest -Uri "$source/$file" -OutFile $path }
}
Write-Output $output
