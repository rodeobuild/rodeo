//! Builds the Swift package in ios/ and links it into the app. The plugin has no commands of its
//! own: the page never calls it; the shell's Rust does (src/lib.rs here, files.rs in the shell).

const COMMANDS: &[&str] = &[];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).ios_path("ios").build();
}
