Add-Type -AssemblyName System.Drawing

$src = 'C:\Users\OOTD\AppData\Local\Doubao\User Data\ClipboardTemp\6c4a9aaf-a7c5-4585-a0c0-cddfb8669985.png'
$resRoot = 'C:\Users\OOTD\airp-desktop\src-tauri\gen\android\app\src\main\res'
$img = New-Object System.Drawing.Bitmap $src
$w = $img.Width; $h = $img.Height

# 1) 主体包围盒（alpha 扫描）
$rect = New-Object System.Drawing.Rectangle 0, 0, $w, $h
$data = $img.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$buf = New-Object byte[] ($data.Stride * $h)
[System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $buf, 0, $buf.Length)
$img.UnlockBits($data)

$minX = $w; $minY = $h; $maxX = 0; $maxY = 0
for ($y = 0; $y -lt $h; $y++) {
  $row = $y * $data.Stride
  for ($x = 0; $x -lt $w; $x++) {
    $a = $buf[$row + $x * 4 + 3]
    if ($a -gt 12) {
      if ($x -lt $minX) { $minX = $x }
      if ($x -gt $maxX) { $maxX = $x }
      if ($y -lt $minY) { $minY = $y }
      if ($y -gt $maxY) { $maxY = $y }
    }
  }
}
$bw = $maxX - $minX + 1; $bh = $maxY - $minY + 1
"bbox: x=$minX y=$minY w=$bw h=$bh"

# 2) 生成工具函数
function New-IconPng {
  param([int]$size, [double]$ratio, [string]$out)
  $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $d = [int][math]::Round($size * $ratio)
  $ox = [int][math]::Round(($size - $d) / 2)
  $srcRect = New-Object System.Drawing.Rectangle $minX, $minY, $bw, $bh
  $dstRect = New-Object System.Drawing.Rectangle $ox, $ox, $d, $d
  $g.DrawImage($img, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

# 3) adaptive 前景（108dp 画布，内容 66% 居中）+ legacy 图标
$dens = @{ 'mdpi' = 1; 'hdpi' = 1.5; 'xhdpi' = 2; 'xxhdpi' = 3; 'xxxhdpi' = 4 }
foreach ($k in $dens.Keys) {
  $s = $dens[$k]
  $dir = Join-Path $resRoot ("mipmap-" + $k)
  New-IconPng -size ([int](108 * $s)) -ratio 0.66 -out (Join-Path $dir 'ic_launcher_foreground.png')
  New-IconPng -size ([int](48 * $s)) -ratio 0.96 -out (Join-Path $dir 'ic_launcher.png')
  New-IconPng -size ([int](48 * $s)) -ratio 0.96 -out (Join-Path $dir 'ic_launcher_round.png')
}

# 4) 背景色
$bg = '#567E76'
$bgXml = Join-Path $resRoot 'values\ic_launcher_background.xml'
@"
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">$bg</color>
</resources>
"@ | Set-Content -Path $bgXml -Encoding UTF8

$img.Dispose()
"done"
