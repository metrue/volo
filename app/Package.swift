// swift-tools-version: 6.0
import PackageDescription

// Each module imports only the ones listed before it, and Screens never imports Relay: the app target joins them.
let package = Package(
    name: "Volo",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [
        .library(name: "Wire", targets: ["Wire"]),
        .library(name: "Chat", targets: ["Chat"]),
        .library(name: "Relay", targets: ["Relay"]),
        .library(name: "Screens", targets: ["Screens"]),
    ],
    targets: [
        .target(name: "Wire"),
        .target(name: "Chat", dependencies: ["Wire"]),
        .target(name: "Relay", dependencies: ["Wire", "Chat"]),
        .target(name: "Screens", dependencies: ["Wire", "Chat"]),
        .testTarget(name: "WireTests", dependencies: ["Wire"]),
        .testTarget(name: "ChatTests", dependencies: ["Chat"]),
        .testTarget(name: "RelayTests", dependencies: ["Relay"]),
    ]
)
