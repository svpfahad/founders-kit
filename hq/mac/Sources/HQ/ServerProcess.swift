import Foundation
import Darwin

enum ServerState: Equatable {
    /// First start, or "Try again".
    case starting
    /// The server stopped and is being started again.
    case restarting
    case ready(token: String)
    case failed(StartupError)
}

/// Starts the Node server, restarts it when it stops, and stops it on quit.
final class ServerSupervisor {
    let paths: HQPaths
    let log: ServerLog
    private(set) var config: HQConfig?
    private(set) var state: ServerState = .starting {
        didSet { if state != oldValue { onChange?(state) } }
    }
    var onChange: ((ServerState) -> Void)?

    private var process: Process?
    /// Our end of the server's stdin. It stays open while HQ runs; the server exits when it closes.
    private var stdinPipe: Pipe?
    private var failureTimes: [Date] = []
    /// Bumped whenever earlier timers and exit handlers must be ignored.
    private var generation = 0
    private var stopping = false

    private static let readyTimeout: TimeInterval = 20
    private static let restartDelays: [TimeInterval] = [1, 2, 5]

    init(paths: HQPaths) {
        self.paths = paths
        self.log = ServerLog(file: paths.logFile)
    }

    var token: String? {
        if case .ready(let token) = state { return token }
        return nil
    }

    /// True when HQ started the server itself (false when it uses one that was already running).
    var ownsServer: Bool { process != nil }

    // MARK: Start

    /// A fresh start: at launch and on "Try again".
    func start() {
        generation += 1
        stopping = false
        failureTimes = []
        state = .starting
        let gen = generation
        Task { await boot(gen: gen) }
    }

    private func boot(gen: Int) async {
        let config: HQConfig
        switch HQConfig.load(paths: paths) {
        case .failure(let error):
            state = .failed(error)
            return
        case .success(let loaded):
            config = loaded
            self.config = loaded
        }

        // A server may already be running on the port (another HQ, or one left over). It has to
        // prove that it holds HQ's token before HQ sends that token or loads a page from it.
        var token = paths.readToken()
        var proof = await LocalHTTP.prove(config: config, token: token)
        var looks = 0
        while proof == .other, looks < 4 {
            // An HQ server saves its token just after it starts to listen: look again before giving up.
            try? await Task.sleep(for: .milliseconds(300))
            guard gen == generation else { return }
            looks += 1
            token = paths.readToken()
            proof = await LocalHTTP.prove(config: config, token: token)
        }
        guard gen == generation else { return }
        switch proof {
        case .ours:
            guard let token else {
                state = .failed(.portInUse(port: config.port))
                return
            }
            log.note("Using the HQ server already running on port \(config.port).")
            state = .ready(token: token)
            return
        case .other:
            log.note("Another program answers on port \(config.port) and could not prove it is HQ. HQ's token was not sent to it.")
            state = .failed(.portInUse(port: config.port))
            return
        case .unreachable:
            break
        }
        launch(config: config)
    }

    private func launch(config: HQConfig) {
        generation += 1
        let gen = generation

        let process = Process()
        process.executableURL = URL(fileURLWithPath: config.nodePath)
        process.arguments = [config.serverEntry.path]
        process.currentDirectoryURL = config.appRoot
        process.environment = serverEnvironment(config: config)

        let stdin = Pipe()
        let output = Pipe()
        process.standardInput = stdin
        process.standardOutput = output
        process.standardError = output

        let log = self.log
        output.fileHandleForReading.readabilityHandler = { @Sendable handle in
            let data = handle.availableData
            if data.isEmpty {
                handle.readabilityHandler = nil
            } else {
                log.append(data)
            }
        }
        process.terminationHandler = { @Sendable [weak self] finished in
            let status = finished.terminationStatus
            Task { @MainActor in self?.processExited(status: status, gen: gen) }
        }

        log.note("Starting: \(config.nodePath) \(config.serverEntry.path) (port \(config.port))")
        do {
            try process.run()
        } catch {
            output.fileHandleForReading.readabilityHandler = nil
            state = .failed(.launchFailed(detail: error.localizedDescription))
            return
        }
        self.process = process
        self.stdinPipe = stdin
        Task { await waitUntilReady(gen: gen, config: config) }
    }

