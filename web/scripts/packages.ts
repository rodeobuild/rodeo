// The format packages (web/packages/<name>): checks that they keep their structure, writes their READMEs' version
// tables, and builds and tries them as npm would ship them. Run from web/:
//   npx tsx scripts/packages.ts check          every package's rules (below); exits 1 when one is broken
//   npx tsx scripts/packages.ts write          rewrites the generated parts of the READMEs, then checks
//   npx tsx scripts/packages.ts build [name…]  dist/ for each package (or the ones named): ES modules, types, licence texts
//   npx tsx scripts/packages.ts try            builds them all, packs each as `npm pack` would, installs the packs
//                                              in an empty project outside the repository, and reads and writes
//                                              files through them there under Node and a strict TypeScript
//   npx tsx scripts/packages.ts publish [--dry-run] [name…]
//                                              builds them (or the ones named) and publishes each to npm whose version
//                                              npm doesn't have yet, dependencies first; --dry-run packs without sending.
//                                              Run by .github/workflows/publish-packages.yml (trusted publishing, no
//                                              token) on a packages-v* tag
//   npx tsx scripts/packages.ts trusted        in that workflow: asks npm whether it takes its sign-in for each one
//   npx tsx scripts/packages.ts trust          prints the npm trust commands that let that workflow publish each one
//   npx tsx scripts/packages.ts move <name> <file|folder>[=<as>]…
//                                              git mv's editor files (paths from web/) into packages/<name>/src (a
//                                              folder keeps its files' paths under it; "=<as>" renames), and rewrites
//                                              every import of them and in them: within a package by relative path,
//                                              from outside as @rodeo.build/<name>/<module> when the package opens
//                                              its modules, else as @rodeo.build/<name> (whose index.ts must then
//                                              export what is imported; the command lists those). It names what a
//                                              moved file still imports from the editor, which must go before check
//                                              passes.
//
// The rules `check` keeps:
// - a package is a folder with package.json, README.md and src/index.ts; its name is @rodeo.build/<folder>
// - its code (src/, not its *.check.ts) imports only its own files, the packages and npm modules its package.json
//   depends on, and nothing from the editor (web/src), Node (node:) or the DOM: packages/tsconfig.json typechecks it
//   with nothing but ECMAScript, TextDecoder/TextEncoder and atob/btoa (env.d.ts)
// - packages depend on each other in one direction only (no cycles)
// - a format package (one with src/info.ts) exports its spec from there and its FormatLib from src/index.ts, says
//   so in package.json ("./info"), is listed in web/src/convert/packages.ts, writes exactly when its spec names a
//   version it writes, and its README's versions table is the one `write` makes from its spec
// - its checks (src/*.check.ts) import only its own files, the packages it depends on (dependencies, or
//   devDependencies, which only checks may import) and node:
// - its licence is MIT OR Apache-2.0, or a copyleft one (LICENCES) that its NOTICES.md explains; a package that is
//   MIT OR Apache-2.0 depends on no copyleft package; its README's Licence section names its licence
// - a package ported to Rust (a crate in its rust/ folder, packages/RUST.md) ships its <name>.wasm, built from its Rust
//   as it is now, opens it in "exports" and routes its reader through its slot (scripts/rust.ts check)

import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { FormatLib, FormatSpec, VersionRow } from "@rodeo.build/format";
import { rustCrates, rustProblems } from "./rust.ts";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(web, "packages");
const SCOPE = "@rodeo.build/";

/** The licence most packages are under: anyone may use them. */
const PERMISSIVE = "MIT OR Apache-2.0";
/**
 * The licences a package may have, each with the texts its pack ships (the name in the pack → the file in
 * packages/licences/). A package whose code follows copyleft code keeps that code's licence (dwg, dwf, tekla, blend:
 * AGPL-3.0-only; allplan: LGPL-3.0-or-later), and its NOTICES.md says why.
 */
const LICENCES: Record<string, Record<string, string>> = {
  [PERMISSIVE]: { "LICENSE-MIT": "MIT.txt", "LICENSE-APACHE": "Apache-2.0.txt" },
  "LGPL-3.0-or-later": { LICENSE: "LGPL-3.0.txt", "LICENSE-GPL": "GPL-3.0.txt" },
  "AGPL-3.0-only": { LICENSE: "AGPL-3.0.txt" },
};

interface Manifest {
  name: string;
  version: string;
  description?: string;
  license?: string;
  type?: string;
  /** false, or the files whose top-level code must run when they are imported (globs from the package's folder) */
  sideEffects?: false | string[];
  exports?: Record<string, { types?: string; default?: string }>;
  files?: string[];
  dependencies?: Record<string, string>;
  /** packages only its checks import (another format's reader, to build a check's input): not installed with it */
  devDependencies?: Record<string, string>;
}

interface Pkg {
  /** the folder's name, which is the package's name after the scope */
  dir: string;
  path: string;
  manifest: Manifest;
  /** a format package: one with src/info.ts */
  format: boolean;
  /** one that opens its modules to deep imports ("./*" in its exports, as @rodeo.build/vwx does for the editor) */
  opens: boolean;
}

/** Every package, by folder, in name order. */
function packages(): Pkg[] {
  return readdirSync(packagesDir)
    .filter((d) => existsSync(join(packagesDir, d, "package.json")))
    .sort()
    .map((dir) => {
      const path = join(packagesDir, dir);
      const manifest = JSON.parse(readFileSync(join(path, "package.json"), "utf8")) as Manifest;
      return { dir, path, manifest, format: existsSync(join(path, "src/info.ts")), opens: manifest.exports?.["./*"] !== undefined };
    });
}

/** Every .ts file under a folder, as paths. */
function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...tsFiles(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out.sort();
}

