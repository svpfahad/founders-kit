import Foundation

/// Keeps ~/Library/LaunchAgents/com.founderskit.hq.plist in step with `settings.openAtLogin`.
/// It acts only for the installed app at /Applications/HQ.app, and never when HQ_NO_LOGIN_ITEM=1.
enum LoginItem {
    static let installedPath = "/Applications/HQ.app"

    static var isAllowed: Bool {
        if ProcessInfo.processInfo.environment["HQ_NO_LOGIN_ITEM"] == "1" { return false }
        return Bundle.main.bundleURL.standardizedFileURL.path == installedPath
    }

    static var plistURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/LaunchAgents/com.founderskit.hq.plist")
    }

    static func sync(openAtLogin: Bool) {
        guard isAllowed else { return }
        let fm = FileManager.default
        let url = plistURL
        if openAtLogin {
            let plist: [String: Any] = [
                "Label": "com.founderskit.hq",
                "ProgramArguments": ["/usr/bin/open", "-a", installedPath, "--args", "--hidden"],
                "RunAtLoad": true,
            ]
            guard let data = try? PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0) else { return }
            if (try? Data(contentsOf: url)) == data { return }
            try? fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? data.write(to: url, options: .atomic)
        } else if fm.fileExists(atPath: url.path) {
            try? fm.removeItem(at: url)
        }
    }
}
