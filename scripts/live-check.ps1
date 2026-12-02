<#
.SYNOPSIS
  Holds a live-check session of a Wren build on Windows (ticket 15): the live lock, the installed Wren
  stopped, and a test Wren started on request, until asked to stop. Run it in the background and drive the
  app from other shells (scripts/lib/cdp-eval.mjs through the DevTools port, scripts/lib/live-win.ps1 for the
  window itself).

.DESCRIPTION
  - Takes %TEMP%\wren-live.lock (waits while another builder holds it), stops the installed Wren with --quit.
  - Control files in -Ctl:
      launch   create it to start the test Wren; its text is the arguments (empty, or --hidden). Deleted on start.
      quit     create it to quit the test Wren (the session keeps going; `launch` starts it again).
      stop     create it to end the session.
      pid      written with the running test Wren's process id.
      session.log
  - The test Wren runs with WREN_HOME = -TestHome (never Maximilian's data), WREN_RUNTIME_ROOT = the installed
    engine, WREN_SIDECAR_DIR = this checkout's sidecar, WREN_TEST_AUDIO = a test WAV (never the microphone)
    and WebView2's DevTools port -Port. -RealMic leaves WREN_TEST_AUDIO out, for Maximilian's own dictations.
    On Windows a test Wren still reads the real Claude key, so ending a meeting sends its transcript to Claude.
  - Always, in finally: the test Wren quit (killed if it won't), the lock removed, the installed Wren started
    again if it was running. A session ends by itself after -MaxMinutes.
  Close the test window and relaunch through `launch` to check a fresh launch; `wren.exe --quit` (same env) quits it.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\live-check.ps1 -Wren .live-test\t15-bin\wren.exe -TestHome .live-test\t15-home
#>
param(
    [Parameter(Mandatory = $true)][string]$Wren,
    [Parameter(Mandatory = $true)][string]$TestHome,
    [string]$Ctl = '',
    [int]$Port = 9355,
    [int]$MaxMinutes = 150,
    [switch]$RealMic
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Wren = (Resolve-Path $Wren).Path
$TestHome = (Resolve-Path $TestHome).Path
if (-not $Ctl) { $Ctl = Join-Path $repo '.live-test\ctl' }
New-Item -ItemType Directory -Force $Ctl | Out-Null
Remove-Item (Join-Path $Ctl 'stop'), (Join-Path $Ctl 'pid') -Force -ErrorAction SilentlyContinue
$log = Join-Path $Ctl 'session.log'
function Say([string]$m) { $line = "$(Get-Date -Format 'HH:mm:ss') $m"; $line; Add-Content -Path $log -Value $line -Encoding utf8 }

$lock = Join-Path $env:TEMP 'wren-live.lock'
$installed = Join-Path $env:LOCALAPPDATA 'Programs\Wren\wren.exe'

function New-WrenInfo([string]$Arguments) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo $Wren
    $psi.Arguments = $Arguments
    $psi.UseShellExecute = $false
    $psi.EnvironmentVariables['WREN_HOME'] = $TestHome
    $psi.EnvironmentVariables['WREN_RUNTIME_ROOT'] = (Join-Path $env:LOCALAPPDATA 'Wren')
    $psi.EnvironmentVariables['WREN_SIDECAR_DIR'] = (Join-Path $repo 'sidecar')
    if ($RealMic) { $psi.EnvironmentVariables.Remove('WREN_TEST_AUDIO') }
    else { $psi.EnvironmentVariables['WREN_TEST_AUDIO'] = (Join-Path $repo 'src-tauri\tests\fixtures\weather.wav') }
    $psi.EnvironmentVariables['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = "--remote-debugging-port=$Port"
    return $psi
}
function Stop-TestWren {
    $p = Get-Process -Name wren -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Wren }
    if (-not $p) { return }
    $q = [System.Diagnostics.Process]::Start((New-WrenInfo '--quit')); [void]$q.WaitForExit(20000)
    foreach ($x in $p) { if (-not $x.WaitForExit(20000)) { $x.Kill(); Say "test Wren $($x.Id) did not quit in 20 s: killed" } }
    Say 'test Wren quit'
}

. (Join-Path $PSScriptRoot 'lib\live-lock.ps1')
Enter-LiveLock -Lock $lock -OnWait { Say 'waiting for another builder''s live lock' }
Say "took the lock $lock"
$wasRunning = $false
try {
    $wasRunning = [bool](Get-Process -Name wren -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $installed })
    $others = Get-Process -Name wren -ErrorAction SilentlyContinue | Where-Object { $_.Path -ne $installed -and $_.Path -ne $Wren }
    if ($others) { throw "another Wren is running: $($others.Path -join ', ')" }
    if ($wasRunning) {
        & $installed --quit
        $t0 = Get-Date
        while (Get-Process -Name wren -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $installed }) {
            if (((Get-Date) - $t0).TotalSeconds -gt 20) { throw 'the installed Wren did not quit' }
            Start-Sleep -Milliseconds 300
        }
        Say 'stopped the installed Wren (--quit)'
    }
    Say "ready: $Wren, WREN_HOME=$TestHome, DevTools port $Port"
    $t0 = Get-Date
    while (-not (Test-Path (Join-Path $Ctl 'stop'))) {
        if (((Get-Date) - $t0).TotalMinutes -gt $MaxMinutes) { Say "session over $MaxMinutes min: ending"; break }
        $quit = Join-Path $Ctl 'quit'
        if (Test-Path $quit) { Remove-Item $quit -Force; Stop-TestWren; Remove-Item (Join-Path $Ctl 'pid') -Force -ErrorAction SilentlyContinue }
        $launch = Join-Path $Ctl 'launch'
        if (Test-Path $launch) {
            # First line: the arguments. Further lines NAME=value: environment overrides for this launch
            # (for example WREN_RUNTIME_ROOT=<an empty folder> to see Setup).
            $lines = @(Get-Content $launch -ErrorAction SilentlyContinue)
            Remove-Item $launch -Force
            $a = if ($lines.Count) { ([string]$lines[0]).Trim() } else { '' }
            $psi = New-WrenInfo $a
            foreach ($l in ($lines | Select-Object -Skip 1)) {
                if ($l -match '^\s*([A-Z0-9_]+)=(.*)$') { $psi.EnvironmentVariables[$Matches[1]] = $Matches[2]; Say "  env $($Matches[1])=$($Matches[2])" }
            }
            $p = [System.Diagnostics.Process]::Start($psi)
            Set-Content -Path (Join-Path $Ctl 'pid') -Value $p.Id -Encoding ascii
            Say "launched the test Wren (pid $($p.Id)) args '$a'"
        }
        Start-Sleep -Milliseconds 250
    }
    Say 'stop requested'
} catch {
    Say "ERROR: $_"
} finally {
    try { Stop-TestWren } catch { Say "could not stop the test Wren: $_" }
    Remove-Item $lock -Force -Recurse -ErrorAction SilentlyContinue
    Say "removed the lock (exists now: $(Test-Path $lock))"
    if ($wasRunning) { Start-Process $installed; Say 'started the installed Wren again' }
}
