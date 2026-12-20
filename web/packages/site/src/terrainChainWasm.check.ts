// Checks site.wasm's whole terrain chain (op 2801, rust/src/terrain_chain.rs) against siteModelShapes.ts's
// terrainChainTs (the reference: the same chain in TypeScript) on seeded made-up terrains: flat, sloped, spiky, with
// holes, collinear and duplicate source points, NaN heights, tiny and huge coordinates, with a border or none, and
// with every modifier kind (pads, aligned, paths, limits, lines, contours, spoils, beds, vertices, sculpts, swales and
// crops), some existing and some proposed, overlapping, with holes and self-crossings, empty and absurdly long
// outlines, and zero-width swales. The reference runs with the module off, then the module answers the same cases with
// wasm.strict (a handed-back case counts as handed) and through terrainChain (it must match the reference in every
// case, a thrown error included). Then times the chain for a made-up site of 50,000 points with 20 modifiers.
// Run from web/:
//   node --expose-gc --import tsx packages/site/src/terrainChainWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure site.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  CHAIN_LIMIT,
  terrainChain,
  terrainChainInput,
  terrainChainTs,
  type Pt3,
  type SiteModifier,
  type TerrainChain,
} from "./siteModelShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
let threw = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A call's answer, or its thrown message. */
type Outcome = { value: TerrainChain | null } | { error: string };
function outcome(fn: () => TerrainChain | null): Outcome {
  try {
    return { value: fn() };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

const HANDED = Symbol("handed");
/** The module's answer through wasm.strict, or HANDED when the module hands its input to the TypeScript. */
function strictOr(input: unknown[]): unknown {
  try {
    return wasm.strict(2801, input);
  } catch {
    return HANDED;
  }
}

function ringAt(rand: () => number, cx: number, cy: number, r: number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.4;
    const k = 0.4 + rand() * 0.6;
    out.push({ x: cx + Math.cos(a) * r * k, y: cy + Math.sin(a) * r * k });
  }
  return out;
}

function lineAt(rand: () => number, cx: number, cy: number, r: number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) out.push({ x: cx + (rand() - 0.5) * 2 * r, y: cy + (rand() - 0.5) * 2 * r });
  return out;
}

const MODIFIER_KINDS = ["pad", "aligned", "path", "limits", "line", "contour", "spoil", "bed", "vertex", "sculpt", "swale", "crop"] as const;

function modifierOf(rand: () => number, kind: (typeof MODIFIER_KINDS)[number], cx: number, cy: number, r: number, n: number, scale: number): SiteModifier {
  const base = { elevation: (rand() - 0.5) * 40 * scale, slope: rand() * 0.2, slopeAngle: rand() * 360, existing: rand() < 0.3 };
  const poly = ringAt(rand, cx, cy, r, n);
  switch (kind) {
    case "pad":
      return { kind, ring: poly, ...base } as SiteModifier;
    case "aligned": {
      const heights = poly.map(() => rand() * 10 * scale);
      return { kind, ring: poly, heights, ...base } as SiteModifier;
    }
    case "path": {
      const line = lineAt(rand, cx, cy, r, 2 + Math.floor(rand() * 5));
      const samples = line.map((p): Pt3 => [p.x, p.y, rand() < 0.04 ? Number.NaN : rand() * 5]);
      return { kind, ring: line, samples, ...base } as SiteModifier;
    }
    case "limits":
      return { kind, ring: poly, level: rand() < 0.5 ? rand() * 5 : undefined, ...base } as SiteModifier;
    case "line":
      return { kind, ring: lineAt(rand, cx, cy, r, 2 + Math.floor(rand() * 5)), end: rand() < 0.5 ? rand() * 5 : undefined, ...base } as SiteModifier;
    case "contour":
      return { kind, ring: lineAt(rand, cx, cy, r, 2 + Math.floor(rand() * 5)), old: rand() < 0.5 ? lineAt(rand, cx, cy, r, 2 + Math.floor(rand() * 4)) : undefined, ...base } as SiteModifier;
    case "spoil":
      return { kind, ring: poly, ...base, elevation: -rand() * 3 * scale } as SiteModifier;
    case "bed":
      return { kind, ring: poly, classIndex: 1, colour: 2, ...base } as SiteModifier;
    case "vertex":
      return { kind, ring: poly, ...base } as SiteModifier;
    case "sculpt": {
      const centre = { x: cx, y: cy };
      const radius = r * (0.3 + rand());
      const soft = rand() < 0.3 ? null : rand() * 0.9;
      const elements = rand() < 0.2 ? lineAt(rand, cx, cy, r, 3) : undefined;
      const spacing = rand() < 0.3 ? radius * (0.1 + rand() * 0.3) : undefined;
      return { kind, ring: ringAt(rand, cx, cy, radius, 4), sculpt: { centre, radius, soft, elements, spacing }, ...base } as unknown as SiteModifier;
    }
    case "swale": {
      const profile = ["Flat", "Rounded", "Sharp"][Math.floor(rand() * 3)];
      return { kind, ring: lineAt(rand, cx, cy, r, 2 + Math.floor(rand() * 4)), swale: { profile, width: 2 + rand() * 20 * scale, follow: rand() < 0.5 }, ...base } as unknown as SiteModifier;
    }
    default:
      return { kind: "crop", ring: poly, ...base } as SiteModifier;
  }
}

