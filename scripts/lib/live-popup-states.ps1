<#
  Shows each popup state (SPEC §11 "Popup") in the live-check Wren's real popup window (scripts/live-check.ps1,
  ticket 15) and saves a PrintWindow shot of it. The states are sent the way Rust sends them: the event
  "popup://state" (plus "popup://level" for the bars), emitted here from the popup's own page through DevTools
  (its capability allows core:event). The window is shown with SW_SHOWNOACTIVATE, as Rust does, so it never takes
  focus. Nothing is recorded, pasted or typed. Hidden again at the end.
    powershell -File scripts\lib\live-popup-states.ps1 -Out <dir> [-Port 9355]
#>
param([Parameter(Mandatory = $true)][string]$Out, [int]$Port = 9355, [string]$Ctl = '')
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
. (Join-Path $PSScriptRoot 'live-win.ps1')
if (-not $Ctl) { $Ctl = Join-Path $repo '.live-test\ctl' }
New-Item -ItemType Directory -Force $Out | Out-Null
$wrenPid = Get-LivePid $Ctl
$popup = [LiveWin]::Popup($wrenPid)
if ($popup -eq [IntPtr]::Zero) { throw 'no popup window' }
$eval = Join-Path $repo 'scripts\lib\cdp-eval.mjs'
function Send-Popup([string]$js) {
    $r = & node $eval $Port popup -e $js
    if ($LASTEXITCODE -ne 0) { throw "cdp-eval failed: $r" }
    return $r
}
# A speech-like level at 30 Hz (the mock's speechLevel), kept running in the page until stopped.
$levels = @'
const emit = (event, payload) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event, payload });
window.__emit = emit;
if (!window.__lvl) { const t0 = performance.now(); window.__lvl = setInterval(() => { const t = (performance.now() - t0) / 1000 + 1.3;
  const phrase = Math.max(0, Math.sin(2 * Math.PI * 0.42 * t) * 0.7 + 0.45); const syll = 0.55 + 0.45 * Math.abs(Math.sin(2 * Math.PI * 2.1 * t + Math.sin(t * 1.3)));
  emit('popup://level', Math.min(1, phrase * syll * 0.95)); }, 33); }
return 1;
'@
# JS object literals with single quotes: Windows PowerShell drops double quotes from a native command's arguments.
$states = @(
    @('listening', "{kind:'listening',cpu:false}", 700),
    @('listening-cpu', "{kind:'listening',cpu:true}", 700),
    @('handsfree', "{kind:'handsfree',startedAtMs:NOW-42000,cpu:false}", 700),
    @('cap-warning', "{kind:'capWarning',remainingMs:60000,mode:'hold'}", 700),
    @('warming', "{kind:'warming'}", 600),
    @('transcribing', "{kind:'transcribing',sinceMs:NOW}", 500),
    @('transcribing-still-working', "{kind:'transcribing',sinceMs:NOW-2000}", 600),
    @('pasted', "{kind:'pasted'}", 220),
    @('nothing', "{kind:'nothing'}", 500),
    @('no-sound', "{kind:'noSound',recording:true}", 600),
    @('not-pasted', "{kind:'notPasted',text:'Can you look at the settings loader and make it keep a backup?'}", 600),
    @('learned', "{kind:'learned',from:'Klode',to:'Claude',entryId:3}", 600),
    @('error', "{kind:'error',message:'Microphone unplugged'}", 600)
)
try {
    [void][LiveWin]::ShowWindow($popup, 4) # SW_SHOWNOACTIVATE
    $fg = [LiveWin]::GetForegroundWindow()
    foreach ($s in $states) {
        $name = $s[0]; $ms = [int]$s[2]
        # Each state from hidden, as a dictation starts: the pill grows in.
        Send-Popup "await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'popup://state', payload: { kind: 'hidden' } }); return 1" | Out-Null
        Start-Sleep -Milliseconds 450
        if ($name -like 'listening*' -or $name -eq 'handsfree' -or $name -eq 'cap-warning') { Send-Popup $levels | Out-Null }
        $payload = $s[1] -replace 'NOW', 'Date.now()'
        $info = Send-Popup "await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'popup://state', payload: $payload }); await new Promise(r => setTimeout(r, $ms)); const p = document.querySelector('.pill'); const r = p.getBoundingClientRect(); return { kind: p.dataset.kind, cls: p.className, text: p.innerText.replace(/\s+/g, ' ').trim(), w: Math.round(r.width), h: Math.round(r.height), hint: document.querySelector('.hint')?.className }"
        $file = Join-Path $Out "popup-$name.png"
        [void][LiveWin]::Save($popup, $file)
        "$name  $info"
        Send-Popup "if (window.__lvl) { clearInterval(window.__lvl); window.__lvl = 0; } return 1" | Out-Null
    }
    "focus unchanged by the popup: $([LiveWin]::GetForegroundWindow() -eq $fg)"
} finally {
    Send-Popup "if (window.__lvl) { clearInterval(window.__lvl); window.__lvl = 0; } await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'popup://state', payload: { kind: 'hidden' } }); return 1" | Out-Null
    Start-Sleep -Milliseconds 400
    [void][LiveWin]::ShowWindow($popup, 0) # SW_HIDE
    "popup hidden again: $(-not [LiveWin]::IsWindowVisible($popup))"
}
