<#
  One shot of the live-check Wren's main window (scripts/live-check.ps1, ticket 15), and its numbers as JSON.
    -Width/-Height  first resize so the page (client area) is that many pixels
    -Out            PrintWindow of the visible frame, title bar included, saved as PNG
  JSON: frame and client size, DPI, the caption pixel (middle of the native title bar), the page pixel 8 px
  under the title bar, DWM's caption colour attribute, the window title. Sends no keys or clicks.
#>
param([string]$Ctl = '', [int]$Width = 0, [int]$Height = 0, [string]$Out = '')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'live-win.ps1')
if (-not $Ctl) { $Ctl = Join-Path $PSScriptRoot '..\..\.live-test\ctl' }
$h = Get-LiveMain $Ctl 30
if ($Width -gt 0) { [LiveWin]::SetClientSize($h, $Width, $Height); Start-Sleep -Milliseconds 700 }
$r = [ordered]@{ client = [LiveWin]::Client($h); dpi = [LiveWin]::GetDpiForWindow($h); title = [LiveWin]::Title($h); captionAttr = [LiveWin]::CaptionAttr($h) }
if ($Out) {
    $r.frame = [LiveWin]::Save($h, $Out)
    $f = [LiveWin]::Frame($h)
    $w = $f.R - $f.L
    $wr = New-Object LiveWin+RECT; [void][LiveWin]::GetWindowRect($h, [ref]$wr)
    $c = New-Object LiveWin+RECT; [void][LiveWin]::GetClientRect($h, [ref]$c)
    # Title bar height: frame height minus the client height minus the bottom border.
    $fh = $f.B - $f.T
    $ch = $c.B - $c.T
    $bar = $fh - $ch - 1
    $r.titleBarPx = $bar
    $r.caption = [LiveWin]::Hex($Out, [int]($w * 0.55), [int]($bar / 2))
    $r.page = [LiveWin]::Hex($Out, [int]($w * 0.55), $bar + 8)
    $r.out = $Out
}
$r | ConvertTo-Json -Compress
