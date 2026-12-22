import AppKit
import WebKit

enum Palette {
    /// The page's own ground: warm paper in the light look, near-black in the dark look.
    static let ground = NSColor(name: "HQGround") { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(hex: 0x161514) : NSColor(hex: 0xF6F4EF)
    }
    static let iconGround = NSColor(hex: 0x12141A)
    static let accent = NSColor(hex: 0x8EA2FF)
    static let critical = NSColor(hex: 0xFF6B5E)
}

extension NSColor {
    nonisolated convenience init(hex: UInt32) {
        self.init(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
                  green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255,
                  alpha: 1)
    }
}

/// The main window: "Starting HQ…", the error view, or the web view.
final class MainWindowController: NSWindowController, NSWindowDelegate {
    private static let autosaveName = "HQMainWindow"
    private(set) var webView: WKWebView?

    init() {
        let visible = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1440, height: 900)
        let size = NSSize(width: min(1440, visible.width), height: min(900, visible.height))
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.title = "HQ"
        window.blendTitleBarWithPage()
        window.contentMinSize = NSSize(width: 1100, height: 700)
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        super.init(window: window)
        window.delegate = self
        if !window.setFrameUsingName(Self.autosaveName) {
            window.center()
        }
        window.setFrameAutosaveName(Self.autosaveName)
        showStarting()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    func present() {
        NSApp.activate()
        showWindow(nil)
        window?.makeKeyAndOrderFront(nil)
    }

    var isShowingWeb: Bool { webView != nil && window?.contentView === webView }

    func showStarting() {
        setContent(StartingView())
    }

    func showError(_ error: StartupError, onRetry: @escaping () -> Void, onOpenLog: @escaping () -> Void) {
        setContent(ErrorView(error: error, onRetry: onRetry, onOpenLog: onOpenLog))
    }

    func showWeb(_ webView: WKWebView) {
        self.webView = webView
        setContent(webView)
        window?.makeFirstResponder(webView)
    }

    private func setContent(_ view: NSView) {
        guard let window, window.contentView !== view else { return }
        window.contentView = view
    }

    // Closing hides the window; HQ keeps running in the menu bar.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }
}

/// "Starting HQ…" on the ground colour.
final class StartingView: GroundView {
    init() {
        super.init(frame: .zero)

        let spinner = NSProgressIndicator()
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.startAnimation(nil)

        let label = NSTextField(labelWithString: "Starting HQ…")
        label.font = .systemFont(ofSize: 15, weight: .medium)
        label.textColor = .secondaryLabelColor

        let stack = NSStackView(views: [spinner, label])
        stack.orientation = .horizontal
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }
}

/// What failed, in plain words, with "Try again" and "Open the log".
final class ErrorView: GroundView {
    private let onRetry: () -> Void
    private let onOpenLog: () -> Void

    init(error: StartupError, onRetry: @escaping () -> Void, onOpenLog: @escaping () -> Void) {
        self.onRetry = onRetry
        self.onOpenLog = onOpenLog
        super.init(frame: .zero)

        let title = NSTextField(labelWithString: error.title)
        title.font = .systemFont(ofSize: 22, weight: .semibold)
        title.textColor = .labelColor

        let message = NSTextField(wrappingLabelWithString: error.message)
        message.font = .systemFont(ofSize: 14)
        message.textColor = .secondaryLabelColor
        message.preferredMaxLayoutWidth = 560

        var views: [NSView] = [title, message]
        if !error.logLines.isEmpty {
            let lines = NSTextField(wrappingLabelWithString: error.logLines.joined(separator: "\n"))
            lines.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
            lines.textColor = .labelColor
            lines.preferredMaxLayoutWidth = 540
            lines.isSelectable = true
            let box = NSBox()
            box.boxType = .custom
            box.fillColor = NSColor.labelColor.withAlphaComponent(0.05)
            box.borderColor = NSColor.separatorColor
            box.cornerRadius = 8
            box.contentViewMargins = NSSize(width: 12, height: 10)
            box.contentView = lines
            views.append(box)
        }

        let retry = NSButton(title: "Try again", target: nil, action: nil)
        retry.bezelStyle = .push
        retry.keyEquivalent = "\r"
        retry.target = self
        retry.action = #selector(retryPressed)
        let openLog = NSButton(title: "Open the log", target: nil, action: nil)
        openLog.bezelStyle = .push
        openLog.target = self
        openLog.action = #selector(openLogPressed)
        let buttons = NSStackView(views: [retry, openLog])
        buttons.spacing = 12
        views.append(buttons)

        let stack = NSStackView(views: views)
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 14
        stack.setCustomSpacing(22, after: views[views.count - 2])
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 580),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 40),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    @objc private func retryPressed() { onRetry() }
    @objc private func openLogPressed() { onOpenLog() }
}
