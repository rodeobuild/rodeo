// Checks that a drawing opened lazily gives the same answers as one opened eagerly. What an open drawing starts with (the
// fresh names and addresses past the records' own, and the templates copied from the drawing: edit.ts settleOpen) is made
// when first needed, or before the records first change. The eager open calls settleOpen straight after the open, as the
// constructor did before it was made lazy. Run from web/: npx tsx packages/vwx/src/vwxLazyOpen.check.ts </dev/null
// Parts: (1) every public sample (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively; .vwx and
// .sta): both opens, compared on every layer's objects and viewports, the classes, resources and symbol definitions, the
// layers, the record list, and the templates; the lazy open must still be unsettled after those reads (it is lazy, not
// eager under another name); (2) the same edits on both (two objects, an undo, a redo, another object): the records'
// types, name indices and owner addresses, the next name and address, and the templates after the edits, compared;
// (3) the name table dropped and rebuilt before the next name is read (the change comes before the first read); (4) a blank drawing in mm and in feet and inches, the same. Math.random is held at 0.5 while each drawing is worked on, so the address spread
// is the same whenever it is drawn. Object ids (GUIDs) are not compared: they are random for objects made here.

import { savedBefore2013 } from "./container.ts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import type { Model } from "./model.ts";
import type { Session } from "./edit.ts";
import type { EditSession } from "./types.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    // a file saved before 2013 is one Rodeo refuses: left out
    else if (/\.(vwx|sta)$/i.test(name) && !savedBefore2013(readFileSync(p))) out.push(p);
  }
  return out;
}

/** A stable text of a value: keys in their order, bytes as hex, bigints and Maps and Sets as they iterate. */
function stable(v: unknown): string {
  return JSON.stringify(v, function (this: unknown, _k, x) {
    if (typeof x === "bigint") return `${x}n`;
    if (x instanceof Uint8Array) return `bytes:${Buffer.from(x).toString("hex")}`;
    if (x instanceof Map) return { map: [...x.entries()] };
    if (x instanceof Set) return { set: [...x.values()] };
    if (x && typeof x === "object" && "data" in x && (x as { data?: unknown }).data instanceof Uint8Array && "nameIndex" in x) {
      const r = x as { type: number; nameIndex: number; data: Uint8Array };
      return { rec: r.type, name: r.nameIndex, data: Buffer.from(r.data).toString("hex") };
    }
    return x;
  });
}

let failures = 0;
let compared = 0;
let edited = 0;
let nameDrops = 0;
const shown: string[] = [];
const fail = (what: string, detail: string) => {
  failures++;
  if (shown.length < 30) shown.push(`${what}: ${detail}`);
};

/** The same reads on both opens, as text: every layer's objects and viewports, classes, resources, symbols, layers. */
function readAll(s: EditSession): string {
  const d = s.doc;
  const layers = d.layers();
  const out = {
    layers,
    objects: layers.map((l) => d.objects(l.id)),
    viewports: layers.map((l) => d.viewports(l.id)),
    classes: d.classes(),
    resources: d.resources(),
    symbols: d.symbolDefs(),
  };
  return stable(out);
}

/** The model's records and the session's settled state, as text: what an edit's answers depend on. */
function stateOf(s: Session): string {
  const d: Model = s.doc;
  const priv = s as unknown as { templates: Map<number, unknown>; nextName: number; nextAddr: bigint };
  return stable({
    recs: d.recs.map((r) => [r.type, r.nameIndex, r.owner.toString()]),
    templates: priv.templates,
    nextName: priv.nextName,
    nextAddr: priv.nextAddr,
  });
}

/**
 * The same edits on a session. Each step's outcome is returned as text (ok, or the error it threw): a drawing without
 * some class can't take every edit, and both opens must refuse the same ones the same way.
 */
