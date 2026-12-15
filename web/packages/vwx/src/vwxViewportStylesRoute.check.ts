// viewportStyles routed to vwx.wasm (op 1101) against the TypeScript, on every public sample (or every STRIDEth with
// VWX_STRIDE) and on the made-up drawings of warm.ts. For each drawing: the module's answer for every layer at the first
// call on the held copy (built), then the TypeScript's answer with the copy taken away (mirror unset, caches cleared),
// compared with differ. Counts the sheets the module hands over (null from heldFirst: the TypeScript styled them).
// Run from web/ under t.sh 120: node --expose-gc --import tsx packages/vwx/src/vwxViewportStylesRoute.check.ts </dev/null
// (VWX_SAMPLES as in vwxWarmRoute.check.ts; VWX_STRIDE keeps every Nth sample, default 1.)

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const STRIDE = Math.max(1, Number(process.env.VWX_STRIDE ?? 1));
const VIEW_STYLES = 1101;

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

const plain = (m: Map<string, unknown> | null) => (m === null ? null : [...m.entries()]);

let drawings = 0;
let layers = 0;
let handed = 0;
let differs = 0;
let skipped = 0;
const samples = files(ROOT);
const picked = samples.filter((_, i) => i % STRIDE === 0);
for (const file of picked) {
  let m: any;
  try {
    m = openVwx(new Uint8Array(readFileSync(file)), file.split("/").pop()!).doc;
  } catch {
    skipped++;
    continue;
  }
  const ids: string[] = m.layerIds();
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
  // the module's answers: each heldFirst call for op 1101 recorded, null when the module hands over
  let answered: unknown[] | null = null;
  const heldFirst = m.heldFirst;
  m.heldFirst = function (op: number, args: (id: number) => unknown[]) {
    const out = heldFirst.call(this, op, args);
    if (op === VIEW_STYLES) answered = out as unknown[] | null;
    return out;
  };
  m.cachedViewStyles.clear();
  const routed = ids.map((id) => plain(m.viewportStyles(id)));
  m.heldFirst = heldFirst;
  if (answered === null) handed += ids.length;
  // the TypeScript's answers: the copy taken away
  const mirror = m.mirror;
  m.mirror = undefined;
  m.cachedViewStyles.clear();
  const ts = ids.map((id) => plain(m.viewportStyles(id)));
  m.mirror = mirror;
  m.cachedViewStyles.clear();
  layers += ids.length;
  routed.forEach((r, i) => {
    const d = differ(r, ts[i]);
    if (d) {
      differs++;
      if (differs <= 10) console.log(`DIFFERS ${file.split("/").slice(-2).join("/")} layer ${ids[i]}: ${d}`);
    }
  });
}

console.log(`viewportStyles routed: ${drawings} drawings, ${layers} layers compared, ${handed} layers handed over, ${differs} differ, ${skipped} skipped (no copy or no load)`);
if (differs > 0) throw new Error("viewportStyles routed answers differ from the TypeScript's");
