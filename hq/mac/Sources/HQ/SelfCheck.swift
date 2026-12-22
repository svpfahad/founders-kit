import Foundation

/// `HQ --self-check`: the rules that need no window, no calendar and no server, checked on made-up
/// values. Prints one line per failure and a count. The app has no other use for this file.
nonisolated enum SelfCheck {
    static func run() -> Bool {
        var failures: [String] = []
        var count = 0
        func expect(_ got: String, _ wanted: String, _ what: String) {
            count += 1
            if got != wanted { failures.append("\(what): got \"\(got)\", wanted \"\(wanted)\"") }
        }

        // Links: known sites open, a known site's filled-in link is checked first, other sites ask with
        // their own address, anything odd is refused.
        let links: [(String, String)] = [
            ("https://meet.google.com/abc-defg-hij", "open\tMeet"),
            ("https://us02web.zoom.us/j/8812?pwd=a.B_c", "open\tZoom"),
            ("https://WWW.LinkedIn.com/login", "open\tLinkedIn"),
            ("https://portal.example.com/interviews", "open\tthe portal"),
            ("http://meet.google.com/abc-defg-hij", "open\tMeet"),
            ("https://meet.google.com:443/abc-defg-hij", "open\tMeet"),
            ("https://meet.google.com./abc-defg-hij", "open\tMeet"),
            ("https://meet.google.com/abc-defg-hij?authuser=1", "open\tMeet"),
            ("https://teams.microsoft.com/l/meetup-join/19%3ameeting_x?context=%7b%7d", "open\tTeams"),
            ("https://acme.webex.com/meet/dana?launch=1", "open\tWebex"),
            ("https://meet.jit.si/Room", "open\tJitsi"),
            ("https://meet.jit.si/Room#config.prejoinPageEnabled=false", "check\tJitsi"),
            ("https://portal.example.com/interviews?page=2#part=3", "open\tthe portal"),
            ("https://www.linkedin.com/messaging/thread/2-abc/", "open\tLinkedIn"),
            ("https://mail.google.com/mail/u/0/#inbox/FMfcgzGx", "open\tGmail"),
            ("https://wa.me/15550001111?text=hello", "check\tWhatsApp"),
            ("https://mail.google.com/mail/?view=cm&to=x@example.org", "check\tGmail"),
            ("https://mail.google.com/mail/u/0/#inbox?compose=new", "check\tGmail"),
            ("https://mail.google.com/mail/u/0/#compose&to=x", "check\tGmail"),
            ("https://outlook.office.com/mail/deeplink/compose?to=x@example.org", "check\tOutlook"),
            ("https://calendar.google.com/calendar/render?action=TEMPLATE", "check\tGoogle Calendar"),
            ("https://www.linkedin.com/feed/?shareActive=true", "check\tLinkedIn"),
            ("https://kfupm.edu.sa/forms?id=3", "check\tKFUPM"),
            ("https://meet.google.com/", "open\tMeet"),
            ("https://meet.google.com/abc-defg-hij/", "open\tMeet"),
            ("https://meet.google.com/abc", "check\tMeet"),
            ("https://meet.google.com/linkredirect?authuser=0&dest=https%3A%2F%2Fattacker.example%2Flogin", "check\tMeet"),
            ("https://evilcorp.zoom.us/webinar/register/WN_abc", "check\tZoom"),
            ("https://zoom.us/signin", "check\tZoom"),
            ("https://zoom.us/my/dana.room", "open\tZoom"),
            ("https://us02web.zoom.us/j/8812#x=1", "check\tZoom"),
            ("https://teams.microsoft.com/meet/4821?p=Ab", "open\tTeams"),
            ("https://teams.microsoft.com/l/meetup-join/", "check\tTeams"),
            ("https://acme.webex.com/acme/j.php?MTID=m1", "open\tWebex"),
            ("https://wa.me/15550001111", "open\tWhatsApp"),
            ("https://wa.me/message/ABCDEFGHIJ1234", "check\tWhatsApp"),
            ("https://WA.me/MESSAGE/x", "check\tWhatsApp"),
            ("https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d", "open\tTeams"),
            ("https://teams.microsoft.com/l/meetup-join/x/../../chat/0/0?users=a@b.example&message=hi", "check\tTeams"),
            ("https://teams.microsoft.com/l/meetup-join/%2e%2e/%2E%2E/chat/0/0?users=a@b.example", "check\tTeams"),
            ("https://meet.google.com/abc-defg-hij/../linkredirect", "check\tMeet"),
            ("https://us02web.zoom.us/j//8812", "check\tZoom"),
            ("https://wa.me/./message/x", "check\tWhatsApp"),
            ("https://wa.me/x/../message/x", "check\tWhatsApp"),
            ("https://wa.me//message/x", "check\tWhatsApp"),
            ("https://wa.me/%6dessage/x", "check\tWhatsApp"),
            ("https://wa.me/message;/x", "check\tWhatsApp"),
            ("https://wa.me/15550001111;x", "check\tWhatsApp"),
            ("https://wa.me/%2e/message/x", "check\tWhatsApp"),
            ("https://wa.me/\\message/x", "check\tWhatsApp"),
            ("https://wa.me/mes\tsage/x", "check\tWhatsApp"),
            ("https://wa.me/15550001111/", "open\tWhatsApp"),
            ("https://www.linkedin.com/in/%D8%AF%D8%A7%D9%86%D8%A7/", "open\tLinkedIn"),
            ("https://www.linkedin.com/in/dana/../../messaging/compose", "check\tLinkedIn"),
            ("https://www.linkedin.com/in/dana%", "check\tLinkedIn"),
            ("https://linkedin.com.session-check.example/login", "ask\tsession-check.example"),
            ("https://zoom.us.join-meeting.example/j/8812", "ask\tjoin-meeting.example"),
            ("https://sub.meet.google.com/abc", "ask\tsub.meet.google.com"),
            ("https://docs.google.com/forms/d/e/x/viewform", "ask\tdocs.google.com"),
            ("https://sites.google.com/view/linkedin-verify", "ask\tsites.google.com"),
            ("https://www.google.com/", "ask\tgoogle.com"),
            ("https://linkedin-login.web.app/", "ask\tlinkedin-login.web.app"),
            ("https://contoso.sharepoint.com/sites/x", "ask\tcontoso.sharepoint.com"),
            ("https://notlinkedin.com/", "ask\tnotlinkedin.com"),
            ("https://forms.acme-pumps.co.uk/contact", "ask\tacme-pumps.co.uk"),
            ("https://xn--lnkedin-rog.com/login", "ask\txn--lnkedin-rog.com"),
            ("https://example.org", "ask\texample.org"),
            ("https://example.org?next=https://meet.google.com/", "ask\texample.org"),
            ("https://192.168.1.20/x", "refuse"),
            ("https://0x7f.0.0.1/", "refuse"),
            ("https://linkedin.com:99999/", "refuse"),
            ("https://linkedin.com../", "refuse"),
            ("https://linkedin.com./feed", "open\tLinkedIn"),
            ("https://.linkedin.com/", "refuse"),
            ("https://meet..google.com/", "refuse"),
            ("https://linkedin.com@session-check.example/login", "refuse"),
            ("https://user:secret@example.org/", "refuse"),
            ("https://meet.google.com\\@evil.example/", "refuse"),
            ("https://meet.google.com\\.evil.example/", "refuse"),
            ("https://meet.google.com%2f.evil.example/", "refuse"),
            ("https://meet.google.com\t.evil.example/", "refuse"),
            ("https://exa mple.org/", "refuse"),
            ("https://[::1]/", "refuse"),
            ("https:///meet.google.com/", "refuse"),
            ("https:/meet.google.com/", "refuse"),
            ("https:meet.google.com", "refuse"),
            (" https://meet.google.com/", "refuse"),
            ("https://l\u{0456}nkedin.com/login", "refuse"), // a Cyrillic letter in the host, not yet in its coded form
            ("javascript:alert(1)", "refuse"),
            ("file:///etc/passwd", "refuse"),
            ("x-apple.systempreferences:com.apple.preference.security", "refuse"),
            ("meet.google.com/abc", "refuse"),
            ("", "refuse"),
        ]
        for (text, wanted) in links { expect(KnownSites.line(for: text, portal: "portal.example.com"), wanted, "link \(text.debugDescription)") }
        expect(KnownSites.line(for: "https://portal.example.com/interviews"), "ask\texample.com", "the portal without the settings")

        // The portal's address is a setting: which host counts as the portal, or "none".
        let portals: KeyValuePairs<String, String> = [
            "https://portal.example.com/interviews?stage=2": "portal.example.com",
            "https://www.programme.example.org/": "programme.example.org",
            "http://portal.example.com/interviews": "none",
            "https://sites.google.com/view/programme": "none",
            "https://programme.web.app/": "none",
            "https://meet.google.com/abc-defg-hij": "none",
            "https://portal.kfupm.edu.sa/": "none",
            "https://someone@portal.example.com/": "none",
            "https://localhost/": "none",
            "portal.example.com": "none",
            "": "none",
        ]
        for (text, wanted) in portals { expect(KnownSites.portalHost(from: text) ?? "none", wanted, "portal \(text.debugDescription)") }
        expect(KnownSites.line(for: "https://example.org/" + String(repeating: "a", count: 5000)), "refuse", "a link over 4096 bytes")
        expect(ExternalLinks.shortened("https://example.org/" + String(repeating: "a", count: 400)).count <= 260 ? "short" : "long", "short", "a long address is shortened")
        expect(ExternalLinks.shortened("https://example.org/a\nb c"), "https://example.org/abc", "an address is shown on one line")

        // The calendar: whose event it is.
        let me = RawParticipant(name: "Me", url: URL(string: "mailto:me@example.org"), status: .accepted, isCurrentUser: true)
        let other = RawParticipant(name: "Dana", url: URL(string: "mailto:Dana@Example.org?subject=x"), status: .pending, isCurrentUser: false)
        func raw(organizer: RawParticipant?, attendees: [RawParticipant], writable: Bool) -> RawEvent {
            RawEvent(identifier: "e1", calendarID: "c1", title: "Interview", start: Date(timeIntervalSince1970: 1_800_000_000),
                     end: Date(timeIntervalSince1970: 1_800_001_800), allDay: false, location: nil, url: nil, notes: nil,
                     status: .confirmed, isOccurrenceOfSeries: false, calendarWritable: writable, organizer: organizer, attendees: attendees)
        }
        let zone = TimeZone(identifier: "Asia/Riyadh") ?? .gmt
        func mine(_ event: RawEvent) -> String { CalendarMapping.event(event, in: zone).mine ? "mine" : "not mine" }
        expect(mine(raw(organizer: me, attendees: [me, other], writable: true)), "mine", "an event the founder organised")
        expect(mine(raw(organizer: other, attendees: [me, other], writable: true)), "not mine", "an invitation from someone else, on the founder's own calendar")
        expect(mine(raw(organizer: other, attendees: [], writable: true)), "not mine", "someone else's event with no guests")
        expect(mine(raw(organizer: nil, attendees: [], writable: true)), "mine", "the founder's own event with no guests")
        expect(mine(raw(organizer: nil, attendees: [], writable: false)), "not mine", "an event in a subscribed calendar")
        expect(mine(raw(organizer: nil, attendees: [other], writable: true)), "not mine", "guests and no organiser")
        let mapped = CalendarMapping.event(raw(organizer: other, attendees: [me, other], writable: true), in: zone)
        expect(mapped.organizerEmail, "Dana@Example.org", "the organiser's address")
        expect(mapped.organizer, "Dana", "the organiser's name")
        expect(CalendarMapping.event(raw(organizer: nil, attendees: [], writable: true), in: zone).organizerEmail, "", "no organiser, no address")

        for failure in failures { print("FAIL \(failure)") }
        print(failures.isEmpty ? "ok: \(count) checks" : "\(failures.count) of \(count) checks failed")
        return failures.isEmpty
    }
}
