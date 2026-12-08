// Builds the booleans' WebAssembly from this crate into packages/vwx/csg.wasm, the file @rodeo.build/vwx ships and the
// editor loads, and notes in built.json what it was built from. Run from web/ after changing the Rust:
//   node packages/vwx/rust/csg/build.mjs
// Needs rustup's Rust with the wasm32-unknown-unknown target (`rustup target add wasm32-unknown-unknown`); Homebrew's
// rustc has no WebAssembly target, so ~/.cargo/bin goes first on the PATH. csg.wasm is kept in git, so building the
// editor needs no Rust: packages/vwx/src/csgWasm.check.ts fails when the sources no longer match built.json.

import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const crate = dirname(fileURLToPath(import.meta.url));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** One hash of the manifest, lock file and Rust sources, each named, in name order: csgWasm.check.ts makes the same. */
function sourcesHash() {
  const files = ["Cargo.toml", "Cargo.lock", ...readdirSync(join(crate, "src")).filter((f) => f.endsWith(".rs")).sort().map((f) => `src/${f}`)];
  const h = createHash("sha256");
  for (const f of files) h.update(`${f}\n`).update(readFileSync(join(crate, f), "utf8").replace(/\r\n/g, "\n")).update("\n");
  return h.digest("hex");
}
const out = join(crate, "../../csg.wasm");
const env = { ...process.env, PATH: `${join(homedir(), ".cargo/bin")}:${process.env.PATH}` };
execFileSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "--locked"], { cwd: crate, env, stdio: "inherit" });
copyFileSync(join(crate, "target/wasm32-unknown-unknown/release/rodeo_csg.wasm"), out);
const rustc = execFileSync("rustc", ["--version"], { env, encoding: "utf8" }).trim();
const built = { rustc, sources: sourcesHash(), wasm: sha256(readFileSync(out)) };
writeFileSync(join(crate, "built.json"), JSON.stringify(built, null, 2) + "\n");
console.log(`packages/vwx/csg.wasm: ${readFileSync(out).length.toLocaleString("en")} bytes, ${rustc}`);
