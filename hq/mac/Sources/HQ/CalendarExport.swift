import AppKit
import EventKit

// Reads the calendar on this Mac (EventKit) and writes one file, <data dir>/calendar.json, which the
// server reads. Nothing leaves this Mac and no calendar account is connected to HQ.
//
// Three layers, top to bottom:
//   CalendarExporter  when to ask, read and write (main thread, EventKit)
//   CalendarMapping   plain values in, plain values out: no EventKit objects, no I/O
//   CalendarFileStore the atomic write (off the main thread)

// MARK: - The file (shared/files.ts: CalendarFile)

nonisolated enum CalendarAccess: String, Codable, Sendable {
    case full
    case notAsked = "not-asked"
    case denied
    case restricted
    case writeOnly = "write-only"
}

nonisolated enum CalendarEventStatus: String, Codable, Sendable {
    case confirmed, tentative, cancelled, none
}

nonisolated enum CalendarAttendeeStatus: String, Codable, Sendable {
    case accepted, declined, tentative, pending, unknown
}

nonisolated struct CalendarFile: Codable, Sendable, Equatable {
    var version = 1
    var writtenAt: String
    var access: CalendarAccess
    var calendars: [CalendarInfo]
    var events: [CalendarEvent]
}

nonisolated struct CalendarInfo: Codable, Sendable, Equatable {
    var id: String
    var title: String
    var account: String
}

nonisolated struct CalendarAttendee: Codable, Sendable, Equatable {
    var name: String
    var email: String
    var status: CalendarAttendeeStatus
    var me: Bool
}

nonisolated struct CalendarEvent: Codable, Sendable, Equatable {
    var id: String
    var calendarId: String
    var title: String
    var start: String
    var end: String
    var allDay: Bool
    var location: String
    var url: String
    var notes: String
    var status: CalendarEventStatus
    var organizer: String
    /// The organiser's address, or "".
    var organizerEmail: String
    /// True when the founder made the event. False for every invitation from someone else, which
    /// sits on the founder's calendar too: anyone can send one.
    var mine: Bool
    var attendees: [CalendarAttendee]
}

// MARK: - What is read from EventKit, as plain values

nonisolated struct RawParticipant: Sendable {
    var name: String?
    var url: URL?
    var status: CalendarAttendeeStatus
    var isCurrentUser: Bool
}

nonisolated struct RawEvent: Sendable {
    var identifier: String
    var calendarID: String
    var title: String?
    var start: Date
    var end: Date
    var allDay: Bool
    var location: String?
    var url: URL?
    var notes: String?
    var status: CalendarEventStatus
    /// A repeating event, or one occurrence that was changed: its identifier is shared with the others.
    var isOccurrenceOfSeries: Bool
    /// True when the event sits in a calendar the founder can add events to: not a subscribed calendar,
    /// birthdays, holidays or events that macOS found in the founder's mail.
    var calendarWritable: Bool
    var organizer: RawParticipant?
    var attendees: [RawParticipant]
}

// MARK: - Mapping (no EventKit calls, no I/O)

