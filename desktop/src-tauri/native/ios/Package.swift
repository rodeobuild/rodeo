// swift-tools-version:5.3

import PackageDescription

let package = Package(
  name: "tauri-plugin-rodeo-native",
  platforms: [
    .macOS(.v10_13),
    .iOS(.v14),
  ],
  products: [
    .library(
      name: "tauri-plugin-rodeo-native",
      type: .static,
      targets: ["tauri-plugin-rodeo-native"])
  ],
  dependencies: [
    // put beside this package by the plugin's build (tauri-plugin's ios_path)
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-rodeo-native",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources")
  ]
)
