// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "TautFormat",
    platforms: [
        .macOS(.v13),
        .iOS(.v16),
    ],
    products: [
        .library(
            name: "TautFormat",
            targets: ["TautFormat"]
        ),
    ],
    targets: [
        .target(
            name: "TautFormat",
            dependencies: []
        ),
        .testTarget(
            name: "TautFormatTests",
            dependencies: ["TautFormat"]
        ),
    ]
)
