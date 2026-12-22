import Carbon.HIToolbox

/// The global shortcut. Carbon's RegisterEventHotKey needs no Accessibility permission.
final class HotKey {
    private var hotKeyRef: EventHotKeyRef?
    private var handlerRef: EventHandlerRef?
    private(set) var current: String?
    var onPress: (() -> Void)?

    /// "ctrl+alt+space", "ctrl+alt+h", "cmd+shift+h" or "none". Unknown values count as "none".
    func set(_ choice: String) {
        guard choice != current else { return }
        current = choice
        unregister()
        guard let (keyCode, modifiers) = Self.keys(for: choice) else { return }
        installHandlerIfNeeded()
        let id = EventHotKeyID(signature: OSType(0x4851_686B), id: 1) // "HQhk"
        RegisterEventHotKey(keyCode, modifiers, id, GetApplicationEventTarget(), 0, &hotKeyRef)
    }

    private static func keys(for choice: String) -> (UInt32, UInt32)? {
        switch choice {
        case "ctrl+alt+space": (UInt32(kVK_Space), UInt32(controlKey | optionKey))
        case "ctrl+alt+h": (UInt32(kVK_ANSI_H), UInt32(controlKey | optionKey))
        case "cmd+shift+h": (UInt32(kVK_ANSI_H), UInt32(cmdKey | shiftKey))
        default: nil
        }
    }

    private func installHandlerIfNeeded() {
        guard handlerRef == nil else { return }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let me = Unmanaged.passUnretained(self).toOpaque()
        InstallEventHandler(GetApplicationEventTarget(), hotKeyPressed, 1, &spec, me, &handlerRef)
    }

    private func unregister() {
        if let hotKeyRef { UnregisterEventHotKey(hotKeyRef) }
        hotKeyRef = nil
    }

    fileprivate func fire() { onPress?() }
}

private nonisolated func hotKeyPressed(_ next: EventHandlerCallRef?, _ event: EventRef?, _ userData: UnsafeMutableRawPointer?) -> OSStatus {
    guard let userData else { return OSStatus(eventNotHandledErr) }
    let hotKey = Unmanaged<HotKey>.fromOpaque(userData).takeUnretainedValue()
    Task { @MainActor in hotKey.fire() }
    return noErr
}
