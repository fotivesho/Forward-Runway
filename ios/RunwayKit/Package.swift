// swift-tools-version: 6.0
import PackageDescription

// The forecasting engine, shared by the app (and later its widgets). Pure Swift + Foundation:
// no UI, no storage, so it can be tested on its own with `swift test`.
let package = Package(
    name: "RunwayKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "RunwayKit", targets: ["RunwayKit"]),
    ],
    targets: [
        .target(name: "RunwayKit"),
        .testTarget(
            name: "RunwayKitTests",
            dependencies: ["RunwayKit"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
