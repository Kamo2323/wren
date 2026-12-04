//! Windows: the main window has no title bar. The page draws minimise, maximise and close itself
//! (`src/components/WindowControls.tsx`). This module holds the native half:
//!
//! - `undecorate` takes the native frame off the main window. Tauri keeps the shadow, Windows 11's
//!   rounded corners and resizing (its `undecorated_resizing` window along the top edge).
//! - Snap Layouts, the layout picker Windows 11 shows over a maximise button, appears only where a hit
//!   test answers `HTMAXBUTTON`. The page's button sits in WebView2, whose windows belong to another
//!   process and answer `HTCLIENT`. So an invisible child window of Wren's own, placed over the page's
//!   maximise button (`set_max_button_rect`), answers `HTMAXBUTTON`, takes the button's clicks, and tells
//!   the page when it is hovered or pressed (`MAX_STATE_EVENT`) so the page can draw those states.
//!   Keyboard focus and Enter never reach it: they go to the page's button as usual.
//! - Tauri resizes the top edge through a thin window of its own along it, which answers "top" all
//!   the way along. `fix_top_corners` makes its two ends answer "top-left" and "top-right", so the top
//!   corners resize diagonally like every other corner.

/// Event to the main window: `{ hover, pressed }` of the native maximise hit area.
pub const MAX_STATE_EVENT: &str = "main://max-button";

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub struct MaxState {
    pub hover: bool,
    pub pressed: bool,
}

/// The page's maximise button moved, or went (`None`). Ignored off Windows.
#[tauri::command]
pub fn set_max_button_rect(window: tauri::WebviewWindow, rect: Option<CssRect>) {
    #[cfg(windows)]
    native::place(&window, rect);
    #[cfg(not(windows))]
    let _ = (window, rect);
}

/// A box in the page's CSS pixels, as `getBoundingClientRect` gives it.
#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize)]
pub struct CssRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A box in the window's client area, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PxRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// The page box `css` in physical pixels at `scale`, rounded outwards so it covers every pixel the button
/// paints, and clipped to the client area `client` (width, height). `None` when nothing is left.
pub fn native_rect(css: CssRect, scale: f64, client: (i32, i32)) -> Option<PxRect> {
    let edges = [css.x, css.y, css.x + css.w, css.y + css.h].map(|v| v * scale);
    if !scale.is_finite() || scale <= 0.0 || edges.iter().any(|v| !v.is_finite()) {
        return None;
    }
    let left = (edges[0].floor() as i32).max(0);
    let top = (edges[1].floor() as i32).max(0);
    let right = (edges[2].ceil() as i32).min(client.0);
    let bottom = (edges[3].ceil() as i32).min(client.1);
    (right > left && bottom > top).then_some(PxRect { x: left, y: top, w: right - left, h: bottom - top })
}

/// Win32 hit-test codes (WinUser.h), here so the maths below is testable on every system.
pub const HT_TOP: u32 = 12;
pub const HT_TOPLEFT: u32 = 13;
pub const HT_TOPRIGHT: u32 = 14;

/// Along the window's top edge, `x` px from its left in a window `width` px wide: the first and last
/// `corner` px resize diagonally, the rest straight up.
pub fn top_edge_hit(x: i32, width: i32, corner: i32) -> u32 {
    if x < corner {
        HT_TOPLEFT
    } else if x >= width - corner {
        HT_TOPRIGHT
    } else {
        HT_TOP
    }
}

#[cfg(windows)]
pub use native::{attach, undecorate};

