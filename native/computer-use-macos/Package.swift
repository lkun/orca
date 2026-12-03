// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "OCCComputerUseMacOS",
    platforms: [
        // Keep equal to MACOS_DEPLOYMENT_TARGET, the helper's LSMinimumSystemVersion (#20418).
        .macOS("13.4")
    ],
    products: [
        .library(
            name: "OCCComputerUseMacOSCore",
            targets: ["OCCComputerUseMacOSCore"]
        ),
        .executable(
            name: "occ-computer-use-macos",
            targets: ["OCCComputerUseMacOS"]
        )
    ],
    targets: [
        .target(
            name: "OCCComputerUseMacOSCore",
            path: "Sources/OCCComputerUseMacOSCore"
        ),
        .executableTarget(
            name: "OCCComputerUseMacOS",
            dependencies: ["OCCComputerUseMacOSCore"],
            path: "Sources/OCCComputerUseMacOS"
        ),
        .testTarget(
            name: "OCCComputerUseMacOSTests",
            dependencies: ["OCCComputerUseMacOSCore"],
            path: "Tests/OCCComputerUseMacOSTests"
        )
    ]
)
