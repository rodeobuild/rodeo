// Opens an address a number of times in the system's WebKit, one fresh page each over one shared store, and prints what
// each page's window.log holds once its window.done settles. Used by run.cjs.
import Cocoa
import WebKit

let ask = """
for (let i = 0; i < 100 && !window.done; i++) await new Promise((r) => setTimeout(r, 50));
await window.done;
return JSON.stringify(window.log);
"""

final class Host: NSObject, NSApplicationDelegate, WKNavigationDelegate {
  let at = CommandLine.arguments[1], visits = Int(CommandLine.arguments[2])!
  let store = WKWebsiteDataStore.nonPersistent()
  var visit = 0
  var window: NSWindow!
  var web: WKWebView!

  func applicationDidFinishLaunching(_: Notification) {
    window = NSWindow(contentRect: .init(x: 40, y: 40, width: 300, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
    window.orderBack(nil)
    next()
  }

  func next() {
    if visit == visits { exit(0) }
    visit += 1
    let setup = WKWebViewConfiguration()
    setup.websiteDataStore = store
    // WebKit's own test switches: service workers in an app that isn't a browser, and timers at full speed behind other windows
    setup.preferences.setValue(true, forKey: "serviceWorkerEntitlementDisabledForTesting")
    web = WKWebView(frame: window.contentView!.bounds, configuration: setup)
    web.setValue(false, forKey: "windowOcclusionDetectionEnabled")
    web.navigationDelegate = self
    window.contentView!.subviews.forEach { $0.removeFromSuperview() }
    window.contentView!.addSubview(web)
    web.load(URLRequest(url: URL(string: "\(at)?release=\(visit)")!))
  }

  func webView(_ web: WKWebView, didFinish _: WKNavigation!) {
    web.callAsyncJavaScript(ask, arguments: [:], in: nil, in: .page) { result in
      print((try? result.get()) as? String ?? "\"\(result)\"")
      fflush(stdout)
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.next() }
    }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let host = Host()
app.delegate = host
let awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated], reason: "check")
DispatchQueue.main.asyncAfter(deadline: .now() + 120) { print("\"time up\""); exit(2) }
app.run()
_ = awake
