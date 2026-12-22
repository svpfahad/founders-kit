import Foundation
import CryptoKit

/// Where HQ keeps its files.
struct HQPaths {
    let dataDir: URL
    let logDir: URL

    var configFile: URL { dataDir.appendingPathComponent("config.json") }
    var tokenFile: URL { dataDir.appendingPathComponent("token") }
    var logFile: URL { logDir.appendingPathComponent("server.log") }

    /// `HQ_DATA_DIR` and `HQ_LOG_DIR` in the app's own environment override the defaults (used by tests).
    static func current(environment: [String: String] = ProcessInfo.processInfo.environment) -> HQPaths {
        let home = FileManager.default.homeDirectoryForCurrentUser
        func override(_ key: String) -> URL? {
            guard let value = environment[key], !value.isEmpty else { return nil }
            return URL(fileURLWithPath: (value as NSString).expandingTildeInPath, isDirectory: true)
        }
        return HQPaths(
            dataDir: override("HQ_DATA_DIR") ?? home.appendingPathComponent("Library/Application Support/HQ", isDirectory: true),
            logDir: override("HQ_LOG_DIR") ?? home.appendingPathComponent("Library/Logs/HQ", isDirectory: true)
        )
    }

    /// The token the server wrote when it started, or nil when there is none that looks right.
    func readToken() -> String? {
        guard let data = try? Data(contentsOf: tokenFile),
              let text = String(data: data, encoding: .utf8) else { return nil }
        let token = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // It goes into a cookie and a header, so only plain characters are accepted.
        guard token.wholeMatch(of: /[A-Za-z0-9_\-]{8,512}/) != nil else { return nil }
        return token
    }
}

/// `config.json`, written by the installer.
struct HQConfig: Equatable {
    static let defaultPort = 47821
    static let nodeFallbacks = ["/opt/homebrew/bin/node", "/usr/local/bin/node"]

    let nodePath: String
    let appRoot: URL
    let port: Int

    var serverEntry: URL { appRoot.appendingPathComponent("server/src/index.ts") }
    var origin: String { "http://127.0.0.1:\(port)" }

    static func load(paths: HQPaths) -> Result<HQConfig, StartupError> {
        let file = paths.configFile
        guard let data = try? Data(contentsOf: file) else {
            return .failure(.configMissing(path: file.path))
        }
        guard let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let rootText = object["appRoot"] as? String, !rootText.isEmpty else {
            return .failure(.configUnreadable(path: file.path))
        }

        var port = defaultPort
        if let value = object["port"] {
            guard let number = value as? Int, (1...65535).contains(number) else {
                return .failure(.configUnreadable(path: file.path))
            }
            port = number
        }

        let configuredNode = (object["node"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        let candidates = [configuredNode].compactMap { $0 } + nodeFallbacks
        guard let node = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
            return .failure(.nodeNotFound(path: configuredNode ?? nodeFallbacks[0]))
        }

        let root = URL(fileURLWithPath: (rootText as NSString).expandingTildeInPath, isDirectory: true)
        let config = HQConfig(nodePath: node, appRoot: root, port: port)
        guard FileManager.default.fileExists(atPath: config.serverEntry.path) else {
            return .failure(.serverFileMissing(path: config.serverEntry.path))
        }
        return .success(config)
    }
}

/// Everything that can stop HQ from starting, in words for the error view.
enum StartupError: Error, Equatable {
    case configMissing(path: String)
    case configUnreadable(path: String)
    case nodeNotFound(path: String)
    case serverFileMissing(path: String)
    case portInUse(port: Int)
    case launchFailed(detail: String)
    case serverStopped(lines: [String])
    case serverNotReady(lines: [String])

    var title: String {
        switch self {
        case .configMissing: "HQ is not set up yet"
        case .configUnreadable: "HQ's settings file cannot be read"
        case .nodeNotFound: "Node was not found"
        case .serverFileMissing: "The HQ server was not found"
        case .portInUse(let port): "Port \(port) is used by another program"
        case .launchFailed: "The HQ server could not be started"
        case .serverStopped: "The HQ server stopped"
        case .serverNotReady: "The HQ server did not answer"
        }
    }

