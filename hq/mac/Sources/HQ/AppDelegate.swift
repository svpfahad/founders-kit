import AppKit
import WebKit

/// Ties the pieces together: server, main window, menu-bar item, badge, banners, shortcut, login item.
final class AppDelegate: NSObject, NSApplicationDelegate, WebEnvironmentDelegate, PageCommands {
    static let showNotification = Notification.Name("com.founderskit.hq.show")

    private let startHidden: Bool
    private let paths = HQPaths.current()
    private lazy var supervisor = ServerSupervisor(paths: paths)
    private let mainWindow = MainWindowController()
    private var environment: WebEnvironment?
    private var mainWebView: WKWebView?
    private var mainPolicy: WebPolicy?
    private var mainLoaded = false
    /// Cookie changes and page loads for the server's states, one after the other in the order the states came.
    private var serverWork: Task<Void, Never>?
    private var pendingRoute: String?
    private var statusItem: StatusItemController?
    private var poller: BadgePoller?
    private let banners = Banners()
    private let hotKey = HotKey()
    private var briefWindows: [BriefWindowController] = []
    private var calendar: CalendarExporter?
    /// A look sent by a page wins over the badge for a moment: the badge may still carry the old one.
    private var ignoreBadgeAppearanceUntil = Date.distantPast

    init(startHidden: Bool) {
        self.startHidden = startHidden
        super.init()
    }

    // MARK: Launch and quit

    func applicationDidFinishLaunching(_ notification: Notification) {
        AppAppearance.apply(AppAppearance.saved(), remember: false)
        let menus = Menus.build()
        NSApp.mainMenu = menus.main
        NSApp.windowsMenu = menus.window

        if !startHidden { mainWindow.present() }

        let statusItem = StatusItemController()
        statusItem.onOpenMain = { [weak self] in self?.showMain(route: nil) }
        self.statusItem = statusItem

        banners.onClick = { [weak self] in self?.showMain(route: "#/home") }
        banners.install()

        hotKey.onPress = { [weak self] in self?.shortcutPressed() }
        hotKey.set("ctrl+alt+space")

        let poller = BadgePoller { [weak self] in
            guard let self, let config = self.supervisor.config, let token = self.supervisor.token else { return nil }
            return (config, token)
        }
        poller.verify = { [weak self] in await self?.supervisor.confirmServer() ?? false }
        poller.onOutcome = { [weak self] outcome in self?.badgeArrived(outcome) }
        self.poller = poller

        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(didWake), name: NSWorkspace.didWakeNotification, object: nil)
        DistributedNotificationCenter.default().addObserver(
            self, selector: #selector(secondLaunch), name: Self.showNotification, object: nil)

        supervisor.onChange = { [weak self] state in self?.serverChanged(state) }
        supervisor.start()

        let log = supervisor.log
        let calendar = CalendarExporter(dataDir: paths.dataDir) { log.note("Calendar: \($0)") }
        self.calendar = calendar
        calendar.start()
        // A copy that starts hidden (at login) does not put the question on screen; it waits until a window opens.
        if !startHidden { calendar.askIfNotAsked() }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        calendar?.stop()
        guard supervisor.ownsServer else { return .terminateNow }
        supervisor.stop { NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    // Dock icon clicked.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showMain(route: nil)
        return true
    }

    @objc private func secondLaunch() { showMain(route: nil) }

    @objc private func didWake() {
        Task {
            await supervisor.refreshToken()
            await poller?.poll()
        }
    }

    // MARK: Server

    private func serverChanged(_ state: ServerState) {
        switch state {
        case .starting, .restarting:
            // The server is not running: the open page must not send its cookie to whatever answers next.
            afterEarlierServerWork { [weak self] in await self?.environment?.clearToken() }
            if !mainWindow.isShowingWeb { mainWindow.showStarting() }
        case .ready(let token):
            guard let config = supervisor.config else { return }
            afterEarlierServerWork { [weak self] in await self?.serverReady(config: config, token: token) }
        case .failed(let error):
            afterEarlierServerWork { [weak self] in await self?.environment?.clearToken() }
            mainWindow.showError(error,
                                 onRetry: { [weak self] in self?.supervisor.start() },
                                 onOpenLog: { [weak self] in self?.openLog() })
            mainLoaded = false
            mainWindow.present()
        }
    }

    /// Runs `work` once the work of every earlier server state has finished, so a cookie that was
    /// set for a new server is never removed by a slower step that belonged to the old one.
    private func afterEarlierServerWork(_ work: @escaping () async -> Void) {
        let earlier = serverWork
        serverWork = Task {
            await earlier?.value
            await work()
        }
    }

    private func serverReady(config: HQConfig, token: String) async {
        let environment = environmentFor(config: config)
        await environment.setToken(token)
        guard let webView = mainWebView else { return }
        if mainLoaded {
            webView.reload() // a restarted server or a new token
        } else if let url = environment.pageURL(route: pendingRoute ?? "#/home") {
            pendingRoute = nil
            webView.load(URLRequest(url: url))
            mainLoaded = true
        }
        mainWindow.showWeb(webView)
        statusItem?.attach(environment: environment)
        poller?.start()
        // Not awaited: a slow answer must not hold back the work of the server's next state.
        Task { [weak self] in await self?.poller?.poll() }
    }

    private func environmentFor(config: HQConfig) -> WebEnvironment {
        if let environment {
            if environment.port != config.port {
                environment.update(port: config.port)
                mainLoaded = false
            }
            return environment
        }
        let environment = WebEnvironment(port: config.port)
        environment.delegate = self
        let webView = environment.makeWebView()
        let policy = WebPolicy(environment: environment)
        policy.attach(to: webView)
        self.environment = environment
        self.mainWebView = webView
        self.mainPolicy = policy
        return environment
    }

    private func openLog() {
        let file = supervisor.log.file
        if FileManager.default.fileExists(atPath: file.path) {
            NSWorkspace.shared.open(file)
        } else {
            try? FileManager.default.createDirectory(at: paths.logDir, withIntermediateDirectories: true)
            NSWorkspace.shared.open(paths.logDir)
        }
    }

    // MARK: Badge

    private func badgeArrived(_ outcome: BadgePoller.Outcome) {
        switch outcome {
        case .badge(let badge):
            statusItem?.update(needs: badge.needs, engineRunning: badge.engine == "running")
            banners.consider(badge)
            hotKey.set(badge.settings.shortcut)
            if let text = badge.settings.appearance, let choice = AppearanceChoice(rawValue: text),
               Date() >= ignoreBadgeAppearanceUntil {
                AppAppearance.apply(choice)
            }
            LoginItem.sync(openAtLogin: badge.settings.openAtLogin)
        case .unauthorized:
            Task { await supervisor.refreshToken() }
        case .unreachable:
            supervisor.serverSeemsDown()
        case .unreadable:
            break
        }
    }

    // MARK: Windows

    func showMain(route: String?) {
        mainWindow.present()
        calendar?.askIfNotAsked()
        guard let route, Routes.isValidRoute(route) else { return }
        if mainLoaded, let webView = mainWebView {
            // The route passed the check above, so it is safe inside a JS string.
            webView.evaluateJavaScript("location.hash = '\(route)'")
        } else {
            pendingRoute = route
        }
    }

    private func shortcutPressed() {
        showMain(route: nil)
        guard mainLoaded else { return }
        mainWebView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('hq:command-bar'))")
    }

