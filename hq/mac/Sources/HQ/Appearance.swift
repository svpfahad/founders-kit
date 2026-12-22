import AppKit
import WebKit

/// The look the founder chose in Health (`AppearanceChoice` in shared/types.ts).
/// auto follows the Mac; light and dark force every window of the app.
enum AppearanceChoice: String {
    case auto
    case light
    case dark

    /// nil lets the app follow the Mac.
    var nsAppearance: NSAppearance? {
        switch self {
        case .auto: nil
        case .light: NSAppearance(named: .aqua)
        case .dark: NSAppearance(named: .darkAqua)
        }
    }
}

/// Applies the chosen look to the whole app and remembers it, so the next launch opens in the
/// right look before the server has said anything.
enum AppAppearance {
    private static let defaultsKey = "appearance"
    private static var current: AppearanceChoice?

    static func saved() -> AppearanceChoice {
        UserDefaults.standard.string(forKey: defaultsKey).flatMap(AppearanceChoice.init(rawValue:)) ?? .auto
    }

    /// Sets `NSApp.appearance`; windows, the menu-bar panel and the web views follow it.
    static func apply(_ choice: AppearanceChoice, remember: Bool = true) {
        // The badge repeats the choice every 20 s: do nothing when it has not changed.
        guard choice != current else { return }
        current = choice
        NSApp.appearance = choice.nsAppearance
        if remember { UserDefaults.standard.set(choice.rawValue, forKey: defaultsKey) }
    }
}

extension NSColor {
    /// `self` as it looks under `appearance`, as a plain colour. Layers and WebKit take a
    /// colour once, so they are given the resolved one again whenever the look changes.
    func resolved(for appearance: NSAppearance) -> NSColor {
        var result = self
        appearance.performAsCurrentDrawingAppearance {
            result = NSColor(cgColor: self.cgColor) ?? self
        }
        return result
    }
}

extension NSWindow {
    /// Normal title bar and native dragging, painted like the page: no strip of another colour.
    /// The title stays set (Window menu, Mission Control) and is only not drawn.
    func blendTitleBarWithPage() {
        titlebarAppearsTransparent = true
        titleVisibility = .hidden
        backgroundColor = Palette.ground
    }
}

/// A view that paints the ground colour in whichever look is showing.
class GroundView: NSView {
    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    override var wantsUpdateLayer: Bool { true }

    // Called again whenever the look changes.
    override func updateLayer() {
        layer?.backgroundColor = Palette.ground.resolved(for: effectiveAppearance).cgColor
    }
}

/// A web view that keeps the colour behind the page (shown while it overscrolls or before it paints)
/// in step with the look.
final class HQWebView: WKWebView {
    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        refreshGround()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        refreshGround()
    }

    func refreshGround() {
        underPageBackgroundColor = Palette.ground.resolved(for: effectiveAppearance)
    }
}
