// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Sentry",
    platforms: [
        .macOS(.v13)
    ],
    products: [
        .executable(name: "Sentry", targets: ["Sentry"])
    ],
    targets: [
        .executableTarget(
            name: "Sentry",
            path: "Sources/Sentry",
            exclude: ["Resources"]
        ),
        .testTarget(
            name: "SentryTests",
            dependencies: ["Sentry"],
            path: "Tests/SentryTests"
        )
    ],
    swiftLanguageModes: [.v5]
)