    private func openBrief(id: String) {
        guard let environment, let url = environment.briefURL(id: id) else { return }
        let controller = BriefWindowController(environment: environment, url: url)
        controller.onClose = { [weak self] closed in
            self?.briefWindows.removeAll { $0 === closed }
        }
        briefWindows.append(controller)
        NSApp.activate()
        controller.showWindow(nil)
    }

    // MARK: WebEnvironmentDelegate

    func webOpenBrief(id: String) { openBrief(id: id) }
    func webShowMain(route: String?) {
        statusItem?.closePanel()
        showMain(route: route)
    }
    func webClosePanel() { statusItem?.closePanel() }
    func webCalendarAccess() { calendar?.askOrOpenSettings() }
    func webSetAppearance(_ choice: AppearanceChoice) {
        ignoreBadgeAppearanceUntil = Date().addingTimeInterval(10)
        AppAppearance.apply(choice)
    }

    // MARK: View menu

    private var activeWebView: WKWebView? {
        if let brief = briefWindows.first(where: { $0.window?.isKeyWindow == true }) { return brief.activeWebView }
        return mainWindow.isShowingWeb ? mainWebView : nil
    }

    @objc func reloadPage(_ sender: Any?) {
        if activeWebView === mainWebView, !mainLoaded { return }
        activeWebView?.reload()
    }

    @objc func actualSize(_ sender: Any?) { activeWebView?.pageZoom = 1 }
    @objc func zoomIn(_ sender: Any?) { zoom(by: 1.1) }
    @objc func zoomOut(_ sender: Any?) { zoom(by: 1 / 1.1) }

    private func zoom(by factor: CGFloat) {
        guard let webView = activeWebView else { return }
        webView.pageZoom = min(max(webView.pageZoom * factor, 0.5), 3)
    }
}

enum SingleInstance {
    /// True when another normal copy of HQ runs: it is asked to show its window, and this copy should exit.
    static func handOffToRunningCopy() -> Bool {
        let me = ProcessInfo.processInfo.processIdentifier
        let others = NSRunningApplication.runningApplications(withBundleIdentifier: "com.founderskit.hq")
            .filter { $0.processIdentifier != me && $0.activationPolicy == .regular }
        guard let first = others.first else { return false }
        DistributedNotificationCenter.default().postNotificationName(
            AppDelegate.showNotification, object: nil, userInfo: nil, deliverImmediately: true)
        first.activate()
        return true
    }
}
