// Checks the search feature's pure modules (usages, query language), in node, with no
// browser. The fuzzy scorer and its ranking are checked by packages/search/src/fuzzy.check.ts:
//
//   cd web && npx tsx src/features/search/check.ts
//
// The fuzzy and ranking checks need no drawing and run on their own. Given a drawing path,
// the usage and query checks run too, against that drawing:
//
//   cd web && npx tsx src/features/search/check.ts <path to a .vwx drawing>
//
// Prints the counts for each query and usage search, and exits non-zero when a
// check that should hold does not.

import { readFileSync } from "node:fs";
import { openVwx } from "@rodeo.build/vwx";
import { namesOf, labelOf, kindName } from "@rodeo.build/search/describe";
import { fuzzyMatch } from "@rodeo.build/search/fuzzy";
import { runQuery } from "@rodeo.build/search/query";
import { findUsages, objectsWithin, targetLabel, usageTargetsOf, type UsageTarget } from "./usages.ts";

let failures = 0;

function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    console.log(`  FAIL: ${what}`);
  }
}

/** Ends the run: prints the result and sets the exit status (no process.exit, so output is never cut short). */
function finish(): void {
  if (failures > 0) {
    console.log(`${failures} check(s) failed`);
    process.exitCode = 1;
    return;
  }
  console.log("all checks passed");
}

// ---- synonyms (words.ts): what people call a thing finds the tool or command ------

import { DISCIPLINES } from "../../app/disciplines.ts";
import { SYNONYMS, SYNONYM_SCORE, isSynonymOf, lastPart, synonymTargetsFor, withSynonyms, type SynonymTarget } from "./words.ts";

console.log("synonyms");
const targetName = (t: SynonymTarget): string => ("tool" in t ? `tool:${t.tool}` : `command:${t.command}`);
const reaches = (query: string, want: string): boolean => synonymTargetsFor(query).some((t) => targetName(t) === want);
const synonymCases: [string, string][] = [
  ["outlet", "tool:receptacle"],
  ["socket", "tool:receptacle"],
  ["wall socket", "tool:receptacle"],
  ["power point", "tool:receptacle"],
  ["breaker", "tool:distributor"],
  ["distribution board", "tool:distributor"],
  ["consumer unit", "tool:distributor"],
  ["wiring", "tool:cable"],
  ["circuit", "tool:ccconnect"],
  ["electrical", "tool:eleccomponent"],
  ["sofa", "tool:furniture"],
  ["couch", "tool:furniture"],
  ["toilet", "tool:sanitary"],
  ["shower", "tool:bathshower"],
  ["floor", "tool:slab"],
  ["room", "tool:space"],
  ["area", "tool:space"],
  ["lamp", "tool:incandescent"],
  ["lamp", "tool:light"],
  ["fitting", "tool:incandescent"],
  ["curtain", "tool:softgoods"],
  ["legs", "tool:softgoods"],
  ["gel", "command:Paperwork…"],
  ["truss", "tool:trussstraight"],
  ["motor", "tool:hoist"],
  ["chain hoist", "tool:hoist"],
  ["box", "tool:extrect"],
  ["cube", "tool:extrect"],
  ["bevel", "tool:chamferedge"],
  ["round corner", "tool:filletedge"],
  ["push pull", "tool:pushpull"],
  ["texture", "tool:paintmaterial"],
  ["material", "command:Texture Building Materials"],
  ["shadow", "command:Shadow Plan…"],
  ["sun", "command:Sun Path…"],
  ["daylight", "command:Set Sun Position…"],
  ["screenshot", "command:Export Image File…"],
  ["export picture", "command:Export Image File…"],
  ["section", "tool:secline"],
  ["elevation", "tool:secmarker"],
  ["schedule", "command:Create Schedule…"],
  ["bom", "command:Create Schedule…"],
];
for (const [query, want] of synonymCases) {
  check(reaches(query, want), `"${query}" reaches ${want}`);
}
check(synonymTargetsFor("xyzzy plugh").length === 0, "a query with no synonym reaches nothing");
check(synonymTargetsFor("").length === 0, "an empty query reaches nothing");
check(reaches("outlets of the rooms", "tool:receptacle") && reaches("outlets of the rooms", "tool:space"), "every phrase in a query contributes");
console.log(`  ${SYNONYMS.length} phrases, ${new Set(SYNONYMS.flatMap((e) => e.targets.map(targetName))).size} distinct targets`);

