//! Live end-to-end test of the whole app (Task 8, spec §13). Run by `scripts/live-test.ps1`, which
//! refuses first if the session is locked or Willow/Glaido is running.
//!
//!   cargo run --example live_test -- --wren <wren.exe> --home <temp dir> --report docs/live-test-report.md
//!
//! What it does:
//! 1. Starts the real Wren (`--hidden`) with `WREN_HOME` = a temp folder, `WREN_RUNTIME_ROOT` = the
//!    installed engine, and `WREN_TEST_AUDIO` = a speech fixture (the microphone is replaced by it).
//! 2. Opens scripts/test-page.html in an Edge app window with a throwaway profile and brings it to the
//!    front without sending keys.
//! 3. Injects the real chord (untagged, so Wren's hook takes it as typed): N holds of 3 s into the
//!    textarea, a hands-free double-tap run, then a hold into the chat-style composer. Checks the page
//!    received the expected words, that the foreground window was the test page the whole time while
//!    Wren's popup was showing, that an image on the clipboard survives, and the release-to-paste time.
//! 4. 50 chord taps: Start / Search must never come to the front. Ctrl+Win+Right: all three keys reach
//!    Windows, Wren discards and pastes nothing.
//! 5. Cleans up (closes the page, stops Wren, puts the user's clipboard back), checks Windows clipboard
//!    history gained nothing and Wren's logs hold no dictated words, writes the report.
//!
//! With `--task9`: the correction watcher and pre-paste check rounds, plus real mouse clicks on the
//! popup (the pill takes clicks only while the cursor is over it): "Not pasted · click to copy",
//! the "Learned" toast's Undo and the hands-free ×. Each click must leave the test page in front with
//! its keyboard focus.
//!
//! Safety: before every injected key the foreground window must be the test page (never claude.exe);
//! otherwise the test stops. A click is sent only when the window under the cursor is Wren's popup
//! and the test page is in front. Never uses Notepad; never starts Willow or Glaido.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GWL_EXSTYLE, GetForegroundWindow, GetWindowLongPtrW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
    PostMessageW, SetForegroundWindow, WM_CLOSE, WS_EX_NOACTIVATE,
};
use windows::core::BOOL;
use wren_lib::constants::{CLIPBOARD_RESTORE_MS, DOUBLE_TAP_GAP_MS, HANDSFREE_STOP_DEBOUNCE_MS, VK_CHORD_CTRL, VK_CHORD_WIN};
use wren_lib::hotkey::{send_keys_with_extra_info, send_tagged_keys};
use wren_lib::engine::process_is_running;
use wren_lib::paste::clipboard::{CF_DIB, SavedFormat, Snapshot};
use wren_lib::paste::{foreground, process_name};

const TITLE_PREFIX: &str = "Wren test page | ";
const VK_RIGHT: u16 = 0x27;
const VK_LEFT: u16 = 0x25;
const VK_ESCAPE: u16 = 0x1B;
const VK_SHIFT: u16 = 0x10;
const START_HOSTS: [&str; 2] = ["startmenuexperiencehost.exe", "searchhost.exe"];
const HOLD_MS: u64 = 3_000;
/// Words of weather.wav ("The weather in London is grey and drizzly again this morning.") said
/// inside the first 3 s.
const HOLD_EXPECT: [&str; 2] = ["weather", "london"];
const FULL_EXPECT: [&str; 3] = ["weather", "london", "morning"];
/// Words of the fixture that must never appear in Wren's logs ("weather" is left out: the test-seam
/// warning names the file `weather.wav`).
const PRIVATE_WORDS: [&str; 4] = ["london", "drizzly", "morning", "grey and"];

struct Args {
    wren: PathBuf,
    home: PathBuf,
    report: PathBuf,
    holds: usize,
    taps: usize,
    /// Only observe what Win+Shift+S and Win+V do on this PC (no Wren), then exit.
    probe_shortcuts: bool,
    /// Only the Task 9 rounds (watcher in the textarea and the composer, pre-paste check).
    task9: bool,
    /// Save screen grabs of the popup (listening, transcribing, pasted, hands-free) here.
    grab_dir: Option<PathBuf>,
}

fn parse_args() -> Args {
    let mut a = Args { wren: PathBuf::new(), home: PathBuf::new(), report: PathBuf::from("docs/live-test-report.md"), holds: 10, taps: 50, probe_shortcuts: false, task9: false, grab_dir: None };
    let mut it = std::env::args().skip(1);
    while let Some(arg) = it.next() {
        let mut val = || it.next().unwrap_or_else(|| panic!("{arg} needs a value"));
        match arg.as_str() {
            "--wren" => a.wren = PathBuf::from(val()),
            "--home" => a.home = PathBuf::from(val()),
            "--report" => a.report = PathBuf::from(val()),
            "--holds" => a.holds = val().parse().expect("--holds N"),
            "--taps" => a.taps = val().parse().expect("--taps N"),
            "--probe-shortcuts" => a.probe_shortcuts = true,
            "--task9" => a.task9 = true,
            "--grab-dir" => a.grab_dir = Some(PathBuf::from(val())),
            other => panic!("unknown argument {other}"),
        }
    }
    assert!(a.wren.is_file(), "--wren must name wren.exe");
    assert!(!a.home.as_os_str().is_empty(), "--home must name a temp folder");
    a
}

// ---------- windows, processes, page ----------

fn window_title(hwnd: HWND) -> String {
    let mut buf = vec![0u16; 32_768];
    let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

fn window_pid(hwnd: HWND) -> u32 {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    pid
}

fn top_windows() -> Vec<HWND> {
    unsafe extern "system" fn proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        unsafe { (*(lparam.0 as *mut Vec<HWND>)).push(hwnd) };
        BOOL(1)
    }
    let mut v: Vec<HWND> = Vec::new();
    let _ = unsafe { EnumWindows(Some(proc), LPARAM(&mut v as *mut Vec<HWND> as isize)) };
    v
}

fn test_windows() -> Vec<HWND> {
    top_windows()
        .into_iter()
        .filter(|h| unsafe { IsWindowVisible(*h) }.as_bool() && window_title(*h).starts_with(TITLE_PREFIX))
        .collect()
}

/// Wren's popup: a top-level window of the Wren process with WS_EX_NOACTIVATE.
fn popup_window(wren_pid: u32) -> Option<HWND> {
    top_windows().into_iter().find(|h| {
        window_pid(*h) == wren_pid && unsafe { GetWindowLongPtrW(*h, GWL_EXSTYLE) } & WS_EX_NOACTIVATE.0 as isize != 0
    })
}

#[derive(Debug, Default, Clone, serde::Deserialize)]
struct PageState {
    ta: String,
    ce: String,
    /// Pastes the page received.
    #[serde(default)]
    n: u32,
    #[serde(default)]
    f: String,
    #[serde(default)]
    log: Vec<String>,
    /// Viewport rects (CSS px) of the boxes, and the device pixel ratio.
    #[serde(default)]
    rect: std::collections::HashMap<String, [f64; 4]>,
    #[serde(default)]
    dpr: f64,
}

fn page_state(hwnd: HWND) -> Option<PageState> {
    serde_json::from_str(window_title(hwnd).strip_prefix(TITLE_PREFIX)?).ok()
}

fn fg_exe() -> String {
    foreground().process_name
}

fn rivals_running() -> Vec<String> {
    let out = Command::new("tasklist").args(["/FO", "CSV", "/NH"]).output().map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase()).unwrap_or_default();
    let mut found = Vec::new();
    for (needle, label) in [("willow", "Willow"), ("glaido", "Glaido")] {
        if out.contains(needle) {
            found.push(label.to_string());
        }
    }
    found
}

fn process_running(exe: &str) -> bool {
    Command::new("tasklist")
        .args(["/FI", &format!("IMAGENAME eq {exe}"), "/FO", "CSV", "/NH"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase().contains(&exe.to_lowercase()))
        .unwrap_or(false)
}

fn find_edge() -> Option<PathBuf> {
    let mut c: Vec<PathBuf> = Vec::new();
    for root in [r"C:\Program Files (x86)\Microsoft\EdgeCore", r"C:\Program Files\Microsoft\EdgeCore"] {
        if let Ok(entries) = std::fs::read_dir(root) {
            for e in entries.flatten() {
                let exe = e.path().join("msedge.exe");
                if exe.exists() {
                    c.push(exe);
                }
            }
        }
    }
    for p in [r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"] {
        if Path::new(p).exists() {
            c.push(PathBuf::from(p));
        }
    }
    c.sort();
    c.pop()
}

/// Brings `hwnd` to the front without sending any key: shares the foreground thread's input state
/// for a moment (lifts the foreground lock), and on alternate tries uses `SwitchToThisWindow`, which
/// gets past some dialogs (e.g. a stray "Pick an application") that refuse `SetForegroundWindow`.
fn bring_to_front_attached(hwnd: HWND) {
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::WindowsAndMessaging::{BringWindowToTop, SW_RESTORE, ShowWindow, SwitchToThisWindow};
    static TRY: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    unsafe {
        let fg = GetForegroundWindow();
        let fg_thread = GetWindowThreadProcessId(fg, None);
        let me = GetCurrentThreadId();
        let attached = fg_thread != 0 && fg_thread != me && AttachThreadInput(me, fg_thread, true).as_bool();
        let _ = ShowWindow(hwnd, SW_RESTORE);
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        if TRY.fetch_add(1, Ordering::Relaxed) % 2 == 1 {
            SwitchToThisWindow(hwnd, true);
        }
        if attached {
            let _ = AttachThreadInput(me, fg_thread, false);
        }
    }
}

/// The page's render widget (its client area is the web viewport).
fn render_widget(page: HWND) -> Option<HWND> {
    use windows::Win32::UI::WindowsAndMessaging::{EnumChildWindows, GetClassNameW};
    unsafe extern "system" fn proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let mut buf = [0u16; 128];
        let n = unsafe { GetClassNameW(hwnd, &mut buf) };
        if String::from_utf16_lossy(&buf[..n.max(0) as usize]) == "Chrome_RenderWidgetHostHWND" {
            unsafe { *(lparam.0 as *mut Option<HWND>) = Some(hwnd) };
            return BOOL(0);
        }
        BOOL(1)
    }
    let mut found: Option<HWND> = None;
    let _ = unsafe { EnumChildWindows(Some(page), Some(proc), LPARAM(&mut found as *mut Option<HWND> as isize)) };
    found
}

