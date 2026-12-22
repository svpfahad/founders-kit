import AppKit
import WebKit

struct SnapshotOptions {
    let output: URL
    let route: String
    let width: Int
    let height: Int
    /// auto follows the Mac.
    let appearance: AppearanceChoice
}

struct UsageError: Error {
    let message: String
}

struct LaunchOptions {
    var hidden = false
    var snapshot: SnapshotOptions?

    /// `--hidden`, or `--snapshot <png> [--route '#/home'] [--size 1440x900] [--appearance light|dark]`. Unknown arguments are ignored.
    static func parse(_ arguments: [String]) -> Result<LaunchOptions, UsageError> {
        var options = LaunchOptions()
        var output: String?
        var route = "#/home"
        var size = (1440, 900)
        var appearance = AppearanceChoice.auto
        var index = 0
        func value(after flag: String) -> Result<String, UsageError> {
            index += 1
            guard index < arguments.count else { return .failure(UsageError(message: "\(flag) needs a value")) }
            return .success(arguments[index])
        }
        while index < arguments.count {
            switch arguments[index] {
            case "--hidden":
                options.hidden = true
            case "--snapshot":
                switch value(after: "--snapshot") {
                case .success(let path): output = path
                case .failure(let error): return .failure(error)
                }
            case "--route":
                switch value(after: "--route") {
                case .success(let text):
                    guard Routes.isValidRoute(text) else { return .failure(UsageError(message: "--route must look like #/home")) }
                    route = text
                case .failure(let error): return .failure(error)
                }
            case "--size":
                switch value(after: "--size") {
                case .success(let text):
                    let parts = text.lowercased().split(separator: "x").compactMap { Int($0) }
                    guard parts.count == 2, (200...8000).contains(parts[0]), (200...8000).contains(parts[1]) else {
                        return .failure(UsageError(message: "--size must look like 1440x900"))
                    }
                    size = (parts[0], parts[1])
                case .failure(let error): return .failure(error)
                }
            case "--appearance":
                switch value(after: "--appearance") {
                case .success(let text):
                    guard let choice = AppearanceChoice(rawValue: text), choice != .auto else {
                        return .failure(UsageError(message: "--appearance must be light or dark"))
                    }
                    appearance = choice
                case .failure(let error): return .failure(error)
                }
            default:
                break
            }
            index += 1
        }
        if let output {
            let path = (output as NSString).expandingTildeInPath
            let url = URL(fileURLWithPath: path, relativeTo: URL(fileURLWithPath: FileManager.default.currentDirectoryPath))
            options.snapshot = SnapshotOptions(output: url.standardizedFileURL, route: route, width: size.0, height: size.1, appearance: appearance)
        }
        return .success(options)
    }
}

/// `--snapshot`: start (or borrow) the server, load one route, write a PNG, quit.
/// No menu-bar item, banners, shortcut or login item, and the calendar is never asked for, read or written.
final class SnapshotRunner: NSObject, NSApplicationDelegate {
    private static let timeLimit: TimeInterval = 36 // leaves room to stop the server within 40 s

    private let options: SnapshotOptions
    private let supervisor = ServerSupervisor(paths: HQPaths.current())
    private var environment: WebEnvironment?
    private var window: NSWindow?
    private var webView: WKWebView?
    private var policy: WebPolicy?
    private var mainFrameStatus = 0
    private var capturing = false
    private var finished = false

    init(options: SnapshotOptions) {
        self.options = options
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.timeLimit) { [weak self] in
            self?.fail("timed out after 40 s")
        }
        supervisor.onChange = { [weak self] state in self?.serverChanged(state) }
        supervisor.start()
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        fail("stopped before the snapshot was taken")
        return .terminateCancel // finish() exits once the server is stopped
    }

    private func serverChanged(_ state: ServerState) {
        switch state {
        case .ready(let token):
            guard webView == nil, let config = supervisor.config else { return }
            Task { await load(config: config, token: token) }
        case .failed(let error):
            fail(error.oneLine)
        case .starting, .restarting:
            break
        }
    }

    private func load(config: HQConfig, token: String) async {
        let environment = WebEnvironment(port: config.port)
        await environment.setToken(token)
        guard let url = environment.pageURL(route: options.route) else {
            fail("the route \(options.route) does not make a URL")
            return
        }
        let size = NSSize(width: options.width, height: options.height)
        // Placed on screen but behind other windows, and never made key, so it takes no focus.
        let frame = NSRect(origin: NSScreen.main?.visibleFrame.origin ?? .zero, size: size)
        let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = options.appearance.nsAppearance // nil: as the Mac is set
        window.backgroundColor = Palette.ground
        window.isReleasedWhenClosed = false
        window.ignoresMouseEvents = true
        window.collectionBehavior = [.transient, .ignoresCycle]

        let webView = environment.makeWebView()
        webView.frame = NSRect(origin: .zero, size: size)
        let policy = WebPolicy(environment: environment)
        policy.attach(to: webView)
        policy.onMainFrameStatus = { [weak self] status in self?.mainFrameStatus = status }
        policy.onFinish = { [weak self] _ in self?.pageLoaded() }
        policy.onFail = { [weak self] message in self?.fail("the page did not load: \(message)") }
        window.contentView = webView
        window.order(.below, relativeTo: 0)

        self.environment = environment
        self.window = window
        self.webView = webView
        self.policy = policy
        webView.load(URLRequest(url: url))
    }

    private func pageLoaded() {
        guard !capturing else { return }
        guard mainFrameStatus == 0 || (200..<400).contains(mainFrameStatus) else {
            fail("the page answered HTTP \(mainFrameStatus)")
            return
        }
        capturing = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            Task { await self?.capture() }
        }
    }

    private func capture() async {
        guard let webView, !finished else { return }
        let configuration = WKSnapshotConfiguration()
        configuration.rect = webView.bounds
        do {
            let image = try await webView.takeSnapshot(configuration: configuration)
            guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil),
                  let png = NSBitmapImageRep(cgImage: cgImage).representation(using: .png, properties: [:]) else {
                fail("the snapshot could not be turned into a PNG")
                return
            }
            try png.write(to: options.output, options: .atomic)
            finish(code: 0)
        } catch {
            fail("the snapshot failed: \(error.localizedDescription)")
        }
    }

    private func fail(_ message: String) {
        guard !finished else { return }
        FileHandle.standardError.write(Data("HQ snapshot failed: \(message)\n".utf8))
        finish(code: 1)
    }

    private func finish(code: Int32) {
        guard !finished else { return }
        finished = true
        supervisor.stop { exit(code) }
    }
}
