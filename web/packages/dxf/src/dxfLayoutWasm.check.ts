// Checks dxf.wasm's layout operations (rust/src/layout.rs, operations 152 to 160) against their TypeScript bodies, to the
// bit: insertOf and insertOf3d (dxfBlocks.ts), designPoint (dxfLayouts.ts), the four dimension layouts (dxfDimension.ts),
// and encodedPrefix and modernName (dxfModern.ts). Run from web/:
//   npx tsx packages/dxf/src/dxfLayoutWasm.check.ts </dev/null
// Made-up placements (turns, mirrors, scales, skews, degenerate, huge and NaN values, points on and off the insertion),
// made-up dimension facts (every kind, with and without text), and made-up names (forbidden characters, control
// characters, astral characters, backslashes, long names and clashing taken names) in every DXF version. A trap or any
// difference fails. The routed exports are checked too (they must equal the TypeScript).

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { insertOf, insertOf3d, insertOf3dTs, insertOfTs } from "./dxfBlocks.ts";
import { designPoint, designPointTs } from "./dxfLayouts.ts";
import {
  angularLayout,
  angularLayoutTs,
  dimensionLayout,
  dimensionLayoutTs,
  ordinateLayout,
  ordinateLayoutTs,
  radialLayout,
  radialLayoutTs,
} from "./dxfDimension.ts";
import { encodedPrefix, encodedPrefixTs, modernName, modernNameTs } from "./dxfModern.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../dxf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `dxf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Rng = () => number;
function rng32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
const SPECIAL_NUMS = [0, -0, 1e-9, -1e-9, 1e-12, 1e300, -1e300, 1e-300, NaN, Infinity, -Infinity, 1 / 64, -1 / 64, 2.5];
/** A number: mostly ordinary, sometimes a boundary or a special value. */
function num(rng: Rng, lo = -50, hi = 50): number {
  const r = rng();
  if (r < 0.05) return pick(rng, SPECIAL_NUMS);
  if (r < 0.3) return Math.round(lo + rng() * (hi - lo));
  return lo + rng() * (hi - lo);
}

/** The result of a call through the module, or the TypeScript's when the module hands over (counted). */
let handedOver = 0;
function viaModule<T>(f: () => T): T | "handed" {
  try {
    return f();
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return "handed";
    }
    throw e;
  }
}

/** A placement: a turn (sometimes skewed, mirrored, scaled to nothing, or made of specials) and a translation. */
function placement(rng: Rng): { a: number; b: number; c: number; d: number; e: number; f: number } {
  const r = rng();
  if (r < 0.06) return { a: num(rng), b: num(rng), c: num(rng), d: num(rng), e: num(rng), f: num(rng) };
  const turn = pick(rng, [0, 90, 180, 270, 45, 30, 12.5, -37, 359.99]) * (Math.PI / 180) + (rng() < 0.3 ? (rng() - 0.5) * 1e-6 : 0);
  let sx = pick(rng, [1, -1, 2, 0.5, 3.25, -0.001, 1e-10, 1000]);
  let sy = pick(rng, [1, -1, 2, 0.5, 1.75, 1e-10]);
  if (rng() < 0.2) sx = num(rng, -5, 5);
  if (rng() < 0.2) sy = num(rng, -5, 5);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  let skew = rng() < 0.1 ? (rng() - 0.5) * 0.3 : 0;
  return { a: cos * sx, b: sin * sx, c: -sin * sy + skew, d: cos * sy, e: num(rng, -1000, 1000), f: num(rng, -1000, 1000) };
}

