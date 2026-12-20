// The format packages' Rust (web/packages/Cargo.toml): each package that has been ported keeps a crate in
// packages/<name>/rust (rodeo-<name>, on rodeo-format in packages/format/rust), built to WebAssembly as
// packages/<name>/<name>.wasm, which the package runs in place of its TypeScript once it is handed the module
// (packages/RUST.md). The modules are kept in git, so building the editor or the packages needs no Rust. Run from web/:
//   npx tsx scripts/rust.ts build [name…]  builds every ported package's crate (or the ones named) with rustup's
//                                          cargo, copies each module beside its package.json, notes in its
//                                          rust/built.json what it was built from, makes sure its package.json ships
//                                          it, and rewrites the editor's list of them (src/app/formatWasmUrls.ts)
//   npx tsx scripts/rust.ts check          fails when a module no longer matches its Rust, or its package doesn't ship
//                                          or route it; needs no Rust (packages.ts check runs the same)
//   npx tsx scripts/rust.ts list           the ported packages and their modules' sizes
// Needs rustup's Rust with the wasm32-unknown-unknown target (`rustup target add wasm32-unknown-unknown`); Homebrew's
// rustc has no WebAssembly target, so ~/.cargo/bin goes first on the PATH.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(web, "packages");
const urlsFile = join(web, "src/app/formatWasmUrls.ts");

/** A ported package's crate. */
export interface Crate {
  /** the package's folder: off */
  dir: string;
  /** the crate's name: rodeo-off */
  crate: string;
  /** its folder: packages/off/rust */
  rust: string;
  /** the module: packages/off/off.wasm */
  wasm: string;
}

/** Every package with a crate in its rust/ folder (rodeo-format, which every crate builds on, is not one). */
export function rustCrates(): Crate[] {
  return readdirSync(packagesDir)
    .filter((dir) => dir !== "format" && existsSync(join(packagesDir, dir, "rust/Cargo.toml")))
    .sort()
    .map((dir) => ({ dir, crate: `rodeo-${dir}`, rust: join(packagesDir, dir, "rust"), wasm: join(packagesDir, dir, `${dir}.wasm`) }));
}

const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

function rsFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith(".rs")) out.push(p);
    }
  };
  if (existsSync(join(dir, "src"))) walk(join(dir, "src"));
  return out;
}

/**
 * One hash of what a crate's module is built from: its manifest and Rust, those of every crate it names by path
 * (rodeo-format), and the workspace's [workspace.package] and [profile.release], each file named, in name order.
 */
export function sourcesHash(rust: string): string {
  const files = new Set<string>();
  const visit = (crateDir: string): void => {
    const toml = join(crateDir, "Cargo.toml");
    if (files.has(toml)) return;
    files.add(toml);
    for (const f of rsFiles(crateDir)) files.add(f);
    // a build script can set the module's link flags (fbx's initial memory), so it is part of what the module is built from
    const script = join(crateDir, "build.rs");
    if (existsSync(script)) files.add(script);
    for (const m of readFileSync(toml, "utf8").matchAll(/path\s*=\s*"([^"]+)"/g)) visit(resolve(crateDir, m[1]!));
  };
  visit(rust);
  const h = createHash("sha256");
  const workspace = readFileSync(join(packagesDir, "Cargo.toml"), "utf8").replace(/\r\n/g, "\n");
  for (const block of ["workspace.package", "profile.release"]) {
    const body = new RegExp(`^\\[${block.replace(".", "\\.")}\\]\\n([^[]*)`, "m").exec(workspace)?.[1] ?? "";
    h.update(`Cargo.toml [${block}]\n${body.trim()}\n`);
  }
  // the cargo config every module is linked with (its initial memory, packages/.cargo/config.toml)
  h.update(`.cargo/config.toml\n${readFileSync(join(packagesDir, ".cargo/config.toml"), "utf8").replace(/\r\n/g, "\n")}\n`);
  const named = [...files].map((f) => [relative(packagesDir, f).split("\\").join("/"), f] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [name, f] of named) h.update(`${name}\n`).update(readFileSync(f, "utf8").replace(/\r\n/g, "\n")).update("\n");
  return h.digest("hex");
}

interface Built {
  rustc: string;
  sources: string;
  wasm: string;
}

/** The editor's list of the modules: each one's URL beside the bundle, written as Vite finds them. */
function urlsText(crates: readonly Crate[]): string {
  const rows = crates.map((c) => `  ${/^[a-z_$][\w$]*$/.test(c.dir) ? c.dir : JSON.stringify(c.dir)}: () => new URL("../../packages/${c.dir}/${c.dir}.wasm", import.meta.url),`);
  return `// Written by \`npx tsx scripts/rust.ts build\`: each format package ported to Rust, with where its WebAssembly is beside
// the editor's bundle. formatWasm.ts fetches one the first time its format is read; until then, and if it fails,
// the package's TypeScript does the work.

export const FORMAT_WASM: Readonly<Record<string, () => URL>> = {
${rows.join("\n")}${rows.length ? "\n" : ""}};
`;
}

interface Manifest {
  license?: string;
  exports?: Record<string, unknown>;
  files?: string[];
}

