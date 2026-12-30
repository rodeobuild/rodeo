// Checks that the Work Like layouts don't break other stylesheets' own rules. Under Node, reading
// the CSS files. Run from web/: npx tsx src/app/looks/restate.check.ts
//
// looks.css states the old shared rules again under :root[data-look] (from "what Rodeo's own
// restyle changed"), and that weight beats a rule elsewhere that changes the same thing: a dialog's
// `.menu-dialog.my-dialog { padding: 0 }` loses to `:root[data-look] .menu-dialog { padding: 16px }`
// in every Work Like layout. A rule that loses that way fails here, with the line to add at the end
// of its file: its declarations again under `html:root[data-look]`, which outweighs the restatement.
//
// It also fails when two stylesheets style the same dialog class (`.menu-dialog.x-dialog`): both
// load and stay loaded, so whichever loaded last sizes the other's dialog.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dirname, "..", "..");

interface Rule {
  file: string;
  sel: string;
  media: string;
  decls: Map<string, string>;
  at: number;
}

/** The rules of a stylesheet, each selector of a list on its own, with the @media they sit in. */
function parse(file: string, css: string, out: Rule[]): void {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const stack: string[] = [];
  let buf = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const j = text.indexOf(ch, i + 1);
      buf += text.slice(i, j + 1);
      i = j;
    } else if (ch === "{") {
      const pre = buf.trim();
      buf = "";
      if (pre.startsWith("@")) {
        stack.push(pre);
        continue;
      }
      let depth = 1;
      let j = i + 1;
      for (; depth; j++) depth += text[j] === "{" ? 1 : text[j] === "}" ? -1 : 0;
      const body = text.slice(i + 1, j - 1);
      i = j - 1;
      const media = stack.join(" & ");
      if (media.includes("keyframes")) continue;
      const decls = new Map<string, string>();
      for (const d of body.split(/;(?![^(]*\))/)) {
        const c = d.indexOf(":");
        if (c > 0 && !d.includes("{")) decls.set(d.slice(0, c).trim().toLowerCase(), d.slice(c + 1).trim());
      }
      for (const sel of splitTop(pre)) out.push({ file, sel, media, decls, at: out.length });
    } else if (ch === "}") {
      stack.pop();
      buf = "";
    } else if (ch === ";" && !stack.length) buf = "";
    else buf += ch;
  }
}

function splitTop(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

type Spec = [number, number, number];
const add = (a: Spec, b: Spec): Spec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const cmp = (a: Spec, b: Spec): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function spec(s: string): Spec {
  let r: Spec = [0, 0, 0];
  const word = (i: number): number => i + (/^[-\w]*/.exec(s.slice(i))?.[0].length ?? 0);
  for (let i = 0; i < s.length; ) {
    const ch = s[i];
    if (ch === "#") (r[0]++, (i = word(i + 1)));
    else if (ch === ".") (r[1]++, (i = word(i + 1)));
    else if (ch === "[") (r[1]++, (i = s.indexOf("]", i) + 1));
    else if (s.startsWith("::", i)) (r[2]++, (i = word(i + 2)));
    else if (ch === ":") {
      const end = word(i + 1);
      const name = s.slice(i + 1, end);
      i = end;
      if (s[i] !== "(") {
        r[1]++;
        continue;
      }
      let depth = 1;
      let j = i + 1;
      for (; depth; j++) depth += s[j] === "(" ? 1 : s[j] === ")" ? -1 : 0;
      const arg = s.slice(i + 1, j - 1);
      i = j;
      if (name === "where") continue;
      if (["is", "not", "has"].includes(name)) r = add(r, splitTop(arg).map(spec).sort(cmp).at(-1) ?? [0, 0, 0]);
      else r[1]++;
    } else if (/[a-zA-Z]/.test(ch)) (r[2]++, (i = word(i)));
    else i++;
  }
  return r;
}

/** The last compound: the element the rule styles. */
function subject(sel: string): string {
  let depth = 0;
  let last = 0;
  for (let k = 0; k < sel.length; k++) {
    const ch = sel[k];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (depth === 0 && " >+~".includes(ch)) last = k + 1;
  }
  return sel.slice(last).trim();
}

const classesOf = (s: string): Set<string> => new Set([...s.matchAll(/\.([-\w]+)/g)].map((m) => m[1]));
function features(comp: string): { cls: Set<string>; pseudo: Set<string>; el: string } {
  const bare = comp.replace(/:(where|is|not|has)\([^)]*\)/g, "");
  return {
    cls: classesOf(bare),
    pseudo: new Set([...bare.matchAll(/(?<!:):([-\w]+)/g)].map((m) => m[1])),
    el: [...bare.matchAll(/::([-\w]+)/g)].map((m) => m[1]).join(),
  };
}
const subset = (a: Set<string>, b: Set<string>): boolean => [...a].every((x) => b.has(x));

