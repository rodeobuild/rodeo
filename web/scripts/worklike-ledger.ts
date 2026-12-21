// Checks the Work Like ledger (docs/worklike/*.md) and writes its index into docs/worklike/README.md.
// Plain Node runs it, from anywhere in the repo:
//   node web/scripts/worklike-ledger.ts check    exits 1 when a page breaks the ledger's rules
//   node web/scripts/worklike-ledger.ts write    rewrites the index (and still exits 1 on a broken page)
// The rules are in docs/worklike/README.md: every page has the template's sections and header rows,
// every ledger line carries one status mark, only ✅ lines are ticked, and every repo path a page names exists.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const DIR = join(ROOT, "docs/worklike");
const README = join(DIR, "README.md");
const NOT_PAGES = new Set(["README.md", "_template.md"]);

const MARKS = ["✅", "🟡", "⬜", "➖", "⛔"] as const;
type Mark = (typeof MARKS)[number];
const SECTIONS = ["## Keys", "## Habits", "## Open questions", "## Next"];
/** The sections whose list items are ledger lines. */
const LEDGER = new Set(["## Keys", "## Habits"]);
const HEADER_ROWS = ["look", "application", "source", "last checked"];

/** A ledger line: `- [ ] ⬜ **Name** — key — Rodeo: … — notes`. */
const LINE = /^\s*- \[( |x)\] (✅|🟡|⬜|➖|⛔) \*\*[^*]+\*\* — .+ — Rodeo: /u;
/** Paths in backticks that point into the repo. */
const REPO_PATH = /`((?:web|docs|server|desktop)\/[^`\s]+)`/g;
/** Relative markdown links. */
const LINK = /\]\((?!https?:|#|mailto:)([^)\s#]+)(?:#[^)]*)?\)/g;

interface Page {
  file: string;
  title: string;
  checked: string;
  counts: Record<Mark, number>;
  next: string;
  errors: string[];
}

function readPage(file: string): Page {
  const text = readFileSync(join(DIR, file), "utf8");
  const lines = text.split("\n");
  const errors: string[] = [];
  const counts: Record<Mark, number> = { "✅": 0, "🟡": 0, "⬜": 0, "➖": 0, "⛔": 0 };

  const title = lines[0]?.startsWith("# ") ? lines[0].slice(2).trim() : "";
  if (!title) errors.push("the first line isn't a `# ` title");

  const header = new Map<string, string>();
  for (const line of lines) {
    if (line.startsWith("## ")) break;
    const m = /^\|\s*([^|]+?)\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
    if (m && m[1] && m[2] !== undefined) header.set(m[1].toLowerCase(), m[2]);
  }
  for (const row of HEADER_ROWS) if (!header.get(row)) errors.push(`the header table has no \`${row}\` row`);
  const checked = /\d{4}-\d{2}-\d{2}/.exec(header.get("last checked") ?? "")?.[0] ?? "";
  if (!checked) errors.push("`Last checked` has no date");
  if (!/https?:\/\//.test(header.get("source") ?? "")) errors.push("`Source` names no vendor page (a link)");

  for (const s of SECTIONS) if (!lines.includes(s)) errors.push(`missing section "${s}"`);

  let section = "";
  let next = "";
  lines.forEach((line, i) => {
    if (line.startsWith("## ")) section = line;
    const at = `line ${i + 1}`;
    if (LEDGER.has(section) && /^\s*- \[/.test(line)) {
      const m = LINE.exec(line);
      if (!m) {
        errors.push(`${at}: a ledger line must read "- [ ] <✅🟡⬜➖⛔> **Name** — key — Rodeo: …"`);
        return;
      }
      const ticked = m[1] === "x";
      const mark = m[2] as Mark;
      counts[mark]++;
      if (ticked !== (mark === "✅")) errors.push(`${at}: only ✅ lines are ticked [x], and every ✅ line is`);
    }
    if (section === "## Next" && !next) {
      const m = /^1\.\s+(.+)$/.exec(line);
      if (m && m[1]) next = m[1].trim();
    }
    for (const m of line.matchAll(REPO_PATH)) {
      const path = (m[1] ?? "").replace(/:\d+(-\d+)?$/, "").replace(/#.*$/, "");
      if (path.includes("*") || path.includes("<")) continue;
      if (!existsSync(join(ROOT, path))) errors.push(`${at}: \`${path}\` doesn't exist`);
    }
    for (const m of line.matchAll(LINK)) {
      const path = m[1] ?? "";
      if (!existsSync(resolve(DIR, path))) errors.push(`${at}: link ${path} doesn't exist`);
    }
  });
  if (!next) errors.push("## Next has no item 1");
  return { file, title, checked, counts, next, errors };
}

const total = (c: Record<Mark, number>): number => MARKS.reduce((n, k) => n + c[k], 0);
const pct = (n: number, of: number): string => (of ? `${Math.round((100 * n) / of)}%` : "–");
const cell = (s: string): string => s.replace(/\|/g, "\\|");
const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function index(pages: readonly Page[]): string {
  const all: Record<Mark, number> = { "✅": 0, "🟡": 0, "⬜": 0, "➖": 0, "⛔": 0 };
  for (const p of pages) for (const k of MARKS) all[k] += p.counts[k];
  const out: string[] = [];
  out.push(`Written by \`node web/scripts/worklike-ledger.ts write\` from the pages; don't edit it by hand.`, "");
  out.push(
    `${pages.length} layout${pages.length === 1 ? "" : "s"}, ${total(all)} keys and habits: ${MARKS.map((k) => `${all[k]} ${k}`).join(", ")}. **Same** is the share of a layout's lines that are ✅, leaving out the ⛔ ones no web page can have.`,
    "",
  );
  out.push("| Layout | Lines | ✅ | 🟡 | ⬜ | ➖ | ⛔ | Same | Checked | Next |");
  out.push("|---|--:|--:|--:|--:|--:|--:|--:|---|---|");
  const rows = [...pages].sort((a, b) => a.title.localeCompare(b.title));
  for (const p of rows) {
    const n = total(p.counts);
    const c = p.counts;
    out.push(`| [${cell(p.title)}](${p.file}) | ${n} | ${c["✅"]} | ${c["🟡"]} | ${c["⬜"]} | ${c["➖"]} | ${c["⛔"]} | ${pct(c["✅"], n - c["⛔"])} | ${p.checked} | ${cell(short(p.next, 110))} |`);
  }
  out.push("");
  return out.join("\n");
}

const mode = process.argv[2];
if (mode !== "check" && mode !== "write") {
  console.error("usage: node web/scripts/worklike-ledger.ts check|write");
  process.exit(2);
}

const pages = readdirSync(DIR)
  .filter((f) => f.endsWith(".md") && !NOT_PAGES.has(f))
  .sort()
  .map(readPage);

let broken = 0;
for (const p of pages) {
  for (const e of p.errors) console.error(`docs/worklike/${p.file}: ${e}`);
  if (p.errors.length) broken++;
}

const readme = readFileSync(README, "utf8");
const START = "<!-- index:start -->";
const END = "<!-- index:end -->";
const a = readme.indexOf(START);
const b = readme.indexOf(END);
if (a < 0 || b < a) {
  console.error(`docs/worklike/README.md: no ${START} … ${END} markers`);
  process.exit(1);
}
const wanted = `${readme.slice(0, a + START.length)}\n${index(pages)}\n${readme.slice(b)}`;

if (mode === "write") {
  if (wanted !== readme) writeFileSync(README, wanted);
  console.log(`docs/worklike/README.md: index of ${pages.length} pages written`);
} else if (wanted !== readme) {
  console.error("docs/worklike/README.md: the index is out of date; run `node web/scripts/worklike-ledger.ts write`");
  broken++;
}
if (broken) {
  console.error(`${broken} problem${broken === 1 ? "" : "s"}`);
  process.exit(1);
}
console.log(`${pages.length} pages, all well formed`);
