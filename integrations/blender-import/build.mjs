// Builds the installable Blender extension: rodeo_import-<version>.zip, with blender_manifest.toml at the
// root of the zip. With --converter it also ships the rodeo binary for one platform, under bin/<platform>/,
// and the manifest then lists that platform only. Run it with node integrations/blender-import/build.mjs
// from anywhere. It uses the system zip command; nothing is installed.
//
//   node integrations/blender-import/build.mjs [--out <folder>] [--converter <rodeo binary>] [--platform <name>]
//
// --platform is one of macos-arm64, macos-x64, windows-x64, linux-x64, linux-arm64 (default: this computer's).

import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, "rodeo_import");
const args = process.argv.slice(2);

function option(name) {
  const at = args.indexOf(name);
  if (at < 0) return null;
  const value = args[at + 1];
  if (!value || value.startsWith("--")) fail(`${name} needs a value`);
  return value;
}

function fail(message) {
  console.error(message);
  process.exit(2);
}

const out = resolve(option("--out") ?? join(here, "dist"));
const converter = option("--converter");
const thisPlatform = () => {
  const machine = process.arch;
  switch (process.platform) {
    case "darwin":
      return machine === "arm64" ? "macos-arm64" : "macos-x64";
    case "win32":
      return "windows-x64";
    case "linux":
      return machine === "arm64" ? "linux-arm64" : "linux-x64";
    default:
      return null;
  }
};
const platform = option("--platform") ?? (converter ? thisPlatform() : null);
const PLATFORMS = ["macos-arm64", "macos-x64", "windows-x64", "linux-x64", "linux-arm64"];

if (converter) {
  if (!existsSync(converter) || !statSync(converter).isFile()) fail(`No converter binary at ${converter}`);
  if (!platform || !PLATFORMS.includes(platform)) fail(`Unknown platform ${platform}; use one of ${PLATFORMS.join(", ")}`);
}

const manifestSource = readFileSync(join(source, "blender_manifest.toml"), "utf8");
const version = manifestSource.match(/^version = "([^"]+)"/m)?.[1];
if (!version) fail("blender_manifest.toml has no version");

mkdirSync(out, { recursive: true });
const stage = mkdtempSync(join(tmpdir(), "rodeo-import-stage-"));
try {
  // the add-on's own files: Python modules and the manifest, no caches
  for (const name of readdirSync(source)) {
    if (name === "__pycache__" || name.endsWith(".pyc")) continue;
    copyFileSync(join(source, name), join(stage, name));
  }
  // the add-on is GPL-3.0-or-later (its manifest says so): the zip carries the licence's text
  copyFileSync(join(here, "../../web/packages/licences/GPL-3.0.txt"), join(stage, "LICENSE"));

  if (converter) {
    // the manifest lists the one platform the binary is for, so Blender offers the zip only there
    const manifest = readFileSync(join(stage, "blender_manifest.toml"), "utf8").replace(
      /^blender_version_min = .*$/m,
      (line) => `${line}\nplatforms = ["${platform}"]`,
    );
    writeFileSync(join(stage, "blender_manifest.toml"), manifest);
    const binDir = join(stage, "bin", platform);
    mkdirSync(binDir, { recursive: true });
    const name = platform.startsWith("windows") ? "rodeo.exe" : "rodeo";
    copyFileSync(converter, join(binDir, name));
    chmodSync(join(binDir, name), 0o755);
    // a converter that reads WebAssembly beside itself needs those files beside the binary too
    for (const file of readdirSync(dirname(converter))) {
      if (file.endsWith(".wasm")) copyFileSync(join(dirname(converter), file), join(binDir, file));
    }
  }

  const zipPath = join(out, `rodeo_import-${version}${converter ? `-${platform}` : ""}.zip`);
  rmSync(zipPath, { force: true });
  execFileSync("zip", ["-q", "-X", "-r", zipPath, "."], { cwd: stage, stdio: "inherit" });
  const listing = execFileSync("unzip", ["-l", zipPath], { encoding: "utf8" });
  console.log(listing.trimEnd());
  console.log(`${zipPath}  ${(statSync(zipPath).size / 1e6).toFixed(2)} MB`);
  if (!converter) console.log("No converter inside: the add-on will look for rodeo on the PATH, or npx with Node 22.");
} finally {
  rmSync(stage, { recursive: true, force: true });
}
