// Checks the Rust port ledger (docs/port/*.md) and writes its index into docs/port/README.md.
// Plain Node runs it, from anywhere in the repo:
//   node web/scripts/port-ledger.ts check                exits 1 when a page breaks the ledger's rules
//   node web/scripts/port-ledger.ts write                rewrites the index (and still exits 1 on a broken page)
//   node web/scripts/port-ledger.ts unsurveyed [section] lists the heavy files no line names yet
// The rules are in docs/port/README.md: every page has a Claimed by line, Paths, a Brief, Items and Weak points;
// every item line carries one mark; only ✅ lines are ticked and each names a *.check.ts; every repo path exists.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const DIR = join(ROOT, "docs/port");
const README = join(DIR, "README.md");
const NOT_PAGES = new Set(["README.md", "HANDOFF.md", "OFFENDERS.md", "SPEED.md", "_template.md"]);
const SRC = join(ROOT, "web/src");

const MARKS = ["✅", "🟡", "🟠", "⬜", "➖"] as const;
type Mark = (typeof MARKS)[number];
const SECTIONS = ["## Brief", "## Items", "## Weak points"];

/** An item line: `- [ ] ⬜ **Name** — files — rust — check — note`. */
const LINE = /^- \[( |x)\] (✅|🟡|🟠|⬜|➖) \*\*([^*]+)\*\*/u;
/** Paths in backticks that point into the repo. */
const REPO_PATH = /`((?:web|docs|server|cli|desktop|tests)\/[^`\s]+)`/g;

/** A file with this much compute (loops plus Math calls) needs a line on its section's page. */
const HEAVY = 30;

interface Item { mark: Mark; ticked: boolean; name: string; text: string; row: number }
interface Page { file: string; id: string; title: string; claimed: string; paths: string[]; items: Item[]; next: string; weak: number }

function readPage(file: string, problems: string[]): Page {
  const text = readFileSync(join(DIR, file), "utf8");
  const lines = text.split("\n");
  const id = file.replace(/\.md$/, "");
  const title = (lines.find((l) => l.startsWith("# ")) ?? `# ${id}`).slice(2).trim();
  const claimedLine = lines.find((l) => l.startsWith("Claimed by:"));
  const pathsLine = lines.find((l) => l.startsWith("Paths:"));
  if (!claimedLine) problems.push(`${file}: no "Claimed by:" line`);
  if (!pathsLine) problems.push(`${file}: no "Paths:" line`);
  for (const s of SECTIONS) if (!lines.includes(s)) problems.push(`${file}: no "${s}" section`);
  const paths = pathsLine ? [...pathsLine.matchAll(/`([^`]+)`/g)].map((m) => m[1]) : [];
  for (const p of paths) if (!existsSync(join(ROOT, p))) problems.push(`${file}: path ${p} doesn't exist`);
  const items: Item[] = [];
  let inItems = false;
  // the Weak points section's bullets (a bullet is a line starting "- "; its continuation lines are indented)
  let inWeak = false;
  let weak = 0;
  for (const l of lines) {
    if (l.startsWith("## ")) inWeak = l === "## Weak points";
    else if (inWeak && l.startsWith("- ")) weak++;
  }
  lines.forEach((l, i) => {
    if (l.startsWith("## ")) inItems = l === "## Items";
    if (!l.startsWith("- [")) return;
    const m = LINE.exec(l);
    if (!m) {
      if (inItems) problems.push(`${file}:${i + 1}: an item line needs "- [ ] <mark> **Name**"`);
      return;
    }
    const item: Item = { mark: m[2] as Mark, ticked: m[1] === "x", name: m[3], text: l, row: i + 1 };
    if (item.ticked !== (item.mark === "✅")) problems.push(`${file}:${i + 1}: only ✅ lines are ticked, and every ✅ line is`);
    if (item.mark === "✅" && !/`[^`]+\.check\.ts`/.test(l)) problems.push(`${file}:${i + 1}: a ✅ line names its check`);
    if (inItems) items.push(item);
  });
  for (const m of text.matchAll(REPO_PATH)) {
    const p = m[1].replace(/[),.:;]+$/, "");
    if (!existsSync(join(ROOT, p))) problems.push(`${file}: ${p} doesn't exist`);
  }
  const nextAt = lines.indexOf("## Brief");
  const next = nextAt >= 0 ? (lines.slice(nextAt + 1).find((l) => l.trim() !== "") ?? "") : "";
  return { file, id, title, claimed: claimedLine ? claimedLine.slice("Claimed by:".length).trim() : "", paths, items, next, weak };
}