nonisolated enum CalendarMapping {
    static let notesLimit = 2000
    static let daysBefore = 1
    static let daysAhead = 45

    /// An unknown status is treated as denied: no events are written.
    static func access(for status: EKAuthorizationStatus) -> CalendarAccess {
        switch status {
        case .notDetermined: .notAsked
        case .restricted: .restricted
        case .denied: .denied
        case .writeOnly: .writeOnly
        case .fullAccess: .full // the older .authorized has the same value
        default: .denied
        }
    }

    static func eventStatus(_ status: EKEventStatus) -> CalendarEventStatus {
        switch status {
        case .confirmed: .confirmed
        case .tentative: .tentative
        case .canceled: .cancelled
        case .none: .none
        @unknown default: .none
        }
    }

    static func attendeeStatus(_ status: EKParticipantStatus) -> CalendarAttendeeStatus {
        switch status {
        case .accepted: .accepted
        case .declined: .declined
        case .tentative: .tentative
        case .pending: .pending
        default: .unknown
        }
    }

    /// From start of yesterday to 45 days after `now`.
    static func window(now: Date, calendar: Calendar = .current) -> (start: Date, end: Date) {
        let today = calendar.startOfDay(for: now)
        let start = calendar.date(byAdding: .day, value: -daysBefore, to: today) ?? today.addingTimeInterval(-86_400)
        let end = calendar.date(byAdding: .day, value: daysAhead, to: now) ?? now.addingTimeInterval(45 * 86_400)
        return (start, end)
    }

    /// ISO 8601 with the local offset: "2026-12-21T10:00:00+03:00".
    static func iso(_ date: Date, in timeZone: TimeZone) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.timeZone = timeZone
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.string(from: date)
    }

    /// The address of a `mailto:` participant URL, or "".
    static func email(from url: URL?) -> String {
        guard let text = url?.absoluteString, text.lowercased().hasPrefix("mailto:") else { return "" }
        var address = String(text.dropFirst("mailto:".count))
        if let query = address.firstIndex(of: "?") { address = String(address[..<query]) }
        return (address.removingPercentEncoding ?? address).trimmingCharacters(in: .whitespaces)
    }

    static func attendee(_ raw: RawParticipant) -> CalendarAttendee {
        let email = email(from: raw.url)
        let name = (raw.name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        // A participant with no name is shown by its address rather than as an empty line.
        return CalendarAttendee(name: name.isEmpty ? email : name, email: email,
                                status: raw.status, me: raw.isCurrentUser)
    }

    /// The event's identifier, with "@<start in seconds since 1970>" for an occurrence of a series.
    static func eventID(_ raw: RawEvent) -> String {
        raw.isOccurrenceOfSeries
            ? "\(raw.identifier)@\(Int(raw.start.timeIntervalSince1970.rounded(.down)))"
            : raw.identifier
    }

    /// Whether the founder made the event: the founder is its organiser, or it has no organiser and no
    /// guests and sits in a calendar the founder can write to.
    static func isMine(_ raw: RawEvent) -> Bool {
        if let organizer = raw.organizer { return organizer.isCurrentUser }
        return raw.attendees.isEmpty && raw.calendarWritable
    }

    static func event(_ raw: RawEvent, in timeZone: TimeZone) -> CalendarEvent {
        CalendarEvent(
            id: eventID(raw),
            calendarId: raw.calendarID,
            title: raw.title ?? "",
            start: iso(raw.start, in: timeZone),
            end: iso(raw.end, in: timeZone),
            allDay: raw.allDay,
            location: raw.location ?? "",
            url: raw.url?.absoluteString ?? "",
            notes: String((raw.notes ?? "").prefix(notesLimit)),
            status: raw.status,
            organizer: (raw.organizer?.name ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            organizerEmail: email(from: raw.organizer?.url),
            mine: isMine(raw),
            attendees: raw.attendees.map(attendee)
        )
    }

    /// The whole file. When access is not full, `calendars` and `events` are empty whatever is passed.
    static func file(access: CalendarAccess, calendars: [CalendarInfo], events: [RawEvent],
                     now: Date, timeZone: TimeZone) -> CalendarFile {
        guard access == .full else {
            return CalendarFile(writtenAt: iso(now, in: timeZone), access: access, calendars: [], events: [])
        }
        let sorted = events.sorted {
            ($0.start, $0.end, $0.title ?? "", $0.identifier) < ($1.start, $1.end, $1.title ?? "", $1.identifier)
        }
        return CalendarFile(
            writtenAt: iso(now, in: timeZone),
            access: access,
            calendars: calendars.sorted { ($0.account, $0.title, $0.id) < ($1.account, $1.title, $1.id) },
            events: sorted.map { event($0, in: timeZone) }
        )
    }
}

// MARK: - The write

/// Writes `calendar.json` through a temporary file in the same folder, so the server never reads half a file.
nonisolated final class CalendarFileStore: @unchecked Sendable {
    static let fileName = "calendar.json"

    private let directory: URL
    /// One write at a time, in the order they were asked for.
    private let queue = DispatchQueue(label: "com.founderskit.hq.calendar-write", qos: .utility)
    private var lastProblem: String?

    init(directory: URL) {
        self.directory = directory
    }

    /// Off the main thread. `problem` is told once per kind of failure, not on every retry.
    func write(_ file: CalendarFile, problem: @escaping @Sendable (String) -> Void) {
        queue.async {
            do {
                try self.writeNow(file)
                self.lastProblem = nil
            } catch {
                let text = "Could not write \(Self.fileName): \(error.localizedDescription)"
                if text != self.lastProblem { problem(text) }
                self.lastProblem = text
            }
        }
    }

    private func writeNow(_ file: CalendarFile) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        let data = try encoder.encode(file)

        let manager = FileManager.default
        // The folder normally exists (the server keeps its token there); it may not on a first run.
        try manager.createDirectory(at: directory, withIntermediateDirectories: true,
                                    attributes: [.posixPermissions: 0o700])

        let final = directory.appendingPathComponent(Self.fileName)
        let temporary = directory.appendingPathComponent(".\(Self.fileName).\(UUID().uuidString).tmp")
        // Created with 0600 from the start, so it is never readable by others, even for a moment.
        guard manager.createFile(atPath: temporary.path, contents: data, attributes: [.posixPermissions: 0o600]) else {
            throw CocoaError(.fileWriteUnknown)
        }
        // rename(2) replaces the old file in one step.
        if rename(temporary.path, final.path) != 0 {
            let code = errno
            try? manager.removeItem(at: temporary)
            throw POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
        }
    }
}

// MARK: - When to ask, read and write

final class CalendarExporter {
    private static let settleDelay: Duration = .seconds(2)
    private static let interval: TimeInterval = 300
    static let privacyPaneURL = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars")!

    private let store = EKEventStore()
    private let files: CalendarFileStore
    private let note: @Sendable (String) -> Void
    private var changeObserver: NSObjectProtocol?
    private var activeObserver: NSObjectProtocol?
    private var timer: Timer?
    private var settleTask: Task<Void, Never>?
    private var asking = false
    private var lastAccess: CalendarAccess?

