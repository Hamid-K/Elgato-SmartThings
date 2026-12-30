import AppKit
import WebKit

// Keep one live view through Stream Deck's stop/install/start sequence. Some
// logins last only for the lifetime of the browser, even with a persistent store.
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

    @MainActor
    func receive(_ line: String, adapter: String) async -> String {
        guard let message = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
              let command = message["command"] as? String else { return "browser" }
        switch command {
        case "open":
            if failed || view.url == nil || (view.url?.host == home.host && !view.url!.path.hasPrefix("/location")) {
                failed = false
                view.load(URLRequest(url: home))
            }
            NSApp.activate()
            window.makeKeyAndOrderFront(nil)
            return "ok"
        case "disconnect":
            window.orderOut(nil)
            view.stopLoading()
            view.loadHTMLString("", baseURL: nil)
            await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
            return "disconnected"
        case "step":
            guard !failed, let intent = message["intent"] as? [String: Any],
                  let kind = intent["type"] as? String, ["scan", "pin", "run", "verify"].contains(kind)
            else { return "browser" }
            guard !view.isLoading, let url = view.url else { return "loading" }
            guard url.scheme == "https", url.host == home.host, url.port == nil || url.port == 443 else {
                return "login"
            }
            // Only the installed adapter is code. IPC carries structured intents, not JavaScript.
            let result = try? await view.callAsyncJavaScript(adapter, arguments: ["intent": intent],
                                                            in: nil, contentWorld: .defaultClient)
            return result as? String ?? "browser"
        default: return "browser"
        }
    }
}

// The parent creates an owner-only directory. A lock keeps simultaneous launches
// from unlinking a live listener; a crash can leave a stale socket behind.
func listenForPlugin(_ path: String) -> Int32 {
    var address = sockaddr_un()
    let bytes = Array(path.utf8) + [0]
    guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { exit(1) }
    address.sun_family = sa_family_t(AF_UNIX)
    address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
    withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
    let lock = open(path + ".lock", O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0o600)
    guard lock >= 0, flock(lock, LOCK_EX | LOCK_NB) == 0 else { exit(1) }
    let listener = socket(AF_UNIX, SOCK_STREAM, 0)
    guard listener >= 0 else { exit(1) }
    var stale = stat()
    if lstat(path, &stale) == 0 {
        guard stale.st_uid == getuid(), (stale.st_mode & S_IFMT) == S_IFSOCK, unlink(path) == 0 else { exit(1) }
    }
    let size = socklen_t(address.sun_len)
    let bound = withUnsafePointer(to: &address) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(listener, $0, size) }
    }
    guard bound == 0, chmod(path, 0o600) == 0, listen(listener, 1) == 0 else { exit(1) }
    return listener
}

func serve(_ client: Int32, dashboard: DashboardWindow, script: URL) async -> Bool {
    let stream = FileHandle(fileDescriptor: client, closeOnDealloc: true)
    defer { try? stream.close() }
    // Read the new installation's adapter at each handoff, not on every poll.
    guard let source = try? String(contentsOf: script, encoding: .utf8) else { return true }
    let adapter = """
    if (location.origin !== 'https://my.smartthings.com') return 'login';
    \(source)
    return JSON.stringify(SmartThingie.step(intent));
    """
    do {
        for try await line in stream.bytes.lines {
            guard line.utf8.count <= 16_384 else { break }
            let response = await dashboard.receive(line, adapter: adapter)
            if response == "disconnected" {
                try? stream.write(contentsOf: Data("ok\n".utf8))
                return false
            }
            try stream.write(contentsOf: Data((response + "\n").utf8))
        }
    } catch {
        // A plugin can exit mid-request. Discard its reply; never replay it.
    }
    return true
}

guard CommandLine.arguments.count == 2 else { exit(1) }
let socketPath = CommandLine.arguments[1]
let directory = (socketPath as NSString).deletingLastPathComponent
var owner = stat()
guard socketPath.hasSuffix("/com.hamidk.smartthingie/browser-v1.sock"),
      lstat(directory, &owner) == 0, owner.st_uid == getuid(),
      (owner.st_mode & S_IFMT) == S_IFDIR, owner.st_mode & 0o077 == 0 else { exit(1) }
let script = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().appendingPathComponent("dashboard.js")
signal(SIGPIPE, SIG_IGN)
let listener = listenForPlugin(socketPath)
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let dashboard = DashboardWindow()
Task.detached {
    var ready = pollfd(fd: listener, events: Int16(POLLIN), revents: 0)
    while true {
        let count = poll(&ready, 1, 120_000)
        if count < 0 && errno == EINTR { continue }
        guard count > 0 else { break }
        let client = accept(listener, nil, nil)
        guard client >= 0 else { break }
        if !(await serve(client, dashboard: dashboard, script: script)) { break }
    }
    close(listener)
    unlink(socketPath)
    await MainActor.run { NSApp.terminate(nil) }
}
FileHandle.standardOutput.write(Data("ready\n".utf8))
app.run()
