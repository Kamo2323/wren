<#
.SYNOPSIS
  Live check of the load-in (ticket 13, src/lib/loadIn.ts) in the real Wren window on Windows.

.DESCRIPTION
  What a browser can't show: the window Rust shows and hides.
    1. A normal launch: the window shows once Home has painted and the load-in plays once, under 1 s.
    2. Close the window (it hides to the tray), then open it again (a second launch): no replay.
    3. A launch with --hidden (as at login): the page loads in the hidden window and waits; opening the
       window plays the load-in then (Rust's `main://shown`).
  The page's state is read through WebView2's DevTools port (scripts/lib/cdp-load-in.mjs); the load-in records
  each play as the performance measure "wren:load-in".

  Runs <exe> with WREN_HOME = .live-test\load-in-home (never Maximilian's data), WREN_RUNTIME_ROOT = the
  installed engine and WREN_TEST_AUDIO = the test WAV (never the microphone). Takes the live lock
  (%TEMP%\wren-live.lock), stops the installed Wren with --quit and starts it again at the end.

  The exe must carry the front end: npx tauri build --debug --no-bundle, or
  cargo build --features tauri/custom-protocol (after npm run build).

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\live-load-in.ps1 -Wren src-tauri\target\debug\wren.exe
#>
param([Parameter(Mandatory = $true)][string]$Wren, [int]$Port = 9344)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Wren = (Resolve-Path $Wren).Path
$lock = Join-Path $env:TEMP 'wren-live.lock'
$installed = Join-Path $env:LOCALAPPDATA 'Programs\Wren\wren.exe'
$testHome = Join-Path $repo '.live-test\load-in-home'
New-Item -ItemType Directory -Force $testHome | Out-Null

Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class LoadInWin {
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    delegate bool EnumProc(IntPtr h, IntPtr l);
    // The main window of `pid`, shown or hidden: titled "...Wren", without WS_EX_NOACTIVATE (that one is
    // the recording popup, which .NET's MainWindowHandle can pick instead).
    public static IntPtr MainWindow(uint pid) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h, l) => {
            uint p; GetWindowThreadProcessId(h, out p);
            if (p == pid && (GetWindowLong(h, -20) & 0x08000000) == 0) {
                var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
                if (sb.ToString().EndsWith("Wren")) { found = h; return false; }
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }
}
'@

$failed = 0
function Check([string]$name, [bool]$ok, [string]$detail) {
    if ($ok) { "PASS  $name  ($detail)" } else { "FAIL  $name  ($detail)"; $script:failed++ }
}
function Start-Wren([string[]]$WrenArgs) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo $Wren
    $psi.Arguments = ($WrenArgs -join ' ')
    $psi.UseShellExecute = $false
    $psi.EnvironmentVariables['WREN_HOME'] = $testHome
    $psi.EnvironmentVariables['WREN_RUNTIME_ROOT'] = (Join-Path $env:LOCALAPPDATA 'Wren')
    $psi.EnvironmentVariables['WREN_TEST_AUDIO'] = (Join-Path $repo 'src-tauri\tests\fixtures\weather.wav')
    $psi.EnvironmentVariables['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = "--remote-debugging-port=$Port"
    return [System.Diagnostics.Process]::Start($psi)
}
function Get-MainHwnd([System.Diagnostics.Process]$p) { return [LoadInWin]::MainWindow([uint32]$p.Id) }
function Test-MainVisible([System.Diagnostics.Process]$p) { $h = Get-MainHwnd $p; return ($h -ne [IntPtr]::Zero) -and [LoadInWin]::IsWindowVisible($h) }
function Read-State {
    $j = & node (Join-Path $repo 'scripts\lib\cdp-load-in.mjs') $Port
    if ($LASTEXITCODE -ne 0) { throw 'could not read the page' }
    return ($j | ConvertFrom-Json)
}
function Wait-Visible([System.Diagnostics.Process]$p, [int]$seconds) {
    $t0 = Get-Date
    while (-not (Test-MainVisible $p)) {
        if (((Get-Date) - $t0).TotalSeconds -gt $seconds) { return $false }
        Start-Sleep -Milliseconds 200
    }
    return $true
}
function Open-Again {
    $second = Start-Wren @() # a second launch: the running Wren shows its window
    [void]$second.WaitForExit(15000)
}

while (Test-Path $lock) { 'waiting for another builder''s live lock'; Start-Sleep -Seconds 5 }
New-Item -ItemType Directory $lock | Out-Null
$wasRunning = [bool](Get-Process -Name wren -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $installed })
$proc = $null
try {
    if (Get-Process -Name wren -ErrorAction SilentlyContinue | Where-Object { $_.Path -ne $installed }) { throw 'another (non-installed) Wren is running' }
    if ($wasRunning) {
        & $installed --quit
        $t0 = Get-Date
        while (Get-Process -Name wren -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $installed }) {
            if (((Get-Date) - $t0).TotalSeconds -gt 20) { throw 'the installed Wren did not quit' }
            Start-Sleep -Milliseconds 300
        }
        'stopped the installed Wren (--quit)'
    }

    # 1. Normal launch
    $proc = Start-Wren @()
    if (-not (Wait-Visible $proc 60)) { throw 'the window never showed' }
    Start-Sleep -Seconds 3
    $s = Read-State
    Check 'normal launch: the load-in plays once, under 1 s' (($s.measures.Count -eq 1) -and ($s.measures[0] -lt 1000) -and -not $s.preload) "measures $($s.measures -join ',') ms, preload $($s.preload)"

    # 2. Close to the tray, open again
    $hwnd = Get-MainHwnd $proc
    [void][LoadInWin]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) # WM_CLOSE: Wren hides the window
    Start-Sleep -Seconds 1
    $hidden = -not [LoadInWin]::IsWindowVisible($hwnd)
    Open-Again
    Start-Sleep -Seconds 2
    $s = Read-State
    Check 'closed and opened again: no replay' ($hidden -and [LoadInWin]::IsWindowVisible($hwnd) -and ($s.measures.Count -eq 1) -and ($s.moving -eq 0)) "hidden after close $hidden, measures $($s.measures -join ','), moving $($s.moving)"

    # 3. Started hidden, then opened
    $q = Start-Wren @('--quit'); [void]$q.WaitForExit(20000)
    if (-not $proc.WaitForExit(20000)) { $proc.Kill() }
    $proc = Start-Wren @('--hidden')
    Start-Sleep -Seconds 8
    $s = Read-State
    $visible = Test-MainVisible $proc
    Check 'started hidden: the page waits for the window' ((-not $visible) -and $s.preload -and ($s.measures.Count -eq 0)) "window visible $visible, preload $($s.preload), measures $($s.measures.Count) (WebView2 says '$($s.visibility)')"
    Open-Again
    if (-not (Wait-Visible $proc 10)) { throw 'the window did not open' }
    Start-Sleep -Seconds 3
    $s = Read-State
    Check 'started hidden, then opened: the load-in plays then, once, under 1 s' (($s.measures.Count -eq 1) -and ($s.measures[0] -lt 1000) -and -not $s.preload) "measures $($s.measures -join ',') ms"
} finally {
    if ($proc -and -not $proc.HasExited) {
        $q = Start-Wren @('--quit'); [void]$q.WaitForExit(20000)
        if (-not $proc.WaitForExit(20000)) { $proc.Kill() }
    }
    Remove-Item $lock -Force -Recurse
    if ($wasRunning) { Start-Process $installed; 'started the installed Wren again' }
}
if ($failed) { "$failed check(s) failed"; exit 1 } else { 'all live load-in checks passed' }
