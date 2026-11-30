// Compares two runs of the AutoLISP census (scripts/lisp-census.ts) and prints what changed: the files
// that newly load or newly fail, the commands that newly finish ok or newly fail, and the change in each
// total. Use it to show that an interpreter change helped and broke nothing.
//
//   npx tsx scripts/lisp-census-compare.ts <before.json> <after.json>
//
// Reads only the JSON files the census writes; prints names and counts, no program text.

import { readFileSync } from "node:fs";

interface CmdRow {
  name: string;
  outcome: string;
  changed: number;
  problem?: { category: string; key: string };
}

interface FileRow {
  path: string;
  parse: { ok: boolean };
  loadOk: boolean;
  load: { category: string; key: string } | null;
  commands: CmdRow[];
}

interface Run {
  label: string;
  totals: Record<string, number>;
  files: FileRow[];
}

function read(path: string): Run {
  const raw = JSON.parse(readFileSync(path, "utf8")) as Run;
  if (!Array.isArray(raw.files)) throw new Error(`${path} is not a census run`);
  return raw;
}

function list(title: string, rows: string[], cap = 200): void {
  console.log(`\n## ${title} (${rows.length})`);
  for (const r of rows.slice(0, cap)) console.log(`  ${r}`);
  if (rows.length > cap) console.log(`  … and ${rows.length - cap} more`);
}

function main(): void {
  // a pipe closed early (head) ends the report quietly
  process.stdout.on("error", () => process.exit(0));
  const [beforePath, afterPath] = process.argv.slice(2);
  if (!beforePath || !afterPath) {
    console.error("usage: npx tsx scripts/lisp-census-compare.ts <before.json> <after.json>");
    process.exit(2);
  }
  const before = read(beforePath);
  const after = read(afterPath);
  console.log(`compare ${before.label} -> ${after.label}`);

  console.log("\n## Totals (before -> after, change)");
  const keys = new Set([...Object.keys(before.totals), ...Object.keys(after.totals)]);
  for (const k of keys) {
    const a = before.totals[k] ?? 0;
    const b = after.totals[k] ?? 0;
    if (a === b) continue;
    console.log(`  ${k}: ${a} -> ${b} (${b - a >= 0 ? "+" : ""}${b - a})`);
  }

  const beforeFiles = new Map(before.files.map((f) => [f.path, f]));
  const afterFiles = new Map(after.files.map((f) => [f.path, f]));
  const newlyLoad: string[] = [];
  const newlyFail: string[] = [];
  const newlyParse: string[] = [];
  const cmdOk: string[] = [];
  const cmdFail: string[] = [];
  const onlyBefore: string[] = [];
  const onlyAfter: string[] = [];

  for (const [path, a] of afterFiles) {
    const b = beforeFiles.get(path);
    if (!b) {
      onlyAfter.push(path);
      continue;
    }
    if (!b.loadOk && a.loadOk) newlyLoad.push(path);
    if (b.loadOk && !a.loadOk) newlyFail.push(`${path}: ${a.load?.category ?? "?"}: ${a.load?.key ?? ""}`);
    if (b.parse.ok && !a.parse.ok) newlyParse.push(path);
    const bc = new Map(b.commands.map((c) => [c.name, c]));
    for (const c of a.commands) {
      const was = bc.get(c.name);
      if (!was) continue;
      if (was.outcome !== "ok" && c.outcome === "ok") cmdOk.push(`${path} ${c.name} (was ${was.outcome})`);
      if (was.outcome === "ok" && c.outcome !== "ok") cmdFail.push(`${path} ${c.name}: ${c.outcome}${c.problem ? ` ${c.problem.category}: ${c.problem.key}` : ""}`);
    }
  }
  for (const path of beforeFiles.keys()) if (!afterFiles.has(path)) onlyBefore.push(path);

  list("Files that newly load", newlyLoad);
  list("Files that newly fail to load", newlyFail);
  list("Files that newly fail to parse", newlyParse);
  list("Commands that newly finish ok", cmdOk);
  list("Commands that newly fail (were ok)", cmdFail);
  if (onlyBefore.length || onlyAfter.length) {
    list("Files only in the before run", onlyBefore, 50);
    list("Files only in the after run", onlyAfter, 50);
  }
}

main();
