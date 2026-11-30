// Prints what changed between two census runs (census/ruby/<label>.json files written by ruby-census.ts):
// the totals side by side, the extensions whose load, status or handler results changed, and the
// missing methods, missing constants and our own bugs that appeared or went away.
//   npx tsx scripts/ruby-census-compare.ts <before.json> <after.json>

import { readFileSync } from "node:fs";

interface Err {
  readonly kind: string;
  readonly key: string;
  readonly origin: string;
  readonly site: string | null;
  readonly cls: string;
  readonly message: string;
}
interface Item {
  readonly status: string;
  readonly added: number;
  readonly removed: number;
  readonly label: string;
  readonly shown: { messageboxes: unknown[]; inputboxes: unknown[]; dialogs: unknown[]; toolActivated: unknown[] };
  readonly errors: Err[];
}
interface Case {
  readonly id: string;
  readonly repo: string;
  readonly status: string;
  readonly loadedEntry: boolean;
  readonly loadErrors: Err[];
  readonly items: Item[];
  readonly registered: { menuItems: { label: string | null }[]; toolbars: unknown[] } | null;
}
interface Run {
  readonly label: string;
  readonly cases: Case[];
}

const [beforePath, afterPath] = process.argv.slice(2);
if (!beforePath || !afterPath) {
  console.error("usage: npx tsx scripts/ruby-census-compare.ts <before.json> <after.json>");
  process.exit(2);
}
const before = JSON.parse(readFileSync(beforePath, "utf8")) as Run;
const after = JSON.parse(readFileSync(afterPath, "utf8")) as Run;

const run = (r: Run) => {
  const cases = r.cases.filter((c) => c.status !== "no-entry" && c.status !== "missing-entry" && c.status !== "bad-rbz");
  const items = cases.flatMap((c) => c.items);
  const extErrors = (c: Case) => [...c.loadErrors, ...c.items.flatMap((i) => i.errors)].filter((e) => e.origin !== "api");
  const apiErrors = (c: Case) => [...c.loadErrors, ...c.items.flatMap((i) => i.errors)].filter((e) => e.origin === "api" && e.kind !== "our-message");
  const set = (f: (c: Case) => string[]) => {
    const m = new Map<string, Set<string>>();
    for (const c of cases) for (const k of f(c)) (m.get(k) ?? m.set(k, new Set()).get(k)!).add(c.repo);
    return m;
  };
  return {
    cases,
    totals: {
      cases: cases.length,
      loadedClean: cases.filter((c) => c.loadedEntry && c.loadErrors.length === 0).length,
      loadedWithErrors: cases.filter((c) => c.loadedEntry && c.loadErrors.length > 0).length,
      withUi: cases.filter((c) => (c.registered?.menuItems.some((m) => m.label !== null) ?? false) || (c.registered?.toolbars.length ?? 0) > 0).length,
      handlers: items.length,
      handlersOk: items.filter((i) => i.status === "ok").length,
      handlersVisible: items.filter((i) => i.status === "ok" && (i.added + i.removed > 0 || i.shown.messageboxes.length + i.shown.inputboxes.length + i.shown.dialogs.length + i.shown.toolActivated.length > 0)).length,
      handlersFailed: items.filter((i) => i.status === "error" || i.status === "timeout").length,
      hung: cases.filter((c) => c.status === "hung").length,
      crashed: cases.filter((c) => c.status === "crashed" || c.status === "fatal").length,
    },
    missing: set((c) => extErrors(c).filter((e) => e.kind === "missing-method").map((e) => e.key)),
    constants: set((c) => extErrors(c).filter((e) => e.kind === "missing-constant").map((e) => e.key)),
    bugs: set((c) => apiErrors(c).map((e) => `${e.site} ${e.cls}: ${e.message.slice(0, 100)}`)),
  };
};

const b = run(before);
const a = run(after);

console.log(`before: ${before.label}   after: ${after.label}`);
console.log("\ntotals (before -> after):");
for (const k of Object.keys(b.totals) as (keyof typeof b.totals)[]) {
  const x = b.totals[k];
  const y = a.totals[k];
  console.log(`  ${k.padEnd(20)} ${String(x).padStart(5)} -> ${String(y).padEnd(5)}${x === y ? "" : `  (${y - x > 0 ? "+" : ""}${y - x})`}`);
}

const diffSets = (name: string, x: Map<string, Set<string>>, y: Map<string, Set<string>>) => {
  const added = [...y.keys()].filter((k) => !x.has(k)).sort();
  const gone = [...x.keys()].filter((k) => !y.has(k)).sort();
  const grew = [...y.keys()].filter((k) => x.has(k) && y.get(k)!.size !== x.get(k)!.size).sort();
  console.log(`\n${name}: ${added.length} new, ${gone.length} gone, ${grew.length} changed`);
  for (const k of added) console.log(`  + ${k} (${y.get(k)!.size} extensions)`);
  for (const k of gone) console.log(`  - ${k} (was ${x.get(k)!.size} extensions)`);
  for (const k of grew) console.log(`  ~ ${k} (${x.get(k)!.size} -> ${y.get(k)!.size} extensions)`);
};
diffSets("missing methods", b.missing, a.missing);
diffSets("missing constants", b.constants, a.constants);
diffSets("our bugs (raised in api/)", b.bugs, a.bugs);

const bById = new Map(b.cases.map((c) => [c.id, c]));
const changed: string[] = [];
for (const c of a.cases) {
  const old = bById.get(c.id);
  if (!old) {
    changed.push(`  new case ${c.id}: ${c.status}`);
    continue;
  }
  const oldOk = old.items.filter((i) => i.status === "ok").length;
  const newOk = c.items.filter((i) => i.status === "ok").length;
  const parts: string[] = [];
  if (old.status !== c.status) parts.push(`status ${old.status} -> ${c.status}`);
  if (old.loadedEntry !== c.loadedEntry) parts.push(`loaded ${old.loadedEntry} -> ${c.loadedEntry}`);
  if (oldOk !== newOk) parts.push(`handlers ok ${oldOk} -> ${newOk}`);
  const oldFirst = [...old.loadErrors, ...old.items.flatMap((i) => i.errors)][0]?.key ?? "";
  const newFirst = [...c.loadErrors, ...c.items.flatMap((i) => i.errors)][0]?.key ?? "";
  if (oldFirst !== newFirst) parts.push(`first error "${oldFirst.slice(0, 60)}" -> "${newFirst.slice(0, 60)}"`);
  if (parts.length) changed.push(`  ${c.id}: ${parts.join("; ")}`);
}
console.log(`\nextensions whose result changed: ${changed.length}`);
for (const line of changed) console.log(line);