let nonNullInsert = 0;
let insertCases = 0;
{
  const rng = rng32(0x5e11);
  for (let i = 0; i < 6000; i++) {
    const m = placement(rng);
    const onPoint = rng() < 0.6;
    const at = rng() < 0.1 ? undefined : { x: onPoint ? m.e : num(rng), y: onPoint ? m.f : num(rng) };
    const ts = insertOfTs(m, at);
    const args = [m.a, m.b, m.c, m.d, m.e, m.f, at ? 1 : 0, at ? at.x : 0, at ? at.y : 0];
    const rs = viaModule(() => wasm.strict(152, args));
    if (rs === "handed") continue;
    insertCases++;
    if (ts !== null) nonNullInsert++;
    const d = differ(ts, rs, `insertOf ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
    const routed = insertOf(m, at);
    const d2 = differ(ts, routed, `routed insertOf ${i}`);
    if (d2) {
      console.log(d2);
      failures++;
      break;
    }
  }
  check(insertCases > 0, `insertOf: ${insertCases} cases, ${nonNullInsert} with an INSERT, equal`);
}

let nonNullInsert3 = 0;
let insert3Cases = 0;
{
  const rng = rng32(0x3d3d);
  for (let i = 0; i < 6000; i++) {
    const rot = (): number[] => {
      const t = num(rng, -4, 4);
      return [Math.cos(t), Math.sin(t), 0];
    };
    let m: number[];
    if (rng() < 0.08) {
      m = Array.from({ length: 12 }, () => num(rng));
    } else {
      const [c, s] = rot();
      const sx = pick(rng, [1, -1, 2, 0.5, 1e-10]);
      const sy = pick(rng, [1, 3, -2]);
      const sz = pick(rng, [1, 0.25, -1]);
      const k = rng() < 0.5 ? [0, 0, 1] : [rng() - 0.5, rng() - 0.5, rng() - 0.5];
      const n = Math.hypot(k[0]!, k[1]!, k[2]!) || 1;
      const nz = [k[0]! / n, k[1]! / n, k[2]! / n];
      const ax = [c!, s!, 0];
      const ay = [-s!, c!, 0];
      m = [...ax.map((v) => v * sx), ...ay.map((v) => v * sy), ...nz.map((v) => v * sz), num(rng), num(rng), num(rng)];
      if (rng() < 0.1) m[rng() < 0.5 ? 0 : 4] = num(rng);
    }
    const ts = insertOf3dTs(m);
    const rs = viaModule(() => wasm.strict(153, m));
    if (rs === "handed") continue;
    insert3Cases++;
    if (ts !== null) nonNullInsert3++;
    const d = differ(ts, rs, `insertOf3d ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
    const d2 = differ(ts, insertOf3d(m), `routed insertOf3d ${i}`);
    if (d2) {
      console.log(d2);
      failures++;
      break;
    }
  }
  check(insert3Cases > 0, `insertOf3d: ${insert3Cases} cases, ${nonNullInsert3} with an INSERT, equal`);
}

{
  const rng = rng32(0xde51);
  let n = 0;
  for (let i = 0; i < 4000; i++) {
    const m = placement(rng);
    const p = { x: num(rng), y: num(rng) };
    const ts = designPointTs(m, p);
    const rs = viaModule(() => wasm.strict(154, [m.a, m.b, m.c, m.d, m.e, m.f, p.x, p.y]));
    if (rs === "handed") continue;
    n++;
    const d = differ(ts, rs, `designPoint ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
    const d2 = differ(ts, designPoint(m, p), `routed designPoint ${i}`);
    if (d2) {
      console.log(d2);
      failures++;
      break;
    }
  }
  check(n > 0, `designPoint: ${n} cases, equal`);
}

{
  const rng = rng32(0xd11e);
  const pt = () => ({ x: num(rng), y: num(rng) });
  const opt = (): { x: number; y: number } | null => (rng() < 0.4 ? null : pt());
  const flagOf = (p: { x: number; y: number } | null): number[] => (p ? [1, p.x, p.y] : [0, 0, 0]);
  let n = 0;
  let withText = 0;
  for (let i = 0; i < 5000; i++) {
    const text = opt();
    if (text) withText++;
    const kind = i % 4;
    if (kind === 0) {
      const f = { a: pt(), b: pt(), u: pt(), offset: num(rng) };
      if (rng() < 0.3) f.u = { x: f.b.x - f.a.x, y: f.b.y - f.a.y };
      const args = [f.a.x, f.a.y, f.b.x, f.b.y, f.u.x, f.u.y, f.offset, ...flagOf(text)];
      const rs = viaModule(() => wasm.strict(155, args));
      if (rs === "handed") continue;
      const ts = dimensionLayoutTs(f as never, text);
      const d = differ(ts, rs, `dimensionLayout ${i}`) || differ(ts, dimensionLayout(f as never, text), `routed dimensionLayout ${i}`);
      if (d) {
        console.log(d);
        failures++;
        break;
      }
    } else if (kind === 1) {
      const f = { kind: "angular", a: pt(), b: pt(), vertex: pt(), arc: pt() };
      const args = [f.a.x, f.a.y, f.b.x, f.b.y, f.vertex.x, f.vertex.y, f.arc.x, f.arc.y, ...flagOf(text)];
      const rs = viaModule(() => wasm.strict(156, args));
      if (rs === "handed") continue;
      const ts = angularLayoutTs(f as never, text);
      const d = differ(ts, rs, `angularLayout ${i}`) || differ(ts, angularLayout(f as never, text), `routed angularLayout ${i}`);
      if (d) {
        console.log(d);
        failures++;
        break;
      }
    } else if (kind === 2) {
      const f = { kind: "radial", diameter: rng() < 0.5, a: pt(), b: pt() };
      const args = [f.diameter ? 1 : 0, f.a.x, f.a.y, f.b.x, f.b.y, ...flagOf(text)];
      const rs = viaModule(() => wasm.strict(157, args));
      if (rs === "handed") continue;
      const ts = radialLayoutTs(f as never, text);
      const d = differ(ts, rs, `radialLayout ${i}`) || differ(ts, radialLayout(f as never, text), `routed radialLayout ${i}`);
      if (d) {
        console.log(d);
        failures++;
        break;
      }
    } else {
      const f = { kind: "ordinate", origin: pt(), feature: pt(), leader: pt(), xType: rng() < 0.5, measurement: num(rng) };
      const args = [f.origin.x, f.origin.y, f.feature.x, f.feature.y, f.leader.x, f.leader.y, f.xType ? 1 : 0, f.measurement, ...flagOf(text)];
      const rs = viaModule(() => wasm.strict(158, args));
      if (rs === "handed") continue;
      const ts = ordinateLayoutTs(f as never, text);
      const d = differ(ts, rs, `ordinateLayout ${i}`) || differ(ts, ordinateLayout(f as never, text), `routed ordinateLayout ${i}`);
      if (d) {
        console.log(d);
        failures++;
        break;
      }
    }
    n++;
  }
  check(n > 0, `dimension layouts: ${n} cases (${withText} with a text point), equal`);
}

// names: a pool of characters with the forbidden, control, escape-making and astral ones in
const NAME_CHARS = ["a", "Z", "0", " ", "_", "<", ">", "/", "\\", '"', ":", ";", "?", "*", "|", "=", "`", "\u0001", "\u007f", "é", "ß", "İ", "中", "😀", " ", "~", "Σ", "ς"];
function nameOf(rng: Rng): string {
  const len = rng() < 0.05 ? 240 + Math.floor(rng() * 40) : Math.floor(rng() * 14);
  let s = "";
  for (let i = 0; i < len; i++) s += pick(rng, NAME_CHARS);
  return s;
}
const VERSIONS = ["r12", "2000", "2004", "2007", "2010", "2013", "2018"] as const;
{
  const rng = rng32(0x9a3e);
  let n = 0;
  let withSuffix = 0;
  for (let i = 0; i < 5000; i++) {
    const raw = nameOf(rng);
    const version = pick(rng, VERSIONS);
    const max = pick(rng, [0, 1, 2, 5, 17, 255, 254, 300]) + (rng() < 0.2 ? num(rng, 0, 3) : 0);
    const ts = encodedPrefixTs(raw, version, max);
    const rs = viaModule(() => wasm.strict(159, [raw, version, max]));
    if (rs === "handed") continue;
    const d = differ(ts, rs, `encodedPrefix ${i}`) || differ(ts, encodedPrefix(raw, version, max), `routed encodedPrefix ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
    n++;
  }
  check(n > 0, `encodedPrefix: ${n} cases, equal`);
  for (let i = 0; i < 4000; i++) {
    const raw = rng() < 0.1 ? "" : nameOf(rng);
    const version = pick(rng, VERSIONS);
    const taken = new Set<string>();
    const base = nameOf(rng) || "LAYER";
    const k = Math.floor(rng() * 4);
    for (let j = 0; j < k; j++) taken.add(j === 0 ? base.toLowerCase() : `${base}_${j + 1}`.toLowerCase());
    if (rng() < 0.5) taken.add(raw.replace(/[<>/\\":;?*|=`\u0000-\u001f\u007f]/g, "_").toLowerCase());
    const list = [...taken];
    const tsSet = new Set(taken);
    const ts = modernNameTs(raw, tsSet, version);
    const rs = viaModule(() => wasm.strict(160, [raw, list, version]));
    if (rs === "handed") continue;
    if (/_\d+$/.test(ts)) withSuffix++;
    const d = differ(ts, rs, `modernName ${i}`);
    if (d) {
      console.log(d);
      failures++;
      break;
    }
    const d2 = differ(ts, modernName(raw, new Set(taken), version), `routed modernName ${i}`);
    if (d2) {
      console.log(d2);
      failures++;
      break;
    }
    n++;
  }
  check(true, `modernName: ${withSuffix} names given a suffix among the cases, equal`);
}

// timing: the module against the TypeScript on the same made-up placements, warm
{
  const rng = rng32(0x7131);
  const ms = Array.from({ length: 20000 }, () => placement(rng));
  const time = (f: () => void): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const tsMs = time(() => {
    for (const m of ms) insertOfTs(m, { x: m.e, y: m.f });
  });
  const rsMs = time(() => {
    for (const m of ms) wasm.strict(152, [m.a, m.b, m.c, m.d, m.e, m.f, 1, m.e, m.f]);
  });
  console.log(`time insertOf, 20,000 placements: TypeScript ${tsMs.toFixed(1)} ms, module ${rsMs.toFixed(1)} ms`);
  const names = Array.from({ length: 5000 }, () => nameOf(rng));
  const tsNames = time(() => {
    for (const n of names) encodedPrefixTs(n, "2018", 255);
  });
  const rsNames = time(() => {
    for (const n of names) wasm.strict(159, [n, "2018", 255]);
  });
  console.log(`time encodedPrefix, 5,000 names: TypeScript ${tsNames.toFixed(1)} ms, module ${rsNames.toFixed(1)} ms`);
  const tsTaken = time(() => {
    for (const n of names.slice(0, 2000)) modernNameTs(n, new Set(), "2018");
  });
  const rsTaken = time(() => {
    for (const n of names.slice(0, 2000)) wasm.strict(160, [n, [], "2018"]);
  });
  console.log(`time modernName, 2,000 names (empty taken): TypeScript ${tsTaken.toFixed(1)} ms, module ${rsTaken.toFixed(1)} ms`);
}

console.log(failures ? `FAILED: ${failures}` : `ok: all layout checks pass (${handedOver} handed over to the TypeScript)`);
if (failures) process.exit(1);