    /// `note` receives problems (for the log); `dataDir` is the folder the app already uses.
    init(dataDir: URL, note: @escaping @Sendable (String) -> Void) {
        self.files = CalendarFileStore(directory: dataDir)
        self.note = note
    }

    var accessStatus: CalendarAccess { CalendarMapping.access(for: EKEventStore.authorizationStatus(for: .event)) }

    /// Writes now, then on every change of the calendar, when the app comes back to the front
    /// (for instance from System Settings), and every 5 minutes.
    func start() {
        guard timer == nil else { return }
        changeObserver = NotificationCenter.default.addObserver(
            forName: .EKEventStoreChanged, object: store, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.refreshSoon() }
        }
        activeObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.refreshSoon() }
        }
        let timer = Timer(timeInterval: Self.interval, repeats: true) { @Sendable [weak self] _ in
            Task { @MainActor in self?.refresh() }
        }
        timer.tolerance = 30
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
        refresh()
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        settleTask?.cancel()
        settleTask = nil
        if let changeObserver { NotificationCenter.default.removeObserver(changeObserver) }
        if let activeObserver { NotificationCenter.default.removeObserver(activeObserver) }
        changeObserver = nil
        activeObserver = nil
    }

    /// Asks macOS for the calendar when it was never asked. True when the question was put.
    @discardableResult
    func askIfNotAsked() -> Bool {
        guard EKEventStore.authorizationStatus(for: .event) == .notDetermined, !asking else { return false }
        asking = true
        refresh() // the file says "not-asked" while the question is on screen
        store.requestFullAccessToEvents { [weak self] _, error in
            let problem = error?.localizedDescription
            Task { @MainActor in
                guard let self else { return }
                self.asking = false
                if let problem { self.note("Calendar access request failed: \(problem)") }
                self.refresh()
            }
        }
        return true
    }

    /// The page's "calendar-access": ask when never asked, otherwise show where the founder can switch HQ on.
    func askOrOpenSettings() {
        if !askIfNotAsked() { NSWorkspace.shared.open(Self.privacyPaneURL) }
    }

    /// A burst of changes (a sync touches many events) writes once, 2 seconds after the last one.
    private func refreshSoon() {
        settleTask?.cancel()
        settleTask = Task { [weak self] in
            try? await Task.sleep(for: Self.settleDelay)
            guard !Task.isCancelled else { return }
            self?.refresh()
        }
    }

    /// Reads on the main thread (45 days of events is quick), writes off it.
    func refresh() {
        let now = Date()
        let timeZone = TimeZone.current
        let access = accessStatus
        // A store made before access was given can go on showing nothing (for instance when the founder switched
        // HQ on in System Settings): reload it once, the first time access is there.
        if access == .full, let before = lastAccess, before != .full { store.reset() }
        lastAccess = access
        var calendars: [CalendarInfo] = []
        var events: [RawEvent] = []
        if access == .full {
            calendars = store.calendars(for: .event).map {
                CalendarInfo(id: $0.calendarIdentifier, title: $0.title, account: $0.source?.title ?? "")
            }
            let range = CalendarMapping.window(now: now)
            let predicate = store.predicateForEvents(withStart: range.start, end: range.end, calendars: nil)
            events = store.events(matching: predicate).compactMap(Self.raw(from:))
        }
        let file = CalendarMapping.file(access: access, calendars: calendars, events: events,
                                        now: now, timeZone: timeZone)
        files.write(file, problem: note)
    }

    // The only place that touches EKEvent properties.
    private static func raw(from event: EKEvent) -> RawEvent? {
        guard let start = event.startDate else { return nil }
        return RawEvent(
            identifier: event.eventIdentifier ?? event.calendarItemIdentifier,
            calendarID: event.calendar?.calendarIdentifier ?? "",
            title: event.title,
            start: start,
            end: event.endDate ?? start,
            allDay: event.isAllDay,
            location: event.location,
            url: event.url,
            notes: event.notes,
            status: CalendarMapping.eventStatus(event.status),
            isOccurrenceOfSeries: event.hasRecurrenceRules || event.isDetached,
            calendarWritable: event.calendar.map(isOwnWritable) ?? false,
            organizer: event.organizer.map(raw(from:)),
            attendees: (event.attendees ?? []).map(raw(from:))
        )
    }

    /// A calendar the founder can add events to. Subscribed and birthday calendars hold other people's entries.
    private static func isOwnWritable(_ calendar: EKCalendar) -> Bool {
        calendar.allowsContentModifications && !calendar.isSubscribed
            && calendar.type != .subscription && calendar.type != .birthday
    }

    private static func raw(from participant: EKParticipant) -> RawParticipant {
        RawParticipant(name: participant.name, url: participant.url,
                       status: CalendarMapping.attendeeStatus(participant.participantStatus),
                       isCurrentUser: participant.isCurrentUser)
    }
}