/// Clicks the middle of the page's `which` box ("ta" or "ce"). Windows always lets a click activate
/// a window, even when a stray dialog holds the foreground lock; the click lands only on the test
/// page (checked with WindowFromPoint) and focuses the box the test wants anyway. The cursor is put
/// back afterwards.
fn click_box(page: HWND, which: &str) -> Result<(), String> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::ClientToScreen;
    use windows::Win32::UI::Input::KeyboardAndMouse::{INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEINPUT, SendInput};
    use windows::Win32::UI::WindowsAndMessaging::{GA_ROOT, GetAncestor, GetCursorPos, SetCursorPos, WindowFromPoint};
    let st = page_state(page).ok_or("cannot read the page")?;
    let r = st.rect.get(which).ok_or("the page does not report its boxes")?;
    let widget = render_widget(page).ok_or("no render widget")?;
    let dpr = if st.dpr > 0.0 { st.dpr } else { 1.0 };
    let mut pt = POINT { x: ((r[0] + r[2] / 2.0) * dpr) as i32, y: ((r[1] + (r[3] / 2.0).min(18.0)) * dpr) as i32 };
    unsafe {
        if !ClientToScreen(widget, &mut pt).as_bool() {
            return Err("ClientToScreen failed".into());
        }
        let under = GetAncestor(WindowFromPoint(pt), GA_ROOT);
        if under != page {
            return Err(format!("another window covers the test page at ({}, {})", pt.x, pt.y));
        }
        let mut old = POINT::default();
        let _ = GetCursorPos(&mut old);
        let _ = SetCursorPos(pt.x, pt.y);
        std::thread::sleep(Duration::from_millis(30));
        let mi = |flags| INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dwFlags: flags, ..Default::default() } } };
        SendInput(&[mi(MOUSEEVENTF_LEFTDOWN), mi(MOUSEEVENTF_LEFTUP)], size_of::<INPUT>() as i32);
        std::thread::sleep(Duration::from_millis(30));
        let _ = SetCursorPos(old.x, old.y);
    }
    Ok(())
}

struct Page {
    hwnd: HWND,
    child: Child,
    profile: PathBuf,
}

impl Page {
    fn close(mut self) {
        let _ = unsafe { PostMessageW(Some(self.hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)) };
        std::thread::sleep(Duration::from_millis(1200));
        let _ = self.child.kill();
        let _ = std::fs::remove_dir_all(&self.profile);
    }
    fn state(&self) -> PageState {
        page_state(self.hwnd).unwrap_or_default()
    }
}

/// Opens the test page with `focus` (ta | ce), brings it to the front with no keys, waits until it
/// reports focus on that element and receives a (tagged, text-free) Shift.
fn open_page(edge: &Path, home: &Path, focus: &str) -> Result<Page, String> {
    let page = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("scripts").join("test-page.html").canonicalize().map_err(|e| e.to_string())?;
    let url = format!("file:///{}?focus={focus}", page.to_string_lossy().trim_start_matches(r"\\?\").replace('\\', "/"));
    let profile = home.join(format!("edge-{focus}"));
    let child = Command::new(edge)
        .arg(format!("--app={url}"))
        .arg(format!("--user-data-dir={}", profile.display()))
        .args(["--no-first-run", "--no-default-browser-check", "--new-window"])
        .spawn()
        .map_err(|e| format!("cannot start Edge: {e}"))?;
    let t = Instant::now();
    let hwnd = loop {
        if let Some(&h) = test_windows().first() {
            break h;
        }
        if t.elapsed() > Duration::from_secs(20) {
            return Err("the test page did not appear within 20 s".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    let p = Page { hwnd, child, profile };
    std::thread::sleep(Duration::from_millis(800));
    let t = Instant::now();
    let mut clicks = 0;
    while unsafe { GetForegroundWindow() } != hwnd {
        if t.elapsed() < Duration::from_millis(500) {
            let _ = unsafe { SetForegroundWindow(hwnd) };
        } else if t.elapsed() < Duration::from_millis(2_000) || clicks >= 3 {
            bring_to_front_attached(hwnd);
        } else {
            // Something holds the foreground lock: click the box itself (no keys).
            clicks += 1;
            bring_to_front_attached(hwnd);
            match click_box(hwnd, focus) {
                Ok(()) => println!("  focused the test page with a click on #{focus} (Windows refused SetForegroundWindow)"),
                Err(e) => println!("  click to focus not possible: {e}"),
            }
            std::thread::sleep(Duration::from_millis(400));
        }
        if t.elapsed() > Duration::from_secs(10) {
            let fg = fg_exe();
            p.close();
            return Err(format!("could not bring the test page to the front (foreground is {fg})"));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    // ?focus=none puts focus on the (non-editable) log.
    let want = if focus == "none" { "log" } else { focus };
    let t = Instant::now();
    while p.state().f != want {
        if t.elapsed() > Duration::from_secs(3) {
            let f = p.state().f;
            p.close();
            return Err(format!("the page did not report focus on #{want} (has {f:?})"));
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    // After a forced activation Chromium can route keys to its frame for a few seconds: tap a
    // tagged Shift (no text; Wren ignores tagged keys) until the page logs it.
    let t = Instant::now();
    loop {
        if unsafe { GetForegroundWindow() } != hwnd {
            p.close();
            return Err("the test page lost the foreground".into());
        }
        send_tagged_keys(&[(VK_SHIFT, true), (VK_SHIFT, false)]);
        std::thread::sleep(Duration::from_millis(150));
        if p.state().log.iter().any(|l| l.ends_with("key Shift")) {
            break;
        }
        if t.elapsed() > Duration::from_secs(10) {
            p.close();
            return Err("the page never received a key".into());
        }
    }
    Ok(p)
}

// ---------- keys (always guarded) ----------

/// Every injected key goes through here: the test page must be in front, never claude.exe.
fn guarded(page: HWND, keys: &[(u16, bool)]) -> Result<(), String> {
    let fg = unsafe { GetForegroundWindow() };
    if fg != page {
        return Err(format!("foreground is {} (not the test page); stopped before sending keys", fg_exe()));
    }
    if fg_exe() == "claude.exe" {
        return Err("claude.exe is in front; stopped".into());
    }
    send_keys_with_extra_info(keys, 0);
    Ok(())
}

/// Releases are always sent (stuck Ctrl/Win would be worse), but never while claude.exe is in front.
fn release_chord() {
    if !async_down(VK_CHORD_WIN) && !async_down(VK_CHORD_CTRL) {
        return;
    }
    if fg_exe() == "claude.exe" {
        eprintln!("claude.exe is in front: not sending the key-ups (press and release Ctrl and Win once if they feel stuck)");
        return;
    }
    send_keys_with_extra_info(&[(VK_CHORD_WIN, false)], 0);
    std::thread::sleep(Duration::from_millis(10));
    send_keys_with_extra_info(&[(VK_CHORD_CTRL, false)], 0);
}

fn chord_down(page: HWND) -> Result<(), String> {
    guarded(page, &[(VK_CHORD_CTRL, true)])?;
    std::thread::sleep(Duration::from_millis(15));
    if let Err(e) = guarded(page, &[(VK_CHORD_WIN, true)]) {
        send_keys_with_extra_info(&[(VK_CHORD_CTRL, false)], 0);
        return Err(e);
    }
    Ok(())
}

fn chord_tap(page: HWND, hold_ms: u64, variant: usize) -> Result<(), String> {
    let (first, second) = if variant.is_multiple_of(2) { (VK_CHORD_CTRL, VK_CHORD_WIN) } else { (VK_CHORD_WIN, VK_CHORD_CTRL) };
    guarded(page, &[(first, true)])?;
    std::thread::sleep(Duration::from_millis(15));
    if let Err(e) = guarded(page, &[(second, true)]) {
        send_keys_with_extra_info(&[(first, false)], 0);
        return Err(e);
    }
    std::thread::sleep(Duration::from_millis(hold_ms));
    if (variant / 2).is_multiple_of(2) {
        release_chord();
    } else {
        send_keys_with_extra_info(&[(VK_CHORD_CTRL, false)], 0);
        std::thread::sleep(Duration::from_millis(10));
        send_keys_with_extra_info(&[(VK_CHORD_WIN, false)], 0);
    }
    Ok(())
}

fn async_down(vk: u16) -> bool {
    unsafe { GetAsyncKeyState(vk as i32) < 0 }
}

// ---------- observation ----------

/// Samples the foreground window and the popup's visibility every 5 ms until stopped.
struct Sampler {
    stop: Arc<AtomicBool>,
    handle: std::thread::JoinHandle<(Vec<isize>, bool, usize)>,
}

impl Sampler {
    fn start(popup: Option<HWND>) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let s = stop.clone();
        let popup = popup.map(|h| h.0 as isize);
        let handle = std::thread::spawn(move || {
            let (mut fgs, mut seen, mut n) = (Vec::<isize>::new(), false, 0usize);
            while !s.load(Ordering::Relaxed) {
                let fg = unsafe { GetForegroundWindow() }.0 as isize;
                if !fgs.contains(&fg) {
                    fgs.push(fg);
                }
                if let Some(p) = popup {
                    seen |= unsafe { IsWindowVisible(HWND(p as *mut _)) }.as_bool();
                }
                n += 1;
                std::thread::sleep(Duration::from_millis(5));
            }
            (fgs, seen, n)
        });
        Self { stop, handle }
    }
    /// (every foreground window seen, popup was visible at some point, samples)
    fn finish(self) -> (Vec<isize>, bool, usize) {
        self.stop.store(true, Ordering::Relaxed);
        self.handle.join().unwrap_or_default()
    }
}

fn words(s: &str) -> Vec<String> {
    s.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect()
}

fn has_all(text: &str, want: &[&str]) -> bool {
    let w = words(text);
    want.iter().all(|x| w.iter().any(|y| y == x))
}

fn hash(bytes: &[u8]) -> u64 {
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    h.finish()
}

fn test_dib() -> Vec<u8> {
    let (w, h) = (32i32, 32i32);
    let mut v = Vec::new();
    v.extend_from_slice(&40u32.to_le_bytes());
    v.extend_from_slice(&w.to_le_bytes());
    v.extend_from_slice(&h.to_le_bytes());
    v.extend_from_slice(&1u16.to_le_bytes());
    v.extend_from_slice(&32u16.to_le_bytes());
    v.extend_from_slice(&0u32.to_le_bytes());
    v.extend_from_slice(&((w * h * 4) as u32).to_le_bytes());
    v.extend_from_slice(&[0u8; 16]);
    for y in 0..h {
        for x in 0..w {
            v.extend_from_slice(&[(x * 8) as u8, (y * 8) as u8, 200, 255]);
        }
    }
    v
}

/// Lines of Wren's JSON logs: (message, fields).
fn wren_log(home: &Path) -> Vec<(String, serde_json::Value)> {
    let dir = home.join("local").join("logs");
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(&dir) else { return out };
    let mut files: Vec<PathBuf> = entries.flatten().map(|e| e.path()).filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("wren"))).collect();
    files.sort();
    for f in files {
        for line in std::fs::read_to_string(&f).unwrap_or_default().lines() {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                let fields = v.get("fields").cloned().unwrap_or_default();
                let msg = fields.get("message").and_then(|m| m.as_str()).unwrap_or("").to_string();
                out.push((msg, fields));
            }
        }
    }
    out
}

fn log_count(home: &Path, msg: &str) -> usize {
    wren_log(home).iter().filter(|(m, _)| m == msg).count()
}

/// Searches Windows clipboard history (WinRT, Windows PowerShell). One-line verdict, no content.
fn clipboard_history_check(needle: &str, since_utc: &str) -> String {
    let script = format!(
        r#"
$ErrorActionPreference = 'Stop'
try {{
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.ApplicationModel.DataTransfer.Clipboard, Windows.ApplicationModel.DataTransfer, ContentType = WindowsRuntime]
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }})[0]
  function Await($op, [Type]$t) {{ $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $null = $task.Wait(5000); $task.Result }}
  if (-not [Windows.ApplicationModel.DataTransfer.Clipboard]::IsHistoryEnabled()) {{ 'HISTORY-DISABLED'; exit }}
  $r = Await ([Windows.ApplicationModel.DataTransfer.Clipboard]::GetHistoryItemsAsync()) ([Windows.ApplicationModel.DataTransfer.ClipboardHistoryItemsResult])
  if ($r.Status -ne 'Success') {{ "STATUS-$($r.Status)"; exit }}
  $hits = 0; $new = 0
  $since = [DateTimeOffset]::Parse('{since_utc}')
  foreach ($item in $r.Items) {{
    if ($item.Timestamp -ge $since) {{ $new++ }}
    if ($item.Content.Contains('Text')) {{
      $t = Await ($item.Content.GetTextAsync()) ([string])
      if ($t -and $t.ToLower().Contains('{needle}')) {{ $hits++ }}
    }}
  }}
  "ITEMS $(@($r.Items).Count) NEW $new HITS $hits"
}} catch {{ "ERROR $($_.Exception.Message)" }}
"#
    );
    match Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", &script]).output() {
        Ok(out) => String::from_utf8_lossy(&out.stdout).trim().to_string(),
        Err(e) => format!("ERROR {e}"),
    }
}

