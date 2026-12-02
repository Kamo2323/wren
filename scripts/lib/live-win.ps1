# Window helpers for the live check (scripts/live-check.ps1, ticket 15). Dot-source it:
#   . scripts\lib\live-win.ps1
#   $h = [LiveWin]::MainWindow($wrenPid); [LiveWin]::SetClientSize($h, 1200, 800); [LiveWin]::Save($h, 'x.png')
# Nothing here sends keys or clicks to Windows: sizes are set with SetWindowPos, shots taken with PrintWindow.
Add-Type -AssemblyName System.Drawing
if (-not ('LiveWin' -as [type])) {
Add-Type @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class LiveWin {
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }

    // The main window of `pid`, shown or hidden: titled "...Wren", without WS_EX_NOACTIVATE.
    public static IntPtr MainWindow(uint pid) { return Find(pid, false); }
    // The recording popup of `pid`: the window with WS_EX_NOACTIVATE.
    public static IntPtr Popup(uint pid) { return Find(pid, true); }
    static IntPtr Find(uint pid, bool popup) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h, l) => {
            uint p; GetWindowThreadProcessId(h, out p);
            if (p != pid) return true;
            bool noAct = (GetWindowLong(h, -20) & 0x08000000) != 0;
            var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
            if (popup ? noAct : (!noAct && sb.ToString().EndsWith("Wren"))) { found = h; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }
    public static string Title(IntPtr h) { var sb = new StringBuilder(256); GetWindowText(h, sb, 256); return sb.ToString(); }
    // The visible frame (DWM extended frame bounds), without the invisible resize border.
    public static RECT Frame(IntPtr h) { RECT f; if (DwmGetWindowAttribute(h, 9, out f, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out f); return f; }
    public static string Client(IntPtr h) { RECT c; GetClientRect(h, out c); return (c.R - c.L) + "x" + (c.B - c.T); }
    // Resize so the client area (the page) is w x h physical pixels; keeps the top-left corner.
    public static void SetClientSize(IntPtr h, int w, int ht) {
        if (IsZoomed(h) || IsIconic(h)) ShowWindow(h, 9); // SW_RESTORE
        RECT r, c; GetWindowRect(h, out r); GetClientRect(h, out c);
        int dw = (r.R - r.L) - (c.R - c.L), dh = (r.B - r.T) - (c.B - c.T);
        SetWindowPos(h, IntPtr.Zero, 0, 0, w + dw, ht + dh, 0x0002 | 0x0004 | 0x0010); // NOMOVE | NOZORDER | NOACTIVATE
    }
    public static void MoveTo(IntPtr h, int x, int y) { SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, 0x0001 | 0x0004 | 0x0010); }
    // PrintWindow (PW_RENDERFULLCONTENT: WebView2 too), cropped to the visible frame. Returns the frame size.
    public static string Save(IntPtr h, string path) {
        RECT r; GetWindowRect(h, out r);
        int w = r.R - r.L, ht = r.B - r.T;
        using (var bmp = new Bitmap(w, ht, PixelFormat.Format32bppArgb)) {
            using (var g = Graphics.FromImage(bmp)) { IntPtr hdc = g.GetHdc(); PrintWindow(h, hdc, 2); g.ReleaseHdc(hdc); }
            RECT f = Frame(h);
            var crop = new Rectangle(f.L - r.L, f.T - r.T, f.R - f.L, f.B - f.T);
            Bitmap outBmp = (crop.Width > 0 && crop.Height > 0 && crop.Right <= w && crop.Bottom <= ht) ? bmp.Clone(crop, bmp.PixelFormat) : bmp;
            outBmp.Save(path, ImageFormat.Png);
            string size = outBmp.Width + "x" + outBmp.Height;
            if (outBmp != bmp) outBmp.Dispose();
            return size;
        }
    }
    public static string Hex(string path, int x, int y) {
        using (var b = new Bitmap(path)) { var c = b.GetPixel(x, y); return string.Format("#{0:x2}{1:x2}{2:x2}", c.R, c.G, c.B); }
    }
    // Caption colour DWM was asked for (DWMWA_CAPTION_COLOR = 35), as COLORREF 0x00BBGGRR; -1 if none.
    public static string CaptionAttr(IntPtr h) { int v; return DwmGetWindowAttribute(h, 35, out v, 4) == 0 ? string.Format("0x{0:x8}", v) : "n/a"; }
}
'@ -ReferencedAssemblies System.Drawing
}

function Get-LivePid([string]$Ctl) {
    $f = Join-Path $Ctl 'pid'
    if (-not (Test-Path $f)) { throw 'no test Wren launched (no pid file)' }
    return [uint32]((Get-Content $f -Raw).Trim())
}
function Get-LiveMain([string]$Ctl, [int]$Seconds = 60) {
    $p = Get-LivePid $Ctl
    $t0 = Get-Date
    do {
        $h = [LiveWin]::MainWindow($p)
        if ($h -ne [IntPtr]::Zero -and [LiveWin]::IsWindowVisible($h)) { return $h }
        Start-Sleep -Milliseconds 250
    } while (((Get-Date) - $t0).TotalSeconds -lt $Seconds)
    throw "the test Wren's main window did not show in $Seconds s"
}