/** The editor's TypeScript files with real compute, relative to the repo root. */
function heavyFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (!name.endsWith(".ts") || /\.(check|d|ref|fixture)\.ts$/.test(name) || name.endsWith("Main.ref.ts")) continue;
      const s = readFileSync(full, "utf8");
      const loops = (s.match(/\bfor\s*\(|\bwhile\s*\(|\.forEach\(|\.map\(|\.reduce\(/g) ?? []).length;
      const maths = (s.match(/Math\.(sin|cos|atan2|hypot|sqrt|abs|min|max|floor|round|PI|acos|asin|tan)/g) ?? []).length;
      if (loops + maths >= HEAVY) out.push(relative(ROOT, full));
    }
  };
  walk(SRC);
  return out.sort();
}

/** The page whose Paths hold the file most closely (the longest matching path). */
function ownerOf(file: string, pages: Page[]): Page | undefined {
  let best: Page | undefined;
  let bestLen = -1;
  for (const p of pages) for (const path of p.paths) {
    const hit = file === path || file.startsWith(path.endsWith("/") ? path : `${path}/`);
    if (hit && path.length > bestLen) { best = p; bestLen = path.length; }
  }
  return best;
}

function main(): void {
  const mode = process.argv[2] ?? "check";
  const problems: string[] = [];
  const pages = readdirSync(DIR).filter((f) => f.endsWith(".md") && !NOT_PAGES.has(f)).sort().map((f) => readPage(f, problems));
  const named = new Set<string>();
  for (const p of pages) for (const it of p.items) for (const m of it.text.matchAll(REPO_PATH)) named.add(m[1]);
  const unsurveyed = new Map<string, string[]>();
  const unassigned: string[] = [];
  for (const f of heavyFiles()) {
    if (named.has(f)) continue;
    const owner = ownerOf(f, pages);
    if (!owner) { unassigned.push(f); continue; }
    unsurveyed.set(owner.id, [...(unsurveyed.get(owner.id) ?? []), f]);
  }

  if (mode === "unsurveyed") {
    const only = process.argv[3];
    for (const p of pages) if (!only || p.id === only) for (const f of unsurveyed.get(p.id) ?? []) console.log(`${p.id}\t${f}`);
    if (!only) for (const f of unassigned) console.log(`(no section)\t${f}`);
    return;
  }

  const count = (p: Page, m: Mark): number => p.items.filter((i) => i.mark === m).length;
  const tot = { items: 0, done: 0, part: 0, unused: 0, todo: 0, stays: 0, uns: 0, weak: 0 };
  const rows = pages.map((p) => {
    const [done, part, unused, todo, stays] = MARKS.map((m) => count(p, m));
    const open = done + part + unused + todo;
    const uns = (unsurveyed.get(p.id) ?? []).length;
    tot.weak += p.weak;
    tot.items += p.items.length; tot.done += done; tot.part += part; tot.unused += unused; tot.todo += todo; tot.stays += stays; tot.uns += uns;
    const share = open ? `${Math.round((100 * done) / open)}%` : "—";
    const claimed = p.claimed && p.claimed !== "—" ? p.claimed : "";
    return `| [${p.title}](${p.file}) | ${p.items.length} | ${done} | ${part} | ${unused} | ${todo} | ${stays} | ${share} | ${p.weak || ""} | ${uns || ""} | ${claimed} |`;
  });
  const open = tot.done + tot.part + tot.unused + tot.todo;
  const index = [
    "Written by `node web/scripts/port-ledger.ts write` from the pages; don't edit it by hand.",
    "",
    `${pages.length} sections, ${tot.items} lines: ${tot.done} ✅, ${tot.part} 🟡, ${tot.unused} 🟠, ${tot.todo} ⬜, ${tot.stays} ➖. ` +
      `**${open ? Math.round((100 * tot.done) / open) : 0}% in Rust** (✅ of the lines that have work to port). ` +
      `**Unsurveyed**: ${tot.uns} heavy files under a section with no line yet` +
      (unassigned.length ? `, and ${unassigned.length} under no section.` : ".") +
      ` **Weak points**: ${tot.weak} (slower in Rust than the TypeScript, or not yet measured level; [OFFENDERS.md](OFFENDERS.md) ranks their causes).`,
    "",
    "| Section | Lines | ✅ | 🟡 | 🟠 | ⬜ | ➖ | In Rust | Weak points | Unsurveyed | Claimed by |",
    "|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|",
    ...rows,
  ].join("\n");

  if (mode === "write") {
    const readme = readFileSync(README, "utf8");
    const start = "<!-- index:start -->";
    const end = "<!-- index:end -->";
    const a = readme.indexOf(start);
    const b = readme.indexOf(end);
    if (a < 0 || b < 0) problems.push("README.md: no index markers");
    else writeFileSync(README, `${readme.slice(0, a + start.length)}\n${index}\n${readme.slice(b)}`);
  }
  for (const pr of problems) console.error(pr);
  console.log(problems.length ? `${problems.length} problems` : `ok   ${pages.length} sections, ${tot.items} lines, ${tot.uns} unsurveyed, ${unassigned.length} under no section`);
  if (problems.length) process.exitCode = 1;
}

main();