const SPLIT: Record<string, readonly string[]> = {
  gap: ["row-gap", "column-gap"],
  inset: ["top", "right", "bottom", "left"],
  "place-items": ["align-items", "justify-items"],
  "place-content": ["align-content", "justify-content"],
};
/** Whether two properties set the same thing (a shorthand and its parts count). */
function overlap(p: string, q: string): boolean {
  if (p === q) return true;
  for (const [a, b] of [[p, q], [q, p]]) {
    if (a === "border" && b.startsWith("border-radius")) continue;
    if (b.startsWith(a + "-") || SPLIT[a]?.includes(b)) return true;
  }
  return false;
}
const norm = (v: string): string => v.replace(/\s+/g, "");

/** Wrappers every dialog and palette sits in: a restatement scoped by one can reach any rule. */
const SHELL = new Set(["menu-dialog", "menu-dialog-backdrop", "pal", "pal-body", "dock", "dock-left", "dock-right", "app", "workspace", "stage", "menu-panel", "canvas-wrap"]);

/**
 * What the redesign added or changed on purpose for Rodeo's own layout only: the Work Like layouts
 * keep the old value the restatement gives them. "<file> <selector>" (every property) or
 * "<file> <selector> | <property>".
 */
const MEANT = new Set([
  "styles.css .tb-btn.primary:hover:not(:disabled)",
  "styles.css .btn.accent",
  "styles.css .btn.large",
  'styles.css :root[data-density="compact"] .btn',
  "styles.css .btn.small | font-size",
  "styles.css .search:hover",
  "styles.css .info-text:hover",
  "styles.css .text-content:hover",
  "styles.css .seg-btn.active",
  'app/menubar.css .menu-item.checked:hover:not([aria-disabled="true"])',
  'app/menubar.css .menu-item.checked:not([aria-disabled="true"])',
]);

/** Pages other than the editor: they never load looks.css (the forum's page, forum.html, loads forum.css and the site's chrome alone; send.html loads send.css alone). */
const OTHER_PAGES = ["app/looks/", "admin/", "landing/", "convert/page", "features/gallery/page", "guide/", "forum/", "send/"];
/** Files loaded with the editor, before any lazy stylesheet: a lazy rule that ties with them wins. */
const FIRST = new Set(["styles.css", "app/menubar.css"]);

const rules: Rule[] = [];
const restated: (Rule & { from: string | null })[] = [];
function walk(dir: string): void {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".css")) {
      const file = relative(SRC, p).split("\\").join("/");
      const css = readFileSync(p, "utf8");
      if (file !== "app/looks/looks.css") {
        parse(file, css, rules);
        continue;
      }
      const start = css.indexOf("/* ---- what Rodeo's own restyle changed");
      if (start < 0) throw new Error("looks.css: the restatements' heading moved; update restate.check.ts");
      parse(file, css.slice(0, start), rules);
      // each restatement names the file it came from in a comment after it
      const tagged = css.slice(start).replace(/\}(\s*)\/\*\s*([\w/.-]+\.css)\s*\*\//g, ";--from:$2}$1");
      const own: Rule[] = [];
      parse(file, tagged, own);
      for (const r of own) {
        if (!r.sel.includes("[data-look")) continue;
        const from = r.decls.get("--from") ?? null;
        r.decls.delete("--from");
        restated.push({ ...r, from });
      }
    }
  }
}
walk(SRC);

/** The selector a rule takes again to outweigh the restatements. */
function outweighing(sel: string): string {
  if (/^html\b/.test(sel)) return "html:root[data-look]" + sel.slice(4);
  if (sel.startsWith(":root")) return "html:root[data-look]" + sel.slice(5);
  return "html:root[data-look] " + sel;
}

const own = rules.filter((r) => !r.sel.includes("[data-look") && !OTHER_PAGES.some((p) => r.file.startsWith(p)));
const byClass = new Map<string, Rule[]>();
for (const r of own) for (const c of features(subject(r.sel)).cls) byClass.set(c, [...(byClass.get(c) ?? []), r]);
// a rule stated again may leave out the looks that size it themselves: html:root[data-look]:not([data-look="rhino"]) …
const bySel = new Map<string, Rule[]>();
for (const r of rules) {
  const sel = r.sel.replace(/^html:root\[data-look\]:not\(\[data-look[^)]*\)/, "html:root[data-look]");
  bySel.set(sel, [...(bySel.get(sel) ?? []), r]);
}