/** A made-up source terrain, its border and modifiers: seed decides the shape and the scale. */
function caseOf(seed: number): { source: Pt3[]; edge: Pt[] | null; applied: SiteModifier[] } {
  const rand = prng(seed * 7919);
  const shape = seed % 8;
  const scale = [1, 1e-3, 1e6, 1e9, 1][seed % 5];
  const ox = (rand() - 0.5) * 2000 * scale;
  const oy = (rand() - 0.5) * 2000 * scale;
  const n = 3 + Math.floor(rand() * 120);
  const source: Pt3[] = [];
  for (let i = 0; i < n; i++) {
    const x = ox + rand() * 1000 * scale;
    const y = oy + rand() * 1000 * scale;
    let z = 0;
    if (shape === 0) z = rand() * 5 * scale;
    else if (shape === 1) z = (0.05 * x - 0.02 * y) / scale;
    else if (shape === 2) z = rand() < 0.1 ? rand() * 400 : rand();
    else if (shape === 3) {
      if (rand() < 0.3) continue;
      z = Math.sin(x / (90 * scale)) * 3 + Math.cos(y / (70 * scale)) * 2;
    } else if (shape === 4) {
      // collinear: every point on one diagonal line
      const t = rand() * 1000 * scale;
      source.push([ox + t, oy + t, rand() * 2]);
      continue;
    } else if (shape === 5) {
      source.push([x, y, z]);
      source.push([x, y, z + 1]);
      continue;
    } else if (shape === 6) {
      if (rand() < 0.2) continue;
    } else if (seed % 16 === 7 && rand() < 0.1) z = Number.NaN;
    source.push([x, y, z]);
  }
  if (source.length < 3) source.push([ox, oy, 0], [ox + scale, oy, 0], [ox, oy + scale, 0]);
  const edge = rand() < 0.4 ? ringAt(rand, ox + 500 * scale, oy + 500 * scale, 800 * scale, 3 + Math.floor(rand() * 6)) : null;
  const applied: SiteModifier[] = [];
  const count = Math.floor(rand() * 7);
  for (let i = 0; i < count; i++) {
    const kind = MODIFIER_KINDS[Math.floor(rand() * MODIFIER_KINDS.length)];
    const cx = ox + rand() * 1000 * scale;
    const cy = oy + rand() * 1000 * scale;
    const r = (50 + rand() * 500) * scale;
    const k = 3 + Math.floor(rand() * 6);
    applied.push(modifierOf(rand, kind, cx, cy, r, k, scale));
  }
  return { source, edge, applied };
}

// Explicit cases: an empty ring, an absurdly long line, an absurdly long swale, a zero-width swale, a sculpt with
// infinite spacing, and a pad whose outline is collinear with duplicated corners.
function specialCases(): { source: Pt3[]; edge: Pt[] | null; applied: SiteModifier[] }[] {
  const square: Pt3[] = [
    [0, 0, 0],
    [100, 0, 1],
    [100, 100, 2],
    [0, 100, 3],
    [50, 50, 1],
  ];
  const ring: Pt[] = [
    { x: -10, y: -10 },
    { x: 110, y: -10 },
    { x: 110, y: 110 },
    { x: -10, y: 110 },
  ];
  const far: Pt[] = [
    { x: 0, y: 0 },
    { x: 1e12, y: 0 },
    { x: 1e12, y: 1e12 },
  ];
  const collinear: Pt[] = [
    { x: 20, y: 20 },
    { x: 20, y: 20 },
    { x: 40, y: 20 },
    { x: 60, y: 20 },
    { x: 60, y: 20 },
    { x: 80, y: 20 },
  ];
  const base = { elevation: 2, slope: 0, slopeAngle: 0, existing: false };
  return [
    { source: square, edge: null, applied: [{ kind: "pad", ring: [], ...base } as unknown as SiteModifier] },
    { source: square, edge: null, applied: [{ kind: "line", ring: far, ...base, end: 3 } as unknown as SiteModifier] },
    { source: square, edge: null, applied: [{ kind: "limits", ring: far, ...base } as unknown as SiteModifier] },
    { source: square, edge: null, applied: [{ kind: "swale", ring: far, swale: { profile: "Sharp", width: 4, follow: false }, ...base } as unknown as SiteModifier] },
    { source: square, edge: null, applied: [{ kind: "swale", ring: [{ x: 10, y: 10 }, { x: 90, y: 10 }], swale: { profile: "Flat", width: 0, follow: false }, ...base } as unknown as SiteModifier] },
    { source: square, edge: null, applied: [{ kind: "sculpt", ring, sculpt: { centre: { x: 50, y: 50 }, radius: 30, soft: 0.2, spacing: Number.POSITIVE_INFINITY }, ...base } as unknown as SiteModifier] },
    { source: square, edge: ring, applied: [{ kind: "pad", ring: collinear, ...base, elevation: 5 } as unknown as SiteModifier, { kind: "crop", ring, ...base } as unknown as SiteModifier] },
    { source: square, edge: null, applied: [{ kind: "contour", ring: collinear, old: [{ x: 0, y: 0 }], ...base } as unknown as SiteModifier] },
    { source: [], edge: null, applied: [] },
  ];
}

