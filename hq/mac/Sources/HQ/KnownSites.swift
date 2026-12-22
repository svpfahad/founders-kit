import AppKit

// The sites HQ knows by name, and the one rule for reading where a link goes.
//
// A link reaches HQ from the autopilot's files and from the calendar, and its text began in emails
// and on web pages, so a link is never trusted for the words around it. A link to a known site
// opens at once when it is the address of a plain page or a meeting's own link. Any other link to
// a known site (a filled-in message or form, somebody's page on a call service) opens only after a
// question. A link to any other site opens only after the founder has seen its own address and said yes. A
// link that is not a plain web address is not opened at all.
//
// The same list and the same rules are in shared/sites.ts, which names the buttons on the pages.
// Change both together: server/test/sites.test.ts fails when the two lists differ.

nonisolated enum KnownSites {
    /// Host, name, and whether its subdomains count too. Hosts that carry other people's pages are left out.
    static let list: [(host: String, name: String, subdomains: Bool)] = [
        ("meet.google.com", "Meet", false),
        ("zoom.us", "Zoom", true),
        ("teams.microsoft.com", "Teams", false),
        ("teams.live.com", "Teams", false),
        ("webex.com", "Webex", true),
        ("meet.jit.si", "Jitsi", false),
        ("linkedin.com", "LinkedIn", true),
        ("mail.google.com", "Gmail", false),
        ("calendar.google.com", "Google Calendar", false),
        ("outlook.office.com", "Outlook", false),
        ("outlook.office365.com", "Outlook", false),
        ("outlook.live.com", "Outlook", false),
        ("web.whatsapp.com", "WhatsApp", false),
        ("wa.me", "WhatsApp", false),
        ("kfupm.edu.sa", "KFUPM", true),
    ]

    /// Second-level labels that belong to a country ending: "example.co.uk" is one site, not "co.uk".
    private static let secondLevel: Set<String> = ["co", "com", "org", "net", "edu", "gov", "ac", "sch", "mil", "med"]

    /// The names, from the list above, of the services a call can be joined on.
    private static let callServices: Set<String> = ["Meet", "Zoom", "Teams", "Jitsi", "Webex"]

    /// Sites that carry other people's pages under their own name: a form on docs.google.com, a
    /// page on anything.web.app. For these the whole host is shown, not only the site that runs it.
    static let shared: Set<String> = [
        "google.com",
        "googleusercontent.com",
        "appspot.com",
        "web.app",
        "firebaseapp.com",
        "sharepoint.com",
        "office.com",
        "microsoft.com",
        "live.com",
        "windows.net",
        "azurewebsites.net",
        "amazonaws.com",
        "cloudfront.net",
        "github.io",
        "gitlab.io",
        "pages.dev",
        "workers.dev",
        "vercel.app",
        "netlify.app",
        "herokuapp.com",
        "onrender.com",
        "notion.site",
        "wixsite.com",
        "weebly.com",
        "blogspot.com",
        "wordpress.com",
        "webflow.io",
        "typeform.com",
        "jotform.com",
        "dropboxusercontent.com",
    ]

    /// The host of a web link, read from the text itself by rules every URL parser agrees on:
    /// "http://" or "https://", then letters, digits, dots and dashes, then an optional port.
    /// Nil for anything else: a name or password before the host, a backslash or a space in it,
    /// an address in brackets. So the page, this app and the browser never disagree about where a
    /// link goes.
    static func plainHost(of text: String) -> String? {
        split(text)?.host
    }

    /// The host of a web link and everything after it, by the rule above. The host is a name:
    /// labels of letters, digits and dashes with single dots between them, the last one starting
    /// with a letter (so not an address in numbers), and a port, when there is one, is at most 65535.
    static func split(_ text: String) -> (host: String, rest: String)? {
        guard text.utf8.count <= 4096 else { return nil }
        let scalars = Array(text.unicodeScalars)
        var index = 0
        func take(_ word: String) -> Bool {
            let wanted = Array(word.unicodeScalars)
            guard index + wanted.count <= scalars.count else { return false }
            for (offset, scalar) in wanted.enumerated() where lower(scalars[index + offset]) != scalar { return false }
            index += wanted.count
            return true
        }
        guard take("https://") || take("http://") else { return nil }
        var host = ""
        while index < scalars.count, isHostScalar(scalars[index]) {
            host.unicodeScalars.append(lower(scalars[index]))
            index += 1
        }
        if index < scalars.count, scalars[index] == ":" {
            index += 1
            var digits = 0
            var port = 0
            while index < scalars.count, ("0"..."9").contains(scalars[index]) {
                digits += 1
                guard digits <= 5 else { return nil }
                port = port * 10 + Int(scalars[index].value - 48)
                index += 1
            }
            guard digits >= 1, port <= 65535 else { return nil }
        }
        // The host ends at the path, the query, the fragment or the end of the link, and nowhere else.
        if index < scalars.count, !["/", "?", "#"].contains(scalars[index]) { return nil }
        // One dot at the end is the full form of a name ("example.org."). Two are no name at all.
        if host.hasSuffix(".") { host.removeLast() }
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard !host.isEmpty, !labels.contains(where: { $0.isEmpty }),
              let first = labels.last?.unicodeScalars.first, ("a"..."z").contains(first) else { return nil }
        var rest = String.UnicodeScalarView()
        rest.append(contentsOf: scalars[index...])
        return (host, String(rest))
    }

    /// True when a link carries more than the address of a page: a "?" anywhere after the host, or
    /// a "#" part with "=" or "&" in it. Such a link can open a message or a form that is already
    /// filled in ("…?text=", "…?view=cm&to="). Read from the text, like the host.
    static func carriesInput(_ text: String) -> Bool {
        guard let rest = split(text)?.rest.unicodeScalars else { return false }
        if rest.contains("?") { return true }
        guard let hash = rest.firstIndex(of: "#") else { return false }
        return rest[hash...].contains(where: { $0 == "=" || $0 == "&" })
    }

    /// What follows the host of a link, up to "?" or "#", without one "/" at its end.
    private static func path(of text: String) -> String {
        guard let rest = split(text)?.rest.unicodeScalars else { return "" }
        var path = Array(rest.prefix(while: { $0 != "?" && $0 != "#" }))
        if path.count > 1, path.last == "/" { path.removeLast() }
        var view = String.UnicodeScalarView()
        view.append(contentsOf: path)
        return String(view)
    }

    /// True when the path of a link is not written the plain way, so that a browser or the site
    /// reads another page from it than its text shows: a "." or ".." part, an empty part ("//"),
    /// a "\\", a ";" (some sites cut a part off at it), a space or a control character, or a "%"
    /// code for a character that needs none ("%2e", "%6d"). The same rule as oddPath in shared/sites.ts.
    static func oddPath(_ text: String) -> Bool {
        guard let rest = split(text)?.rest.unicodeScalars else { return false }
        let path = Array(rest.prefix(while: { $0 != "?" && $0 != "#" }))
        var parts: [[Unicode.Scalar]] = [[]]
        for (index, scalar) in path.enumerated() {
            if scalar.value <= 0x20 || scalar.value == 0x7f || scalar == "\\" || scalar == ";" { return true }
            if scalar == "%" {
                guard index + 2 < path.count, let high = hex(path[index + 1]), let low = hex(path[index + 2]) else { return true }
                let byte = Unicode.Scalar(UInt8(high * 16 + low))
                if isLetter(byte) || isDigit(byte) || [".", "_", "~", "-", "/", "\\", "%"].contains(byte) { return true }
            }
            if scalar == "/" { parts.append([]) } else { parts[parts.count - 1].append(scalar) }
        }
        for (index, part) in parts.enumerated() {
            if part.isEmpty, index > 0, index < parts.count - 1 { return true }
            if part == ["."] || part == [".", "."] { return true }
        }
        return false
    }

    /// The value of one hexadecimal digit, or nil.
    private static func hex(_ scalar: Unicode.Scalar) -> UInt32? {
        switch scalar.value {
        case 48...57: scalar.value - 48
        case 65...70: scalar.value - 55
        case 97...102: scalar.value - 87
        default: nil
        }
    }

    /// One part of a path that is made of letters, digits, dots, dashes and underscores.
    private static func isWord(_ part: String) -> Bool {
        !part.isEmpty && part.unicodeScalars.allSatisfy { isLetter($0) || isDigit($0) || $0 == "." || $0 == "_" || $0 == "-" }
    }

    private static func isLetter(_ scalar: Unicode.Scalar) -> Bool { ("a"..."z").contains(scalar) || ("A"..."Z").contains(scalar) }
    private static func isDigit(_ scalar: Unicode.Scalar) -> Bool { ("0"..."9").contains(scalar) }

    /// True when a path on a call service is a meeting's own link: "/abc-defg-hij" on Meet,
    /// "/j/8812" on Zoom. Any other page there, such as a sign-up form or a redirect, is
    /// somebody's page and not a call.
    static func isJoinPath(_ name: String, _ path: String) -> Bool {
        // Split on the "/" scalar, as shared/sites.ts does, so a mark that follows a "/" cannot hide it.
        var parts: [String] = [""]
        for scalar in path.unicodeScalars {
            if scalar == "/" { parts.append("") } else { parts[parts.count - 1].unicodeScalars.append(scalar) }
        }
        guard parts.count >= 2, parts[0].isEmpty else { return false }
        let a = parts[1]
        let b = parts.count > 2 ? parts[2] : ""
        switch name {
        case "Meet":
            let scalars = Array(a.unicodeScalars)
            guard parts.count == 2, scalars.count == 12 else { return false }
            return scalars.enumerated().allSatisfy { index, scalar in index == 3 || index == 8 ? scalar == "-" : isLetter(scalar) }
        case "Zoom":
            return parts.count == 3 && ["j", "w", "s", "my"].contains(a) && isWord(b)
        case "Teams":
            if a == "l", b == "meetup-join", parts.count > 3, !parts[3].isEmpty { return true }
            return parts.count == 3 && a == "meet" && !b.isEmpty && b.unicodeScalars.allSatisfy(isDigit)
        case "Webex":
            return parts.count == 3 && ((["meet", "join", "m"].contains(a) && isWord(b)) || (isWord(a) && b == "j.php"))
        case "Jitsi":
            return parts.count <= 3 && parts.dropFirst().allSatisfy(isWord)
        default:
            return false
        }
    }

    /// True when a link to a known site opens without a question:
    ///   - the address of a plain page (see carriesInput);
    ///   - on a call service, a meeting's own link, with its "?pwd=…" part, or the service's front page;
    ///   - any page of the portal, whose address the founder typed into the settings.
    /// Anything else can open a form or a message that is already written ("…?text=",
    /// "wa.me/message/…"), or somebody's own page on a call service, so the founder is asked first.
    static func opensAtOnce(_ name: String, _ text: String) -> Bool {
        if name == "the portal" { return true }
        if oddPath(text) { return false }
        let path = path(of: text)
        if callServices.contains(name) {
            guard isJoinPath(name, path) else { return (path.isEmpty || path == "/") && !carriesInput(text) }
            guard let rest = split(text)?.rest.unicodeScalars, let hash = rest.firstIndex(of: "#") else { return true }
            return !rest[hash...].contains(where: { $0 == "=" || $0 == "&" || $0 == "?" })
        }
        if carriesInput(text) { return false }
        // A WhatsApp "message" link opens a chat with a message that its maker wrote in advance.
        var lowered = String.UnicodeScalarView()
        lowered.append(contentsOf: path.unicodeScalars.map(lower))
        let low = String(lowered)
        return !(name == "WhatsApp" && (low == "/message" || low.hasPrefix("/message/")))
    }

    private static func isHostScalar(_ scalar: Unicode.Scalar) -> Bool {
        ("a"..."z").contains(scalar) || ("A"..."Z").contains(scalar) || ("0"..."9").contains(scalar) || scalar == "." || scalar == "-"
    }

    private static func lower(_ scalar: Unicode.Scalar) -> Unicode.Scalar {
        ("A"..."Z").contains(scalar) ? Unicode.Scalar(scalar.value + 32) ?? scalar : scalar
    }

    /// The name HQ knows this host by ("LinkedIn"), or nil. `portal`: see portalHost.
    static func name(forHost host: String, portal: String? = nil) -> String? {
        for entry in list where host == entry.host || host == "www.\(entry.host)" || (entry.subdomains && host.hasSuffix(".\(entry.host)")) {
            return entry.name
        }
        guard let portal else { return nil }
        return host == portal || host == "www.\(portal)" ? "the portal" : nil
    }

    /// The host of the programme's portal, from its address in the settings. It is in no list, because every
    /// programme has its own. Only that one host counts, over https, and never a site that has a name
    /// already or that carries other people's pages: then the founder is asked, as for any other site.
    static func portalHost(from address: String) -> String? {
        guard address.lowercased().hasPrefix("https:"), let host = plainHost(of: address), let url = URL(string: address),
              plainHost(of: url.absoluteString) == host, name(forHost: host) == nil else { return nil }
        let own = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        guard own.contains("."), !shared.contains(where: { own == $0 || own.hasSuffix(".\($0)") }) else { return nil }
        return own
    }

    /// The portal's host as the settings name it now, or nil. Read when a link is opened, so a changed address counts at once.
    static func portalHost(environment: [String: String] = ProcessInfo.processInfo.environment) -> String? {
        let named = environment["KIT_CONFIG"].flatMap { $0.isEmpty ? nil : URL(fileURLWithPath: ($0 as NSString).expandingTildeInPath) }
        let file = named ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".founders-kit/config.json")
        guard let data = try? Data(contentsOf: file),
              let settings = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let programme = settings["programme"] as? [String: Any],
              let address = programme["portalUrl"] as? String else { return nil }
        return portalHost(from: address)
    }

    /// The part of a host that names who runs it: "session-check.example" from
    /// "linkedin.com.session-check.example". The last two labels, or three when the second-last is
    /// a country's "co", "com", "edu" and the like.
    static func site(ofHost host: String) -> String {
        if host.unicodeScalars.allSatisfy({ ("0"..."9").contains($0) || $0 == "." }) { return host } // an address in numbers
        let labels = host.split(separator: ".").map(String.init)
        guard labels.count > 2 else { return labels.joined(separator: ".") }
        let take = labels[labels.count - 1].count == 2 && secondLevel.contains(labels[labels.count - 2]) ? 3 : 2
        let site = labels.suffix(take).joined(separator: ".")
        // On a site that carries other people's pages the whole host is the honest name ("www." aside).
        if shared.contains(site) { return labels.count == take + 1 && labels[0] == "www" ? site : labels.joined(separator: ".") }
        return site
    }

    enum Verdict: Equatable {
        /// A plain page or a meeting's own link on a site HQ knows by name: open it.
        case open(URL, name: String)
        /// Any other link to a site HQ knows by name: ask first.
        case check(URL, name: String)
        /// Any other site: ask first, showing its own address.
        case ask(URL, site: String)
        /// Not a plain web address: never opened.
        case refuse
    }

    /// What to do with a link. The URL in the answer is the one handed to the browser, and its host
    /// was read again from the text the browser receives.
    static func verdict(for text: String, portal: String? = nil) -> Verdict {
        guard let host = plainHost(of: text), let url = URL(string: text),
              plainHost(of: url.absoluteString) == host else { return .refuse }
        guard let name = name(forHost: host, portal: portal) else { return .ask(url, site: site(ofHost: host)) }
        // Judged on the text given and on the text the browser receives.
        guard opensAtOnce(name, text), opensAtOnce(name, url.absoluteString) else { return .check(url, name: name) }
        return .open(url, name: name)
    }

    /// One line for `HQ --site <link>`: "open<TAB>Meet", "check<TAB>Gmail", "ask<TAB>example.org" or "refuse".
    static func line(for text: String, portal: String? = nil) -> String {
        switch verdict(for: text, portal: portal) {
        case .open(_, let name): "open\t\(name)"
        case .check(_, let name): "check\t\(name)"
        case .ask(_, let site): "ask\t\(site)"
        case .refuse: "refuse"
        }
    }
}

