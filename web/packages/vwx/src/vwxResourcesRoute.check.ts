// Model.resources() and Model.formatDef() routed to vwx.wasm (ops 1110 or 1121, and 1122) against the TypeScript, on every
// public sample (or every STRIDEth with VWX_STRIDE). For each drawing: the module's answer at the first call on the held
// copy (built), then the TypeScript's answer with the copy taken away (mirror unset, caches cleared), compared with differ.
// Counts the drawings the module hands over (null from heldFirst: the TypeScript reads them). Samples with non-ASCII
// names (Ladybug's, onoken's) take the record-order path, 1121 and withTiles, which is what this checks.
// Run from web/ under t.sh 120: node --expose-gc --import tsx packages/vwx/src/vwxResourcesRoute.check.ts </dev/null
// (VWX_SAMPLES as in vwxWarmRoute.check.ts; VWX_STRIDE keeps every Nth sample, default 1.)

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const STRIDE = Math.max(1, Number(process.env.VWX_STRIDE ?? 1));
const RESOURCES = [1110, 1121];
const FORMAT_DEFS = 1122;

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not load");

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.vwx$/i.test(name)) out.push(p);
  }
  return out;
}

let drawings = 0;
let handedResources = 0;
let handedFormats = 0;
let nonAscii = 0;
let resourceCount = 0;
let formatCount = 0;
let differs = 0;
let skipped = 0;
const samples = files(ROOT);
const picked = samples.filter((_, i) => i % STRIDE === 0);
for (const file of picked) {
  const name = file.split("/").slice(-2).join("/");
  let m: any;
  try {
    m = openVwx(new Uint8Array(readFileSync(file)), file.split("/").pop()!).doc;
  } catch {
    skipped++;
    continue;
  }
  const held = m.heldMirror();
  if (!held) {
    skipped++;
    continue;
  }
  held.build();
  if (!held.built) {
    skipped++;
    continue;
  }
  drawings++;
  if (![...m.names.values()].every((s: any) => /^[\x20-\x7e]*$/.test(s))) nonAscii++;
  const formatIndexes: number[] = [];
  for (const chunk of m.recChunks.chunkArrays()) for (const r of chunk) if (r.type === 47 && r.nameIndex) formatIndexes.push(r.nameIndex);

  // the module's answers: each heldFirst call recorded, null when the module hands over
  const answered = new Map<number, unknown>();
  const heldFirst = m.heldFirst;
  m.heldFirst = function (op: number, args: (id: number) => unknown[]) {
    const out = heldFirst.call(this, op, args);
    if (RESOURCES.includes(op) || op === FORMAT_DEFS) answered.set(op, out);
    return out;
  };
  m.resourceList = null;
  m.formatDefs = null;
  m.formatDefKept.clear();
  const routed = m.resources();
  const routedFormats = formatIndexes.map((i) => m.formatDef(i));
  m.heldFirst = heldFirst;
  const usedModule = RESOURCES.some((op) => answered.get(op) !== null && answered.get(op) !== undefined);
  if (!usedModule) handedResources++;
  if (answered.get(FORMAT_DEFS) === null || answered.get(FORMAT_DEFS) === undefined) handedFormats++;

  // the TypeScript's answers: the copy taken away
  const mirror = m.mirror;
  m.mirror = undefined;
  m.resourceList = null;
  m.formatDefs = null;
  m.formatDefKept.clear();
  const ts = m.resources();
  const tsFormats = formatIndexes.map((i) => m.formatDef(i));
  m.mirror = mirror;
  m.resourceList = null;
  m.formatDefs = null;
  m.formatDefKept.clear();

  resourceCount += routed.length;
  formatCount += formatIndexes.length;
  const d = differ(routed, ts);
  if (d) {
    differs++;
    if (differs <= 10) console.log(`DIFFERS resources ${name}: ${d}`);
  }
  routedFormats.forEach((r: unknown, i: number) => {
    const f = differ(r, tsFormats[i]);
    if (f) {
      differs++;
      if (differs <= 10) console.log(`DIFFERS formatDef ${name} #${formatIndexes[i]}: ${f}`);
    }
  });
}

console.log(
  `resources and formatDef routed: ${drawings} drawings (${nonAscii} with non-ASCII names), ${resourceCount} resources and ${formatCount} formats compared, ` +
    `${handedResources} drawings' resources and ${handedFormats} drawings' formats handed over, ${differs} differ, ${skipped} skipped (no copy or no load)`,
);
if (differs > 0) throw new Error("resources or formatDef routed answers differ from the TypeScript's");
