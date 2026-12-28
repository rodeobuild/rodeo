// The desktop app's next version, worked out from the commits since its last release (Conventional Commits,
// see CLAUDE.md), and the version fields set to it. The nightly workflow (.github/workflows/desktop-nightly.yml)
// runs it; it runs the same from any checkout with its tags fetched. Node's own modules only.
//
//   node desktop/scripts/release-version.mjs plan          what would be released: the last tag, the commits that
//                                                          change the app since it, and the next version (JSON).
//                                                          "next" is null when nothing changed the app.
//   node desktop/scripts/release-version.mjs apply 0.4.0   writes 0.4.0 into the five version fields
//   node desktop/scripts/release-version.mjs notes desktop-v0.3.4 desktop-v0.4.0
//                                                          the release notes' list of changes (Markdown)
//
// The bump, by semantic versioning: a breaking change ("feat!:", "fix(scope)!:" or a "BREAKING CHANGE:" line)
// bumps the major version, a "feat" the minor, anything else the patch. Before 1.0 a breaking change bumps the
// minor instead (semver gives 0.y.z no promises, and 1.0 is a decision, not a side effect of a commit). Commits
// not written in the convention (all of them before 2026-12-21) count as patches.
//
// A commit scoped "packages" is about the @rodeo.build/* packages on npm, for the people who build on them: it
// counts as a patch here whatever it breaks there, and the app's release notes leave it out.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).trim();

/** What goes into the app: the editor and the desktop shell, without their checks, scripts, tests and notes. */
export const APP_PATHS = [
  "web",
  "desktop",
  ":(exclude)web/scripts",
  ":(exclude)desktop/test",
  ":(glob,exclude)**/*.check.ts",
  ":(glob,exclude)**/*.md",
];

const TAG = /^desktop-v(\d+)\.(\d+)\.(\d+)$/;

/** The highest desktop-v<semver> tag, or null when there is none. */
export function lastTag() {
  const tags = git("tag", "--list", "desktop-v*")
    .split("\n")
    .map((t) => t.trim())
    .filter((t) => TAG.test(t))
    .map((t) => ({ t, v: TAG.exec(t).slice(1).map(Number) }))
    .sort((a, b) => b.v[0] - a.v[0] || b.v[1] - a.v[1] || b.v[2] - a.v[2]);
  return tags[0]?.t ?? null;
}

/** A commit message's kind: "major", "minor" or "patch", and its type, scope and summary when it follows the convention. */
export function classify(message) {
  const [subject, ...rest] = message.split("\n");
  const m = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/.exec(subject.trim());
  const breaking = (m && m[3] === "!") || rest.some((l) => /^BREAKING[ -]CHANGE:/.test(l));
  const type = m ? m[1].toLowerCase() : null;
  const kind = breaking ? "major" : type === "feat" ? "minor" : "patch";
  return { kind, type, scope: m?.[2] ?? null, summary: m ? m[4] : subject.trim(), breaking };
}

/** Whether a classified commit is about the packages on npm, and so not news to someone using the app. */
const aboutPackages = (k) => k.scope === "packages";

/** The version after `version` for the biggest kind of change among `kinds`. */
export function bump(version, kinds) {
  const [major, minor, patch] = version.split(".").map(Number);
  const big = kinds.includes("major") ? "major" : kinds.includes("minor") ? "minor" : "patch";
  if (big === "major" && major > 0) return `${major + 1}.0.0`;
  if (big === "major" || big === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** The commits between `from` and `to` that change the app, oldest first, each with its message. */
export function appCommits(from, to = "HEAD") {
  const range = from ? `${from}..${to}` : to;
  const shas = git("log", "--no-merges", "--reverse", "--format=%H", range, "--", ...APP_PATHS).split("\n").filter(Boolean);
  return shas.map((sha) => ({ sha, message: git("log", "-1", "--format=%B", sha) }));
}

function currentVersion() {
  return JSON.parse(readFileSync(join(root, "desktop/package.json"), "utf8")).version;
}

function plan() {
  const last = lastTag();
  const commits = appCommits(last);
  const from = last ? last.slice("desktop-v".length) : currentVersion();
  // the version on main can be ahead of the last tag (bumped by hand, not yet tagged): never go below it
  const base = [from, currentVersion()].sort((a, b) => {
    const x = a.split(".").map(Number);
    const y = b.split(".").map(Number);
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
  })[0];
  const kinds = commits.map((c) => classify(c.message)).map((k) => (aboutPackages(k) ? "patch" : k.kind));
  const next = commits.length === 0 ? null : bump(base, kinds);
  return { last, base, commits: commits.length, kinds: { major: kinds.filter((k) => k === "major").length, minor: kinds.filter((k) => k === "minor").length, patch: kinds.filter((k) => k === "patch").length }, next };
}

function apply(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`not a version: ${version}`);
  // text edits of the version lines alone, so each file keeps its own layout
  const edit = (rel, re) => {
    const p = join(root, rel);
    const s = readFileSync(p, "utf8");
    if (!re.test(s)) throw new Error(`no version line found in ${rel}`);
    writeFileSync(p, s.replace(re, (_, head) => `${head}"${version}"`));
  };
  const jsonVersion = /(\n {2}"version": )"[^"]*"/;
  edit("desktop/package.json", jsonVersion);
  edit("desktop/src-tauri/tauri.conf.json", jsonVersion);
  // the lock's own version and its root package's ("packages" › "")
  edit("desktop/package-lock.json", /(^\{\n {2}"name": "rodeo-desktop",\n {2}"version": )"[^"]*"/);
  edit("desktop/package-lock.json", /(\n {4}"": \{\n {6}"name": "rodeo-desktop",\n {6}"version": )"[^"]*"/);
  // the [package] version (the first version line of the file) and Cargo.lock's entry for the shell
  edit("desktop/src-tauri/Cargo.toml", /^(\[package\][^[]*?\nversion = )"[^"]*"/m);
  edit("desktop/src-tauri/Cargo.lock", /(\nname = "rodeo-desktop"\nversion = )"[^"]*"/);
}

function notes(from, to) {
  const groups = { major: [], feat: [], fix: [], other: [] };
  for (const c of appCommits(from, to)) {
    const k = classify(c.message);
    if (aboutPackages(k)) continue;
    // older subjects can run to a paragraph: the first 160 characters
    const text = k.summary.replace(/\s*\[skip (ci|cd)\]/gi, "");
    const short = text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text;
    const line = `- ${short.charAt(0).toUpperCase()}${short.slice(1)}${k.scope ? ` (${k.scope})` : ""}`;
    if (k.breaking) groups.major.push(line);
    else if (k.type === "feat") groups.feat.push(line);
    else if (k.type === "fix" || k.type === "perf") groups.fix.push(line);
    else if (!k.type) groups.other.push(line);
  }
  const out = [];
  const section = (title, lines) => lines.length && out.push(`**${title}**\n\n${lines.join("\n")}\n`);
  section("Breaking changes", groups.major);
  section("New", groups.feat);
  section("Fixed", groups.fix);
  // commits from before the convention: the latest 25, with a count of the rest
  const rest = groups.other.length - 25;
  section("Other changes", rest > 0 ? [...groups.other.slice(-25), `- and ${rest} more`] : groups.other);
  return out.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === "plan") console.log(JSON.stringify(plan()));
  else if (cmd === "apply") apply(a);
  else if (cmd === "notes") process.stdout.write(notes(a, b ?? "HEAD"));
  else {
    console.error("usage: release-version.mjs plan | apply <version> | notes <from> [to]");
    process.exit(2);
  }
}
