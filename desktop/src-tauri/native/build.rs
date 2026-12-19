//! Builds the Swift package in ios/ and the Kotlin library in android/ and links them into the app.
//! The plugin has no commands of its own: the page never calls it; the shell's Rust does (src/lib.rs
//! here, files.rs and the platform modules in the shell).

const COMMANDS: &[&str] = &[];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .ios_path("ios")
        .android_path("android")
        .build();
}