const sets: { source: Pt3[]; edge: Pt[] | null; applied: SiteModifier[] }[] = [];
for (let seed = 1; seed <= 1100; seed++) sets.push(caseOf(seed));
sets.push(...specialCases());

// Phase 1: the reference, with the module off.
await wasm.use(null);
const refs = sets.map((c) => outcome(() => terrainChainTs(c.source, c.edge, c.applied)));

// Phase 2: the module, strict and through terrainChain.
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);
sets.forEach((c, i) => {
  cases++;
  const ref = refs[i];
  const strict = strictOr(terrainChainInput(c.source, c.edge, c.applied));
  if (strict === HANDED) handed++;
  else if ("value" in ref) {
    check(same(strict, ref.value), `case ${i}: the module's chain is the TypeScript's`);
  } else {
    check(false, `case ${i}: the module answered where the TypeScript throws (${ref.error})`);
  }
  const got = outcome(() => terrainChain(c.source, c.edge, c.applied));
  if ("error" in ref) {
    threw++;
    check("error" in got && got.error === ref.error, `case ${i}: the same error (${"error" in ref ? ref.error : ""})`);
    return;
  }
  check("value" in got && same(got.value, ref.value), `case ${i}: terrainChain is terrainChainTs`);
  if (ref.value?.proposed) nonEmpty++;
});

// Phase 3: a made-up site of 50,000 points with 20 modifiers, the whole chain in TypeScript against the module.
{
  const rand = prng(424242);
  const big: Pt3[] = [];
  for (let i = 0; i < 50000; i++) {
    const x = rand() * 5000;
    const y = rand() * 5000;
    big.push([x, y, Math.sin(x / 300) * 4 + Math.cos(y / 250) * 3 + rand() * 0.2]);
  }
  const edge = ringAt(rand, 2500, 2500, 2600, 8);
  const mods: SiteModifier[] = [];
  const kinds = ["pad", "limits", "spoil", "line", "contour", "swale", "sculpt", "vertex", "aligned", "bed", "crop", "pad", "limits", "spoil", "line", "swale", "sculpt", "vertex", "path", "pad"];
  for (let i = 0; i < 20; i++) {
    const kind = kinds[i] as (typeof MODIFIER_KINDS)[number];
    mods.push(modifierOf(rand, kind, 500 + rand() * 4000, 500 + rand() * 4000, 150 + rand() * 300, 12 + Math.floor(rand() * 20), 1));
  }
  const best = (fn: () => unknown): { ms: number; out: unknown } => {
    let ms = Number.POSITIVE_INFINITY;
    let out: unknown;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      out = fn();
      ms = Math.min(ms, performance.now() - t0);
    }
    return { ms, out };
  };
  await wasm.use(null);
  const ts = best(() => terrainChainTs(big, edge, mods));
  await wasm.use(bytes);
  const mod = best(() => terrainChain(big, edge, mods));
  check(same(mod.out, ts.out), "the 50,000-point site: the module's chain is the TypeScript's");
  console.log(
    `timing 50,000 points, 20 modifiers (best of 3): chain TypeScript ${ts.ms.toFixed(1)} ms, module ${mod.ms.toFixed(1)} ms` +
      `; surface ${(ts.out as TerrainChain).existing.triangles.length / 3} triangles, limit ${CHAIN_LIMIT}`,
  );
}

console.log(`terrain chain checks: ${cases} cases, ${nonEmpty} with a proposed surface, ${threw} thrown by both, ${handed} handed to the TypeScript, ${failures} failures`);
if (failures > 0) process.exitCode = 1;