/** What is wrong with the ported packages: a module built from other Rust, or a package that doesn't ship or route it. */
export function rustProblems(): string[] {
  const out: string[] = [];
  const crates = rustCrates();
  for (const c of crates) {
    const say = (what: string): void => void out.push(`${c.dir}: ${what}`);
    const rebuild = `(npx tsx scripts/rust.ts build ${c.dir})`;
    const toml = readFileSync(join(c.rust, "Cargo.toml"), "utf8");
    if (!new RegExp(`^name\\s*=\\s*"${c.crate}"`, "m").test(toml)) say(`rust/Cargo.toml must name the crate "${c.crate}"`);
    if (!/^default\s*=\s*\["module"\]/m.test(toml)) say(`rust/Cargo.toml must have the "module" feature, on by default (default = ["module"], module = [])`);
    const manifest = JSON.parse(readFileSync(join(packagesDir, c.dir, "package.json"), "utf8")) as Manifest;
    const licence = /^license\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
    if (licence !== manifest.license) say(`rust/Cargo.toml's license (${licence}) must be package.json's (${manifest.license})`);
    if (!manifest.files?.includes(`${c.dir}.wasm`)) say(`package.json's "files" must ship ${c.dir}.wasm ${rebuild}`);
    if (manifest.exports?.[`./${c.dir}.wasm`] !== `./${c.dir}.wasm`) say(`package.json's "exports" must open "./${c.dir}.wasm" ${rebuild}`);
    if (!/export\s*\{[^}]*\bwasm\b[^}]*\}\s*from\s*"\.\/wasm\.ts"/.test(readFileSync(join(packagesDir, c.dir, "src/index.ts"), "utf8"))) say(`src/index.ts must export its slot: export { wasm } from "./wasm.ts"`);
    const builtPath = join(c.rust, "built.json");
    if (!existsSync(builtPath)) {
      say(`has no rust/built.json ${rebuild}`);
      continue;
    }
    const built = JSON.parse(readFileSync(builtPath, "utf8")) as Built;
    if (built.sources !== sourcesHash(c.rust)) say(`${c.dir}.wasm was built from other Rust than is there now ${rebuild}`);
    if (!existsSync(c.wasm)) say(`${c.dir}.wasm is missing ${rebuild}`);
    else if (sha256(readFileSync(c.wasm)) !== built.wasm) say(`${c.dir}.wasm is not the module rust/built.json names ${rebuild}`);
  }
  if (!existsSync(urlsFile) || readFileSync(urlsFile, "utf8") !== urlsText(crates)) out.push(`src/app/formatWasmUrls.ts doesn't list the ported packages (npx tsx scripts/rust.ts build)`);
  return out;
}

function build(names: readonly string[]): void {
  const all = rustCrates();
  const unknown = names.filter((n) => !all.some((c) => c.dir === n));
  if (unknown.length) throw new Error(`no crate in packages/${unknown.join(", packages/")}/rust`);
  const crates = names.length ? all.filter((c) => names.includes(c.dir)) : all;
  const env = { ...process.env, PATH: `${join(homedir(), ".cargo/bin")}:${process.env.PATH}` };
  // one at a time: built together, Cargo would turn on the "module" feature (the entry points) of a crate that
  // another uses as a library, and its entry points would clash with the other's
  for (const c of crates) execFileSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "-p", c.crate], { cwd: packagesDir, env, stdio: "inherit" });
  const rustc = execFileSync("rustc", ["--version"], { env, encoding: "utf8" }).trim();
  for (const c of crates) {
    copyFileSync(join(packagesDir, "target/wasm32-unknown-unknown/release", `${c.crate.replace(/-/g, "_")}.wasm`), c.wasm);
    const built: Built = { rustc, sources: sourcesHash(c.rust), wasm: sha256(readFileSync(c.wasm)) };
    writeFileSync(join(c.rust, "built.json"), `${JSON.stringify(built, null, 2)}\n`);
    // the package ships its module and opens it to programs: import.meta.resolve("@rodeo.build/off/off.wasm")
    const pj = join(packagesDir, c.dir, "package.json");
    const manifest = JSON.parse(readFileSync(pj, "utf8")) as Manifest;
    const wasmName = `${c.dir}.wasm`;
    let changed = false;
    if (manifest.exports && manifest.exports[`./${wasmName}`] !== `./${wasmName}`) {
      manifest.exports[`./${wasmName}`] = `./${wasmName}`;
      changed = true;
    }
    if (manifest.files && !manifest.files.includes(wasmName)) {
      manifest.files.splice(manifest.files.indexOf("dist/") + 1, 0, wasmName);
      changed = true;
    }
    if (changed) writeFileSync(pj, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`packages/${c.dir}/${wasmName}: ${statSync(c.wasm).size.toLocaleString("en")} bytes`);
  }
  writeFileSync(urlsFile, urlsText(all));
  console.log(`${rustc}; src/app/formatWasmUrls.ts lists ${all.length}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "build") build(args);
  else if (command === "check") {
    const problems = rustProblems();
    for (const p of problems) console.log(`FAIL ${p}`);
    console.log(problems.length ? `\n${problems.length} problems` : `${rustCrates().length} ported packages, each module built from its Rust`);
    process.exit(problems.length ? 1 : 0);
  } else if (command === "list") {
    for (const c of rustCrates()) console.log(`${c.dir.padEnd(14)} ${existsSync(c.wasm) ? `${statSync(c.wasm).size.toLocaleString("en").padStart(10)} bytes` : "not built"}`);
  } else {
    console.log("npx tsx scripts/rust.ts build [name…] | check | list");
    process.exit(1);
  }
}