/** The module specifiers a file imports or re-exports, static and dynamic. */
function specifiers(text: string): string[] {
  const out = new Set<string>();
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  // statements start a line (an "import" in a sentence inside a string is not one)
  for (const m of code.matchAll(/^[ \t]*(?:import|export)[\s{*][^"'`;]*?\bfrom\s*["']([^"']+)["']/gm)) out.add(m[1]!);
  for (const m of code.matchAll(/^[ \t]*import\s*["']([^"']+)["']/gm)) out.add(m[1]!);
  for (const m of code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.add(m[1]!);
  return [...out];
}

/** The specifiers a file imports only to run them (`import "./x.ts"`, with nothing named). */
function bareImports(text: string): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  return [...code.matchAll(/^[ \t]*import\s*["']([^"']+)["']/gm)].map((m) => m[1]!);
}

/** A package.json "sideEffects" glob as a test of a path written "./from/the/package.ts": * within a folder, ** across them. */
function globRegExp(glob: string): RegExp {
  const body = glob.replace(/^\.\//, "").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/?|\*/g, (s) => (s === "*" ? "[^/]*" : "(?:.*/)?"));
  return new RegExp(`^\\./${glob.includes("/") ? "" : "(?:.*/)?"}${body}$`);
}

/** The npm package a bare specifier names: "@scope/name" or "name". */
function packageOf(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0]!;
}

// ---- check ------------------------------------------------------------------------

function check(): string[] {
  const problems: string[] = [];
  const say = (pkg: Pkg | string, what: string): void => {
    problems.push(`${typeof pkg === "string" ? pkg : `packages/${pkg.dir}`}: ${what}`);
  };
  const all = packages();
  const names = new Set(all.map((p) => SCOPE + p.dir));
  const webManifest = JSON.parse(readFileSync(join(web, "package.json"), "utf8")) as Manifest;
  const webDeps = webManifest.dependencies ?? {};
  // a package's devDependency (a check's, say) needs only to be installed for development
  const webDevDeps = webManifest.devDependencies ?? {};

  for (const pkg of all) {
    const m = pkg.manifest;
    if (m.name !== SCOPE + pkg.dir) say(pkg, `package.json names it ${m.name}, not ${SCOPE}${pkg.dir}`);
    if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(m.version ?? "")) say(pkg, `its version "${m.version}" isn't semver`);
    if (!LICENCES[m.license ?? ""]) say(pkg, `its licence "${m.license}" isn't one of ${Object.keys(LICENCES).join(", ")}`);
    const notices = existsSync(join(pkg.path, "NOTICES.md"));
    if (m.license !== PERMISSIVE && !notices) say(pkg, `is ${m.license}, not ${PERMISSIVE}: its NOTICES.md must say why`);
    if (!m.files?.includes("LICENSE") || !m.files.includes("LICENSE-*")) say(pkg, 'package.json\'s "files" must ship LICENSE and LICENSE-*');
    if (notices && !m.files?.includes("NOTICES.md")) say(pkg, 'has a NOTICES.md that package.json\'s "files" doesn\'t ship');
    const licence = /^## Licence\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(existsSync(join(pkg.path, "README.md")) ? readFileSync(join(pkg.path, "README.md"), "utf8") : "")?.[1] ?? "";
    if (m.license && !licence.includes(m.license)) say(pkg, `its README's Licence section doesn't name its licence (${m.license})`);
    if (!m.description) say(pkg, "package.json has no description");
    if (m.type !== "module") say(pkg, 'package.json must say "type": "module"');
    // a module imported only to run its top-level code (`import "./commands.ts"`) is dropped by bundlers when the package
    // says it has no side effects, so such a module must be named in "sideEffects", and the built files with it
    if (m.sideEffects !== false && !(Array.isArray(m.sideEffects) && m.sideEffects.includes("./dist/*.js"))) say(pkg, 'package.json must say "sideEffects": false, or list the files that have them and "./dist/*.js"');
    const sideEffectful = (file: string): boolean =>
      Array.isArray(m.sideEffects) && m.sideEffects.some((glob) => globRegExp(glob).test(`./${relative(pkg.path, file)}`));
    if (!m.files?.includes("dist/")) say(pkg, 'package.json\'s "files" must ship dist/');
    if (m.exports?.["."]?.default !== "./dist/index.js" || m.exports?.["."]?.types !== "./dist/index.d.ts") say(pkg, 'package.json\'s "exports" "." must be ./dist/index.js with ./dist/index.d.ts');
    if (pkg.format && (m.exports?.["./info"]?.default !== "./dist/info.js" || m.exports?.["./info"]?.types !== "./dist/info.d.ts")) say(pkg, 'a format package exports "./info" (./dist/info.js with ./dist/info.d.ts)');
    if (!pkg.format && m.exports?.["./info"]) say(pkg, 'exports "./info" but has no src/info.ts');
    if (pkg.opens) {
      if (m.exports?.["./*"]?.default !== "./dist/*.js" || m.exports?.["./*"]?.types !== "./dist/*.d.ts") say(pkg, 'opens its modules as "./*": ./dist/*.js with ./dist/*.d.ts');
      for (const config of ["tsconfig.json", "packages/tsconfig.json"]) {
        if (!readFileSync(join(web, config), "utf8").includes(`"${SCOPE}${pkg.dir}/*"`)) say(pkg, `opens its modules, but ${config}'s paths don't map ${SCOPE}${pkg.dir}/*`);
      }
    }
    if (!existsSync(join(pkg.path, "README.md"))) say(pkg, "has no README.md");
    if (!existsSync(join(pkg.path, "src/index.ts"))) say(pkg, "has no src/index.ts");
    const deps = m.dependencies ?? {};
    const devDeps = m.devDependencies ?? {};
    for (const [dep, version] of [...Object.entries(deps), ...Object.entries(devDeps)]) {
      if (dep.startsWith(SCOPE)) {
        if (!names.has(dep)) say(pkg, `depends on ${dep}, which isn't a package here`);
        else {
          const other = all.find((p) => SCOPE + p.dir === dep)!;
          if (version !== other.manifest.version) say(pkg, `depends on ${dep} ${version}, but that package is ${other.manifest.version}`);
          if (m.license === PERMISSIVE && deps[dep] !== undefined && other.manifest.license !== PERMISSIVE) say(pkg, `is ${PERMISSIVE} but depends on ${dep}, which is ${other.manifest.license}`);
        }
      } else if (webDeps[dep] === undefined && (deps[dep] !== undefined || webDevDeps[dep] === undefined)) say(pkg, `depends on ${dep}, which web/package.json doesn't install`);
      else if ((webDeps[dep] ?? webDevDeps[dep])!.replace(/^[\^~]/, "") !== version.replace(/^[\^~]/, "")) say(pkg, `depends on ${dep} ${version}, but web/ installs ${webDeps[dep] ?? webDevDeps[dep]}`);
    }

    // imports
    for (const file of tsFiles(join(pkg.path, "src"))) {
      const isCheck = file.endsWith(".check.ts");
      const rel = relative(packagesDir, file);
      for (const spec of specifiers(readFileSync(file, "utf8"))) {
        if (spec.startsWith(".")) {
          const target = resolve(dirname(file), spec);
          if (!isCheck && bareImports(readFileSync(file, "utf8")).includes(spec) && !sideEffectful(target)) say(rel, `imports ${spec} only to run it, but package.json's "sideEffects" doesn't name it, so a bundler drops it`);
          if (!target.startsWith(join(pkg.path, "src") + "/")) say(rel, `imports ${spec}, outside its package's src/`);
          else if (!isCheck && target.endsWith(".check.ts")) say(rel, `imports the check ${spec}`);
        } else if (spec.startsWith("node:")) {
          if (!isCheck) say(rel, `imports ${spec}: a package's code runs where Node doesn't`);
        } else {
          const dep = packageOf(spec);
          if (dep === m.name) say(rel, `imports its own package by name (${spec}); use a relative path`);
          else if (deps[dep] === undefined && !(isCheck && devDeps[dep] !== undefined)) say(rel, `imports ${spec}, but package.json doesn't depend on ${dep}${devDeps[dep] !== undefined ? " (only its checks may import its devDependencies)" : ""}`);
          else if (dep.startsWith(SCOPE) && spec !== dep && spec !== `${dep}/info`) {
            const other = all.find((p) => SCOPE + p.dir === dep);
            const deep = other?.opens && existsSync(join(other.path, "src", `${spec.slice(dep.length + 1)}.ts`));
            if (!deep) say(rel, `imports ${spec}: a package is imported as ${dep} or ${dep}/info${other?.opens ? ", or as one of its modules" : ""}`);
          }
        }
      }
    }
  }

  // no cycles between packages
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (name: string, path: string[]): void => {
    if (done.has(name)) return;
    if (visiting.has(name)) {
      say("packages", `depend on each other in a circle: ${[...path, name].join(" → ")}`);
      return;
    }
    visiting.add(name);
    const pkg = all.find((p) => SCOPE + p.dir === name);
    for (const dep of Object.keys(pkg?.manifest.dependencies ?? {}).filter((d) => d.startsWith(SCOPE))) visit(dep, [...path, name]);
    visiting.delete(name);
    done.add(name);
  };
  for (const n of names) visit(n, []);

  // every format package is listed in the editor's registry
  const registry = readFileSync(join(web, "src/convert/packages.ts"), "utf8");
  for (const pkg of all.filter((p) => p.format)) {
    if (!registry.includes(`"${SCOPE}${pkg.dir}/info"`)) say(pkg, "is a format package not listed in web/src/convert/packages.ts");
  }

  // packages/tsconfig.json: no DOM, no Node
  try {
    execFileSync(join(web, "node_modules/.bin/tsc"), ["-p", join(packagesDir, "tsconfig.json")], { cwd: web, stdio: "pipe" });
  } catch (err) {
    const out = String((err as { stdout?: Buffer }).stdout ?? err).trim();
    say("packages/tsconfig.json", `the packages don't typecheck on their own (no DOM, no Node):\n${out}`);
  }
  return problems;
}

/** A format package's specs (src/info.ts: one, or several when formats share their code, as VRML and X3D do) and the FormatLib of each. */
interface Formats {
  pkg: Pkg;
  specs: { spec: FormatSpec; lib: FormatLib | undefined }[];
}

const isSpecLike = (v: unknown): v is FormatSpec => typeof v === "object" && v !== null && "id" in v && "detect" in v && "versions" in v;

/** The specs and libs of the format packages, loaded from their sources: each spec with the lib of the same id. */
async function formatLibs(): Promise<Formats[]> {
  const out: Formats[] = [];
  for (const pkg of packages().filter((p) => p.format)) {
    const info = (await import(join(pkg.path, "src/info.ts"))) as Record<string, unknown>;
    const index = (await import(join(pkg.path, "src/index.ts"))) as Record<string, unknown>;
    const specs = [...new Set(Object.values(info).filter(isSpecLike))];
    // a lib is the spec with read and write added ({ ...spec, read, write }): not the spec itself, which index.ts may re-export
    const libs = Object.values(index).filter((v): v is FormatLib => isSpecLike(v) && !specs.includes(v));
    out.push({ pkg, specs: specs.map((spec) => ({ spec, lib: libs.find((l) => l.id === spec.id) })) });
  }
  return out;
}

/** What the specs and libs of the format packages break of the rules. */
async function checkSpecs(): Promise<string[]> {
  const problems: string[] = [];
  const ids = new Map<string, string>();
  for (const { pkg, specs } of await formatLibs()) {
    const say = (what: string): void => {
      problems.push(`packages/${pkg.dir}: ${what}`);
    };
    if (specs.length === 0) say("src/info.ts must export a FormatSpec, and src/index.ts its FormatLib");
    for (const { spec, lib } of specs) {
      const of = specs.length > 1 ? `${spec.id}: ` : "";
      if (ids.has(spec.id)) say(`${of}its id "${spec.id}" is also ${ids.get(spec.id)}'s`);
      ids.set(spec.id, pkg.dir);
      if (!lib) {
        say(`${of}src/index.ts exports no FormatLib for the spec "${spec.id}" ({ ...spec, read, write })`);
        continue;
      }
      if (lib.versions !== spec.versions) say(`${of}its FormatLib must be its spec with read and write added ({ ...spec, read, write })`);
      if (spec.extensions.length === 0 || spec.extensions.some((e) => e !== e.toLowerCase() || e.startsWith("."))) say(`${of}extensions are in lower case, without the dot, and there is at least one`);
      const versionIds = new Set<string>();
      for (const v of spec.versions) {
        if (versionIds.has(v.id)) say(`${of}two versions are "${v.id}"`);
        versionIds.add(v.id);
      }
      const written = spec.versions.filter((v) => v.write !== "no");
      if (spec.writes !== undefined && !written.some((v) => v.id === spec.writes)) say(`${of}writes "${spec.writes}", which isn't a version it writes`);
      if (spec.writes === undefined && written.length > 0) say(`${of}has versions it writes, so its spec names the one it writes by default (writes)`);
      if ((spec.writes !== undefined) !== (typeof lib.write === "function")) say(`${of}has a write function exactly when its spec says which version it writes`);
      if (spec.versions.some((v) => v.read !== "no") !== (typeof lib.read === "function")) say(`${of}has a read function exactly when a version reads`);
      if (spec.detect(new Uint8Array(0))) say(`${of}detects empty bytes as its format`);
    }
    // a package with no README is said once, by the structure check
    if (specs.length && existsSync(join(pkg.path, "README.md"))) {
      const readme = readFileSync(join(pkg.path, "README.md"), "utf8");
      if (!readme.includes(versionsBlock(specs.map((s) => s.spec)))) say("README.md's versions table is out of date: run `npx tsx scripts/packages.ts write`");
    }
  }
  return problems;
}

// ---- write ------------------------------------------------------------------------

const START = "<!-- versions:start -->";
const END = "<!-- versions:end -->";
const MARK: Record<VersionRow["read"], string> = { yes: "yes", part: "partly", untested: "untested", no: "—" };

/** The README's versions table, between its markers, made from the spec: a table per format when the package has several. */
function versionsBlock(specs: readonly FormatSpec[]): string {
  const table = (spec: FormatSpec): string[] => {
    const cell = (s: string): string => s.replace(/\|/g, "\\|");
    const rows = spec.versions.map((v) => `| ${cell(v.name)} | ${v.marker ? `\`${cell(v.marker)}\`` : ""} | ${MARK[v.read]} | ${MARK[v.write]} | ${cell(v.note ?? "")} |`);
    return ["| Version | The file says | Reads | Writes | Notes |", "|---|---|---|---|---|", ...rows];
  };
  const body = specs.length === 1 ? table(specs[0]!) : specs.flatMap((spec, i) => [...(i ? [""] : []), `**${spec.long}** (\`${spec.id}\`)`, "", ...table(spec)]);
  return [START, `Made from the package's ${specs.length === 1 ? "spec" : "specs"} (src/info.ts) by \`npx tsx scripts/packages.ts write\`.`, "", ...body, END].join("\n");
}

async function write(): Promise<void> {
  for (const { pkg, specs } of await formatLibs()) {
    if (specs.length === 0) continue;
    const file = join(pkg.path, "README.md");
    if (!existsSync(file)) {
      console.error(`packages/${pkg.dir} has no README.md to write the versions table in`);
      process.exitCode = 1;
      continue;
    }
    const text = readFileSync(file, "utf8");
    const a = text.indexOf(START);
    const b = text.indexOf(END);
    if (a < 0 || b < a) {
      console.error(`packages/${pkg.dir}/README.md has no ${START} … ${END} to write the versions table between`);
      process.exitCode = 1;
      continue;
    }
    const next = text.slice(0, a) + versionsBlock(specs.map((s) => s.spec)) + text.slice(b + END.length);
    if (next !== text) {
      writeFileSync(file, next);
      console.log(`wrote packages/${pkg.dir}/README.md`);
    }
  }
}

// ---- build ------------------------------------------------------------------------

/** dist/ for each package named (all when none): ES modules bundled per package, their types, and its licence's texts. */
function build(only: string[]): Pkg[] {
  const all = packages();
  const chosen = only.length ? all.filter((p) => only.includes(p.dir)) : all;
  for (const n of only) if (!all.some((p) => p.dir === n)) throw new Error(`no package ${n} in web/packages`);
  // the types of every package in one run, then each package's share copied into its dist/
  const types = join(packagesDir, ".types");
  rmSync(types, { recursive: true, force: true });
  const config = join(packagesDir, "tsconfig.build.json");
  writeFileSync(
    config,
    JSON.stringify({
      extends: "./tsconfig.json",
      compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, rewriteRelativeImportExtensions: true, rootDir: ".", outDir: "./.types" },
    }),
  );
  try {
    execFileSync(join(web, "node_modules/.bin/tsc"), ["-p", config], { cwd: web, stdio: "inherit" });
  } finally {
    rmSync(config, { force: true });
  }
  const { buildSync } = createRequire(join(web, "package.json"))("esbuild") as typeof import("esbuild");
  for (const pkg of chosen) {
    const dist = join(pkg.path, "dist");
    rmSync(dist, { recursive: true, force: true });
    // a package that opens its modules builds each one as an entry, so "<name>/<module>" finds it in dist/
    const entries = pkg.opens
      ? tsFiles(join(pkg.path, "src")).filter((f) => !f.endsWith(".check.ts"))
      : ["src/index.ts", ...(pkg.format ? ["src/info.ts"] : [])].map((e) => join(pkg.path, e));
    const built = buildSync({
      entryPoints: entries,
      outdir: dist,
      outbase: join(pkg.path, "src"),
      bundle: true,
      splitting: true,
      format: "esm",
      platform: "neutral",
      target: "es2022",
      // its dependencies stay imports, so each package is installed once and shared
      external: [...Object.keys(pkg.manifest.dependencies ?? {}), `${SCOPE}*`],
      tsconfig: join(packagesDir, "tsconfig.json"),
      legalComments: "inline",
      logLevel: "warning",
    });
    // a module dropped because the package says it has no side effects: its top-level code would never run
    const dropped = built.warnings.filter((w) => w.id === "ignored-bare-import" || /having no side effects/.test(w.text));
    if (dropped.length) throw new Error(`packages/${pkg.dir}: the build drops ${dropped.length} module(s) imported only to run them; name them in package.json's "sideEffects"`);
    // the .d.ts files, their imports of each other ending .js as the emitted modules do
    const from = join(types, pkg.dir, "src");
    const declarations = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? declarations(join(dir, f)).map((g) => join(f, g)) : f.endsWith(".d.ts") && !f.endsWith(".check.d.ts") ? [f] : []));
    for (const f of declarations(from)) {
      const text = readFileSync(join(from, f), "utf8").replace(/(from\s*["']\.{1,2}\/[^"']+)\.ts(["'])/g, "$1.js$2");
      mkdirSync(dirname(join(dist, f)), { recursive: true });
      writeFileSync(join(dist, f), text);
    }
    removeLicenceTexts(pkg);
    for (const [name, file] of Object.entries(LICENCES[pkg.manifest.license ?? ""] ?? {})) copyFileSync(join(packagesDir, "licences", file), join(pkg.path, name));
    console.log(`built packages/${pkg.dir}/dist (${readdirSync(dist).length} files)`);
  }
  rmSync(types, { recursive: true, force: true });
  return chosen;
}

