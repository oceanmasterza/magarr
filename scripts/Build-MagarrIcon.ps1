param(
    [string]$SourcePng = (Join-Path $PSScriptRoot '..\site\img\magarr-icon.png'),
    [string]$OutputIco = (Join-Path $PSScriptRoot '..\distribution\magarr.ico')
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function Set-U16([byte[]]$Buffer, [int]$Index, [uint16]$Value) {
    $Buffer[$Index] = [byte]($Value -band 0xFF)
    $Buffer[$Index + 1] = [byte](($Value -shr 8) -band 0xFF)
}

function Set-U32([byte[]]$Buffer, [int]$Index, [uint32]$Value) {
    $Buffer[$Index] = [byte]($Value -band 0xFF)
    $Buffer[$Index + 1] = [byte](($Value -shr 8) -band 0xFF)
    $Buffer[$Index + 2] = [byte](($Value -shr 16) -band 0xFF)
    $Buffer[$Index + 3] = [byte](($Value -shr 24) -band 0xFF)
}

function Get-PngBytes([System.Drawing.Image]$Source, [int]$Size) {
    $bitmap = New-Object System.Drawing.Bitmap $Size, $Size
    try {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
        $graphics.Clear([System.Drawing.Color]::Transparent)
        $graphics.DrawImage($Source, 0, 0, $Size, $Size)
        $graphics.Dispose()
        $stream = New-Object System.IO.MemoryStream
        $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
        return $stream.ToArray()
    }
    finally {
        $bitmap.Dispose()
    }
}

$master = [System.Drawing.Bitmap]::FromFile((Resolve-Path -LiteralPath $SourcePng).Path)
try {
    $sizes = @(16, 32, 48, 256)
    $pngPayloads = @()
    foreach ($size in $sizes) {
        $pngPayloads += , (Get-PngBytes $master $size)
    }
    $count = $pngPayloads.Count
    $headerSize = 6 + (16 * $count)
    $totalSize = $headerSize
    foreach ($payload in $pngPayloads) {
        $totalSize += $payload.Length
    }
    $bytes = New-Object byte[] $totalSize
  # ICONDIR
    $bytes[2] = 1
    $bytes[4] = [byte]$count
    $offset = [uint32]$headerSize
    for ($i = 0; $i -lt $count; $i++) {
        $entry = 6 + ($i * 16)
        $size = $sizes[$i]
        $width = if ($size -ge 256) { 0 } else { $size }
        $bytes[$entry] = [byte]$width
        $bytes[$entry + 1] = [byte]$width
        Set-U16 $bytes ($entry + 4) 1
        Set-U16 $bytes ($entry + 6) 32
        $payload = $pngPayloads[$i]
        $payloadLength = [uint32]$payload.Length
        Set-U32 $bytes ($entry + 8) $payloadLength
        Set-U32 $bytes ($entry + 12) $offset
        [Array]::Copy($payload, 0, $bytes, $offset, $payload.Length)
        $offset += $payloadLength
    }
    $outputDir = [IO.Path]::GetDirectoryName($OutputIco)
    if ($outputDir -and !(Test-Path -LiteralPath $outputDir)) {
        New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
    }
    [IO.File]::WriteAllBytes($OutputIco, $bytes)
    Write-Output ([ordered]@{ output = (Resolve-Path -LiteralPath $OutputIco).Path; sizes = $sizes; bytes = $bytes.Length })
}
finally {
    $master.Dispose()
}