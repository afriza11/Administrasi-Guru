param(
  [Parameter(Mandatory=$true)][string]$In,
  [Parameter(Mandatory=$true)][string]$Out,
  [int]$MaxWidth = 0
)

Add-Type -AssemblyName System.Drawing

$src = [System.Drawing.Bitmap]::FromFile($In)
$bmp = New-Object System.Drawing.Bitmap $src.Width, $src.Height, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)

# Buat latar transparan: alpha berdasarkan "keputihan" tiap piksel.
# Semakin putih -> alpha 0; semakin berwarna -> alpha 255.
for ($y = 0; $y -lt $src.Height; $y++) {
  for ($x = 0; $x -lt $src.Width; $x++) {
    $c = $src.GetPixel($x, $y)
    $whiteness = [Math]::Min($c.R, [Math]::Min($c.G, $c.B))
    $alpha = 255 - $whiteness
    if ($alpha -lt 0) { $alpha = 0 }
    if ($alpha -gt 255) { $alpha = 255 }
    $bmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb($alpha, $c.R, $c.G, $c.B))
  }
}
$src.Dispose()

# Potong area transparan di tepi (auto-crop)
$bounds = New-Object System.Drawing.Rectangle 0, 0, $bmp.Width, $bmp.Height
foreach ($r in @(0, 1, 2, 3)) {
  try {
    $tmp = $bmp.Clone($bounds, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $bounds = $tmp.GetBounds([System.Drawing.GraphicsUnit]::Pixel)
    $tmp.Dispose()
    break
  } catch { }
}

$cropped = $bmp.Clone($bounds, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$bmp.Dispose()

# Opsional: ubah ukuran
$save = $cropped
if ($MaxWidth -gt 0 -and $cropped.Width -gt $MaxWidth) {
  $h = [int][Math]::Round($cropped.Height * ($MaxWidth / [double]$cropped.Width))
  $save = New-Object System.Drawing.Bitmap $cropped, $MaxWidth, $h
  $cropped.Dispose()
}

$save.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
"saved: $Out ($($save.Width)x$($save.Height))"
$save.Dispose()