/** Takes away the licence texts a build copied into the package's folder (they are made from packages/licences/, not kept). */
function removeLicenceTexts(pkg: Pkg): void {
  for (const f of readdirSync(pkg.path)) if (f === "LICENSE" || f.startsWith("LICENSE-")) rmSync(join(pkg.path, f), { force: true });
}

// ---- publish ----------------------------------------------------------------------

/** The packages in an order that puts each after the packages it depends on. */
function dependencyOrder(all: Pkg[]): Pkg[] {
  const out: Pkg[] = [];
  const placed = new Set<string>();
  const place = (pkg: Pkg): void => {
    if (placed.has(pkg.dir)) return;
    placed.add(pkg.dir);
    for (const dep of Object.keys(pkg.manifest.dependencies ?? {}).filter((d) => d.startsWith(SCOPE))) {
      const other = all.find((p) => SCOPE + p.dir === dep);
      if (other) place(other);
    }
    out.push(pkg);
  };
  for (const pkg of all) place(pkg);
  return out;
}

/** Whether npm already has this version of the package (a name npm has never seen counts as no). */
function onNpm(name: string, version: string): boolean {
  try {
    return execFileSync("npm", ["view", `${name}@${version}`, "version"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim() === version;
  } catch (err) {
    if (/E404|404 Not Found/.test(String((err as { stderr?: unknown }).stderr ?? err))) return false;
    throw err;
  }
}

/**
 * What npm's own log says of its sign-in and its requests. In the workflow npm answers a publish it doesn't trust with a
 * plain 404, and why GitHub's sign-in was refused is only in this log.
 */
function signInLines(logs: string): string {
  const lines = readdirSync(logs).flatMap((f) => readFileSync(join(logs, f), "utf8").split("\n"));
  return lines.filter((l) => /^\d+ (verbose|silly) oidc |^\d+ http fetch (POST|PUT) /.test(l)).join("\n");
}

/**
 * Publishes every package (or the ones named) whose version npm doesn't have, dependencies first. In the
 * workflow npm signs in through trusted publishing and adds provenance itself; from a computer it uses the npm
 * login there. A version npm has is never sent again: to publish a change, raise the package's version (and the
 * versions its dependents name, which check asks for).
 */
function publish(args: string[]): void {
  const dryRun = args.includes("--dry-run");
  const only = args.filter((a) => a !== "--dry-run");
  const problems = check();
  if (problems.length) throw new Error(`check fails, so nothing is published:\n${problems.join("\n")}`);
  const chosen = dependencyOrder(packages()).filter((p) => !only.length || only.includes(p.dir));
  const todo = chosen.filter((pkg) => {
    const there = onNpm(pkg.manifest.name, pkg.manifest.version);
    if (there) console.log(`has  ${pkg.manifest.name}@${pkg.manifest.version} is on npm already`);
    return !there;
  });
  if (!todo.length) return;
  build(todo.map((p) => p.dir));
  try {
    for (const pkg of todo) {
      const logs = mkdtempSync(join(tmpdir(), "rodeo-npm-"));
      const sent = spawnSync("npm", ["publish", "--access", "public", "--ignore-scripts", "--logs-dir", logs, ...(dryRun ? ["--dry-run"] : [])], { cwd: pkg.path, encoding: "utf8" });
      process.stdout.write(sent.stdout);
      process.stderr.write(sent.stderr);
      // npm holds a new package's first version for review for a few minutes (a placeholder 0.0.0-stage stands in for it
      // meanwhile), and npm view doesn't see a held version: sending it again is refused, and it is on its way
      if (sent.status !== 0 && /publish over previously staged version/.test(sent.stderr)) console.log(`held ${pkg.manifest.name}@${pkg.manifest.version} is waiting at npm already`);
      // and once out of review it is published before npm view says so
      else if (sent.status !== 0 && /publish over the previously published versions/.test(sent.stderr)) console.log(`has  ${pkg.manifest.name}@${pkg.manifest.version} is on npm already`);
      else if (sent.status !== 0) throw new Error(`npm publish of ${pkg.manifest.name}@${pkg.manifest.version} failed\n${signInLines(logs)}`);
      else console.log(`${dryRun ? "dry " : "sent"} ${pkg.manifest.name}@${pkg.manifest.version}`);
    }
  } finally {
    for (const pkg of todo) {
      rmSync(join(pkg.path, "dist"), { recursive: true, force: true });
      removeLicenceTexts(pkg);
    }
  }
}

/**
 * In the workflow: asks npm, for each package, to take GitHub's sign-in as a publish does, and names the ones it turns
 * down. Nothing is published, and the short-lived tokens npm gives back are dropped. Run before `publish`, so a package
 * npm doesn't trust stops a release before it starts and not part-way, with some packages naming versions npm lacks.
 */
async function trusted(): Promise<void> {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: token } = process.env;
  if (!url || !token) throw new Error("only the publishing workflow can ask this: GitHub gives it the sign-in (id-token: write)");
  const refused: string[] = [];
  let needed = 0;
  for (const pkg of dependencyOrder(packages())) {
    const { name, version } = pkg.manifest;
    const signIn = await fetch(`${url}&audience=npm:registry.npmjs.org`, { headers: { authorization: `Bearer ${token}` } });
    if (!signIn.ok) throw new Error(`GitHub gave no sign-in: ${signIn.status}`);
    const { value } = (await signIn.json()) as { value: string };
    const answer = await fetch(`https://registry.npmjs.org/-/npm/v1/oidc/token/exchange/package/${name.replace("/", "%2f")}`, { method: "POST", headers: { authorization: `Bearer ${value}` } });
    if (answer.ok) continue;
    const { message = "" } = (await answer.json().catch(() => ({}))) as { message?: string };
    const there = onNpm(name, version);
    if (!there) needed++;
    refused.push(`${name}: ${answer.status} ${message}${there ? " (npm has this version, so nothing to send)" : ""}`);
  }
  for (const line of refused) console.error(line);
  console.log(`npm takes GitHub's sign-in for ${packages().length - refused.length} of ${packages().length} packages`);
  if (needed) process.exitCode = 1;
}

/** The commands that make npm trust the publishing workflow for each package (each needs the owner's npm sign-in). */
function trust(): void {
  for (const pkg of packages()) console.log(`npx -y npm@11 trust github ${pkg.manifest.name} --repository rodeobuild/rodeo --file publish-packages.yml --allow-publish --yes`);
}

// ---- move -------------------------------------------------------------------------

/** The module a relative specifier names from `dir`: the .ts file it is, or its folder's index.ts; null when neither exists. */
function resolveModule(dir: string, spec: string): string | null {
  const base = resolve(dir, spec.split("?")[0]!);
  for (const p of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) if (existsSync(p) && statSync(p).isFile()) return p;
  return null;
}

/** Every .ts, .tsx and .mjs file the editor, its scripts and the packages hold, not dist/ or node_modules. */
function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir)) {
      if (e === "node_modules" || e === "dist" || e.startsWith(".")) continue;
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mts|mjs)$/.test(e)) out.push(p);
    }
  };
  for (const d of ["src", "scripts", "packages"]) walk(join(web, d));
  return out;
}

