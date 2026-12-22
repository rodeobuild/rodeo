// Convert to 3D Polygons, the new way against the way it was (edit.ts convertTo3DPolygons): the faces and the polygon
// records of each object made in one vwx op (926, poly3dBlock) and the records grouped without an instantiate per record,
// against the TypeScript it replaced (vwx.wasm off: facesOfTs, poly3dRecord, instantiate, newGuid). Both sides draw the
// GUID bytes from one seeded stream, so the drawings must be equal to the byte: every record, the returned ids, and the
// drawing after undo and after redo. Run from web/:
//   npx tsx packages/vwx/src/convertTo3DWasm.check.ts        (public vwx samples with solids and meshes, the first few)
// Convert to Mesh and Cut 3D Section the same way: an object's mesh made in one op (927, meshOfTriangles) against facesOfTs,
// keptPart, meshPieces and meshRecords; the section through the middle of the objects, keeping one side and then the other.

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

/** A line through the middle of what the objects cover in 3D, a little off the axes. */
function middle(s: EditSession, ids: readonly string[]): [{ x: number; y: number }, { x: number; y: number }] | null {
  const of = new Set(ids);
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const m of s.doc.model3d?.() ?? []) {
    if (!of.has(m.objectId)) continue;
    for (let i = 0; i < m.triangles.length; i += 3) {
      const [x, y] = [m.triangles[i]!, m.triangles[i + 1]!];
      b[0] = Math.min(b[0]!, x);
      b[1] = Math.min(b[1]!, y);
      b[2] = Math.max(b[2]!, x);
      b[3] = Math.max(b[3]!, y);
    }
  }
  if (!(b[0]! < b[2]!)) return null;
  const [cx, cy] = [(b[0]! + b[2]!) / 2, (b[1]! + b[3]!) / 2];
  return [{ x: cx - 3, y: cy - 1000 }, { x: cx + 11, y: cy + 1000 }];
}

const COMMANDS: Record<string, (s: EditSession, ids: string[], layer: string) => string[]> = {
  "to 3D polygons": (s, ids) => s.convertTo3DPolygons(ids),
  "to 3D polygons, the last first": (s, ids) => s.convertTo3DPolygons([...ids].reverse()),
  "to meshes": (s, ids) => s.convertToMeshes(ids),
  "to meshes, the last first": (s, ids) => s.convertToMeshes([...ids].reverse()),
  "cut 3D section": (s, ids, layer) => {
    const line = middle(s, ids);
    if (!line) throw new Error("nothing to cut");
    return [true, false].flatMap((left) => s.cut3DSection(ids, line[0], line[1], left, layer));
  },
};

/** One side: the drawing opened, the command run, undone and redone. `fast` is the new way. */
async function side(file: string, fast: boolean, command: string) {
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
    out = COMMANDS[command]!(s, ids, layer.id);
  } catch (e) {
    return { refused: e instanceof Error ? e.message : String(e) };
  }
  const after = records(s);
  s.undo();
  while (s.canUndo()) s.undo();
  const undone = records(s);
  while (s.canRedo()) s.redo();
  const redone = records(s);
  return { before, after, undone, redone, out };
}

const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : /\.vwx$/i.test(n) ? [join(dir, n)] : []));
for (const command of Object.keys(COMMANDS)) {
let drawings = 0;
for (const file of walk(SAMPLES)) {
  if (statSync(file).size > 20e6 || drawings >= 6) continue;
  const fast = await side(file, true, command).catch(() => null);
  if (!fast) continue;
  const old = await side(file, false, command);
  if (!old) continue;
  if ("refused" in fast || "refused" in old) {
    // both sides run the same command code, so a refusal must be one it means to give, not an error on both
    for (const r of [fast, old]) if ("refused" in r) check(!/no object with id/.test(r.refused!), `${command}, ${file}: refused with "${r.refused}"`);
    check(("refused" in fast) === ("refused" in old) && (!("refused" in fast) || fast.refused === (old as { refused: string }).refused), `${command}, ${file}: the same refusal`);
    continue;
  }
  drawings++;
  const oldO = old as NonNullable<typeof old> & { out: string[] };
  check(same(fast.before, oldO.before) === null, `${command}, ${file}: the drawing before, ${same(fast.before, oldO.before)}`);
  const d = same(fast.after, oldO.after);
  check(d === null, `${command}, ${file}: after the command, ${d}`);
  check(fast.out.length === oldO.out.length && fast.out.every((id, i) => id === oldO.out[i]), `${command}, ${file}: the returned ids in the same order (${fast.out.length} against ${oldO.out.length})`);
  check(same(fast.undone, oldO.undone) === null, `${command}, ${file}: after undo, ${same(fast.undone, oldO.undone)}`);
  check(same(fast.redone, oldO.redone) === null, `${command}, ${file}: after redo, ${same(fast.redone, oldO.redone)}`);
  console.log(`${command}, ${file.split("/").pop()}: ${fast.out.length} objects, ${fast.after.length - fast.before.length} records more`);
}
check(drawings > 0, `${command}: at least one public sample was compared`);
}

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
