import AppKit
import WebKit

/// What the pages can ask of the app.
protocol WebEnvironmentDelegate: AnyObject {
    func webOpenBrief(id: String)
    func webShowMain(route: String?)
    func webClosePanel()
    func webCalendarAccess()
    func webSetAppearance(_ choice: AppearanceChoice)
}

/// `MacMessage` from shared/types.ts, checked.
enum MacMessage {
    /// The link as the page sent it. `ExternalLinks` decides what happens to it.
    case openURL(String)
    case openBrief(id: String)
    case showMain(route: String?)
    case closePanel
    case calendarAccess
    case appearance(AppearanceChoice)

    init?(body: Any) {
        guard let dict = body as? [String: Any], let type = dict["type"] as? String else { return nil }
        switch type {
        case "open-url":
            guard let text = dict["url"] as? String else { return nil }
            self = .openURL(text)
        case "open-brief":
            guard let id = dict["id"] as? String, Routes.isValidBriefID(id) else { return nil }
            self = .openBrief(id: id)
        case "show-main":
            let route = dict["route"] as? String
            self = .showMain(route: route.flatMap { Routes.isValidRoute($0) ? $0 : nil })
        case "close-panel":
            self = .closePanel
        case "calendar-access":
            self = .calendarAccess
        case "appearance":
            guard let text = dict["value"] as? String, let choice = AppearanceChoice(rawValue: text) else { return nil }
            self = .appearance(choice)
        default:
            return nil
        }
    }
}

/// Shared by every web view: one cookie store, one origin, one message handler.
final class WebEnvironment: NSObject {
    static let cookieName = "hq_session"

    private(set) var port: Int
    private(set) var token: String?
    let dataStore = WKWebsiteDataStore.nonPersistent()
    weak var delegate: WebEnvironmentDelegate?
    private lazy var bridge = ScriptBridge(environment: self)

    init(port: Int) {
        self.port = port
    }

    var origin: String { "http://127.0.0.1:\(port)" }

    /// "#/home" -> http://127.0.0.1:<port>/#/home
    func pageURL(route: String) -> URL? { URL(string: "\(origin)/\(route)") }
    func briefURL(id: String) -> URL? {
        guard Routes.isValidBriefID(id) else { return nil }
        return URL(string: "\(origin)/api/briefs/\(id)")
    }

    func update(port: Int) { self.port = port }

    /// Puts the session cookie into the shared store. Await it before loading a page.
    func setToken(_ token: String) async {
        self.token = token
        let properties: [HTTPCookiePropertyKey: Any] = [
            .name: Self.cookieName,
            .value: token,
            .domain: "127.0.0.1",
            .path: "/",
            .sameSitePolicy: HTTPCookieStringPolicy.sameSiteStrict,
            HTTPCookiePropertyKey("HttpOnly"): "TRUE",
        ]
        guard let cookie = HTTPCookie(properties: properties) else { return }
        await dataStore.httpCookieStore.setCookie(cookie)
    }

    /// Takes the session cookie out of the store, so an open page cannot send it to whatever
    /// program answers on HQ's port while HQ's own server is not known to be running.
    func clearToken() async {
        token = nil
        let store = dataStore.httpCookieStore
        for cookie in await store.allCookies() where cookie.name == Self.cookieName {
            await store.deleteCookie(cookie)
        }
    }

    func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = dataStore
        configuration.applicationNameForUserAgent = "HQ-Mac/1.0"
        configuration.userContentController.add(bridge, name: "hq")
        let webView = HQWebView(frame: .zero, configuration: configuration)
        webView.setValue(false, forKey: "drawsBackground") // no white flash before the page paints: the window's ground shows
        webView.refreshGround()
        webView.allowsBackForwardNavigationGestures = false
        return webView
    }

    // MARK: Origin checks

    enum Destination {
        case ours
        case web(URL)
        case blankFrame
        case refused
    }

    func classify(_ url: URL) -> Destination {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "http", url.host() == "127.0.0.1", (url.port ?? 80) == port {
            return .ours
        }
        if scheme == "http" || scheme == "https" {
            return url.host()?.isEmpty == false ? .web(url) : .refused
        }
        if scheme == "about", url.absoluteString == "about:blank" || url.absoluteString == "about:srcdoc" {
            return .blankFrame
        }
        return .refused
    }

    func isOurs(_ origin: WKSecurityOrigin) -> Bool {
        origin.protocol == "http" && origin.host == "127.0.0.1" && origin.port == port
    }

    /// The brief id when `url` is /api/briefs/<id> on our origin.
    func briefID(in url: URL) -> String? {
        guard case .ours = classify(url) else { return nil }
        let parts = url.path().split(separator: "/").map(String.init)
        guard parts.count == 3, parts[0] == "api", parts[1] == "briefs", Routes.isValidBriefID(parts[2]) else { return nil }
        return parts[2]
    }

    fileprivate func handle(_ message: MacMessage) {
        switch message {
        case .openURL(let text): ExternalLinks.open(text)
        case .openBrief(let id): delegate?.webOpenBrief(id: id)
        case .showMain(let route): delegate?.webShowMain(route: route)
        case .closePanel: delegate?.webClosePanel()
        case .calendarAccess: delegate?.webCalendarAccess()
        case .appearance(let choice): delegate?.webSetAppearance(choice)
        }
    }
}

