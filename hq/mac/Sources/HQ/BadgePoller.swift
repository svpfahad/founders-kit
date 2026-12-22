import AppKit
import UserNotifications

/// The parts of `Badge` (shared/types.ts) the Mac app uses. Other fields are ignored.
struct Badge: Decodable {
    struct Need: Decodable {
        let id: String
        let title: String
    }

    struct NextCall: Decodable {
        let id: String
        let person: String
        let organisation: String
        let start: String?
    }

    struct Settings: Decodable {
        let bannerNeedsYou: Bool
        let bannerBeforeCall: Bool
        let openAtLogin: Bool
        let shortcut: String
        /// "auto", "light" or "dark". Absent from an older server.
        let appearance: String?
    }

    let needs: Int
    let topNeeds: [Need]
    /// Needs that earn a banner when new (every need except calls). Absent from an older server.
    let alerts: [Need]?
    let nextCall: NextCall?
    let engine: String
    let settings: Settings
}

/// GET /api/badge every 20 s, and on demand (after wake).
final class BadgePoller {
    enum Outcome {
        case badge(Badge)
        case unauthorized
        case unreachable
        case unreadable
    }

    private var timer: Timer?
    private var polling = false
    private let request: () -> (HQConfig, String)?
    /// Asked before each poll: false while the server is not known to be HQ's own.
    var verify: (() async -> Bool)?
    var onOutcome: ((Outcome) -> Void)?

    init(request: @escaping () -> (HQConfig, String)?) {
        self.request = request
    }

    func start() {
        guard timer == nil else { return }
        let timer = Timer(timeInterval: 20, repeats: true) { @Sendable [weak self] _ in
            Task { @MainActor in await self?.poll() }
        }
        timer.tolerance = 2
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
        Task { await poll() }
    }

    func poll() async {
        guard !polling else { return }
        polling = true
        defer { polling = false }
        if let verify, !(await verify()) { return }
        guard let (config, token) = request() else { return }
        let outcome: Outcome
        switch await LocalHTTP.get("/api/badge", config: config, token: token) {
        case .status(200, let data):
            if let badge = try? JSONDecoder().decode(Badge.self, from: data) {
                outcome = .badge(badge)
            } else {
                outcome = .unreadable
            }
        case .status(401, _):
            outcome = .unauthorized
        case .status:
            outcome = .unreadable
        case .unreachable:
            outcome = .unreachable
        }
        onOutcome?(outcome)
    }
}

/// Local banners. Nothing is pushed from outside this Mac.
final class Banners: NSObject, UNUserNotificationCenterDelegate {
    private var previousNeedIDs: Set<String>?
    private var announcedCalls = Set<String>()
    var onClick: (() -> Void)?

    func install() {
        UNUserNotificationCenter.current().delegate = self
    }

    func consider(_ badge: Badge, now: Date = Date()) {
        // (a) Needs you: ids that were not in the previous poll. The first poll only sets the baseline.
        // Calls are left out: they get "Call in 10 min" below, not a banner at midnight when the day turns.
        let candidates = badge.alerts ?? badge.topNeeds
        let ids = Set(candidates.map(\.id))
        if let previous = previousNeedIDs, badge.settings.bannerNeedsYou {
            let fresh = candidates.filter { !previous.contains($0.id) }
            if fresh.count > 3 {
                // Many at once (a long sleep, a big autopilot run): one banner, not a pile.
                post(id: "needs-\(Int(now.timeIntervalSince1970))", title: "Needs you", body: "\(fresh.count) new things need you.")
            } else {
                for need in fresh { post(id: "need-\(need.id)", title: "Needs you", body: need.title) }
            }
        }
        previousNeedIDs = ids

        // (b) Call in 10 min: once per call.
        if badge.settings.bannerBeforeCall, let call = badge.nextCall,
           let startText = call.start, let start = Self.parseDate(startText),
           !announcedCalls.contains(call.id) {
            let seconds = start.timeIntervalSince(now)
            if seconds >= 0 && seconds <= 600 {
                announcedCalls.insert(call.id)
                let body = [call.person, call.organisation].filter { !$0.isEmpty }.joined(separator: ", ")
                post(id: "call-\(call.id)", title: "Call in 10 min", body: body)
            }
        }
    }

    private func post(id: String, title: String, body: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
        Task {
            let center = UNUserNotificationCenter.current()
            // Asks only the first time; later calls answer at once.
            guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { return }
            try? await center.add(request)
        }
    }

    static func parseDate(_ text: String) -> Date? {
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        if let date = plain.date(from: text) { return date }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: text)
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            didReceive response: UNNotificationResponse) async {
        await MainActor.run { self.onClick?() }
    }
}
