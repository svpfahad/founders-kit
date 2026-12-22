// swift-tools-version:6.2
import PackageDescription

let package = Package(
    name: "HQ",
    platforms: [.macOS(.v15)],
    products: [
        .executable(name: "HQ", targets: ["HQ"]),
    ],
    targets: [
        .executableTarget(
            name: "HQ",
            path: "Sources/HQ",
            swiftSettings: [
                // An AppKit app: everything runs on the main thread unless marked otherwise.
                .defaultIsolation(MainActor.self),
            ],
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("WebKit"),
                .linkedFramework("UserNotifications"),
                .linkedFramework("Carbon"),
            ]
        ),
    ]
)
