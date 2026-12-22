import AppKit
import WebKit

/// "HQ 7" in the menu bar. A click opens the panel; a right-click opens Open HQ / Quit HQ.
final class StatusItemController: NSObject, NSPopoverDelegate {
    private static let panelWidth: CGFloat = 320
    private static let panelMaxHeight: CGFloat = 520
    private static let panelMinHeight: CGFloat = 120

    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let popover = NSPopover()
    private var environment: WebEnvironment?
    private var webView: WKWebView?
    private var policy: WebPolicy?

    var onOpenMain: (() -> Void)?

    override init() {
        super.init()
        popover.behavior = .transient
        popover.animates = false
        popover.delegate = self
        popover.contentSize = NSSize(width: Self.panelWidth, height: 360)
        if let button = item.button {
            button.target = self
            button.action = #selector(clicked(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }
        update(needs: 0, engineRunning: true)
    }

    func attach(environment: WebEnvironment) {
        guard self.environment !== environment else { return }
        self.environment = environment
        let webView = environment.makeWebView()
        let policy = WebPolicy(environment: environment)
        policy.attach(to: webView)
        policy.onFinish = { [weak self] webView in self?.fitHeight(of: webView) }
        let controller = NSViewController()
        controller.view = webView
        popover.contentViewController = controller
        self.webView = webView
        self.policy = policy
    }

    func update(needs: Int, engineRunning: Bool) {
        let font = NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .medium)
        let title = NSMutableAttributedString(
            string: needs > 0 ? "HQ \(needs)" : "HQ",
            attributes: [.font: font, .foregroundColor: NSColor.labelColor]
        )
        if !engineRunning {
            title.append(NSAttributedString(string: " ●", attributes: [
                .font: NSFont.systemFont(ofSize: 8),
                .foregroundColor: Palette.critical,
                .baselineOffset: 2,
            ]))
        }
        item.button?.attributedTitle = title
        item.button?.toolTip = engineRunning ? "HQ" : "HQ: the engine is not running"
    }

    func closePanel() {
        if popover.isShown { popover.performClose(nil) }
    }

    @objc private func clicked(_ sender: NSStatusBarButton) {
        let event = NSApp.currentEvent
        if event?.type == .rightMouseUp || event?.modifierFlags.contains(.control) == true {
            showMenu()
        } else {
            togglePanel()
        }
    }

    private func togglePanel() {
        if popover.isShown {
            popover.performClose(nil)
            return
        }
        guard let environment, environment.token != nil, let webView, let button = item.button,
              let url = environment.pageURL(route: "#/menubar") else {
            onOpenMain?()
            return
        }
        // Fresh every time it opens.
        webView.load(URLRequest(url: url))
        NSApp.activate()
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
    }

    private func showMenu() {
        let menu = NSMenu()
        let open = NSMenuItem(title: "Open HQ", action: #selector(openMain), keyEquivalent: "")
        open.target = self
        menu.addItem(open)
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Quit HQ", action: #selector(NSApplication.terminate(_:)), keyEquivalent: ""))
        item.menu = menu
        item.button?.performClick(nil)
        item.menu = nil
    }

    @objc private func openMain() { onOpenMain?() }

    /// As tall as the page, up to 520. Measured again shortly after, for content that loads late.
    private func fitHeight(of webView: WKWebView) {
        for delay in [0.0, 0.5, 1.5] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self, weak webView] in
                guard let self, let webView, self.popover.isShown else { return }
                let script = "Math.ceil(document.documentElement.getBoundingClientRect().height || document.body.scrollHeight)"
                webView.evaluateJavaScript(script) { [weak self] result, _ in
                    guard let self, let height = (result as? NSNumber)?.doubleValue, height > 0 else { return }
                    let clamped = min(max(CGFloat(height), Self.panelMinHeight), Self.panelMaxHeight)
                    if abs(self.popover.contentSize.height - clamped) > 1 {
                        self.popover.contentSize = NSSize(width: Self.panelWidth, height: clamped)
                    }
                }
            }
        }
    }
}