fn percentile(v: &[u64], p: f64) -> u64 {
    if v.is_empty() {
        return 0;
    }
    let mut s = v.to_vec();
    s.sort_unstable();
    s[(((s.len() - 1) as f64) * p).round() as usize]
}

// ---------- the run ----------

#[derive(Default)]
struct Dictation {
    mode: &'static str,
    landed: bool,
    fg_ok: bool,
    popup_seen: bool,
    samples: usize,
    page_ms: Option<u64>,
    words: usize,
    newline: bool,
    note: String,
}

#[derive(Default)]
struct Results {
    ready_ms: u64,
    dictations: Vec<Dictation>,
    image: Option<bool>,
    start_opened: Option<(usize, usize)>,
    taps_pasted_nothing: Option<bool>,
    passthrough: Option<(bool, String)>,
    /// Win+Shift+S and Win+V: (label, Windows reacted, Wren stayed out, detail).
    win_shortcuts: Vec<(&'static str, bool, bool, String)>,
    /// `wren --quit`: Wren exited by itself, and its speech engine process is gone.
    graceful_quit: Option<(bool, bool, String)>,
    history: String,
    log_private: Option<bool>,
    release_to_paste: Vec<u64>,
    hf_release_to_paste: Vec<u64>,
    failures: Vec<String>,
    notes: Vec<String>,
    /// Real clicks on the popup (`--task9`): (round, pass, detail).
    clicks: Vec<(&'static str, bool, String)>,
}

/// One dictation into the page. `hands_free` double-taps, waits for the clip, taps to stop.
/// With `grab` (a folder) and the popup known, saves screen grabs of the popup while it listens,
/// just after the release (transcribing) and when the text lands (pasted); hands-free runs grab the
/// hands-free state instead of listening.
fn dictate(page: &Page, popup: Option<HWND>, field: &str, hands_free: bool, expect: &[&str], grab: Option<&Path>) -> Result<Dictation, String> {
    let shot = |name: &str| {
        if let (Some(dir), Some(p)) = (grab, popup) {
            let path = dir.join(format!("popup-{name}.bmp"));
            match grab_window(p, &path) {
                Ok(()) => println!("grabbed the popup ({name}): {}", path.display()),
                Err(e) => println!("could not grab the popup ({name}): {e}"),
            }
        }
    };
    let before = page.state();
    let get = |s: &PageState| if field == "ce" { s.ce.clone() } else { s.ta.clone() };
    let before_text = get(&before);
    let sampler = Sampler::start(popup);
    let released;
    if hands_free {
        chord_tap(page.hwnd, 120, 0)?;
        std::thread::sleep(Duration::from_millis(200));
        chord_tap(page.hwnd, 120, 0)?;
        // weather.wav is 4.4 s; let it play out, well past the stop debounce.
        let wait = 6_000.max(HANDSFREE_STOP_DEBOUNCE_MS + 100);
        std::thread::sleep(Duration::from_millis(2_000));
        shot("hands-free");
        std::thread::sleep(Duration::from_millis(wait - 2_000));
        chord_down(page.hwnd)?;
        released = Instant::now();
        std::thread::sleep(Duration::from_millis(120));
        release_chord();
    } else {
        chord_down(page.hwnd)?;
        let t_down = Instant::now();
        std::thread::sleep(Duration::from_millis(HOLD_MS / 2));
        shot("listening");
        std::thread::sleep(Duration::from_millis(HOLD_MS).saturating_sub(t_down.elapsed()));
        release_chord();
        released = Instant::now();
        std::thread::sleep(Duration::from_millis(30));
        shot("transcribing");
    }
    let mut after_text = before_text.clone();
    let mut page_ms = None;
    while released.elapsed() < Duration::from_secs(15) {
        let now = get(&page.state());
        if now != before_text && now.len() > before_text.len() {
            // Give the page a moment to finish echoing, then take the final value.
            std::thread::sleep(Duration::from_millis(60));
            after_text = get(&page.state());
            page_ms = Some(released.elapsed().as_millis() as u64 - 60);
            shot(if hands_free { "pasted-hands-free" } else { "pasted" });
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    // Leave time for the clipboard restore and the popup to hide.
    std::thread::sleep(Duration::from_millis(CLIPBOARD_RESTORE_MS + 900));
    let (fgs, popup_seen, samples) = sampler.finish();
    let delta = after_text.strip_prefix(&before_text).unwrap_or(&after_text).to_string();
    let sent = page.state().log.iter().any(|l| l.contains("SEND"));
    Ok(Dictation {
        mode: if hands_free { "hands-free" } else { "hold" },
        landed: page_ms.is_some() && has_all(&delta, expect),
        fg_ok: fgs == vec![page.hwnd.0 as isize],
        popup_seen,
        samples,
        page_ms,
        words: words(&delta).len(),
        newline: delta.contains('\n') || sent,
        note: if fgs.len() > 1 { format!("{} different foreground windows seen", fgs.len()) } else { String::new() },
    })
}

fn run(args: &Args, r: &mut Results, wren: &mut Option<Child>) -> Result<(), String> {
    let edge = find_edge().ok_or("msedge.exe not found")?;
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures");
    let audio = fixtures.join("weather.wav");
    let runtime_root = PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("no LOCALAPPDATA")?).join("Wren");

    // 1. Wren, hidden, with the fake microphone.
    println!("starting Wren: {}", args.wren.display());
    let t0 = Instant::now();
    let child = Command::new(&args.wren)
        .arg("--hidden")
        .env("WREN_HOME", &args.home)
        .env("WREN_RUNTIME_ROOT", &runtime_root)
        .env("WREN_TEST_AUDIO", &audio)
        .spawn()
        .map_err(|e| format!("cannot start Wren: {e}"))?;
    let wren_pid = child.id();
    *wren = Some(child);
    loop {
        let ready = wren_log(&args.home).iter().any(|(m, f)| m == "engine status" && f.get("ready") == Some(&serde_json::Value::Bool(true)));
        if ready {
            break;
        }
        if t0.elapsed() > Duration::from_secs(90) {
            return Err("Wren's engine was not ready within 90 s".into());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    r.ready_ms = t0.elapsed().as_millis() as u64;
    println!("Wren ready in {} ms (pid {wren_pid})", r.ready_ms);
    let popup = popup_window(wren_pid);
    if popup.is_none() {
        r.notes.push("Wren's popup window was not found, so popup visibility was not sampled".into());
    }

    if args.task9 {
        return run_task9(args, &edge, popup, r);
    }

    // 2. Hold dictations into the textarea.
    let page = open_page(&edge, &args.home, "ta")?;
    println!("test page (textarea) in front: {:#x} ({})", page.hwnd.0 as isize, process_name(window_pid(page.hwnd)));
    let image = test_dib();
    Snapshot { formats: vec![SavedFormat { format: CF_DIB, data: image.clone() }] }.restore().map_err(|e| format!("cannot put the test image on the clipboard: {e}"))?;
    for i in 0..args.holds {
        let d = dictate(&page, popup, "ta", false, &HOLD_EXPECT, if i == 0 { args.grab_dir.as_deref() } else { None })?;
        println!(
            "hold {}: landed {} | foreground unchanged {} ({} samples) | popup seen {} | page saw text {:?} ms after release | {} words",
            i + 1,
            d.landed,
            d.fg_ok,
            d.samples,
            d.popup_seen,
            d.page_ms,
            d.words
        );
        if i == 0 {
            // Wren restores the clipboard CLIPBOARD_RESTORE_MS after the read; `dictate` waited longer.
            let now = Snapshot::capture().map_err(|e| e.to_string())?;
            let ok = now.get(CF_DIB).is_some_and(|b| hash(b) == hash(&image));
            println!("image on the clipboard survived the dictation: {ok}");
            r.image = Some(ok);
        }
        r.dictations.push(d);
        std::thread::sleep(Duration::from_millis(DOUBLE_TAP_GAP_MS + 200));
    }

    // 3. Hands-free.
    let d = dictate(&page, popup, "ta", true, &FULL_EXPECT, args.grab_dir.as_deref())?;
    println!("hands-free: landed {} | foreground unchanged {} | popup seen {} | page saw text {:?} ms after the stop press", d.landed, d.fg_ok, d.popup_seen, d.page_ms);
    r.dictations.push(d);
    std::thread::sleep(Duration::from_millis(DOUBLE_TAP_GAP_MS + 200));

    // 4. Start menu: taps (discarded) with every press order.
    let ta_before = page.state().ta;
    let discards_before = log_count(&args.home, "recording discarded");
    let mut opened = 0;
    for i in 0..args.taps {
        chord_tap(page.hwnd, 150, i)?;
        let t = Instant::now();
        let mut start = None;
        while t.elapsed() < Duration::from_millis(700) {
            let exe = fg_exe();
            if START_HOSTS.contains(&exe.as_str()) {
                start = Some(exe);
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        if let Some(exe) = start {
            opened += 1;
            println!("  tap {i}: {exe} came to the front");
            for _ in 0..5 {
                std::thread::sleep(Duration::from_millis(500));
                if !START_HOSTS.contains(&fg_exe().as_str()) {
                    break;
                }
                send_tagged_keys(&[(VK_ESCAPE, true), (VK_ESCAPE, false)]);
            }
            bring_to_front_attached(page.hwnd);
            std::thread::sleep(Duration::from_millis(400));
        }
        std::thread::sleep(Duration::from_millis(DOUBLE_TAP_GAP_MS + 150));
    }
    std::thread::sleep(Duration::from_millis(1_000));
    let discards = log_count(&args.home, "recording discarded") - discards_before;
    println!("START_OPENED {opened}/{}  (Wren discarded {discards} taps)", args.taps);
    r.start_opened = Some((opened, args.taps));
    r.taps_pasted_nothing = Some(page.state().ta == ta_before);

    // 5. Passthrough: Ctrl+Win+Right reaches Windows; Wren cancels and pastes nothing.
    let discards_before = log_count(&args.home, "recording discarded");
    guarded(page.hwnd, &[(VK_CHORD_CTRL, true)])?;
    std::thread::sleep(Duration::from_millis(15));
    guarded(page.hwnd, &[(VK_CHORD_WIN, true)])?;
    std::thread::sleep(Duration::from_millis(40));
    let arrow_sent = guarded(page.hwnd, &[(VK_RIGHT, true)]);
    std::thread::sleep(Duration::from_millis(30));
    let reached = arrow_sent.is_ok() && [VK_CHORD_CTRL, VK_CHORD_WIN, VK_RIGHT].iter().all(|vk| async_down(*vk));
    send_keys_with_extra_info(&[(VK_RIGHT, false)], 0);
    std::thread::sleep(Duration::from_millis(20));
    release_chord();
    arrow_sent?;
    std::thread::sleep(Duration::from_millis(1_200));
    let after_right = fg_exe();
    let mut moved_back = String::new();
    if unsafe { GetForegroundWindow() } != page.hwnd {
        // Another virtual desktop came up: go back, only if claude.exe is not in front.
        if after_right != "claude.exe" {
            send_keys_with_extra_info(&[(VK_CHORD_CTRL, true), (VK_CHORD_WIN, true), (VK_LEFT, true), (VK_LEFT, false)], 0);
            release_chord();
            std::thread::sleep(Duration::from_millis(1_200));
            moved_back = format!("; moved back with Ctrl+Win+Left, foreground now {}", fg_exe());
        } else {
            return Err("Ctrl+Win+Right brought claude.exe to the front; stopped (no keys sent to it)".into());
        }
    }
    std::thread::sleep(Duration::from_millis(1_500));
    let discarded = log_count(&args.home, "recording discarded") - discards_before;
    let nothing = page.state().ta == ta_before;
    let pass = reached && discarded >= 1 && nothing;
    let detail = format!("all three keys showed as down to Windows: {reached}; Wren discarded the chord: {}; nothing pasted: {nothing}; foreground after: {after_right}{moved_back}", discarded >= 1);
    println!("PASSTHROUGH {}: {detail}", if pass { "OK" } else { "FAIL" });
    r.passthrough = Some((pass, detail));

    // 5b. Win+V: Windows' clipboard pane takes the foreground, Wren does nothing; Esc closes it.
    //     (Win+Shift+S is not run: on this PC its overlay appears without taking the foreground, so
    //     Esc could only reach it by sending keys to a window other than the test page.)
    for (label, keys) in [("Win+V", &[VK_CHORD_WIN, 0x56][..])] {
        let starts_before = log_count(&args.home, "recording started");
        let mut down: Vec<(u16, bool)> = keys.iter().map(|k| (*k, true)).collect();
        down.extend(keys.iter().rev().map(|k| (*k, false)));
        guarded(page.hwnd, &down)?;
        let t = Instant::now();
        let mut opened = String::new();
        while t.elapsed() < Duration::from_millis(2_500) {
            if unsafe { GetForegroundWindow() } != page.hwnd {
                opened = fg_exe();
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        std::thread::sleep(Duration::from_millis(600));
        let mut closed = opened.is_empty();
        if opened == "claude.exe" {
            return Err(format!("{label}: claude.exe came to the front; stopped (no keys sent to it)"));
        }
        for _ in 0..5 {
            if closed || fg_exe() != opened {
                closed = true;
                break;
            }
            // The foreground is Windows' own pane (checked just above): Esc goes to it.
            send_tagged_keys(&[(VK_ESCAPE, true), (VK_ESCAPE, false)]);
            std::thread::sleep(Duration::from_millis(500));
        }
        let wren_out = log_count(&args.home, "recording started") == starts_before;
        let reacted = !opened.is_empty();
        let detail = if reacted {
            format!("{opened} came to the front; closed with Esc: {closed}")
        } else {
            "the foreground did not change within 2.5 s (not verifiable this way)".to_string()
        };
        println!("PASSTHROUGH {label}: Windows reacted {reacted}; Wren stayed out {wren_out}; {detail}");
        r.win_shortcuts.push((label, reacted, wren_out, detail));
        if !closed {
            return Err(format!("{label}: could not close {opened} with Esc"));
        }
        bring_to_front_attached(page.hwnd);
        std::thread::sleep(Duration::from_millis(500));
    }
    page.close();

    // 6. Chat-style composer.
    std::thread::sleep(Duration::from_millis(500));
    let page = open_page(&edge, &args.home, "ce")?;
    let d = dictate(&page, popup, "ce", false, &HOLD_EXPECT, None)?;
    println!("composer: landed {} | foreground unchanged {} | popup seen {} | page saw text {:?} ms | Enter/newline {}", d.landed, d.fg_ok, d.popup_seen, d.page_ms, d.newline);
    r.dictations.push(Dictation { mode: "hold (composer)", ..d });
    page.close();

    // 7. Quit gracefully, as the tray does: `wren --quit` reaches the running Wren through the
    //    single-instance hand-off; RunEvent::Exit must stop the sidecar.
    let sidecar_pids: Vec<u32> = wren_log(&args.home)
        .iter()
        .filter(|(m, _)| m == "speech engine launched")
        .filter_map(|(_, f)| f.get("pid").and_then(|v| v.as_u64()).map(|p| p as u32))
        .collect();
    std::thread::sleep(Duration::from_millis(500));
    let t = Instant::now();
    let _ = Command::new(&args.wren)
        .arg("--quit")
        .env("WREN_HOME", &args.home)
        .env("WREN_RUNTIME_ROOT", &runtime_root)
        .status();
    let mut exited = false;
    if let Some(w) = wren.as_mut() {
        while t.elapsed() < Duration::from_secs(20) {
            if let Ok(Some(_)) = w.try_wait() {
                exited = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    std::thread::sleep(Duration::from_millis(500));
    let alive: Vec<u32> = sidecar_pids.iter().copied().filter(|p| process_is_running(*p)).collect();
    let stopped_logged = log_count(&args.home, "session stopped") > 0;
    let detail = format!(
        "exited in {} ms; session drained and stopped: {stopped_logged}; sidecar processes {:?} still running: {:?}",
        t.elapsed().as_millis(),
        sidecar_pids,
        alive
    );
    println!("GRACEFUL QUIT: exited {exited}; {detail}");
    r.graceful_quit = Some((exited && stopped_logged, alive.is_empty() && !sidecar_pids.is_empty(), detail));
    if exited {
        *wren = None;
    }
    Ok(())
}

/// Visible top-level windows as (hwnd, process name).
fn visible_windows() -> Vec<(isize, String)> {
    top_windows()
        .into_iter()
        .filter(|h| unsafe { IsWindowVisible(*h) }.as_bool())
        .map(|h| (h.0 as isize, process_name(window_pid(h))))
        .collect()
}

/// `--probe-shortcuts`: what do Win+Shift+S and Win+V do here? Prints the foreground and any newly
/// visible windows for 2.5 s after each, then closes with Esc. No Wren involved.
fn probe_shortcuts(args: &Args) -> Result<(), String> {
    let edge = find_edge().ok_or("msedge.exe not found")?;
    let page = open_page(&edge, &args.home, "ta")?;
    for (label, keys) in [("Win+Shift+S", &[VK_CHORD_WIN, VK_SHIFT, 0x53][..]), ("Win+V", &[VK_CHORD_WIN, 0x56][..])] {
        let before = visible_windows();
        let mut down: Vec<(u16, bool)> = keys.iter().map(|k| (*k, true)).collect();
        down.extend(keys.iter().rev().map(|k| (*k, false)));
        guarded(page.hwnd, &down)?;
        let t = Instant::now();
        let mut seen: Vec<String> = Vec::new();
        while t.elapsed() < Duration::from_millis(2_500) {
            let fg = fg_exe();
            let fresh: Vec<String> = visible_windows().into_iter().filter(|w| !before.contains(w)).map(|w| w.1).collect();
            let line = format!("fg={fg} new={fresh:?}");
            if seen.last() != Some(&line) {
                println!("  {label} +{} ms: {line}", t.elapsed().as_millis());
                seen.push(line);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        if fg_exe() != "claude.exe" {
            send_tagged_keys(&[(VK_ESCAPE, true), (VK_ESCAPE, false)]);
        }
        std::thread::sleep(Duration::from_millis(800));
        let fresh: Vec<String> = visible_windows().into_iter().filter(|w| !before.contains(w)).map(|w| w.1).collect();
        println!("  {label} after Esc: fg={} new={fresh:?}", fg_exe());
        bring_to_front_attached(page.hwnd);
        std::thread::sleep(Duration::from_millis(600));
    }
    page.close();
    Ok(())
}

pub fn main() {
    let args = parse_args();
    // Also the marker scripts/live-test.ps1 looks for in this exe.
    println!("live test driver ({})", wren_lib::BUILD_ID);
    if args.probe_shortcuts {
        let _ = std::fs::create_dir_all(&args.home);
        if let Err(e) = probe_shortcuts(&args) {
            println!("probe failed: {e}");
        }
        return;
    }
    let rivals = rivals_running();
    if !rivals.is_empty() {
        println!("SKIPPED: {} running (would also react to the chord)", rivals.join(" and "));
        std::process::exit(3);
    }
    if process_running("LogonUI.exe") {
        println!("SKIPPED: the session is locked");
        std::process::exit(3);
    }
    if process_running("wren.exe") {
        println!("SKIPPED: another Wren is running (the single-instance hand-off would swallow the test)");
        std::process::exit(3);
    }
    if !test_windows().is_empty() {
        println!("SKIPPED: a test page window is already open");
        std::process::exit(3);
    }
    let _ = std::fs::remove_dir_all(&args.home);
    std::fs::create_dir_all(&args.home).expect("create the temp home");
    if let Some(dir) = &args.grab_dir {
        std::fs::create_dir_all(dir).expect("create the grab folder");
    }

    let since_utc = chrono::Utc::now().to_rfc3339();
    let user_clipboard = Snapshot::capture().expect("back up the clipboard");
    println!("user clipboard backed up ({} formats)", user_clipboard.formats.len());

    let mut r = Results::default();
    let mut wren: Option<Child> = None;
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&args, &mut r, &mut wren)));
    match outcome {
        Ok(Ok(())) => {}
        Ok(Err(e)) => r.failures.push(e),
        Err(_) => r.failures.push("the live test panicked".into()),
    }
    // Clean up whatever happened (a page left open by an early stop is closed here).
    release_chord();
    for h in test_windows() {
        let _ = unsafe { PostMessageW(Some(h), WM_CLOSE, WPARAM(0), LPARAM(0)) };
    }
    std::thread::sleep(Duration::from_millis(800));
    if let Some(mut w) = wren.take() {
        let _ = w.kill();
        let _ = w.wait();
    }
    match user_clipboard.restore() {
        Ok(()) => println!("user clipboard restored"),
        Err(e) => r.failures.push(format!("could not restore the user's clipboard: {e}")),
    }
    r.history = clipboard_history_check("london", &since_utc);
    println!("clipboard history: {}", r.history);

    // Logs: stage timings, and no dictated words.
    let log = wren_log(&args.home);
    let raw_logs: String = std::fs::read_dir(args.home.join("local").join("logs"))
        .map(|d| d.flatten().map(|e| std::fs::read_to_string(e.path()).unwrap_or_default()).collect::<Vec<_>>().join("\n"))
        .unwrap_or_default()
        .to_lowercase();
    r.log_private = Some(!PRIVATE_WORDS.iter().any(|w| raw_logs.contains(w)));
    for (m, f) in &log {
        if m == "dictation done"
            && let Some(ms) = f.get("release_to_paste_ms").and_then(|v| v.as_u64())
        {
            if f.get("mode").and_then(|v| v.as_str()) == Some("HandsFree") {
                r.hf_release_to_paste.push(ms);
            } else {
                r.release_to_paste.push(ms);
            }
        }
    }

    // Verdicts.
    for (i, d) in r.dictations.iter().enumerate() {
        if !d.landed {
            r.failures.push(format!("dictation {} ({}) did not land on the page", i + 1, d.mode));
        }
        if !d.fg_ok {
            r.failures.push(format!("dictation {} ({}): foreground changed ({})", i + 1, d.mode, d.note));
        }
        if d.newline {
            r.failures.push(format!("dictation {} ({}): a newline or Enter reached the page", i + 1, d.mode));
        }
    }
    if r.image == Some(false) {
        r.failures.push("the image on the clipboard did not survive".into());
    }
    if let Some((k, n)) = r.start_opened
        && k > 0
    {
        r.failures.push(format!("Start opened {k}/{n} times"));
    }
    if r.taps_pasted_nothing == Some(false) {
        r.failures.push("a tap pasted text".into());
    }
    if let Some((false, d)) = &r.passthrough {
        r.failures.push(format!("passthrough: {d}"));
    }
    for (label, _reacted, wren_out, d) in &r.win_shortcuts {
        if !wren_out {
            r.failures.push(format!("{label}: Wren started a recording ({d})"));
        }
    }
    match &r.graceful_quit {
        Some((true, true, _)) => {}
        Some((_, _, d)) => r.failures.push(format!("graceful quit: {d}")),
        None => {}
    }
    if r.history.contains("HITS") && !r.history.ends_with("HITS 0") {
        r.failures.push(format!("dictated text is in clipboard history ({})", r.history));
    }
    if r.history.contains("NEW ") && !r.history.contains("NEW 0 ") {
        r.failures.push(format!("clipboard history gained entries ({})", r.history));
    }
    if r.log_private == Some(false) {
        r.failures.push("Wren's logs contain dictated words".into());
    }

    let report = render(&args, &r);
    if let Some(dir) = args.report.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    std::fs::write(&args.report, report).expect("write the report");
    println!("report: {}", args.report.display());
    if r.failures.is_empty() {
        println!("LIVE TEST PASS");
    } else {
        for f in &r.failures {
            println!("LIVE TEST FAIL: {f}");
        }
        std::process::exit(1);
    }
}

fn yn(b: bool) -> &'static str {
    if b { "yes" } else { "**no**" }
}

fn render(args: &Args, r: &Results) -> String {
    let mut s = String::new();
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M %Z");
    s.push_str("# Wren live test report\n\n");
    s.push_str(&format!(
        "Generated by `scripts/live-test.ps1` (`src-tauri/examples/live_test.rs`) on {now}.\n\n\
         **Verdict: {}**\n\n",
        if r.failures.is_empty() { "PASS" } else { "FAIL" }
    ));
    s.push_str(
        "Setup: the real Wren build started hidden with a temporary `WREN_HOME`, the installed speech engine \
         (`WREN_RUNTIME_ROOT`) and `WREN_TEST_AUDIO` = `tests/fixtures/weather.wav` (Hazel en-GB: \"The weather in London \
         is grey and drizzly again this morning.\") in place of the microphone. Target: `scripts/test-page.html` in an Edge \
         app window with a throwaway profile. The chord was injected as untagged Left Ctrl + Left Win key events, only while \
         the test page was the foreground window. The user's clipboard was backed up first and restored at the end.\n\n",
    );
    s.push_str(&format!("Wren tested: `{}`.\n\n", args.wren.display()));
    s.push_str(&format!("Engine ready {} ms after Wren started.\n\n", r.ready_ms));
    s.push_str("## Dictations\n\n| # | Mode | Paste landed | Foreground unchanged | Popup seen | Page had text after (ms) | Words | Newline/Enter |\n|---|---|---|---|---|---|---|---|\n");
    for (i, d) in r.dictations.iter().enumerate() {
        s.push_str(&format!(
            "| {} | {} | {} | {} ({} samples) | {} | {} | {} | {} |\n",
            i + 1,
            d.mode,
            yn(d.landed),
            yn(d.fg_ok),
            d.samples,
            if d.popup_seen { "yes" } else { "no" },
            d.page_ms.map(|m| m.to_string()).unwrap_or_else(|| "—".into()),
            d.words,
            if d.newline { "**yes**" } else { "no" },
        ));
    }
    let holds: Vec<u64> = r.dictations.iter().filter(|d| d.mode == "hold").filter_map(|d| d.page_ms).collect();
    s.push_str(&format!(
        "\nPer mode — hold (textarea): {}/{} landed; hands-free: {}; hold into the chat composer: {}.\n\n",
        r.dictations.iter().filter(|d| d.mode == "hold" && d.landed).count(),
        r.dictations.iter().filter(|d| d.mode == "hold").count(),
        r.dictations.iter().find(|d| d.mode == "hands-free").map(|d| if d.landed { "landed" } else { "**did not land**" }).unwrap_or("not run"),
        r.dictations.iter().find(|d| d.mode == "hold (composer)").map(|d| if d.landed { "landed" } else { "**did not land**" }).unwrap_or("not run"),
    ));
    s.push_str("## Release-to-paste latency\n\n");
    s.push_str(&format!(
        "- Wren's own measure (chord release → target read the clipboard; `release_to_paste_ms` in the dictation log), \
         holds (textarea and composer), n = {}: **p50 {} ms, p95 {} ms** (min {}, max {}).\n",
        r.release_to_paste.len(),
        percentile(&r.release_to_paste, 0.5),
        percentile(&r.release_to_paste, 0.95),
        r.release_to_paste.iter().min().copied().unwrap_or(0),
        r.release_to_paste.iter().max().copied().unwrap_or(0),
    ));
    if !r.hf_release_to_paste.is_empty() {
        s.push_str(&format!("- Hands-free (stop press → read): {} ms.\n", r.hf_release_to_paste[0]));
    }
    s.push_str(&format!(
        "- Seen from the page (release → text visible in the textarea, polled every 10 ms), hold, n = {}: p50 {} ms, p95 {} ms.\n\n",
        holds.len(),
        percentile(&holds, 0.5),
        percentile(&holds, 0.95)
    ));
    s.push_str("## Checks\n\n| Check | Result |\n|---|---|\n");
    s.push_str(&format!(
        "| Image on the clipboard survives a dictation (byte for byte) | {} |\n",
        r.image.map(yn).unwrap_or("not run")
    ));
    if let Some((k, n)) = r.start_opened {
        s.push_str(&format!("| Start menu never opens over chord taps (every press/release order) | START_OPENED {k}/{n} |\n"));
    }
    s.push_str(&format!("| Taps (< 400 ms) paste nothing | {} |\n", r.taps_pasted_nothing.map(yn).unwrap_or("not run")));
    if let Some((pass, d)) = &r.passthrough {
        s.push_str(&format!("| Ctrl+Win+Right passes through | {} — {d} |\n", if *pass { "pass" } else { "**fail**" }));
    }
    s.push_str(
        "| Win+Shift+S passes through | not run: on this PC the Snipping Tool overlay appears without taking the \
         foreground (probe: `snippingtool.exe` windows after ~0.9 s, `msedge.exe` still in front), so Esc could only \
         close it by sending keys to a window other than the test page; Wren never swallows keys (every event goes \
         to CallNextHookEx), and Win+Shift+S has no Ctrl so it cannot form the chord |\n",
    );
    for (label, reacted, wren_out, d) in &r.win_shortcuts {
        s.push_str(&format!(
            "| {label} passes through (Windows reacts, Wren does not record; closed with Esc) | Windows reacted: {}; Wren stayed out: {} — {d} |\n",
            if *reacted { "yes" } else { "not seen" },
            yn(*wren_out)
        ));
    }
    if let Some((exited, sidecar_gone, d)) = &r.graceful_quit {
        s.push_str(&format!(
            "| Graceful quit (`wren --quit`, same path as the tray's Quit) | Wren exited cleanly: {}; no Wren python.exe left: {} — {d} |\n",
            yn(*exited),
            yn(*sidecar_gone)
        ));
    }
    for (label, pass, d) in &r.clicks {
        s.push_str(&format!("| Real click on the popup: {label} | {} — {d} |\n", if *pass { "pass" } else { "**fail**" }));
    }
    s.push_str(&format!("| Windows clipboard history after the run (`NEW` = entries added; `HITS` = dictated text found) | {} |\n", r.history));
    s.push_str(&format!("| Wren's logs contain no dictated words | {} |\n", r.log_private.map(yn).unwrap_or("not run")));
    s.push_str(&format!("\nForeground sampling: every 5 ms from the chord press until 1.4 s after the paste; \"unchanged\" means the only foreground window seen was the test page while Wren's popup showed and hid.\n\nArguments: {} holds, {} taps.\n", args.holds, args.taps));
    if !r.notes.is_empty() {
        s.push_str("\n## Notes\n\n");
        for n in &r.notes {
            s.push_str(&format!("- {n}\n"));
        }
    }
    if !r.failures.is_empty() {
        s.push_str("\n## Failures\n\n");
        for f in &r.failures {
            s.push_str(&format!("- {f}\n"));
        }
    }
    s.push_str(
        "\n## Known limit\n\nA read receipt proves the target app read the clipboard, not that a text box had focus \
         (Task 5). Here the page itself confirms the text arrived; in real use Task 9's watcher reads the focused element.\n",
    );
    s
}

// ---------- Task 9: correction watcher, pre-paste check (`--task9`) ----------

const VK_BACK: u16 = 0x08;
const VK_TAB: u16 = 0x09;
const VK_RETURN: u16 = 0x0D;
/// The fixture's one uncommon word (not in the bundled common-words list), so its fix becomes an
/// active replacement at once, with the toast.
const T9_FROM: &str = "drizzly";
const T9_TO: &str = "drizzle";

fn tap(page: HWND, vk: u16) -> Result<(), String> {
    guarded(page, &[(vk, true), (vk, false)])?;
    std::thread::sleep(Duration::from_millis(20));
    Ok(())
}

/// Replaces the last `from` in the box with `to` (lower-case a–z) the way a person would: arrow
/// keys to the end of the word, Backspace over it, type the new one.
fn edit_word(page: &Page, field: &str, from: &str, to: &str) -> Result<String, String> {
    let get = |s: &PageState| if field == "ce" { s.ce.clone() } else { s.ta.clone() };
    let text = get(&page.state());
    let lower = text.to_lowercase();
    let pos = lower.rfind(from).ok_or_else(|| format!("{from:?} is not in the {field} box (the engine heard something else)"))?;
    let after = text[pos + from.len()..].chars().count();
    for _ in 0..after {
        tap(page.hwnd, VK_LEFT)?;
    }
    for _ in 0..from.chars().count() {
        tap(page.hwnd, VK_BACK)?;
    }
    for c in to.chars() {
        tap(page.hwnd, c.to_ascii_uppercase() as u16)?;
    }
    std::thread::sleep(Duration::from_millis(200));
    let now = get(&page.state());
    let want = format!("{}{to}{}", &text[..pos], &text[pos + from.len()..]);
    if now != want {
        return Err(format!("the edit did not come out as expected in the {field} box"));
    }
    Ok(now)
}

/// Saves the screen area of `hwnd` as a 32-bit BMP (to look at the popup's toast afterwards).
fn grab_window(hwnd: HWND, path: &Path) -> Result<(), String> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{
        BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DIB_RGB_COLORS, DeleteDC,
        DeleteObject, GetDC, GetDIBits, ReleaseDC, SRCCOPY, SelectObject,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
    let mut r = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut r) }.map_err(|e| e.to_string())?;
    let (w, h) = (r.right - r.left, r.bottom - r.top);
    if w <= 0 || h <= 0 {
        return Err("empty popup rectangle".into());
    }
    let mut pixels = vec![0u8; (w * h * 4) as usize];
    unsafe {
        let screen = GetDC(None);
        let mem = CreateCompatibleDC(Some(screen));
        let bmp = CreateCompatibleBitmap(screen, w, h);
        let old = SelectObject(mem, bmp.into());
        let _ = BitBlt(mem, 0, 0, w, h, Some(screen), r.left, r.top, SRCCOPY);
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        GetDIBits(mem, bmp, 0, h as u32, Some(pixels.as_mut_ptr() as *mut _), &mut info, DIB_RGB_COLORS);
        SelectObject(mem, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);
    }
    let mut f = Vec::with_capacity(54 + pixels.len());
    f.extend_from_slice(b"BM");
    f.extend_from_slice(&(54 + pixels.len() as u32).to_le_bytes());
    f.extend_from_slice(&[0; 4]);
    f.extend_from_slice(&54u32.to_le_bytes());
    f.extend_from_slice(&40u32.to_le_bytes());
    f.extend_from_slice(&w.to_le_bytes());
    f.extend_from_slice(&(-h).to_le_bytes());
    f.extend_from_slice(&1u16.to_le_bytes());
    f.extend_from_slice(&32u16.to_le_bytes());
    f.extend_from_slice(&[0; 24]);
    f.extend_from_slice(&pixels);
    std::fs::write(path, f).map_err(|e| e.to_string())
}

fn db_path(home: &Path) -> PathBuf {
    home.join("local").join("db").join("wren.db")
}

/// Log lines with `msg` written after the first `skip` of them.
fn log_since(home: &Path, msg: &str, skip: usize) -> Vec<serde_json::Value> {
    wren_log(home).into_iter().filter(|(m, _)| m == msg).skip(skip).map(|(_, f)| f).collect()
}

/// One watcher round: dictate (hands-free, the whole fixture) into `field`, fix `drizzly`, end the
/// watch with `end_key` (Tab moves focus; Enter "sends" the composer), then check the log, the
/// popup and the database.
fn watcher_round(args: &Args, edge: &Path, popup: Option<HWND>, field: &str, end_key: u16, r: &mut Results) -> Result<(), String> {
    let page = open_page(edge, &args.home, field)?;
    let learned_before = log_count(&args.home, "learned from a correction");
    let ended_before = log_count(&args.home, "watch ended");
    let checks_before = log_count(&args.home, "pre-paste check");
    let d = dictate(&page, popup, field, true, &FULL_EXPECT, None)?;
    println!("[task9 {field}] dictation landed {} ({} words, page saw it {:?} ms after the stop press)", d.landed, d.words, d.page_ms);
    let check = log_since(&args.home, "pre-paste check", checks_before);
    println!("[task9 {field}] pre-paste check: {:?}", check.iter().map(|f| (f.get("decision").cloned(), f.get("control").cloned(), f.get("ms").cloned())).collect::<Vec<_>>());
    if !d.landed {
        page.close();
        return Err(format!("[task9 {field}] the dictation did not land"));
    }
    let t_edit = Instant::now();
    edit_word(&page, field, T9_FROM, T9_TO)?;
    println!("[task9 {field}] fixed {T9_FROM} -> {T9_TO} with arrow keys, Backspace and typing ({} ms)", t_edit.elapsed().as_millis());
    // Let the watcher see the change, then end the watch.
    std::thread::sleep(Duration::from_millis(1_500));
    let sampler = Sampler::start(popup);
    let t_end = Instant::now();
    tap(page.hwnd, end_key)?;
    let mut learned = None;
    while t_end.elapsed() < Duration::from_secs(6) {
        if let Some(f) = log_since(&args.home, "learned from a correction", learned_before).into_iter().next() {
            learned = Some((f, t_end.elapsed().as_millis() as u64));
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    std::thread::sleep(Duration::from_millis(700));
    let grab = args.home.join(format!("toast-{field}.bmp"));
    let grabbed = popup.map(|p| grab_window(p, &grab));
    let (_, popup_seen, _) = sampler.finish();
    let ended = log_since(&args.home, "watch ended", ended_before);
    println!(
        "[task9 {field}] watch ended: {:?}",
        ended.iter().map(|f| (f.get("reason").cloned(), f.get("reads").cloned(), f.get("watched_ms").cloned())).collect::<Vec<_>>()
    );
    match &learned {
        Some((f, ms)) => println!("[task9 {field}] learned {ms} ms after the end key: decisions {} entry ids {}", f["decisions"], f["entry_ids"]),
        None => r.failures.push(format!("[task9 {field}] nothing was learned within 6 s")),
    }
    println!("[task9 {field}] popup visible after learning: {popup_seen}; toast grab: {grabbed:?} -> {}", grab.display());
    if !popup_seen {
        r.failures.push(format!("[task9 {field}] the learned toast was not seen"));
    }
    let store = wren_lib::store::Store::open(&db_path(&args.home)).map_err(|e| e.to_string())?;
    let entries = store.dictionary_list().map_err(|e| e.to_string())?;
    let rep = entries
        .iter()
        .find(|e| e.from_text.as_deref() == Some(T9_FROM) && e.to_text == T9_TO && e.kind == wren_lib::dictionary::EntryKind::Replacement);
    match rep {
        Some(e) => println!("[task9 {field}] dictionary: replacement #{} {T9_FROM} -> {T9_TO} status {:?} source {:?}", e.id, e.status, e.source),
        None => r.failures.push(format!("[task9 {field}] no {T9_FROM} -> {T9_TO} replacement in the database")),
    }
    if let Some(e) = rep
        && (e.status != wren_lib::dictionary::Status::Active || e.source != wren_lib::dictionary::Source::LearnedPaste)
    {
        r.failures.push(format!("[task9 {field}] the replacement is {:?}/{:?}, not active/learned_paste", e.status, e.source));
    }
    let term = entries.iter().any(|e| e.kind == wren_lib::dictionary::EntryKind::Term && e.to_text == T9_TO);
    println!("[task9 {field}] dictionary: term {T9_TO} present {term}");
    if field == "ta" {
        // The real click on the toast's Undo (while it is still up: POPUP_LEARNED_MS).
        // Logged with Debug formatting, e.g. "[Some(3)]": take the numbers.
        let learned_ids: Vec<i64> = learned
            .as_ref()
            .and_then(|(f, _)| f.get("entry_ids").and_then(|v| v.as_str()).map(str::to_string))
            .map(|ids| ids.split(|c: char| !c.is_ascii_digit()).filter_map(|n| n.parse().ok()).collect())
            .unwrap_or_default();
        let outcome = match (popup, learned.is_some()) {
            (Some(p), true) => click_undo(&page, p, &store, &learned_ids),
            _ => Err("not run (no popup window, or nothing was learned)".into()),
        };
        let (pass, detail) = outcome.unwrap_or_else(|e| (false, e));
        println!("[click undo] {} — {detail}", if pass { "PASS" } else { "FAIL" });
        r.clicks.push(("Learned toast · Undo", pass, detail));
    }
    let entries = store.dictionary_list().map_err(|e| e.to_string())?;
    // Clear what was learned, so the next round can learn it again from scratch.
    for e in entries.iter().filter(|e| e.to_text == T9_TO) {
        let _ = store.delete_entry(e.id);
    }
    page.close();
    r.notes.push(format!("task9 {field}: learned {}, popup seen {popup_seen}", learned.is_some()));
    Ok(())
}

/// The pre-paste check on a page where nothing editable has focus: nothing reaches the page, the
/// text is copied, the popup says "Not pasted".
fn prepaste_round(args: &Args, edge: &Path, popup: Option<HWND>, r: &mut Results) -> Result<(), String> {
    let page = open_page(edge, &args.home, "none")?;
    let checks_before = log_count(&args.home, "pre-paste check");
    let done_before = log_count(&args.home, "dictation done");
    let sampler = Sampler::start(popup);
    chord_down(page.hwnd)?;
    std::thread::sleep(Duration::from_millis(HOLD_MS));
    release_chord();
    let t = Instant::now();
    let mut done = None;
    while t.elapsed() < Duration::from_secs(15) {
        if let Some(f) = log_since(&args.home, "dictation done", done_before).into_iter().next() {
            done = Some(f);
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    // The real click on "Not pasted · click to copy" (the whole pill is the button). The session has
    // already copied the text; something else goes on the clipboard first, so only the click can
    // put the dictation back.
    std::thread::sleep(Duration::from_millis(600));
    let click = match popup {
        Some(p) if done.is_some() => Some(click_copy(&page, p)),
        _ => None,
    };
    std::thread::sleep(Duration::from_millis(400));
    let (_, popup_seen, _) = sampler.finish();
    let (pass, detail) = match click {
        Some(Ok(v)) => v,
        Some(Err(e)) => (false, e),
        None => (false, "not run (no popup window, or the dictation never finished)".into()),
    };
    println!("[click copy] {} — {detail}", if pass { "PASS" } else { "FAIL" });
    r.clicks.push(("Not pasted · click to copy", pass, detail));
    let st = page.state();
    let check = log_since(&args.home, "pre-paste check", checks_before);
    println!(
        "[task9 none] pre-paste check: {:?}",
        check.iter().map(|f| (f.get("decision").cloned(), f.get("control").cloned(), f.get("writable_value").cloned(), f.get("ms").cloned())).collect::<Vec<_>>()
    );
    let outcome = done.as_ref().and_then(|f| f.get("outcome").cloned());
    println!("[task9 none] outcome {outcome:?}; page pastes {} ta {:?} ce {:?}; popup seen {popup_seen}", st.n, st.ta.len(), st.ce.len());
    if !check.iter().any(|f| f.get("decision").and_then(|d| d.as_str()) == Some("NotEditable")) {
        r.failures.push("[task9 none] the pre-paste check did not hold the paste back".into());
    }
    if st.n != 0 || !st.ta.is_empty() || !st.ce.is_empty() {
        r.failures.push("[task9 none] something reached the page".into());
    }
    if outcome.as_ref().and_then(|o| o.as_str()) != Some("NotPasted") {
        r.failures.push(format!("[task9 none] outcome {outcome:?}, expected NotPasted"));
    }
    page.close();
    Ok(())
}

fn run_task9(args: &Args, edge: &Path, popup: Option<HWND>, r: &mut Results) -> Result<(), String> {
    watcher_round(args, edge, popup, "ta", VK_TAB, r)?;
    std::thread::sleep(Duration::from_millis(500));
    watcher_round(args, edge, popup, "ce", VK_RETURN, r)?;
    std::thread::sleep(Duration::from_millis(500));
    prepaste_round(args, edge, popup, r)?;
    std::thread::sleep(Duration::from_millis(500));
    let (pass, detail) = match popup {
        Some(p) => discard_round(args, edge, p).unwrap_or_else(|e| (false, e)),
        None => (false, "not run (no popup window)".into()),
    };
    println!("[click ×] {} — {detail}", if pass { "PASS" } else { "FAIL" });
    r.clicks.push(("Hands-free ×", pass, detail));
    for (label, pass, detail) in &r.clicks {
        if !pass {
            r.failures.push(format!("click {label}: {detail}"));
        }
    }
    Ok(())
}

// ---------- real clicks on the popup (`--task9`) ----------

/// The screen rectangle (left, top, right, bottom) of the popup element named `name`, through UI
/// Automation (Chromium builds its accessibility tree on the first query, so this retries).
fn uia_rect(popup: HWND, name: &str) -> Result<(i32, i32, i32, i32), String> {
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
    use windows::Win32::UI::Accessibility::{CUIAutomation8, IUIAutomation, TreeScope_Descendants, UIA_NamePropertyId};
    use windows::Win32::System::Variant::VARIANT;
    use windows::core::BSTR;
    let raw = popup.0 as isize;
    let name = name.to_string();
    std::thread::spawn(move || -> Result<(i32, i32, i32, i32), String> {
        let _com = wren_lib::watcher::uia::ComMta::join();
        let uia: IUIAutomation =
            unsafe { CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER) }.map_err(|e| format!("UI Automation: {e}"))?;
        let cond = unsafe { uia.CreatePropertyCondition(UIA_NamePropertyId, &VARIANT::from(BSTR::from(name.as_str()))) }
            .map_err(|e| e.to_string())?;
        let t = Instant::now();
        let mut last = String::new();
        while t.elapsed() < Duration::from_secs(3) {
            let found = unsafe { uia.ElementFromHandle(HWND(raw as *mut _)) }
                .and_then(|root| unsafe { root.FindFirst(TreeScope_Descendants, &cond) })
                .and_then(|el| unsafe { el.CurrentBoundingRectangle() });
            match found {
                Ok(r) if r.right > r.left && r.bottom > r.top => return Ok((r.left, r.top, r.right, r.bottom)),
                Ok(_) => last = "empty rectangle".into(),
                Err(e) => last = e.to_string(),
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        Err(format!("UI Automation did not find {name:?} in the popup ({last})"))
    })
    .join()
    .map_err(|_| "the UI Automation thread panicked".to_string())?
}

/// The middle of the pill: bottom-centre of the popup window (Popup.tsx: 38 px high, 14 px above
/// the window's bottom edge; logical px scaled to the window's physical size).
fn pill_centre(popup: HWND) -> Result<(i32, i32), String> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
    let mut rc = RECT::default();
    unsafe { GetWindowRect(popup, &mut rc) }.map_err(|e| e.to_string())?;
    let scale = (rc.right - rc.left) as f64 / wren_lib::constants::POPUP_WINDOW_W;
    Ok(((rc.left + rc.right) / 2, rc.bottom - ((14.0 + 38.0 / 2.0) * scale).round() as i32))
}

/// One real left click at (x, y) on Wren's popup. Moves the cursor there, waits until the window
/// under it is the popup (the hover thread lets the pill take clicks only while the cursor is over
/// it), clicks with `SendInput`, puts the cursor back. Refuses unless the test page is in front.
/// Returns how long the pill took to accept the cursor.
fn click_popup(page: HWND, popup: HWND, x: i32, y: i32) -> Result<u64, String> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEINPUT, SendInput,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GA_ROOT, GetAncestor, GetCursorPos, SetCursorPos, WindowFromPoint};
    if unsafe { GetForegroundWindow() } != page || fg_exe() == "claude.exe" {
        return Err(format!("foreground is {} (not the test page); no click", fg_exe()));
    }
    let mut old = POINT::default();
    unsafe {
        let _ = GetCursorPos(&mut old);
        let _ = SetCursorPos(x, y);
    }
    let put_back = || unsafe {
        let _ = SetCursorPos(old.x, old.y);
    };
    let t = Instant::now();
    loop {
        let under = unsafe { GetAncestor(WindowFromPoint(POINT { x, y }), GA_ROOT) };
        if under == popup {
            break;
        }
        if t.elapsed() > Duration::from_millis(1_500) {
            put_back();
            return Err(format!(
                "the pill never took the cursor at ({x}, {y}) within 1.5 s (window under it: {})",
                process_name(window_pid(under))
            ));
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    let accepted_ms = t.elapsed().as_millis() as u64;
    if unsafe { GetForegroundWindow() } != page {
        put_back();
        return Err("the test page left the foreground before the click".into());
    }
    let mi = |flags| INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dwFlags: flags, ..Default::default() } } };
    unsafe { SendInput(&[mi(MOUSEEVENTF_LEFTDOWN), mi(MOUSEEVENTF_LEFTUP)], size_of::<INPUT>() as i32) };
    std::thread::sleep(Duration::from_millis(60));
    put_back();
    Ok(accepted_ms)
}

/// After a click: the page is still the only foreground window and still has keyboard focus on
/// `want` (the page reports "" once its document loses focus), and a key still reaches it.
fn page_kept_focus(page: &Page, fgs: &[isize], want: &str) -> (bool, String) {
    let fg_ok = fgs == [page.hwnd.0 as isize];
    let f = page.state().f;
    let last_before = page.state().log.last().cloned();
    let mut key_ok = false;
    if unsafe { GetForegroundWindow() } == page.hwnd && fg_exe() != "claude.exe" {
        // A tagged Shift: no text, and Wren ignores tagged keys.
        send_tagged_keys(&[(VK_SHIFT, true), (VK_SHIFT, false)]);
        let t = Instant::now();
        while t.elapsed() < Duration::from_millis(1_000) {
            let st = page.state();
            if st.log.last() != last_before.as_ref() && st.log.last().is_some_and(|l| l.ends_with("key Shift")) {
                key_ok = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    let ok = fg_ok && f == want && key_ok;
    let detail = format!(
        "foreground stayed the test page: {fg_ok} ({} window(s) seen); page focus on #{f} (want #{want}); a key sent after the click reached the page: {key_ok}",
        fgs.len()
    );
    (ok, detail)
}

/// (a) "Not pasted · click to copy": the clipboard ends up holding the dictated text.
fn click_copy(page: &Page, popup: HWND) -> Result<(bool, String), String> {
    const SENTINEL: &str = "wren click test: not the dictation";
    wren_lib::paste::copy_text(SENTINEL).map_err(|e| format!("cannot put the sentinel on the clipboard: {e}"))?;
    let (x, y) = pill_centre(popup)?;
    let sampler = Sampler::start(Some(popup));
    let clicked = click_popup(page.hwnd, popup, x, y);
    std::thread::sleep(Duration::from_millis(500));
    let (fgs, _, _) = sampler.finish();
    let accepted_ms = clicked?;
    let clip = wren_lib::paste::clipboard::read_text().unwrap_or_default();
    let copied = clip != SENTINEL && has_all(&clip, &HOLD_EXPECT);
    let (focus_ok, focus) = page_kept_focus(page, &fgs, "log");
    Ok((
        copied && focus_ok,
        format!("pill centre ({x}, {y}) took the cursor after {accepted_ms} ms; clipboard then held the dictated text: {copied}; {focus}"),
    ))
}

/// (b) the "Learned" toast's Undo: every entry that learn added is switched off.
fn click_undo(page: &Page, popup: HWND, store: &wren_lib::store::Store, learned_ids: &[i64]) -> Result<(bool, String), String> {
    if learned_ids.is_empty() {
        return Err("the learn log line named no entry ids".into());
    }
    let (l, t, rr, b) = uia_rect(popup, "Undo")?;
    let (x, y) = ((l + rr) / 2, (t + b) / 2);
    // Tab ended the watch, so focus is on whatever the page has now (the composer).
    let want = page.state().f;
    let sampler = Sampler::start(Some(popup));
    let clicked = click_popup(page.hwnd, popup, x, y);
    let mut disabled = false;
    let t0 = Instant::now();
    while clicked.is_ok() && t0.elapsed() < Duration::from_secs(2) {
        let entries = store.dictionary_list().map_err(|e| e.to_string())?;
        disabled = learned_ids
            .iter()
            .all(|id| entries.iter().any(|e| e.id == *id && e.status == wren_lib::dictionary::Status::Disabled));
        if disabled {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    std::thread::sleep(Duration::from_millis(300));
    let (fgs, _, _) = sampler.finish();
    let accepted_ms = clicked?;
    let (focus_ok, focus) = page_kept_focus(page, &fgs, &want);
    Ok((
        disabled && focus_ok,
        format!(
            "Undo at ({x}, {y}) took the cursor after {accepted_ms} ms; learned entries {learned_ids:?} all disabled in the database: {disabled}; {focus}"
        ),
    ))
}

/// (c) the hands-free ×: the recording is discarded — nothing pasted, no History row.
fn discard_round(args: &Args, edge: &Path, popup: HWND) -> Result<(bool, String), String> {
    let page = open_page(edge, &args.home, "ta")?;
    let starts_before = log_count(&args.home, "recording started");
    // The id of the hands-free recording (the first tap of a double-tap also starts and discards a
    // hold, so only a discard of this id counts).
    let hands_free_id = || {
        log_since(&args.home, "recording started", starts_before)
            .into_iter()
            .find(|f| f.get("mode").and_then(|m| m.as_str()) == Some("HandsFree"))
            .and_then(|f| f.get("id").and_then(|v| v.as_str()).map(str::to_string))
    };
    let discarded = |id: &str| wren_log(&args.home).iter().any(|(m, f)| m == "recording discarded" && f.get("id").and_then(|v| v.as_str()) == Some(id));
    let result = (|| {
        let store = wren_lib::store::Store::open(&db_path(&args.home)).map_err(|e| e.to_string())?;
        let rows_before = store.recent(1_000).map_err(|e| e.to_string())?.len();
        let before = page.state();
        let done_before = log_count(&args.home, "dictation done");
        chord_tap(page.hwnd, 120, 0)?;
        std::thread::sleep(Duration::from_millis(200));
        chord_tap(page.hwnd, 120, 0)?;
        let t = Instant::now();
        let id = loop {
            if let Some(id) = hands_free_id() {
                break id;
            }
            if t.elapsed() > Duration::from_secs(3) {
                return Err("hands-free did not start".to_string());
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        std::thread::sleep(Duration::from_millis(900));
        let (l, tp, rr, b) = uia_rect(popup, "Discard this dictation")?;
        let (x, y) = ((l + rr) / 2, (tp + b) / 2);
        let sampler = Sampler::start(Some(popup));
        let clicked = click_popup(page.hwnd, popup, x, y);
        let t = Instant::now();
        while clicked.is_ok() && !discarded(&id) && t.elapsed() < Duration::from_secs(2) {
            std::thread::sleep(Duration::from_millis(20));
        }
        let discard_ms = t.elapsed().as_millis();
        // Long enough for a paste that must not happen (weather.wav would have played out too).
        std::thread::sleep(Duration::from_millis(5_000));
        let (fgs, _, _) = sampler.finish();
        let accepted_ms = clicked?;
        let was_discarded = discarded(&id);
        let st = page.state();
        let nothing_pasted = st.n == before.n && st.ta == before.ta;
        let rows_after = store.recent(1_000).map_err(|e| e.to_string())?.len();
        let no_row = rows_after == rows_before && log_count(&args.home, "dictation done") == done_before;
        let (focus_ok, focus) = page_kept_focus(&page, &fgs, "ta");
        Ok((
            was_discarded && nothing_pasted && no_row && focus_ok,
            format!(
                "× at ({x}, {y}) took the cursor after {accepted_ms} ms; the hands-free recording was discarded: {was_discarded} (logged {discard_ms} ms after the click); nothing pasted: {nothing_pasted}; no History row: {no_row}; {focus}"
            ),
        ))
    })();
    // If the click failed, hands-free is still recording and would paste later: stop it.
    if let Some(id) = hands_free_id()
        && !discarded(&id)
    {
        let _ = chord_tap(page.hwnd, 120, 0);
        std::thread::sleep(Duration::from_millis(1_500));
    }
    page.close();
    result
}