// every kind of work (disciplines.ts) has a phrase that reaches one of its own tools or commands
const toolsOf = (d: (typeof DISCIPLINES)[number]): Set<string> => {
  const out = new Set<string>();
  for (const part of d.parts) {
    for (const item of part) {
      if ("tools" in item) for (const id of item.tools) out.add(`tool:${id}`);
      else out.add(`command:${lastPart(item.run)}`);
    }
  }
  return out;
};
for (const d of DISCIPLINES) {
  const mine = toolsOf(d);
  const reached = SYNONYMS.some((e) => e.targets.some((t) => mine.has(targetName(t))));
  check(reached, `a synonym reaches the kind of work ${d.id}`);
}

// names rank first: a name's own match is kept above a synonym, and a synonym never lowers a name
const fake = [
  { id: "tool:receptacle", group: "Tools", label: "Receptacle" },
  { id: "tool:hvacoutlet", group: "Tools", label: "HVAC Outlet" },
];
const synRanked = withSynonyms("outlet", fake, [null, { score: 4000, ranges: [[5, 11]] }]);
const hvac = synRanked.find((r) => r.item.id === "tool:hvacoutlet");
check(hvac?.score === 4000 && (synRanked.find((r) => r.item.id === "tool:receptacle")?.score ?? 0) < 4000, "a name's word match stays above a synonym");
check(synRanked.find((r) => r.item.id === "tool:receptacle")?.score === SYNONYM_SCORE, "a synonym scores at the synonym score");
const exactFirst = withSynonyms("outlet", [{ id: "tool:outlet", group: "Tools", label: "Outlet" }, ...fake], [{ score: 7000, ranges: [[0, 6]] }, null, null]);
check(exactFirst[0]?.score === 7000, "an exact name keeps its score");
check(isSynonymOf({ id: "cmd:Studies › Sun › Sun Path…", group: "Commands", label: "Studies › Sun › Sun Path…" }, { command: "Sun Path…" }), "a command matches by its last part");
check(!isSynonymOf({ id: "tool:sun", group: "Tools", label: "Sun Path…" }, { command: "Sun Path…" }), "a tool is not a command");

// ---- drawing: only with a path to a .vwx file -------------------------------------

const file = process.argv[2];
if (!file) {
  console.log("no drawing given: usage and query checks skipped");
  finish();
  process.exit(process.exitCode ?? 0);
}
const session = openVwx(new Uint8Array(readFileSync(file)), file.split("/").pop() ?? "drawing.vwx");
const doc = session.doc;
const names = namesOf(doc);
const classes = doc.classes();
const ranked = classes
  .map((c) => ({ name: c.name, m: fuzzyMatch("wall", c.name) }))
  .filter((x) => x.m !== null)
  .sort((a, b) => (b.m?.score ?? 0) - (a.m?.score ?? 0))
  .slice(0, 5);
console.log(`  "wall" ranks: ${ranked.map((x) => `${x.name} (${x.m?.score.toFixed(1)})`).join(", ") || "no class matches"}`);
const symbolHits = doc.symbolDefs().filter((s) => fuzzyMatch("drb", s.name));
console.log(`  "drb" matches ${symbolHits.length} of ${doc.symbolDefs().length} symbol names`);

// ---- usages ---------------------------------------------------------------------

