// Checks toBytes on a held drawing (op 707, held_doc.rs's write_held_op) against writeContainer(header, joinRecords(recs)), to the
// bit, on public samples, before and after an edit (the mirror follows the edit). Run from web/ (node --import tsx):
//   node --import tsx packages/vwx/src/vwxWriteHeldWasm.check.ts </dev/null
// The op's answer must be used (counted); a fall back to the TypeScript path is a failure here. Times the held write
// against the old path on the largest sample. VWX_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/vwx).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { NO_WASM } from "@rodeo.build/format";
import { writeContainer, writeContainerTs } from "./container.ts";
import { blankTemplate } from "./blank.ts";
import { Session } from "./edit.ts";
import { joinRecords } from "./records.ts";
import { Model } from "./model.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const WRITE_HELD = 707;
let held707 = 0;
const realCall = wasm.call;
wasm.call = ((op: number, input: unknown, options?: unknown) => {
  if (op === WRITE_HELD) held707++;
  return (realCall as (...a: unknown[]) => unknown)(op, input, options);
}) as typeof wasm.call;

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.vwx$/i.test(name)) out.push(p);
  }
  return out;
}
const LADYBUG = join(sampleDir, "found-2026-12-07/Ladybug-sample_v2018.vwx");
const all = walk(sampleDir).filter((p) => statSync(p).size < 25 * 1024 * 1024);
// the largest-but-one sample set is the Ladybug one (always in), and up to 14 others spread over the folder
const picks = [...new Set([LADYBUG, ...all.filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 14)) === 0).slice(0, 14)])].filter((p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
});

let failures = 0;
const fail = (msg: string) => {
  failures++;
  console.log("FAIL", msg);
};
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.length), Buffer.from(b.buffer, b.byteOffset, b.length)) === 0;

// an edit the drawing takes (a rectangle on the design layer), when it has the classes for one (a sample may not)
function edit(m: Model, layer: string): boolean {
  try {
    new Session(m).addObject(layer, { kind: "rect", x0: 1, y0: 2, x1: 301, y1: 402 });
    return true;
  } catch {
    return false;
  }
}

let checked = 0;
for (const path of picks) {
  const name = path.split("/").pop()!;
  let m: Model;
  try {
    m = new Model(new Uint8Array(readFileSync(path)), name);
  } catch (e) {
    console.log("skip (does not open)", name, String((e as Error).message).slice(0, 80));
    continue;
  }
  if (m.holdsParts()) {
    console.log("skip (parts held)", name);
    continue;
  }
  const h = m.heldMirror();
  if (!h) {
    console.log("skip (no mirror)", name);
    continue;
  }
  const before707 = held707;
  const want = writeContainer(m.header, joinRecords(m.recs));
  const got = m.toBytes();
  if (held707 !== before707 + 1) fail(`${name}: toBytes did not use op 707 (${held707 - before707})`);
  if (!same(got, want)) fail(`${name}: toBytes differs from writeContainer(joinRecords) (${got.length} vs ${want.length} bytes)`);
  if (m.recs.length < 2000 && !same(want, writeContainerTs(m.header, joinRecords(m.recs)))) fail(`${name}: module writeContainer differs from TypeScript`);
  // an edit: the mirror follows it (sync at the rebuild), and the written file follows the edit
  const layer = m.layers().find((l) => l.kind === "design")?.id;
  if (layer && edit(m, layer)) {
    const want2 = writeContainer(m.header, joinRecords(m.recs));
    const before2 = held707;
    const got2 = m.toBytes();
    if (held707 !== before2 + 1 && m.heldMirrorIfOpen()) fail(`${name}: after an edit toBytes did not use op 707`);
    if (!same(got2, want2)) fail(`${name}: after an edit toBytes differs`);
  }
  checked++;
  console.log("ok", name, `${got.length} bytes`, `held op used: ${held707}`);
}

// a made-up blank drawing, edited: the mirror follows the edit
{
  const m = new Model(blankTemplate("mm"), "blank.vwx");
  if (!m.heldMirror()) fail("blank: no mirror");
  const layer = m.layers().find((l) => l.kind === "design")!.id;
  const before = held707;
  new Session(m).addObject(layer, { kind: "rect", x0: 1, y0: 2, x1: 301, y1: 402 });
  const got = m.toBytes();
  if (held707 !== before + 1) fail("blank: toBytes after an edit did not use op 707");
  if (!same(got, writeContainer(m.header, joinRecords(m.recs)))) fail("blank: after an edit toBytes differs");
  checked++;
  console.log("ok blank drawing with an edit", got.length, "bytes");
}

// timings on the Ladybug sample: the held write against the TypeScript join and the module's writeContainer
{
  const m = new Model(new Uint8Array(readFileSync(LADYBUG)), "Ladybug-sample_v2018.vwx");
  m.heldMirror();
  const t = (f: () => unknown) => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const oldMs = [0, 1, 2].map(() => t(() => writeContainer(m.header, joinRecords(m.recs))));
  const newMs = [0, 1, 2].map(() => t(() => m.toBytes()));
  console.log("timing Ladybug toBytes ms: old (joinRecords + writeContainer)", oldMs.map((x) => x.toFixed(1)).join(" "), "| held write (707)", newMs.map((x) => x.toFixed(1)).join(" "));
}

const sentinel = wasm.call(WRITE_HELD, [0, new Uint8Array(4)]);
if (sentinel !== NO_WASM) console.log("note: op 707 on an unknown id answered", typeof sentinel);
console.log(failures === 0 ? `ok: ${checked} drawings` : `FAILED: ${failures} failures in ${checked} drawings`);
process.exit(failures === 0 ? 0 : 1);
