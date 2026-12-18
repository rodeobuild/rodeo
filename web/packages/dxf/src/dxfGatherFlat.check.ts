// The flat gather (dxfGatherFlat.ts, operation 151) loses nothing: the parts and the report are the same as the
// TypeScript writer's and as operation 149's (the gather itself), on made-up drawings whose objects are the odd ones a
// row can't say exactly (a null point list, a rounded rectangle, vertices with no kind or radius, a text with a bold
// flag, attributes missing a key or holding a null, a parent, a symbol that is not a number, a missing insertion, a
// bbox missing a side, hidden edges, a fill mapping, lines, a truthy wireframe, a pattern scale), mixed in with plain
// objects, and on the made-up drawings the route check times. Run from web/:
// node --import tsx packages/dxf/src/dxfGatherFlat.check.ts
// (the module: dxf.wasm must be built from the current Rust, which `npx tsx scripts/rust.ts build dxf` does.)

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { ObjectInfo } from "@rodeo.build/vwx/types";
import { makeGather } from "./dxfFileMade.check.ts";
import { type DxfGather } from "./dxfGather.ts";
import { flatBlock, flatDxfGather } from "./dxfGatherFlat.ts";
import { wasm } from "./wasm.ts";
import { dxfFromGather } from "./write.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../dxf.wasm", import.meta.url)));
await wasm.use(MODULE);

let failures = 0;
let checked = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

/** The writer's parts and report from the TypeScript, the module's from operation 149 (the gather) and 151 (the flat gather). */
async function compare(name: string, g: DxfGather): Promise<void> {
  let want: [string[], [string, number][]];
  try {
    const report: Record<string, number> = {};
    want = [dxfFromGather(g, report).slice(), Object.entries(report)];
  } catch (e) {
    // the TypeScript writer throws on this drawing: the module must throw too, not answer (a trap leaves the module out
    // of use, so each call starts it again)
    console.log(`     ${name}: the TypeScript writer throws (${(e as Error).message.slice(0, 100)})`);
    for (const op of [149, 151] as const) {
      await wasm.use(MODULE);
      let threw = false;
      try {
        wasm.strict(op, op === 151 ? [flatDxfGather(g)] : [g]);
      } catch {
        threw = true;
      }
      if (!threw) fail(`${name}: the TypeScript writer throws, operation ${op} answers`);
    }
    checked++;
    return;
  }
  const join = (parts: string[]): string => parts.join("");
  for (const op of [149, 151] as const) {
    let got: [string[], [string, number][]];
    await wasm.use(MODULE);
    try {
      got = wasm.strict(op, op === 151 ? [flatDxfGather(g)] : [g]) as [string[], [string, number][]];
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        console.log(`     ${name}: op ${op} handed to the TypeScript (${(e as Error).message.slice(0, 80)})`);
        continue;
      }
      fail(`${name}: operation ${op} threw ${(e as Error).message}`);
      continue;
    }
    if (join(got[0]) !== join(want[0])) {
      const x = got[0].join("").split("\n");
      const y = want[0].join("").split("\n");
      const at = x.findIndex((line, i) => line !== y[i]);
      fail(`${name}: operation ${op}'s parts differ from the TypeScript's, first at line ${at}: ${JSON.stringify(x[at])} against ${JSON.stringify(y[at])}`);
    }
    if (JSON.stringify(got[1]) !== JSON.stringify(want[1])) fail(`${name}: operation ${op}'s report differs from the TypeScript's`);
  }
  checked++;
}

/** The made-up drawing's layer objects: every 17th one is mutated into the odd shape `only` (0 to 16, see the header). */
function oddObjects(list: ObjectInfo[], only: number): ObjectInfo[] {
  return list.map((o, i) => {
    const k = i % 17;
    if (k !== only) return o;
    const sh = (o.shape ?? {}) as unknown as Record<string, unknown>;
    const copy = { ...o } as unknown as Record<string, unknown>;
    if (k === 0 && o.shape) copy.shape = { ...sh, points: null };
    if (k === 1 && o.shape) copy.shape = { kind: "rect", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }], closed: true, roundRect: { corners: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }], rx: 1, ry: 1 } };
    if (k === 2 && o.shape) copy.shape = { kind: "polyline", points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }], closed: false, vertices: [{ p: { x: 0, y: 0 }, kind: "bulge", radius: 2 }, { p: { x: 4, y: 0 } }, { p: { x: 4, y: 4 }, kind: null, radius: null }] };
    if (k === 3 && o.shape) copy.shape = { kind: "text", points: [], closed: false, text: "Hello", anchor: { x: 1, y: 2 }, textSize: 3, textAngle: 0, hAlign: 1, vAlign: 1, fontIndex: 0, bold: true, italic: false };
    if (k === 4) copy.attrs = { lineStyle: 2, lineWeight: 13, penFore: 7, fillBack: 256, fillFore: 257, fillPattern: 1 };
    if (k === 5) copy.attrs = { lineStyle: 2, lineWeight: 13, penFore: 7, fillBack: 256, fillFore: 257, fillPattern: 1, fillOpacity: null };
    if (k === 6) copy.parentId = "outer";
    if (k === 7) copy.symbol = "7";
    if (k === 8) copy.insertion = null;
    if (k === 9 && o.shape) copy.shape = { ...sh, bbox: { x0: 0, y0: 0, x1: 5 } };
    if (k === 10 && o.shape) copy.shape = { kind: "arc", points: [], closed: false, center: { x: 1, y: 1 }, rx: 3, ry: 2, startAngle: 0, sweepAngle: 90, bbox: null };
    if (k === 11 && o.shape) copy.shape = { ...sh, hidden: [1, 2] };
    if (k === 12) copy.fillMap = { kind: "gradient", angle: 15 };
    if (k === 13 && o.shape) copy.shape = { ...sh, lines: ["a", "b"] };
    if (k === 14) copy.wireframe = 1;
    if (k === 15) copy.patternScale = 0.5;
    if (k === 16 && o.shape) copy.shape = { ...sh, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], closed: true, text: undefined, anchor: null, rx: undefined };
    return copy as unknown as ObjectInfo;
  });
}

// the rows a plain drawing gives, a mutated one, and the empty and one-object drawings
for (const [seed, size, plain] of [[5, 300, true], [6, 300, false], [9, 1200, false]] as const) {
  const g = makeGather(seed, { version: "2018" }, size, plain);
  await compare(`made ${size} plain=${plain} seed ${seed}`, g);
  // one drawing per odd shape, so a shape the TypeScript writer can't draw (it throws) doesn't hide the others
  for (let k = 0; k < 17; k++) {
    const odd: DxfGather = { ...g, objects: g.objects.map((l) => ({ layer: l.layer, list: oddObjects(l.list, k) })) };
    await compare(`made ${size} odd ${k} seed ${seed}`, odd);
    const whole = flatBlock(odd.objects[0]?.list ?? []).rest.length;
    if (whole === 0) fail(`made ${size} odd ${k} seed ${seed}: no object fell to the whole form (the odd case is not exercised)`);
  }
}
for (const version of ["r12", "2018"] as const) {
  await await compare(`made empty ${version}`, makeGather(1, { version }, 0, true));
  await await compare(`made one object ${version}`, makeGather(2, { version }, 1, true));
}

console.log(failures ? `${failures} failures in ${checked} drawings` : `dxfGatherFlat checks pass (${checked} drawings: operation 151 and 149 both the same as the TypeScript's parts and report)`);
if (failures) process.exit(1);
