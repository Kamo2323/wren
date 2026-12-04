// wk <url> <width> <height> <js-file> [out.png]
// Loads <url> in a WKWebView (the system WebKit the Tauri app uses) inside an off-screen window,
// runs <js-file> as an async function body, prints its JSON result, optionally snapshots the view.
import AppKit
import WebKit
let a = CommandLine.arguments
let url = URL(string: a[1])!, w = Double(a[2])!, h = Double(a[3])!
let js = try! String(contentsOfFile: a[4], encoding: .utf8)
let out = a.count > 5 ? a[5] : nil
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
class D: NSObject, WKNavigationDelegate {
  let view: WKWebView
  let win: NSWindow
  override init() {
    let cfg = WKWebViewConfiguration(); cfg.websiteDataStore = .nonPersistent()
    view = WKWebView(frame: NSRect(x: 0, y: 0, width: w, height: h), configuration: cfg)
    win = NSWindow(contentRect: NSRect(x: -5000, y: -5000, width: w, height: h), styleMask: [.borderless], backing: .buffered, defer: false)
    super.init()
    win.contentView = view
    win.orderFrontRegardless()
    view.navigationDelegate = self
    view.load(URLRequest(url: url))
  }
  func webView(_ v: WKWebView, didFinish n: WKNavigation!) {
    v.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
      switch r {
      case .success(let val):
        print(val as? String ?? String(describing: val))
      case .failure(let e): print("JS error:", e)
      }
      guard let out else { exit(0) }
      let c = WKSnapshotConfiguration()
      v.takeSnapshot(with: c) { img, _ in
        let rep = NSBitmapImageRep(data: img!.tiffRepresentation!)!
        try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
        exit(0)
      }
    }
  }
}
let d = D()
DispatchQueue.main.asyncAfter(deadline: .now() + 60) { print("timeout"); exit(1) }
app.run()
