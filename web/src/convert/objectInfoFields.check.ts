// Checks that every ObjectInfo the object index gives, for every object of three public drawings, is the same as when
// it was made by the walk that visits each record (model.ts visit, info_, guidOf): the whole list of each layer's
// objects, every field, is dumped to JSON and hashed. The expected hashes are those of the walk before it was made
// cheaper, but for the nine shapes of the Vectorworks sample that plan drew flat or out of place until 2026-12-30
// (staleBox.check.ts). A DWG or IFC import makes its GUIDs at random, so each GUID is named by the order it first appears in.
// Run from web/:  node --import tsx src/convert/objectInfoFields.check.ts
// The samples are read from ~/Desktop/openvwx-scratch/version-samples (a missing one is skipped and says so).

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import "./node.ts";
import { readAny } from "./read.ts";

const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples");

const CASES = [
  { file: "vwx/found-2026-12-07/Ladybug-sample_v2018.vwx", objects: 15946, sha256: "5aa2b2e33478e9501c7ba7333fd6337d86f4a970925ee6cff4e015386ed9a1ee" },
  { file: "dwg/found-2026-12-08/libredwg-2018-Dynblocks.dwg", objects: 33329, sha256: "973c12de1b7e938f53e0ca4d32d0320eac656e6525df3a657ad80788f7fc9f1e" },
  { file: "ifc/IFC2X3/Clinic_A_20110906.ifc", objects: 3168, sha256: "504a68f832e5d60e8f107f8dbc0694535683b3d3912f46777f4062fa48ca0d10" },
];

/** A value as JSON can't give it: typed arrays by their values, maps and sets as entries, bigints and non-finite numbers tagged. */
function enc(v: unknown): unknown {
  if (ArrayBuffer.isView(v)) return { t: v.constructor.name, v: Array.from(v as unknown as ArrayLike<number>, (x) => (typeof x === "bigint" ? `${x}n` : x)) };
  if (v instanceof Map) return { t: "Map", v: [...v].map(([k, x]) => [enc(k), enc(x)]) };
  if (v instanceof Set) return { t: "Set", v: [...v].map(enc) };
  if (typeof v === "bigint") return { t: "bigint", v: `${v}` };
  if (typeof v === "number" && !Number.isFinite(v)) return { t: "num", v: String(v) };
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v)) o[k] = enc((v as Record<string, unknown>)[k]);
    return o;
  }
  return v;
}

/** Each GUID named by the order it first appears in. */
function normalize(json: string): string {
  const seen = new Map<string, string>();
  return json.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (g) => {
    let t = seen.get(g);
    if (t === undefined) {
      t = `G${seen.size}`;
      seen.set(g, t);
    }
    return t;
  });
}

let failures = 0;
let checked = 0;
for (const c of CASES) {
  const path = join(SAMPLES, c.file);
  if (!existsSync(path)) {
    console.log(`skip ${c.file}: not on this machine`);
    continue;
  }
  const name = c.file.split("/").pop()!;
  const d = await readAny(new Uint8Array(readFileSync(path)), name);
  const doc = d.session.doc;
  const layers: unknown[] = [];
  let n = 0;
  for (const l of doc.layers()) {
    const objs = doc.objects(l.id);
    n += objs.length;
    layers.push({ layer: l.id, objects: objs.map((o) => enc(o)) });
  }
  const json = normalize(JSON.stringify(layers));
  const hash = createHash("sha256").update(json).digest("hex");
  const ok = n === c.objects && hash === c.sha256;
  checked++;
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${n} objects, sha256 ${hash.slice(0, 16)}${ok ? "" : ` (expected ${c.sha256.slice(0, 16)} and ${c.objects} objects)`}`);
}

if (checked === 0) throw new Error("no sample found: the check did not run");
if (failures) throw new Error(`${failures} drawing(s) differ`);
console.log(`all ${checked} drawings give the same ObjectInfo`);
