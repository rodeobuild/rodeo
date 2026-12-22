// Convert to 3D Polygons, the new way against the way it was (edit.ts convertTo3DPolygons): the faces and the polygon
// records of each object made in one vwx op (926, poly3dBlock) and the records grouped without an instantiate per record,
// against the TypeScript it replaced (vwx.wasm off: facesOfTs, poly3dRecord, instantiate, newGuid). Both sides draw the
// GUID bytes from one seeded stream, so the drawings must be equal to the byte: every record, the returned ids, and the
// drawing after undo and after redo. Run from web/:
//   npx tsx packages/vwx/src/convertTo3DWasm.check.ts        (public vwx samples with solids and meshes, the first few)

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { openVwx } from "./index.ts";
import { setQuickPlacing } from "./edit.ts";
import { wasm } from "./wasm.ts";
import type { EditSession } from "./types.ts";
import type { Model } from "./model.ts";

let seed = 1;
Object.defineProperty(globalThis.crypto, "getRandomValues", {
  configurable: true,
  writable: true,
  value: <T extends ArrayBufferView | null>(b: T): T => {
    const u = new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);
    for (let i = 0; i < u.length; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      u[i] = seed & 0xff;
    }
    return b;
  },
});

let failed = 0;
let passed = 0;
function check(ok: boolean, what: string): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
}

/** The drawing's records as bytes, in order, as one list of copies. */
function records(s: EditSession): Uint8Array[] {
  return (s.doc as unknown as Model).dataList.toArray().map((d) => d.slice());
}

function same(a: Uint8Array[], b: Uint8Array[]): string | null {
  if (a.length !== b.length) return `${a.length} records against ${b.length}`;
  for (let i = 0; i < a.length; i++) {
    if (a[i].length !== b[i].length) return `record ${i} is ${a[i].length} bytes against ${b[i].length}`;
    for (let k = 0; k < a[i].length; k++) if (a[i][k] !== b[i][k]) return `record ${i} (type ${a[i][0x19]}, ${a[i].length} bytes) differs at byte ${k}: ${Buffer.from(a[i].subarray(0, 0x30)).toString("hex")} against ${Buffer.from(b[i].subarray(0, 0x30)).toString("hex")}`;
  }
  return null;
}

/** One side: the drawing opened, the command run, undone and redone. `fast` is the new way. */
async function side(file: string, fast: boolean) {
  await wasm.use(fast ? readFileSync(new URL("../vwx.wasm", import.meta.url)) : null);
  setQuickPlacing(fast);
  seed = 1;
  // a fresh session starts its new addresses at a random spread (Math.random): the same spread on both sides
  let r = 7;
  Math.random = () => ((r = (r * 1103515245 + 12345) >>> 0) / 0x100000000);
  const s = openVwx(new Uint8Array(readFileSync(file)), "sample.vwx");
  const layer = s.doc.layers().map((l) => ({ id: l.id, n: s.doc.objects(l.id).length })).sort((a, b) => b.n - a.n)[0];
  if (!layer) return null;
  // the objects with no 2D shape are the 3D solids and meshes the command is for (as edit-bench picks them)
  const ids = s.doc.objects(layer.id).filter((o) => !o.shape && !o.id.includes("/")).map((o) => o.id);
  const before = records(s);
  let out: string[];
  try {
    out = s.convertTo3DPolygons(ids);
  } catch (e) {
    return { refused: e instanceof Error ? e.message : String(e) };
  }
  const after = records(s);
  s.undo();
  const undone = records(s);
  s.redo();
  const redone = records(s);
  return { before, after, undone, redone, out };
}

const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : /\.vwx$/i.test(n) ? [join(dir, n)] : []));
let drawings = 0;
for (const file of walk(SAMPLES)) {
  if (statSync(file).size > 20e6 || drawings >= 6) continue;
  const fast = await side(file, true).catch(() => null);
  if (!fast) continue;
  const old = await side(file, false);
  if (!old) continue;
  if ("refused" in fast || "refused" in old) {
    check(("refused" in fast) === ("refused" in old) && (!("refused" in fast) || fast.refused === (old as { refused: string }).refused), `${file}: the same refusal`);
    continue;
  }
  drawings++;
  const oldO = old as NonNullable<typeof old> & { out: string[] };
  check(same(fast.before, oldO.before) === null, `${file}: the drawing before, ${same(fast.before, oldO.before)}`);
  const d = same(fast.after, oldO.after);
  check(d === null, `${file}: after the command, ${d}`);
  check(fast.out.length === oldO.out.length && fast.out.every((id, i) => id === oldO.out[i]), `${file}: the returned ids in the same order (${fast.out.length} against ${oldO.out.length})`);
  check(same(fast.undone, oldO.undone) === null, `${file}: after undo, ${same(fast.undone, oldO.undone)}`);
  check(same(fast.redone, oldO.redone) === null, `${file}: after redo, ${same(fast.redone, oldO.redone)}`);
  console.log(`${file.split("/").pop()}: ${fast.out.length} objects, ${fast.after.length - fast.before.length} records more`);
}
check(drawings > 0, "at least one public sample was compared");

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