/// Opens web links in the default browser, by the verdict above.
enum ExternalLinks {
    private static var asking = false

    /// Safe to call from a WebKit callback: the work happens after it returns.
    static func open(_ text: String) {
        Task { @MainActor in openNow(text) }
    }

    private static func openNow(_ text: String) {
        guard !asking else { return } // one question at a time; a second click while it is up is dropped
        switch KnownSites.verdict(for: text, portal: KnownSites.portalHost()) {
        case .open(let url, _):
            NSWorkspace.shared.open(url)
        case .check(let url, let name):
            let why = "This is not a plain page or a meeting link, so it can open a form or a message that is already written. Read what opens before you send or submit anything."
            if confirm("Open this \(name) link?", "\(why)\n\n\(shortened(text))") { NSWorkspace.shared.open(url) }
        case .ask(let url, let site):
            let why = "HQ does not know this site. Check the address before you sign in or type a password there."
            if confirm("Open \(site)?", "\(why)\n\n\(shortened(text))") { NSWorkspace.shared.open(url) }
        case .refuse:
            asking = true
            defer { asking = false }
            let alert = NSAlert()
            alert.alertStyle = .warning
            alert.messageText = "HQ did not open this link"
            alert.informativeText = "It is not a plain web address, so HQ cannot tell where it goes.\n\n\(shortened(text))"
            alert.addButton(withTitle: "OK")
            NSApp.activate()
            alert.runModal()
        }
    }

    /// A question with Cancel and Open. True only for a click on Open.
    private static func confirm(_ title: String, _ text: String) -> Bool {
        asking = true
        defer { asking = false }
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = title
        alert.informativeText = text
        // Cancel is first, so Return and Escape both leave the link closed. Opening takes a click.
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Open")
        NSApp.activate()
        return alert.runModal() == .alertSecondButtonReturn
    }

    /// The whole address when it is short. A long one keeps its start, where the site is, and its end.
    nonisolated static func shortened(_ text: String, limit: Int = 260) -> String {
        let clean = String(text.unicodeScalars.filter { !$0.properties.isWhitespace && $0.value >= 0x20 && $0.value != 0x7f }.map(Character.init))
        guard clean.count > limit else { return clean }
        return "\(clean.prefix(limit - 60))…\(clean.suffix(40))"
    }
}
