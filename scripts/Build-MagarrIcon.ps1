param(
    [string]$SourcePng
)
$ErrorActionPreference = 'Stop'
if (!$SourcePng) {
    # The website keeps the full-size artwork. The web client ships a small copy, which is all a source package has.
    $SourcePng = Join-Path $PSScriptRoot '..\site\img\magarr-icon.png'
    if (!(Test-Path -LiteralPath $SourcePng)) { $SourcePng = Join-Path $PSScriptRoot '..\web\magarr-icon.png' }
}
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

function Get-BmpIconBytes([System.Drawing.Image]$Source, [int]$Size) {
    $bitmap = New-Object System.Drawing.Bitmap $Size, $Size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
        $graphics.Clear([System.Drawing.Color]::Transparent)
        $graphics.DrawImage($Source, 0, 0, $Size, $Size)
        $graphics.Dispose()
        $rect = New-Object System.Drawing.Rectangle 0, 0, $Size, $Size
        $data = $bitmap.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        try {
            $stride = $data.Stride
            $raw = New-Object byte[] ($stride * $Size)
            [Runtime.InteropServices.Marshal]::Copy($data.Scan0, $raw, 0, $raw.Length)
        }
        finally { $bitmap.UnlockBits($data) }
        $xor = New-Object byte[] ($Size * $Size * 4)
        for ($y = 0; $y -lt $Size; $y++) {
            [Array]::Copy($raw, ($Size - 1 - $y) * $stride, $xor, $y * $Size * 4, $Size * 4)
        }
        $maskStride = [int]([Math]::Ceiling($Size / 32.0) * 4)
        $mask = New-Object byte[] ($maskStride * $Size)
        for ($y = 0; $y -lt $Size; $y++) {
            for ($x = 0; $x -lt $Size; $x++) {
                $alpha = $xor[($y * $Size + $x) * 4 + 3]
                if ($alpha -lt 16) {
                    $mask[$y * $maskStride + [Math]::Floor($x / 8)] = $mask[$y * $maskStride + [Math]::Floor($x / 8)] -bor (1 -shl (7 - ($x % 8)))
                }
            }
        }
        $header = New-Object byte[] 40
        Set-U32 $header 0 40
        Set-U32 $header 4 ([uint32]$Size)
        Set-U32 $header 8 ([uint32]($Size * 2))
        Set-U16 $header 12 1
        Set-U16 $header 14 32
        Set-U32 $header 20 ([uint32]($xor.Length + $mask.Length))
        $image = New-Object byte[] ($header.Length + $xor.Length + $mask.Length)
        [Array]::Copy($header, 0, $image, 0, $header.Length)
        [Array]::Copy($xor, 0, $image, $header.Length, $xor.Length)
        [Array]::Copy($mask, 0, $image, $header.Length + $xor.Length, $mask.Length)
        return $image
    }
    finally { $bitmap.Dispose() }
}

$root = Split-Path $PSScriptRoot -Parent
$outputs = @(
    (Join-Path $root 'distribution\magarr.ico'),
    (Join-Path $root 'web\magarr.ico'),
    (Join-Path $root 'site\img\magarr.ico')
)
$master = [System.Drawing.Bitmap]::FromFile((Resolve-Path -LiteralPath $SourcePng).Path)
try {
    $sizes = @(16, 32, 48, 256)
    $images = @()
    foreach ($size in $sizes) { $images += , (Get-BmpIconBytes $master $size) }
    $count = $images.Count
    $headerSize = 6 + (16 * $count)
    $total = $headerSize
    foreach ($image in $images) { $total += $image.Length }
    $bytes = New-Object byte[] $total
    $bytes[2] = 1
    Set-U16 $bytes 4 ([uint16]$count)
    $offset = [uint32]$headerSize
    for ($i = 0; $i -lt $count; $i++) {
        $entry = 6 + ($i * 16)
        $size = $sizes[$i]
        $width = if ($size -ge 256) { 0 } else { $size }
        $bytes[$entry] = [byte]$width
        $bytes[$entry + 1] = [byte]$width
        Set-U16 $bytes ($entry + 4) 1
        Set-U16 $bytes ($entry + 6) 32
        Set-U32 $bytes ($entry + 8) ([uint32]$images[$i].Length)
        Set-U32 $bytes ($entry + 12) $offset
        [Array]::Copy($images[$i], 0, $bytes, $offset, $images[$i].Length)
        $offset += [uint32]$images[$i].Length
    }
    foreach ($output in $outputs) {
        $directory = [IO.Path]::GetDirectoryName($output)
        if ($directory -and !(Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
        [IO.File]::WriteAllBytes($output, $bytes)
    }
    $icon = New-Object System.Drawing.Icon (Resolve-Path -LiteralPath $outputs[0]).Path, 32, 32
    try {
        $preview = $icon.ToBitmap()
        try {
            $pixel = $preview.GetPixel(16, 8)
            if ($pixel.A -lt 200 -or $pixel.R -lt 80 -or $pixel.B -lt 80) { throw 'Icon preview lost the app icon color.' }
        }
        finally { $preview.Dispose() }
    }
    finally { $icon.Dispose() }
    Write-Output ([ordered]@{ outputs = $outputs; sizes = $sizes; bytes = $bytes.Length })
}
finally { $master.Dispose() }