    private func serverEnvironment(config: HQConfig) -> [String: String] {
        var environment = ProcessInfo.processInfo.environment
        environment["HQ_DATA_DIR"] = paths.dataDir.path
        environment["HQ_PORT"] = String(config.port)
        environment["HQ_PARENT_WATCH"] = "1"
        // Apps opened from the Dock get a short PATH; the server may need tools next to Node.
        let nodeDir = (config.nodePath as NSString).deletingLastPathComponent
        let existing = (environment["PATH"] ?? "").split(separator: ":").map(String.init)
        var seen = Set<String>()
        environment["PATH"] = ([nodeDir, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"] + existing)
            .filter { !$0.isEmpty && seen.insert($0).inserted }
            .joined(separator: ":")
        return environment
    }

    private func waitUntilReady(gen: Int, config: HQConfig) async {
        let deadline = Date().addingTimeInterval(Self.readyTimeout)
        while Date() < deadline {
            guard gen == generation, !stopping else { return }
            // The server writes a new token once it listens, so read it every time. The server has to
            // prove that it holds that token before HQ sends it.
            if let token = paths.readToken(),
               await LocalHTTP.prove(config: config, token: token) == .ours {
                guard gen == generation, !stopping else { return }
                state = .ready(token: token)
                return
            }
            try? await Task.sleep(for: .milliseconds(250))
        }
        guard gen == generation, !stopping else { return }
        generation += 1 // its exit is expected now
        terminateProcess()
        state = .failed(.serverNotReady(lines: log.lastLines(5)))
    }

    // MARK: Exit and restart

    private func processExited(status: Int32, gen: Int) {
        guard gen == generation, !stopping else { return }
        process = nil
        stdinPipe = nil
        log.note("The server stopped (exit status \(status)).")

        let now = Date()
        failureTimes = failureTimes.filter { now.timeIntervalSince($0) < 60 } + [now]
        if failureTimes.count >= 5 {
            let lines = log.lastLines(5)
            if lines.contains(where: { $0.contains("EADDRINUSE") }), let config {
                state = .failed(.portInUse(port: config.port))
            } else {
                state = .failed(.serverStopped(lines: lines))
            }
            return
        }

        let delay = Self.restartDelays[min(failureTimes.count - 1, Self.restartDelays.count - 1)]
        state = .restarting
        generation += 1
        let restartGen = generation
        Task {
            try? await Task.sleep(for: .seconds(delay))
            guard restartGen == self.generation, !self.stopping, let config = self.config else { return }
            self.launch(config: config)
        }
    }

    // MARK: Checks from outside

    /// After wake: the server may have been restarted by someone else and written a new token.
    func refreshToken() async {
        guard case .ready(let old) = state, let config,
              let fresh = paths.readToken(), fresh != old else { return }
        if await LocalHTTP.prove(config: config, token: fresh) == .ours {
            state = .ready(token: fresh)
        }
    }

    /// Asked before each badge poll. A server HQ started itself is HQ's own for as long as it runs.
    /// One that was already running is asked to prove itself again: it may have stopped, and
    /// another program may have taken its port.
    func confirmServer() async -> Bool {
        guard case .ready(let token) = state, let config, !stopping else { return false }
        if process != nil { return true }
        let gen = generation
        switch await LocalHTTP.prove(config: config, token: token) {
        case .ours:
            return gen == generation
        case .other, .unreachable:
            guard gen == generation, case .ready = state, process == nil, !stopping else { return false }
            await boot(gen: gen)
            return false
        }
    }

    /// The badge poll could not reach the server. Ours is restarted by its exit handler;
    /// a server we only borrowed is checked again, and replaced by our own if it is gone.
    func serverSeemsDown() {
        guard case .ready = state, process == nil, !stopping else { return }
        let gen = generation
        Task { await boot(gen: gen) }
    }

    // MARK: Stop

    /// SIGTERM, then SIGKILL after 3 s. Calls `done` once the server is gone (or was never ours).
    func stop(then done: @escaping () -> Void) {
        stopping = true
        generation += 1
        guard let process, process.isRunning else {
            done()
            return
        }
        terminateProcess()
        stoppingProcess = process
        stopDone = done
        stopStarted = Date()
        // A run-loop timer, not a Task: during quit AppKit waits in a nested run loop,
        // where a timer in common modes still fires.
        let timer = Timer(timeInterval: 0.1, repeats: true) { @Sendable [weak self] timer in
            let finished = MainActor.assumeIsolated { self?.checkStopped() ?? true }
            if finished { timer.invalidate() }
        }
        RunLoop.main.add(timer, forMode: .common)
    }

    private var stoppingProcess: Process?
    private var stopDone: (() -> Void)?
    private var stopStarted = Date()

    /// True once the server is gone and `done` was called.
    private func checkStopped() -> Bool {
        guard let process = stoppingProcess else { return true }
        if process.isRunning {
            guard Date().timeIntervalSince(stopStarted) >= 3 else { return false }
            kill(process.processIdentifier, SIGKILL)
        }
        stoppingProcess = nil
        let done = stopDone
        stopDone = nil
        done?()
        return true
    }

    private func terminateProcess() {
        guard let process else { return }
        if process.isRunning { process.terminate() }
        try? stdinPipe?.fileHandleForWriting.close()
        let pid = process.processIdentifier
        Task {
            try? await Task.sleep(for: .seconds(3))
            if process.isRunning { kill(pid, SIGKILL) }
        }
        self.process = nil
        self.stdinPipe = nil
    }
}

/// `server.log`: the server's stdout and stderr. A new file starts past 5 MB; one old file is kept.
nonisolated final class ServerLog: @unchecked Sendable {
    let file: URL
    private let queue = DispatchQueue(label: "com.founderskit.hq.serverlog")
    private let maxBytes: UInt64 = 5 * 1024 * 1024
    private var handle: FileHandle?
    private var size: UInt64 = 0
    private var recent: [String] = []
    private var partialLine = ""

    init(file: URL) {
        self.file = file
    }

    /// Output from the server.
    func append(_ data: Data) {
        queue.async {
            self.write(data)
            let text = self.partialLine + String(decoding: data, as: UTF8.self)
            var lines = text.components(separatedBy: "\n")
            self.partialLine = lines.removeLast()
            let kept = lines.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            self.recent = Array((self.recent + kept).suffix(20))
        }
    }

    /// A line from HQ itself.
    func note(_ text: String) {
        let stamp = ISO8601DateFormatter().string(from: Date())
        let data = Data("[HQ \(stamp)] \(text)\n".utf8)
        queue.async { self.write(data) }
    }

    func lastLines(_ count: Int) -> [String] {
        queue.sync {
            var lines = recent
            let tail = partialLine.trimmingCharacters(in: .whitespaces)
            if !tail.isEmpty { lines.append(tail) }
            return Array(lines.suffix(count))
        }
    }

    private func write(_ data: Data) {
        if handle == nil { open() }
        if size + UInt64(data.count) > maxBytes { rotate() }
        guard let handle else { return }
        do {
            try handle.write(contentsOf: data)
            size += UInt64(data.count)
        } catch {
            self.handle = nil
        }
    }

    private func open() {
        let fm = FileManager.default
        try? fm.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        if !fm.fileExists(atPath: file.path) {
            fm.createFile(atPath: file.path, contents: nil)
        }
        handle = try? FileHandle(forWritingTo: file)
        size = (try? handle?.seekToEnd()) ?? 0
    }

    private func rotate() {
        try? handle?.close()
        handle = nil
        let old = file.appendingPathExtension("1")
        let fm = FileManager.default
        try? fm.removeItem(at: old)
        try? fm.moveItem(at: file, to: old)
        open()
    }
}