let failures = 0;
const losing = new Map<string, { r: Rule; props: Set<string>; against: string[] }>();
for (const g of restated) {
  const original = g.sel.replace(/:root\[data-look(="?[-\w]+"?)?\]\s*/, "").trim() || ":root";
  const gf = features(subject(original));
  if (!gf.cls.size) continue;
  const gContext = [...classesOf(original)].filter((c) => !gf.cls.has(c));
  const childOnly = />\s*[^\s>+~]+$/.test(original);
  const gSpec = spec(g.sel);
  const oSpec = spec(original);
  for (const r of byClass.get([...gf.cls][0]) ?? []) {
    const rf = features(subject(r.sel));
    if (!subset(gf.cls, rf.cls) || !subset(gf.pseudo, rf.pseudo) || gf.el !== rf.el) continue;
    if (r.sel === original || MEANT.has(`${r.file} ${r.sel}`)) continue;
    if (!gContext.every((c) => SHELL.has(c) || classesOf(r.sel).has(c))) continue;
    if (childOnly && !/>\s*[^\s>+~]+$/.test(r.sel)) continue;
    // what the generator stated again of this rule itself is settled
    const self = restated.filter((x) => x.sel === ":root[data-look] " + r.sel && x.media === r.media);
    const rSpec = spec(r.sel);
    if (cmp(rSpec, oSpec) < 0 || cmp(rSpec, gSpec) >= 0) continue;
    if (cmp(rSpec, oSpec) === 0) {
      // a tie went to the later rule: in one file by line, else a lazy stylesheet after the editor's own
      if (g.from === r.file) {
        const first = rules.find((x) => x.file === r.file && x.sel === original);
        if (first && first.at > r.at) continue;
      } else if (FIRST.has(r.file) && !FIRST.has(g.from ?? "")) continue;
    }
    const fixes = (bySel.get(outweighing(r.sel)) ?? []).filter((x) => x.media === r.media);
    const props = [...r.decls].filter(
      ([p, v]) =>
        !v.includes("!important") &&
        !self.some((x) => x.decls.has(p)) &&
        !MEANT.has(`${r.file} ${r.sel} | ${p}`) &&
        [...g.decls].some(([q, w]) => overlap(p, q) && norm(v) !== norm(w)) &&
        !fixes.some((x) => x.decls.has(p) && norm(x.decls.get(p)!) === norm(v)),
    );
    if (!props.length) continue;
    const key = `${r.file}\n${r.media}\n${r.sel}`;
    const hit = losing.get(key) ?? { r, props: new Set<string>(), against: [] };
    for (const [p] of props) hit.props.add(p);
    hit.against.push(g.sel);
    losing.set(key, hit);
  }
}
for (const { r, props, against } of losing.values()) {
  failures++;
  const body = [...props].map((p) => `${p}: ${r.decls.get(p)}`).join("; ");
  const line = `${outweighing(r.sel)} { ${body}; }`;
  console.log(`FAIL ${r.file}: ${r.sel}${r.media ? ` (${r.media})` : ""} loses to ${[...new Set(against)].join(", ")} in Work Like`);
  console.log(`     add at the end of ${r.file}: ${r.media ? `${r.media} { ${line} }` : line}`);
}

// a dialog class styled by two stylesheets (a dialog built on another's, `.menu-dialog.a-dialog.b-dialog`, is its own)
const dialogs = new Map<string, Set<string>>();
for (const r of own) {
  const f = features(subject(r.sel));
  if (!f.cls.has("menu-dialog") || f.cls.size < 2) continue;
  const key = [...f.cls].filter((c) => c !== "menu-dialog").sort().map((c) => "." + c).join("");
  dialogs.set(key, new Set([...(dialogs.get(key) ?? []), r.file]));
}
for (const [key, files] of dialogs) {
  if (files.size < 2 || (files.size === 2 && files.has("app/dialogs.css"))) continue;
  failures++;
  console.log(`FAIL .menu-dialog${key} is styled by ${[...files].join(" and ")}: give one of them its own class`);
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log(`all restate checks passed (${restated.length} restatements against ${own.length} rules)`);