/// `window.webkit.messageHandlers.hq`. Messages from frames on other origins are dropped.
private final class ScriptBridge: NSObject, WKScriptMessageHandler {
    weak var environment: WebEnvironment?

    init(environment: WebEnvironment) {
        self.environment = environment
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let environment, environment.isOurs(message.frameInfo.securityOrigin),
              let parsed = MacMessage(body: message.body) else { return }
        environment.handle(parsed)
    }
}

/// Navigation policy and page events for one web view. Keep a strong reference: WebKit holds it weakly.
final class WebPolicy: NSObject, WKNavigationDelegate, WKUIDelegate {
    private weak var environment: WebEnvironment?
    var onFinish: ((WKWebView) -> Void)?
    var onFail: ((String) -> Void)?
    var onMainFrameStatus: ((Int) -> Void)?

    init(environment: WebEnvironment) {
        self.environment = environment
    }

    func attach(to webView: WKWebView) {
        webView.navigationDelegate = self
        webView.uiDelegate = self
    }

    // Only our origin loads inside. Other web links go to the default browser, after a question
    // when HQ does not know the site (ExternalLinks); other schemes are refused.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let environment, let url = action.request.url else { return .cancel }
        if action.shouldPerformDownload { return .cancel }
        switch environment.classify(url) {
        case .ours:
            return .allow
        case .web(let external):
            let isMainFrame = action.targetFrame?.isMainFrame ?? true
            if isMainFrame || action.navigationType == .linkActivated {
                ExternalLinks.open(external.absoluteString)
            }
            return .cancel
        case .blankFrame:
            return action.targetFrame?.isMainFrame == false ? .allow : .cancel
        case .refused:
            return .cancel
        }
    }

    // Nothing is saved to disk: what WebKit cannot show is dropped.
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse {
            onMainFrameStatus?(http.statusCode)
        }
        return response.canShowMIMEType ? .allow : .cancel
    }

    // window.open and target=_blank.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let environment, let url = action.request.url else { return nil }
        if let id = environment.briefID(in: url) {
            environment.delegate?.webOpenBrief(id: id)
            return nil
        }
        switch environment.classify(url) {
        case .web(let external):
            ExternalLinks.open(external.absoluteString)
        case .ours:
            let route = url.fragment().map { "#" + $0 }
            environment.delegate?.webShowMain(route: route.flatMap { Routes.isValidRoute($0) ? $0 : nil })
        case .blankFrame, .refused:
            break
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        onFinish?(webView)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        report(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        report(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    private func report(_ error: Error) {
        let nsError = error as NSError
        // Cancelled by our own policy, or replaced by a newer load.
        if nsError.domain == NSURLErrorDomain, nsError.code == NSURLErrorCancelled { return }
        if nsError.domain == "WebKitErrorDomain", nsError.code == 102 { return }
        onFail?(error.localizedDescription)
    }

    // alert() and confirm(), which WebKit ignores without a UI delegate.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.runModal()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        return alert.runModal() == .alertFirstButtonReturn
    }
}

/// The second window that shows a brief PDF.
final class BriefWindowController: NSWindowController, NSWindowDelegate {
    private let webView: WKWebView
    private let policy: WebPolicy
    var onClose: ((BriefWindowController) -> Void)?

    init(environment: WebEnvironment, url: URL) {
        webView = environment.makeWebView()
        policy = WebPolicy(environment: environment)
        let visible = NSScreen.main?.visibleFrame.size ?? NSSize(width: 900, height: 1100)
        let size = NSSize(width: min(900, visible.width - 40), height: min(1100, visible.height - 40))
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.title = "Brief"
        window.blendTitleBarWithPage()
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 480, height: 480)
        super.init(window: window)
        window.delegate = self
        policy.attach(to: webView)
        window.contentView = webView
        window.center()
        webView.load(URLRequest(url: url))
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    var activeWebView: WKWebView { webView }

    func windowWillClose(_ notification: Notification) {
        onClose?(self)
    }
}