console.log("usages");
const layerObjects = doc.layers().flatMap((l) => doc.objects(l.id));
const instanceCount = new Map<number, number>();
let nestedParts = 0;
for (const o of layerObjects) {
  if (o.kind === "symbol" && o.symbol !== undefined && !o.id.includes("/")) {
    instanceCount.set(o.symbol, (instanceCount.get(o.symbol) ?? 0) + 1);
  }
  if (o.id.includes("/") && o.symbol !== undefined) nestedParts++;
}
const busiest = [...instanceCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
const targets: UsageTarget[] = [];
for (const [index] of busiest) {
  const def = doc.symbolDefs().find((d) => d.index === index);
  if (def) targets.push({ kind: "symbol", index, name: def.name });
}
for (const c of classes.slice(0, 2)) targets.push({ kind: "class", index: c.index, name: c.name });
for (const t of doc.lineTypes().slice(0, 2)) targets.push({ kind: "lineType", style: t.style, name: t.name });
const formats = new Map<number, string>();
for (const o of doc.objects(doc.layers()[0]?.id ?? "").slice(0, 500)) {
  for (const r of doc.records(o.id)) formats.set(r.format, r.name);
}
const [firstFormat] = [...formats.entries()];
if (firstFormat) targets.push({ kind: "record", format: firstFormat[0], name: firstFormat[1] });
console.log(`  nested symbol parts in the drawing: ${nestedParts}`);
for (const t of targets) {
  const started = Date.now();
  const uses = findUsages(doc, t);
  const first = uses[0];
  console.log(
    `  ${targetLabel(t)}: ${uses.length} use${uses.length === 1 ? "" : "s"}${first ? ` (first: ${first.label}, ${first.how})` : ""} [${Date.now() - started} ms]`,
  );
  if (t.kind === "symbol") {
    check(uses.every((u) => doc.object(u.id)?.kind === "symbol" || u.how.startsWith("Nested")), `symbol usages are instances: ${t.name}`);
  }
}
const sampleInstance = layerObjects.find((o) => o.kind === "symbol" && !o.id.includes("/"));
if (sampleInstance) {
  const found = usageTargetsOf(doc, objectsWithin(doc, [sampleInstance.id]));
  console.log(`  targets of ${labelOf(sampleInstance, names)}: ${found.map(targetLabel).join(", ")}`);
  check(found.some((t) => t.kind === "symbol" && t.index === sampleInstance.symbol), "a symbol instance uses its definition");
}
const sample = layerObjects.find((o) => !o.id.includes("/") && o.attrs);
if (sample) {
  const found = usageTargetsOf(doc, objectsWithin(doc, [sample.id]));
  console.log(`  targets of ${labelOf(sample, names)} (${kindName(sample)}): ${found.map(targetLabel).join(", ")}`);
  check(found.some((t) => t.kind === "class" && t.index === sample.classIndex), "class of an object is one of its usage targets");
}

// ---- queries --------------------------------------------------------------------

console.log("queries");
const onLayer = JSON.stringify(doc.layers()[1]?.name ?? doc.layers()[0]?.name ?? "");
const queries: string[] = [
  "objects",
  "lines",
  "text",
  "text where text contains \"fire\"",
  "rectangles where area > 10m2",
  "polygons where area > 1m2",
  "lines where length > 2000",
  "lines where length >= 1m and length < 3m",
  `objects where class = "None" on ${onLayer}`,
  `lines where layer = ${onLayer}`,
  "objects where lineweight >= 0.25mm",
  "objects where fill = none",
  "objects where width > 5000 and height > 5000",
  "objects where x > 100000 or y > 100000",
  "symbols where symbol startswith \"Break\"",
  "walls",
  "objects where record.Nothing = 1",
  "objects where kind = line and pen = \"1\"",
  "polygons where linetype != \"none\"",
  "objects on all",
];
const errors: string[] = [
  "lines where",
  "lines where width = ",
  "lines where foo = 1",
  "lines on \"No Such Layer\"",
  "lines where area > 10m",
  "lines where width contains 5",
  "lines where name = \"unclosed",
  "lines where width = 5 xyz",
];
for (const q of queries) {
  const t0 = Date.now();
  const out = runQuery(doc, q, { visible: (o) => session.doc.object(o.id) !== null });
  const ms = Date.now() - t0;
  if (out.ok) {
    console.log(`  ${String(out.run.hits.length).padStart(6)}  ${q}  (kind count ${out.run.kindCount}, ${ms} ms)`);
  } else {
    console.log(`  ERROR  ${q}  -> ${out.error} at ${out.pos}`);
  }
}
for (const q of errors) {
  const out = runQuery(doc, q);
  if (out.ok) {
    console.log(`  ${String(out.run.hits.length).padStart(6)}  ${q}  (no error)`);
  } else {
    console.log(`  error  ${q}  -> ${out.error} at ${out.pos}`);
    check(out.pos >= 0, `error position for ${q}`);
  }
}

// invariants: a query for every object agrees with the drawing's own counts
const everything = runQuery(doc, "objects");
const lines = runQuery(doc, "lines");
const textHits = runQuery(doc, 'text where text contains "fire"');
check(everything.ok && lines.ok && textHits.ok, "queries parse");
if (everything.ok && lines.ok && textHits.ok) {
  check(lines.run.hits.every((h) => {
    const o = doc.object(h.id);
    return o?.kind === "line";
  }), "every line hit is a line");
  check(everything.run.hits.length >= lines.run.hits.length, "objects includes lines");
}

finish();