/** The package an editor file only re-exports ("export … from \"@rodeo.build/codecs\"" and nothing else), or null. */
function shimOf(file: string): string | null {
  const lines = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "").trim()).filter(Boolean);
  const specs = new Set(lines.map((l) => (/^export\b.*\bfrom\s*["'](@rodeo\.build\/[^"']+)["'];?$/.exec(l) ?? [])[1] ?? ""));
  return lines.length > 0 && specs.size === 1 && !specs.has("") ? [...specs][0]! : null;
}

/**
 * Runs `work` holding web/.packages.lock, so two people (or agents) moving files or writing the shared files at once
 * don't write over each other's changes: the other waits, for up to five minutes.
 */
function locked<T>(work: () => T): T {
  const lock = takeLock();
  try {
    return work();
  } finally {
    rmSync(lock, { force: true });
  }
}

/** locked, for work that awaits. */
async function lockedAsync<T>(work: () => Promise<T>): Promise<T> {
  const lock = takeLock();
  try {
    return await work();
  } finally {
    rmSync(lock, { force: true });
  }
}

function takeLock(): string {
  const lock = join(web, ".packages.lock");
  const until = Date.now() + 5 * 60_000;
  for (;;) {
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx" });
      break;
    } catch {
      // a lock left by a run that died is taken over once it is a minute old
      try {
        if (Date.now() - statSync(lock).mtimeMs > 60_000) rmSync(lock, { force: true });
      } catch {}
      if (Date.now() > until) throw new Error("web/.packages.lock has been held for five minutes");
      execFileSync("sleep", ["0.5"]);
    }
  }
  return lock;
}

