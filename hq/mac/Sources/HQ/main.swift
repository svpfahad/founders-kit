import AppKit

// `HQ --site <link>…` prints what HQ would do with each link ("open", "ask" or "refuse") and
// `HQ --self-check` tests the rules that need no window. Both start nothing and exit.
if let index = CommandLine.arguments.firstIndex(of: "--site") {
    for text in CommandLine.arguments[(index + 1)...] { print(KnownSites.line(for: text, portal: KnownSites.portalHost())) }
    exit(0)
}
if CommandLine.arguments.contains("--self-check") { exit(SelfCheck.run() ? 0 : 1) }

let options: LaunchOptions
switch LaunchOptions.parse(Array(CommandLine.arguments.dropFirst())) {
case .success(let parsed):
    options = parsed
case .failure(let error):
    FileHandle.standardError.write(Data("HQ: \(error.message)\n".utf8))
    exit(2)
}

let app = NSApplication.shared

// SIGTERM (kill, logout scripts) quits the normal way, so the server is stopped too.
signal(SIGTERM, SIG_IGN)
let terminationSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
terminationSource.setEventHandler { @Sendable in
    // Through the run loop, not a dispatch block: terminate may wait in a nested loop
    // that must still be able to run main-queue work.
    RunLoop.main.perform { MainActor.assumeIsolated { NSApp.terminate(nil) } }
}
terminationSource.resume()

if let snapshot = options.snapshot {
    // No Dock icon, no focus, and no single-instance rule: it may run next to a normal HQ.
    app.setActivationPolicy(.accessory)
    let runner = SnapshotRunner(options: snapshot)
    app.delegate = runner
    withExtendedLifetime(runner) { app.run() }
} else {
    if SingleInstance.handOffToRunningCopy() { exit(0) }
    app.setActivationPolicy(.regular)
    let delegate = AppDelegate(startHidden: options.hidden)
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
}
