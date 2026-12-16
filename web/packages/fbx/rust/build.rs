// fbx.wasm starts with room for a typical first call. format's call reserves four times its input in one memory grow
// (wasm.rs's RESERVE_PER_BYTE), and V8 counts a grow towards collecting the page's heap: a first call that grows the
// memory pays a full collection inside it. A 1.3 MB raw-array grid's first call paid about 1.3 ms of that (RUST.md's
// first calls); with 8 MB from the start the call grows nothing. Only the WebAssembly module is affected, the rlib
// and native builds are not.
fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("wasm32") {
        println!("cargo:rustc-cdylib-link-arg=--initial-memory=8388608");
    }
}