/** git, tried again while another git holds the index lock. */
function git(args: string[]): void {
  for (let tries = 0; ; tries++) {
    try {
      execFileSync("git", args, { cwd: web, stdio: "pipe" });
      return;
    } catch (err) {
      if (tries < 40 && /index\.lock/.test(String((err as { stderr?: Buffer }).stderr ?? err))) execFileSync("sleep", ["0.5"]);
      else throw err;
    }
  }
}

/** Both tsconfigs map @rodeo.build/<name>/* to the sources of every package that opens its modules. */
function writePaths(): void {
  for (const [config, prefix] of [["tsconfig.json", "./packages/"], ["packages/tsconfig.json", "./"]] as const) {
    const file = join(web, config);
    let text = readFileSync(file, "utf8");
    for (const pkg of packages().filter((p) => p.opens)) {
      const key = `"${SCOPE}${pkg.dir}/*"`;
      if (text.includes(key)) continue;
      text = text.replace(/("paths": \{\n)/, `$1      ${key}: ["${prefix}${pkg.dir}/src/*.ts"],\n`);
    }
    writeFileSync(file, text);
  }
}

function move(name: string, args: string[]): void {
  locked(() => moveFiles(name, args));
}

function moveFiles(name: string, args: string[]): void {
  const pkgPath = join(packagesDir, name);
  if (!existsSync(join(pkgPath, "package.json"))) throw new Error(`make packages/${name}/package.json first (copy a neighbour's)`);
  const opens = (JSON.parse(readFileSync(join(pkgPath, "package.json"), "utf8")) as Manifest).exports?.["./*"] !== undefined;
  // old path -> new path, for every file moved
  const moved = new Map<string, string>();
  for (const arg of args) {
    const [from, as] = arg.split("=") as [string, string | undefined];
    const src = resolve(web, from);
    if (!existsSync(src)) throw new Error(`no ${from} in web/`);
    if (statSync(src).isDirectory()) {
      const dest = join(pkgPath, "src", as ?? basename(src));
      const walk = (d: string): void => {
        for (const e of readdirSync(d)) {
          const p = join(d, e);
          if (statSync(p).isDirectory()) walk(p);
          else moved.set(p, join(dest, relative(src, p)));
        }
      };
      walk(src);
    } else moved.set(src, join(pkgPath, "src", as ?? basename(src)));
  }
  for (const [from, to] of moved) {
    if (existsSync(to)) throw new Error(`${relative(web, to)} is there already`);
    mkdirSync(dirname(to), { recursive: true });
    git(["mv", from, to]);
  }
  const back = new Map([...moved].map(([a, b]) => [b, a]));
  const packageOfPath = (p: string): { dir: string; src: string } | null => {
    const m = relative(packagesDir, p).match(/^([\w-]+)\/src\//);
    return m && !relative(packagesDir, p).startsWith("..") ? { dir: m[1]!, src: join(packagesDir, m[1]!, "src") } : null;
  };
  const opensDir = (dir: string): boolean => (JSON.parse(readFileSync(join(packagesDir, dir, "package.json"), "utf8")) as Manifest).exports?.["./*"] !== undefined;
  const fromRoot = new Map<string, Set<string>>();
  const editorImports: string[] = [];
  let rewritten = 0;
  for (const file of sourceFiles()) {
    const oldDir = dirname(back.get(file) ?? file);
    const here = packageOfPath(file);
    const text = readFileSync(file, "utf8");
    const fileMoved = back.has(file);
    const out = text.replace(/((?:\bfrom|\bimport)\s*\(?\s*)(["'])([^"']+)\2/g, (whole, pre: string, q: string, spec: string) => {
      const [path, query] = spec.split("?") as [string, string | undefined];
      let target: string | null = null;
      if (path.startsWith(".")) {
        const base = resolve(oldDir, path);
        const t = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((p) => moved.has(p) || (existsSync(p) && statSync(p).isFile()));
        if (!t) return whole;
        if (!fileMoved && !moved.has(t)) return whole;
        target = moved.get(t) ?? t;
      } else if (fileMoved && here && (path === SCOPE + here.dir || (path.startsWith(`${SCOPE}${here.dir}/`) && opensDir(here.dir)))) {
        // a moved file importing its new package by name: by relative path now
        target = resolveModule(here.src, path === SCOPE + here.dir ? "./index.ts" : `./${path.slice(SCOPE.length + here.dir.length + 1)}`);
        if (!target) return whole;
      } else if (path.startsWith(SCOPE) && path.slice(SCOPE.length).includes("/")) {
        // a package's module moved to another package (@rodeo.build/acis/brepStep, now in brep), static or import()
        const [dir, ...rest] = path.slice(SCOPE.length).split("/");
        const t = moved.get(join(packagesDir, dir!, "src", `${rest.join("/")}.ts`));
        if (!t) return whole;
        target = t;
      } else return whole;
      const there = packageOfPath(target);
      let next: string;
      if (query === undefined && there && (!here || here.dir !== there.dir)) {
        const module = relative(there.src, target).replace(/\.tsx?$/, "");
        if (module === "index") next = SCOPE + there.dir;
        else if (module === "info" || opensDir(there.dir)) next = `${SCOPE}${there.dir}/${module}`;
        else {
          next = SCOPE + there.dir;
          (fromRoot.get(relative(web, file)) ?? fromRoot.set(relative(web, file), new Set()).get(relative(web, file))!).add(module);
        }
      } else if (query === undefined && here && !there && shimOf(target)) {
        // an old path that only re-exports a package (a file left behind as `export { … } from "@rodeo.build/…"`): the package itself
        next = shimOf(target)!;
      } else {
        let r = relative(dirname(file), target);
        if (!r.startsWith(".")) r = `./${r}`;
        if (!/\.tsx?$/.test(path) && path.startsWith(".")) r = r.replace(/\.tsx?$/, "");
        next = query === undefined ? r : `${r}?${query}`;
        if (here && !there) editorImports.push(`${relative(web, file)} imports ${relative(web, target)}`);
      }
      if (next === spec) return whole;
      rewritten++;
      return `${pre}${q}${next}${q}`;
    });
    if (out !== text) writeFileSync(file, out);
  }
  console.log(`moved ${moved.size} file(s) into packages/${name}/src; rewrote ${rewritten} import(s)`);
  if (!opens && fromRoot.size) {
    console.log(`these now import @rodeo.build/${name}, whose src/index.ts must export what they take from the module named:`);
    for (const [f, mods] of fromRoot) console.log(`  ${f}: ${[...mods].join(", ")}`);
  }
  if (editorImports.length) {
    console.log("moved files still importing the editor (move what they need into a package, or have the editor pass it in):");
    for (const e of editorImports) console.log(`  ${e}`);
  }
}

// ---- try --------------------------------------------------------------------------

/** Builds and packs every package, installs the packs in an empty project and uses them there, as someone would. */
function tryThem(): void {
  const built = build([]);
  const work = mkdtempSync(join(tmpdir(), "rodeo-packages-"));
  try {
    const packs = join(work, "packs");
    mkdirSync(packs);
    for (const pkg of built) execFileSync("npm", ["pack", "--pack-destination", packs, "--silent"], { cwd: pkg.path, stdio: "pipe" });
    // the project: each pack unpacked into node_modules as npm installs it
    const project = join(work, "project");
    const modules = join(project, "node_modules");
    mkdirSync(join(modules, "@rodeo.build"), { recursive: true });
    for (const pkg of built) {
      const tgz = readdirSync(packs).find((f) => f.startsWith(`rodeo.build-${pkg.dir}-`))!;
      const into = join(modules, "@rodeo.build", pkg.dir);
      mkdirSync(into);
      execFileSync("tar", ["-xzf", join(packs, tgz), "-C", into, "--strip-components=1"]);
      const shipped = execFileSync("tar", ["-tzf", join(packs, tgz)], { encoding: "utf8" }).trim().split("\n");
      if (shipped.some((f) => f.includes("/src/") || f.endsWith(".check.ts"))) throw new Error(`${tgz} ships its sources or checks`);
      const texts = Object.keys(LICENCES[pkg.manifest.license ?? ""] ?? {});
      for (const f of [...texts, "README.md", ...(existsSync(join(pkg.path, "NOTICES.md")) ? ["NOTICES.md"] : [])]) if (!shipped.includes(`package/${f}`)) throw new Error(`${tgz} doesn't ship ${f}`);
      const otherTexts = shipped.filter((f) => /^package\/LICENSE/.test(f) && !texts.includes(f.slice("package/".length)));
      if (otherTexts.length) throw new Error(`${tgz} ships ${otherTexts.join(", ")}, which its licence (${pkg.manifest.license}) doesn't have`);
    }
    // the npm modules the packages depend on, and theirs, copied from web/node_modules (no network)
    const npmDeps = [...new Set(built.flatMap((pkg) => Object.keys(pkg.manifest.dependencies ?? {}).filter((d) => !d.startsWith(SCOPE))))];
    for (let i = 0; i < npmDeps.length; i++) {
      const dep = npmDeps[i]!;
      cpSync(join(web, "node_modules", dep), join(modules, dep), { recursive: true });
      const own = JSON.parse(readFileSync(join(web, "node_modules", dep, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
      for (const d of Object.keys(own.dependencies ?? {})) if (!npmDeps.includes(d)) npmDeps.push(d);
    }
    writeFileSync(join(project, "package.json"), JSON.stringify({ name: "try-rodeo-packages", private: true, type: "module" }));
    writeFileSync(join(project, "try.mjs"), TRY_JS.replaceAll("__PACKAGES__", JSON.stringify(built.map((pkg) => [pkg.dir, pkg.format]))).replaceAll("__RUST__", JSON.stringify(rustCrates().map((c) => c.dir))));
    console.log(execFileSync(process.execPath, ["try.mjs"], { cwd: project, encoding: "utf8" }).trimEnd());
    // a strict TypeScript project of its own, resolving the packages as Node does, with no DOM types
    writeFileSync(join(project, "try.ts"), TRY_TS);
    writeFileSync(
      join(project, "tsconfig.json"),
      // a browser project's types: @rodeo.build/vwx's name Blob and AbortSignal, which every runtime has and the DOM's lib (or @types/node) declares
      JSON.stringify({ compilerOptions: { target: "ES2022", module: "nodenext", moduleResolution: "nodenext", strict: true, noEmit: true, lib: ["ES2022", "DOM"], types: [], skipLibCheck: false }, files: ["try.ts"] }),
    );
    execFileSync(join(web, "node_modules/.bin/tsc"), ["-p", project], { cwd: project, stdio: "inherit" });
    console.log("ok   a strict TypeScript project (nodenext, no DOM, skipLibCheck off) typechecks against the packs");
  } finally {
    rmSync(work, { recursive: true, force: true });
    for (const pkg of built) {
      rmSync(join(pkg.path, "dist"), { recursive: true, force: true });
      removeLicenceTexts(pkg);
    }
  }
}

const TRY_JS = `
import { ply, plySpec } from "@rodeo.build/ply";
import { plySpec as plyInfo } from "@rodeo.build/ply/info";
import { off } from "@rodeo.build/off";
import { vox } from "@rodeo.build/vox";
import { ms3d } from "@rodeo.build/ms3d";
import { ac3d } from "@rodeo.build/ac3d";
import { lwo } from "@rodeo.build/lwo";
import { amf } from "@rodeo.build/amf";
import { directx } from "@rodeo.build/directx";
import { threemf } from "@rodeo.build/3mf";
import { vrml } from "@rodeo.build/vrml";
import { alembic } from "@rodeo.build/alembic";
import { houdini } from "@rodeo.build/houdini";
import { citygml } from "@rodeo.build/citygml";
import { cityjson } from "@rodeo.build/cityjson";
import { stl } from "@rodeo.build/stl";
import { obj } from "@rodeo.build/obj";
import { gltf } from "@rodeo.build/gltf";
import { unzip, zipFiles, crc32 } from "@rodeo.build/codecs";
import { vwx, openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { csgWasmInUse, subtractMeshes, useCsgWasm } from "@rodeo.build/vwx/csg";
import { readFileSync } from "node:fs";
import { dxf } from "@rodeo.build/dxf";
const ok = (good, what) => { console.log((good ? "ok   " : "FAIL ") + what); if (!good) process.exitCode = 1; };
const text = (s) => new TextEncoder().encode(s);
const tri = new Float32Array([0, 0, 0, 1000, 0, 0, 0, 1000, 0]);
const model = { layers: [{ id: "l", name: "", elevation: 0, objects: [{ id: "o", name: "t", className: "None", pieces: [{ color: "#ff0000", opacity: 1, triangles: tri }] }] }] };
for (const version of ["binary", "ascii"]) {
  const bytes = ply.write(model, { version });
  const back = ply.read(bytes, { name: "t.ply" });
  ok(ply.detect(bytes) && back.parts.reduce((n, p) => n + p.starts.length - 1, 0) === 1, "PLY " + version + " written, told apart and read back: 1 triangle");
}
ok(plyInfo === plySpec, "@rodeo.build/ply/info is the same spec the main entry gives");
const cube = "OFF\\n8 6 0\\n0 0 0\\n1 0 0\\n1 1 0\\n0 1 0\\n0 0 1\\n1 0 1\\n1 1 1\\n0 1 1\\n4 0 3 2 1\\n4 4 5 6 7\\n4 0 1 5 4\\n4 1 2 6 5\\n4 2 3 7 6\\n4 3 0 4 7\\n";
const m = off.read(text(cube), { name: "cube.off" });
ok(off.detect(text(cube)) && m.parts.reduce((n, p) => n + p.starts.length - 1, 0) === 12, "OFF cube read: 12 triangles");
const amfText = '<?xml version="1.0"?><amf unit="millimeter"><object id="0"><mesh><vertices><vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex><vertex><coordinates><x>1</x><y>0</y><z>0</z></coordinates></vertex><vertex><coordinates><x>0</x><y>1</y><z>0</z></coordinates></vertex></vertices><volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object></amf>';
ok(amf.detect(text(amfText)) && amf.read(text(amfText)).parts.length === 1, "AMF read, plain");
const zipped = zipFiles([["part.amf", text(amfText)]]);
ok(amf.detect(zipped) && amf.read(zipped).parts.length === 1 && unzip(zipped).size === 1, "AMF read, zipped (codecs' zip both ways)");
ok(crc32(text("123456789")) === 0xcbf43926, "codecs' CRC-32 of the check string");
const mf = threemf.write(model);
ok(threemf.detect(mf) && threemf.read(mf).parts.reduce((n, p) => n + p.starts.length - 1, 0) === 1, "3MF written, told apart and read back: 1 triangle");
const wrl = "#VRML V2.0 utf8\\nShape { geometry IndexedFaceSet { coord Coordinate { point [0 0 0, 1 0 0, 0 1 0] } coordIndex [0 1 2 -1] } }\\n";
ok(vrml.detect(text(wrl)) && vrml.read(text(wrl), { name: "t.wrl" }).parts.reduce((n, p) => n + p.starts.length - 1, 0) === 1, "VRML97 read: 1 triangle");
const geo = '["fileversion","18.0.348","pointcount",3,"vertexcount",3,"primitivecount",1,"topology",["pointref",["indices",[0,1,2]]],"attributes",["pointattributes",[[["scope","public","type","numeric","name","P","options",{}],["size",3,"storage","fpreal32","defaults",["size",1,"storage","fpreal64","values",[0]],"values",["size",3,"storage","fpreal32","tuples",[[0,0,0],[1,0,0],[0,1,0]]]]]]],"primitives",[[["type","Poly"],["vertex",[[0,1,2]],"closed",true]]]]';
ok(houdini.detect(text(geo)) && houdini.read(text(geo), { name: "t.geo" }).parts.reduce((n, p) => n + p.starts.length - 1, 0) === 1, "Houdini .geo read: 1 triangle");
const cj = '{"type":"CityJSON","version":"2.0","transform":{"scale":[1,1,1],"translate":[0,0,0]},"CityObjects":{"b":{"type":"Building","geometry":[{"type":"MultiSurface","lod":"1","boundaries":[[[0,1,2]]]}]}},"vertices":[[0,0,0],[1,0,0],[0,1,0]]}';
ok(cityjson.detect(text(cj)) && cityjson.read(text(cj)).parts.reduce((n, p) => n + p.starts.length - 1, 0) === 1, "CityJSON read: 1 triangle");
const gml = '<?xml version="1.0"?><core:CityModel xmlns:core="http://www.opengis.net/citygml/2.0" xmlns:bldg="http://www.opengis.net/citygml/building/2.0" xmlns:gml="http://www.opengis.net/gml"><core:cityObjectMember><bldg:Building><bldg:lod1MultiSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">0 0 0 1 0 0 0 1 0 0 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:lod1MultiSurface></bldg:Building></core:cityObjectMember></core:CityModel>';
ok(citygml.detect(text(gml)) && citygml.read(text(gml)).parts.reduce((n, p) => n + p.starts.length - 1, 0) === 1, "CityGML read: 1 triangle");
const stlText = "solid t\\nfacet normal 0 0 1\\nouter loop\\nvertex 0 0 0\\nvertex 1 0 0\\nvertex 0 1 0\\nendloop\\nendfacet\\nendsolid t\\n";
ok(stl.detect(text(stlText)) && stl.read(text(stlText), { name: "t" }).parts.reduce((n, p) => n + p.starts.length - 1, 0) === 1, "STL text read: 1 triangle");
const objFile = "o t\\nv 0 0 0\\nv 1 0 0\\nv 0 1 0\\nf 1 2 3\\ncstype bspline\\ndeg 1 1\\nsurf 0 1 0 1 1 2 3 3\\nparm u 0 0 1 1\\nparm v 0 0 1 1\\nend\\n";
ok(obj.detect(text(objFile)) && obj.read(text(objFile), { name: "t.obj" }).parts.length > 0 && obj.read(zipFiles([["t.obj", text(objFile)]])).parts.length > 0, "OBJ read, plain and zipped, with a surface (polygon-clipping installed)");
const gltfDoc = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }], bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36, uri: "data:application/octet-stream;base64," + btoa(String.fromCharCode(...new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer))) }] };
const gltfText = text(JSON.stringify(gltfDoc));
ok(gltf.detect(gltfText) && gltf.read(gltfText).parts.reduce((n, p) => n + p.starts.length - 1, 0) === 1, "glTF read: 1 triangle");
const blank = blankDrawing("mm");
const session = vwx.read(blank, { name: "blank.vwx" });
const again = vwx.read(vwx.write(session), { name: "again.vwx" });
const older = vwx.write(session, { version: "2024" });
ok(vwx.detect(blank) && session.doc.layers().length > 0 && again.doc.layers().length === session.doc.layers().length && vwx.detect(older), "Vectorworks: a blank drawing (a deep import) read, written back and read again, and written for 2024");
for (const [lib, head] of [[vox, "VOX "], [ms3d, "MS3D000000"], [ac3d, "AC3Db\\n"], [lwo, "FORM\\0\\0\\0\\0LWO2"], [directx, "xof 0303txt 0032"], [alembic, "Ogawa\\xff\\0\\x01"], [houdini, "\\x7fNSJb"]]) {
  ok(lib.detect(text(head)) && !lib.detect(text("not one")) && typeof lib.read === "function", lib.name + " told apart by its first bytes");
}
{
  // a drawing with a box in it, written as GLB (Rodeo's own writer: plain Node has no FileReader) and as DXF, each read back
  const s = openVwx(blankDrawing("mm"), "box.vwx");
  const [teal] = s.addColors(["#2a9d8f"]);
  const box = s.addObject(s.doc.layers()[0].id, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 }, undefined, { fillPattern: 1, fillFore: teal, fillBack: teal });
  s.extrudeObjects([box], 3000);
  const glb = gltf.write(s.doc);
  const triangles = gltf.read(glb).parts.reduce((n, p) => n + p.starts.length - 1, 0);
  ok(typeof FileReader === "undefined" && gltf.detect(glb) && triangles === 12, "GLB of a box written and read back: " + triangles + " triangles");
  const dxfBytes = dxf.write(s.doc);
  const drawing = dxf.read(dxfBytes);
  ok(dxf.detect(dxfBytes) && drawing.entities.length + drawing.meshes.length + drawing.solids.length > 0, "DXF of the box written, told apart and read back");
}
{
  // the booleans' WebAssembly, as the pack ships it, cuts a box from a box with the TypeScript's numbers
  const box = (x0, y0, z0, x1, y1, z1) => {
    const c = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    return [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]].flatMap((f) => [f[0], f[1], f[2], f[0], f[2], f[3]].flatMap((i) => c[i]));
  };
  const [a, b] = [box(0, 0, 0, 4000, 200, 2500), box(1500, -50, 900, 2500, 250, 2100)];
  const ts = subtractMeshes(a, [b]);
  await useCsgWasm(readFileSync(new URL(import.meta.resolve("@rodeo.build/vwx/csg.wasm"))));
  const fast = subtractMeshes(a, [b]);
  const same = (x, y) => x.length === y.length && x.every((v, i) => Object.is(v, y[i]));
  ok(csgWasmInUse() && same(ts.triangles, fast.triangles) && same(ts.edges, fast.edges), "the booleans' csg.wasm (" + fast.triangles.length / 9 + " triangles) gives the TypeScript's numbers");
}
{
  // each package ported to Rust starts its <name>.wasm as the pack ships it, and OFF reads a cube the same with it
  const started = [];
  for (const name of __RUST__) {
    const { wasm } = await import("@rodeo.build/" + name);
    await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/" + name + "/" + name + ".wasm"))));
    let answer = "";
    try {
      wasm.strict(99999, null);
    } catch (e) {
      answer = e.message;
    }
    if (wasm.inUse() && answer === "no operation 99999") started.push(name);
  }
  const { readOff, wasm: offWasm } = await import("@rodeo.build/off");
  const cube = new TextEncoder().encode("OFF\\n8 6 0\\n0 0 0\\n1 0 0\\n1 1 0\\n0 1 0\\n0 0 1\\n1 0 1\\n1 1 1\\n0 1 1\\n4 0 3 2 1\\n4 4 5 6 7\\n4 0 1 5 4\\n4 2 3 7 6\\n4 1 2 6 5\\n4 0 4 7 3\\n");
  const fast = JSON.stringify(readOff(cube, "cube"));
  await offWasm.use(null);
  ok(started.length === __RUST__.length && fast === JSON.stringify(readOff(cube, "cube")), "the " + __RUST__.length + " packages ported to Rust start their WebAssembly as the packs ship it (" + started.join(", ") + "), and off.wasm reads a cube as read.ts does");
}
// every package's main entry loads under plain Node; each format package's gives its formats' libraries
const without = [];
for (const [name, isFormat] of __PACKAGES__) {
  const libs = Object.values(await import("@rodeo.build/" + name)).filter((v) => v && typeof v === "object" && typeof v.detect === "function" && Array.isArray(v.extensions));
  if (isFormat && !libs.length) without.push(name);
}
ok(!without.length, "all " + __PACKAGES__.length + " packages' main entries load under plain Node, every format package with its libraries" + (without.length ? " (none in " + without.join(", ") + ")" : ""));
`;

const TRY_TS = `
import { ply, type PlyVersion } from "@rodeo.build/ply";
import { offSpec } from "@rodeo.build/off/info";
import type { FormatLib, MeshModel, Model3D, VersionRow } from "@rodeo.build/format";
import { inflate, parseXml, type XmlNode } from "@rodeo.build/codecs";
import { vwx, type EditSession } from "@rodeo.build/vwx";
import type { LayerInfo } from "@rodeo.build/vwx/types";
const lib: FormatLib = ply;
const version: PlyVersion = "ascii";
const rows: readonly VersionRow[] = offSpec.versions;
const model: Model3D = { layers: [] };
const read: MeshModel | undefined = lib.read?.(lib.write!(model, { version }));
const node: XmlNode = parseXml("<a/>");
const raw: (bytes: Uint8Array) => Uint8Array = inflate;
const drawing: EditSession = vwx.read!(new Uint8Array(0));
const layers: LayerInfo[] = drawing.doc.layers();
export { read, rows, node, raw, layers };
`;

// ---- main -------------------------------------------------------------------------

const [command = "check", ...rest] = process.argv.slice(2);
if (command === "check" || command === "write") {
  if (command === "write") {
    await lockedAsync(async () => {
      await write();
      writePaths();
    });
  }
  const problems = [...check(), ...(await checkSpecs()), ...rustProblems()];
  for (const p of problems) console.error(p);
  if (problems.length) process.exitCode = 1;
  else console.log(`ok   ${packages().length} packages keep their structure`);
} else if (command === "build") {
  build(rest);
} else if (command === "try") {
  tryThem();
} else if (command === "publish") {
  publish(rest);
} else if (command === "trusted") {
  await trusted();
} else if (command === "trust") {
  trust();
} else if (command === "move" && rest.length >= 2) {
  move(rest[0]!, rest.slice(1));
} else {
  console.error("usage: npx tsx scripts/packages.ts check|write|build [name…]|try|publish [--dry-run] [name…]|trust|trusted|move <name> <file|folder>[=<as>]…");
  process.exitCode = 1;
}
