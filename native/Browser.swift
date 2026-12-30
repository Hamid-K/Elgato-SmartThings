import AppKit
import WebKit

// A single dashboard belongs to the plugin process. Closing the window hides it;
// only Disconnect clears this persistent WebKit profile.
final class DashboardWindow: NSObject, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate {
    private let store = WKWebsiteDataStore(forIdentifier: UUID(uuidString: "9FCBFAEC-1104-46CD-9436-05EC761BD297")!)
    private let home = URL(string: "https://my.smartthings.com/")!
    private let view: WKWebView
    private let window: NSWindow
    private var failed = false

    override init() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = store
        configuration.preferences.inactiveSchedulingPolicy = .none
        let bounds = NSRect(x: 0, y: 0, width: 1030, height: 720)
        view = WKWebView(frame: bounds, configuration: configuration)
        window = NSWindow(contentRect: bounds, styleMask: [.titled, .closable, .resizable, .miniaturizable],
                          backing: .buffered, defer: false)
        super.init()
        window.contentView = view
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        window.title = "SmartThingie — my.smartthings.com"
        view.navigationDelegate = self
        view.uiDelegate = self
        view.load(URLRequest(url: home))
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // Authentication may cross Samsung's identity providers. Never run the
        // dashboard adapter there; show the actual host, not a page-supplied title.
        guard action.request.url?.scheme == "https" else { decisionHandler(.cancel); return }
        if action.targetFrame == nil {
            decisionHandler(.cancel)
            webView.load(action.request)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        failed = false
        window.title = "SmartThingie — " + (webView.url?.host ?? "Loading")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed = true }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed = true }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed = true }

    private func send(_ line: String) {
        FileHandle.standardOutput.write(Data((line + "\n").utf8))
    }

    func receive(_ line: String) {
        guard let message = try? JSONDecoder().decode(Message.self, from: Data(line.utf8)) else {
            send("browser"); return
        }
        switch message.command {
        case "open":
            if failed || view.url == nil || (view.url?.host == home.host && !view.url!.path.hasPrefix("/location")) {
                failed = false
                view.load(URLRequest(url: home))
            }
            NSApp.activate()
            window.makeKeyAndOrderFront(nil)
            send("ok")
        case "disconnect":
            window.orderOut(nil)
            view.stopLoading()
            view.loadHTMLString("", baseURL: nil)
            store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {
                self.send("ok")
            }
        case "step":
            guard !failed, let code = message.code else { send("browser"); return }
            guard !view.isLoading, let url = view.url else { send("loading"); return }
            guard url.scheme == "https", url.host == home.host, url.port == nil || url.port == 443 else {
                send("login"); return
            }
            view.evaluateJavaScript(code, in: nil, in: .defaultClient) { result in
                if case .success(let value) = result, let response = value as? String { self.send(response) }
                else { self.send("browser") }
            }
        default: send("browser")
        }
    }
}

struct Message: Decodable { let command: String; let code: String? }

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let dashboard = DashboardWindow()
DispatchQueue.global(qos: .userInitiated).async {
    while let line = readLine() {
        DispatchQueue.main.async { dashboard.receive(line) }
    }
    DispatchQueue.main.async { app.terminate(nil) }
}
app.run()