    var message: String {
        switch self {
        case .configMissing(let path):
            "There is no settings file at \(path). In Terminal, in the kit's folder, run: bash setup.sh"
        case .configUnreadable(let path):
            "The settings file at \(path) is not valid. It needs \"node\", \"appRoot\" and \"port\". In Terminal, in the kit's folder, run: bash setup.sh"
        case .nodeNotFound(let path):
            "Node was not found at \(path), nor at /opt/homebrew/bin/node or /usr/local/bin/node. If it is gone, install it from nodejs.org. Then in Terminal, in the kit's folder, run: bash setup.sh"
        case .serverFileMissing(let path):
            "There is no server file at \(path). In Terminal, in the kit's folder, run: bash setup.sh"
        case .portInUse(let port):
            "Another program answers on port \(port), so HQ cannot start its server there. Quit that program, or set another port in config.json."
        case .launchFailed(let detail):
            "Starting Node failed: \(detail)"
        case .serverStopped:
            "It stopped 5 times within a minute, so HQ stopped restarting it. The last lines of its log:"
        case .serverNotReady:
            "It was started but did not answer within 20 seconds. The last lines of its log:"
        }
    }

    var logLines: [String] {
        switch self {
        case .serverStopped(let lines), .serverNotReady(let lines): lines
        default: []
        }
    }

    /// One line for stderr in snapshot mode.
    var oneLine: String {
        var line = "\(title). \(message)"
        if !logLines.isEmpty { line += " " + logLines.joined(separator: " | ") }
        return line.replacingOccurrences(of: "\n", with: " ")
    }
}

/// Checks for values that come from the page.
enum Routes {
    /// "#/home", "#/chats/abc_1"
    static func isValidRoute(_ text: String) -> Bool {
        text.wholeMatch(of: /#\/[a-z]+(\/[A-Za-z0-9_\-]+)?/) != nil
    }

    static func isValidBriefID(_ text: String) -> Bool {
        text.wholeMatch(of: /[A-Za-z0-9_\-]{1,64}/) != nil
    }
}

/// What the program on HQ's port turned out to be.
enum Proof: Equatable {
    /// It proved that it holds HQ's token: it is HQ's own server.
    case ours
    /// Something answers, but it is not HQ's server with this token.
    case other
    case unreachable
}

/// HQ's server sends no redirects, so one is not followed: it would mean another program answered.
nonisolated final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? {
        nil
    }
}

/// Plain HTTP to the local server, outside the web views.
enum LocalHTTP {
    static let noRedirects = NoRedirects()

    static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 4
        configuration.timeoutIntervalForResource = 8
        configuration.httpCookieStorage = nil
        configuration.urlCache = nil
        return URLSession(configuration: configuration)
    }()

    enum Answer {
        case status(Int, Data)
        case unreachable
    }

    static func get(_ path: String, config: HQConfig, token: String?) async -> Answer {
        guard let url = URL(string: config.origin + path) else { return .unreachable }
        var request = URLRequest(url: url)
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        do {
            let (data, response) = try await session.data(for: request, delegate: noRedirects)
            guard let http = response as? HTTPURLResponse else { return .unreachable }
            return .status(http.statusCode, data)
        } catch {
            return .unreachable
        }
    }

    /// Asks whoever answers on HQ's port to prove it holds the token, without sending the token:
    /// the answer must be a keyed hash of a value picked here. Only a server that could read HQ's
    /// private token file can give it, so a program that merely sits on the port is found out
    /// before it is sent anything.
    static func prove(config: HQConfig, token: String?) async -> Proof {
        var generator = SystemRandomNumberGenerator()
        let nonce = (0..<32)
            .map { _ in String(format: "%02x", UInt8.random(in: .min ... .max, using: &generator)) }
            .joined()
        switch await get("/api/hello?nonce=\(nonce)", config: config, token: nil) {
        case .unreachable:
            return .unreachable
        case .status(200, let data):
            guard let token,
                  let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let answer = object["proof"] as? String else { return .other }
            let key = SymmetricKey(data: Data(token.utf8))
            let expected = HMAC<SHA256>.authenticationCode(for: Data("hq-hello-v1:\(nonce)".utf8), using: key)
            let hex = expected.map { String(format: "%02x", $0) }.joined()
            return hex == answer ? .ours : .other
        case .status:
            return .other
        }
    }
}