#[cfg(windows)]
mod native {
    use super::{native_rect, CssRect, MaxState, MAX_STATE_EVENT};
    use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
    use std::sync::OnceLock;
    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use super::{top_edge_hit, HT_TOP};
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, FindWindowExW, GetClientRect, GetParent, GetWindowRect, IsZoomed,
        PostMessageW, RegisterClassExW,
        SetWindowPos, HTMAXBUTTON, HWND_TOP, SC_MAXIMIZE, SC_RESTORE, SWP_HIDEWINDOW, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_SHOWWINDOW, WINDOW_EX_STYLE, WM_ERASEBKGND,
        WM_NCHITTEST, WM_NCLBUTTONDBLCLK, WM_NCLBUTTONDOWN, WM_NCLBUTTONUP, WM_NCMOUSELEAVE, WM_NCMOUSEMOVE,
        WM_SYSCOMMAND, WNDCLASSEXW, WS_CHILD, WS_CLIPSIBLINGS,
    };

    /// The hit area's window, once made (0 before).
    static HIT: AtomicIsize = AtomicIsize::new(0);
    static HOVER: AtomicBool = AtomicBool::new(false);
    static PRESSED: AtomicBool = AtomicBool::new(false);
    static APP: OnceLock<AppHandle> = OnceLock::new();
    static TOP_CORNERS: AtomicBool = AtomicBool::new(false);

    fn hwnd_of(win: &WebviewWindow) -> Option<HWND> {
        win.hwnd().ok().map(|h| HWND(h.0))
    }

    /// Takes the native frame (title bar, its icon and buttons) off `win`. Call before it is first shown.
    pub fn undecorate(win: &WebviewWindow) {
        if let Err(err) = win.set_decorations(false) {
            tracing::warn!(error = %err, "cannot take the title bar off the main window");
        }
    }

    /// Makes the maximise hit area over `win`, hidden until the page sends its button's box.
    pub fn attach(win: &WebviewWindow) {
        let _ = APP.set(win.app_handle().clone());
        let Some(parent) = hwnd_of(win) else { return };
        unsafe {
            let instance = GetModuleHandleW(None).ok().map(|h| h.into());
            let class = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(hit_proc),
                hInstance: instance.unwrap_or_default(),
                lpszClassName: w!("WrenMaxButton"),
                ..Default::default()
            };
            RegisterClassExW(&class);
            match CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                w!("WrenMaxButton"),
                w!(""),
                WS_CHILD | WS_CLIPSIBLINGS,
                0,
                0,
                0,
                0,
                Some(parent),
                None,
                instance,
                None,
            ) {
                Ok(hit) => HIT.store(hit.0 as isize, Ordering::SeqCst),
                Err(err) => tracing::warn!(error = %err, "cannot make the maximise hit area; Snap Layouts won't show"),
            }
        }
    }

    pub fn place(win: &WebviewWindow, rect: Option<CssRect>) {
        let scale = win.scale_factor().unwrap_or(1.0);
        let (Some(parent), hit) = (hwnd_of(win), HIT.load(Ordering::SeqCst)) else { return };
        if hit == 0 {
            return;
        }
        let parent = parent.0 as isize;
        // Window calls from the thread that owns the windows.
        let _ = win.run_on_main_thread(move || unsafe {
            let (parent, hit) = (HWND(parent as _), HWND(hit as _));
            let mut client = RECT::default();
            let _ = GetClientRect(parent, &mut client);
            let px = rect.and_then(|r| native_rect(r, scale, (client.right, client.bottom)));
            let flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER;
            let _ = match px {
                Some(p) => SetWindowPos(hit, Some(HWND_TOP), p.x, p.y, p.w, p.h, flags | SWP_SHOWWINDOW),
                None => SetWindowPos(hit, None, 0, 0, 0, 0, flags | SWP_NOMOVE | SWP_NOSIZE | SWP_HIDEWINDOW),
            };
            if px.is_none() {
                set_state(false, false);
            }
            // Tauri makes its top-edge window when the frame comes off, so by the time the page has
            // laid out its buttons it's there.
            if !TOP_CORNERS.load(Ordering::SeqCst) {
                fix_top_corners(parent);
            }
        });
    }

    /// Hooks Tauri's top-edge resize window (`TAURI_DRAG_RESIZE_BORDERS`, tauri-runtime-wry's
    /// undecorated_resizing.rs) so its ends resize diagonally.
    fn fix_top_corners(parent: HWND) {
        let Ok(strip) = (unsafe { FindWindowExW(Some(parent), None, w!("TAURI_DRAG_RESIZE_BORDERS"), None) }) else {
            return;
        };
        if unsafe { SetWindowSubclass(strip, Some(top_corners_proc), 0x5752_454E, 0) }.as_bool() {
            TOP_CORNERS.store(true, Ordering::SeqCst);
        }
    }

    /// What a screen point on Tauri's top-edge window should resize: top, top-left or top-right.
    fn top_hit(strip: HWND, lparam: LPARAM) -> u32 {
        let x = (lparam.0 & 0xFFFF) as i16 as i32;
        let mut r = RECT::default();
        let _ = unsafe { GetWindowRect(strip, &mut r) };
        // 16 px at 100 % scaling: about where Windows' own frames switch to the diagonal cursor.
        let corner = (16 * unsafe { GetDpiForWindow(strip) }.max(96) / 96) as i32;
        top_edge_hit(x - r.left, r.right - r.left, corner)
    }

    unsafe extern "system" fn top_corners_proc(
        strip: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        match msg {
            WM_NCHITTEST => {
                let hit = unsafe { DefSubclassProc(strip, msg, wparam, lparam) };
                // Tauri answers HTTOP along the whole edge (and nothing while maximised or not resizable).
                if hit.0 as u32 == HT_TOP {
                    return LRESULT(top_hit(strip, lparam) as isize);
                }
                hit
            }
            // Tauri starts a plain top resize on any press; at the ends, start the diagonal one instead.
            WM_NCLBUTTONDOWN if wparam.0 as u32 != HT_TOP && wparam.0 as u32 == top_hit(strip, lparam) => {
                if let Ok(parent) = unsafe { GetParent(strip) } {
                    let _ = unsafe { PostMessageW(Some(parent), WM_NCLBUTTONDOWN, wparam, lparam) };
                }
                LRESULT(0)
            }
            _ => unsafe { DefSubclassProc(strip, msg, wparam, lparam) },
        }
    }

    fn set_state(hover: bool, pressed: bool) {
        let hover_changed = HOVER.swap(hover, Ordering::SeqCst) != hover;
        let pressed_changed = PRESSED.swap(pressed, Ordering::SeqCst) != pressed;
        if hover_changed || pressed_changed {
            if let Some(app) = APP.get() {
                let _ = app.emit_to(crate::tray::MAIN_LABEL, MAX_STATE_EVENT, MaxState { hover, pressed });
            }
        }
    }

    /// The mouse is over the hit area: shows the hover, and asks Windows for WM_NCMOUSELEAVE when it goes,
    /// which takes the hover off again. Asked on every entry, as Windows forgets after each leave.
    fn hover(hit: HWND, pressed: bool) {
        if !HOVER.load(Ordering::SeqCst) {
            let mut track = TRACKMOUSEEVENT {
                cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                dwFlags: TME_LEAVE | TME_NONCLIENT,
                hwndTrack: hit,
                dwHoverTime: 0,
            };
            let _ = unsafe { TrackMouseEvent(&mut track) };
        }
        set_state(true, pressed);
    }

    unsafe extern "system" fn hit_proc(hit: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_NCHITTEST => return LRESULT(HTMAXBUTTON as isize),
            // Paints nothing: the page's button shows through.
            WM_ERASEBKGND => return LRESULT(1),
            WM_NCMOUSEMOVE => {
                hover(hit, PRESSED.load(Ordering::SeqCst));
                return LRESULT(0);
            }
            WM_NCMOUSELEAVE => {
                set_state(false, false);
                return LRESULT(0);
            }
            // The class has no CS_DBLCLKS, so a double-click arrives as two presses; this is belt and braces.
            WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK => {
                hover(hit, true);
                return LRESULT(0);
            }
            WM_NCLBUTTONUP => {
                let was_pressed = PRESSED.load(Ordering::SeqCst);
                hover(hit, false);
                if was_pressed {
                    if let Ok(parent) = unsafe { GetParent(hit) } {
                        let cmd = if unsafe { IsZoomed(parent) }.as_bool() { SC_RESTORE } else { SC_MAXIMIZE };
                        let _ = unsafe { PostMessageW(Some(parent), WM_SYSCOMMAND, WPARAM(cmd as usize), LPARAM(0)) };
                    }
                }
                return LRESULT(0);
            }
            _ => {}
        }
        unsafe { DefWindowProcW(hit, msg, wparam, lparam) }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    fn permissions() -> Vec<String> {
        let cap: Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        cap["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str().map(String::from)).collect()
    }

    #[test]
    fn the_buttons_page_box_becomes_whole_window_pixels_that_cover_it() {
        // The maximise button at the top right of a 1200 px wide page, at 125 % scaling.
        let r = super::native_rect(super::CssRect { x: 1108.0, y: 0.0, w: 46.0, h: 48.0 }, 1.25, (1500, 1000));
        assert_eq!(r, Some(super::PxRect { x: 1385, y: 0, w: 58, h: 60 }));
        // 150 %: edges on half pixels round outwards.
        let r = super::native_rect(super::CssRect { x: 10.5, y: 0.0, w: 46.0, h: 48.0 }, 1.5, (1800, 1200));
        assert_eq!(r, Some(super::PxRect { x: 15, y: 0, w: 70, h: 72 }));
    }

    #[test]
    fn a_box_off_the_window_or_empty_gives_no_hit_area() {
        let r = super::native_rect(super::CssRect { x: 1180.0, y: -4.0, w: 46.0, h: 48.0 }, 1.0, (1200, 800));
        assert_eq!(r, Some(super::PxRect { x: 1180, y: 0, w: 20, h: 44 }), "clipped to the window");
        assert_eq!(super::native_rect(super::CssRect { x: 0.0, y: 0.0, w: 0.0, h: 48.0 }, 1.0, (1200, 800)), None);
        assert_eq!(super::native_rect(super::CssRect { x: 1300.0, y: 0.0, w: 46.0, h: 48.0 }, 1.0, (1200, 800)), None);
        assert_eq!(super::native_rect(super::CssRect { x: f64::NAN, y: 0.0, w: 46.0, h: 48.0 }, 1.0, (1200, 800)), None);
    }

    #[test]
    fn the_ends_of_the_top_edge_resize_diagonally() {
        use super::{top_edge_hit, HT_TOP, HT_TOPLEFT, HT_TOPRIGHT};
        // A 1200 px wide window, corners 16 px along the top edge.
        assert_eq!(top_edge_hit(0, 1200, 16), HT_TOPLEFT);
        assert_eq!(top_edge_hit(15, 1200, 16), HT_TOPLEFT);
        assert_eq!(top_edge_hit(16, 1200, 16), HT_TOP);
        assert_eq!(top_edge_hit(600, 1200, 16), HT_TOP);
        assert_eq!(top_edge_hit(1183, 1200, 16), HT_TOP);
        assert_eq!(top_edge_hit(1184, 1200, 16), HT_TOPRIGHT);
        assert_eq!(top_edge_hit(1199, 1200, 16), HT_TOPRIGHT);
    }

    #[test]
    fn the_page_may_minimise_maximise_and_close_the_window() {
        let perms = permissions();
        for p in ["core:window:allow-minimize", "core:window:allow-toggle-maximize", "core:window:allow-close"] {
            assert!(perms.iter().any(|x| x == p), "{p} missing from {perms:?}");
        }
    }
}