function edit(s: Session): string[] {
  const log: string[] = [];
  const layer = s.doc.layers()[0]?.id;
  if (!layer) return ["no layer"];
  const steps: [string, () => void][] = [
    ["rect", () => s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 1000, y1: 1000 })],
    ["line", () => s.addObject(layer, { kind: "line", a: { x: 0, y: 0 }, b: { x: 500, y: 500 } })],
    ["undo", () => s.undo()],
    ["redo", () => s.redo()],
    ["roundrect", () => s.addObject(layer, { kind: "roundrect", x0: 0, y0: 0, x1: 800, y1: 400, rx: 50, ry: 50 })],
  ];
  for (const [name, step] of steps) {
    try {
      step();
      log.push(`${name} ok`);
    } catch (err) {
      log.push(`${name} threw ${(err as Error).message}`);
    }
  }
  return log;
}

/** Opens `bytes` two ways, compares what they read, then the edits on both; `label` names the drawing in failures. */
function compareOpens(label: string, bytes: Uint8Array): void {
  const realRandom = Math.random;
  Math.random = () => 0.5;
  try {
    const lazy = openVwx(bytes, label) as Session;
    const eager = openVwx(bytes, label) as Session;
    eager.settleOpen();
    compared++;
    if (readAll(lazy) !== readAll(eager)) fail(label, "reads differ between the lazy and the eager open");
    // read before any edit, so the lazy open must still be unsettled: a reader that settles it would hide a cost on open
    if ((lazy as unknown as { opening: boolean }).opening !== true) fail(label, "a read-only open settled what it starts with: the open is not lazy");
    // the records change before anything reads a name: the name table goes, and the next name must still be the one the
    // drawing as opened gives (the open's derivations are made before the first change, not after it)
    const nameTable = lazy.doc.recs.find((r) => r.type === 55);
    if (nameTable) {
      // the name table goes, and the record with the highest address: both move what the open allots
      const dropped = (s: Session) => {
        const top = s.doc.recs.reduce<typeof s.doc.recs[number] | null>((best, r) => (r.owner > (best?.owner ?? 0n) && r.owner < 0x7f00_0000_0000n ? r : best), null);
        const names = s.doc.recs.find((r) => r.type === 55);
        const gone = new Set([...(names ? [names.data] : []), ...(top ? [top.data] : [])]);
        s.doc.datas = s.doc.datas.filter((d) => !gone.has(d));
        s.doc.rebuild();
        const priv = s as unknown as { nextName: number; nextAddr: bigint };
        return `${priv.nextName} ${priv.nextAddr}`;
      };
      const lazyNext = dropped(lazy);
      const eagerNext = dropped(eager);
      if (lazyNext !== eagerNext) fail(label, `the next name and address after the name table and the top address go are ${lazyNext}, eager ${eagerNext}`);
      nameDrops++;
    }
    const lazyLog = edit(lazy);
    const eagerLog = edit(eager);
    if (lazyLog.join("\n") !== eagerLog.join("\n")) fail(label, `the edits went differently: lazy ${JSON.stringify(lazyLog)}, eager ${JSON.stringify(eagerLog)}`);
    if (lazyLog.some((l) => l.endsWith(" ok"))) edited++;
    // the new objects take random GUIDs on each open: they are masked, everything else compared as it is
    const unguid = (s: string) => s.replace(/[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/gi, "<guid>");
    if (stateOf(lazy) !== stateOf(eager)) fail(label, "the records, templates or next name and address differ after the same edits");
    if (unguid(readAll(lazy)) !== unguid(readAll(eager))) fail(label, "the reads differ after the same edits");
  } finally {
    Math.random = realRandom;
  }
}

const samples = walk(sampleDir);
for (const p of samples) {
  const t = performance.now();
  compareOpens(p.split("/").slice(-2).join("/"), new Uint8Array(readFileSync(p)));
  if (process.env.VWX_LAZY_VERBOSE) console.log(`${p.split("/").pop()} ${(performance.now() - t).toFixed(0)} ms`);
}
compareOpens("blank mm", blankDrawing("mm"));
compareOpens("blank ftin", blankDrawing("ftin"));

for (const line of shown) console.log(`FAIL ${line}`);
console.log(`lazy open: ${compared} drawings opened both ways (${samples.length} public samples, 2 blank), ${edited} edited, ${nameDrops} with the name table dropped before the next name is read, ${failures} failure(s)`);
if (failures) process.exitCode = 1;
