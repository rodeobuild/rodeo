// Checks that the readers the converter and the editor call (each package's own entry, which runs in its module) give the
// drawing the TypeScript readers give, on every public DXF, DGN, SVG, EMF and WMF sample there is, and times both:
//
//   cd web && npx tsx src/convert/routedReaders.check.ts
//
// A field that is undefined on one side and absent on the other counts as the same. SAMPLES=<folder> looks elsewhere.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname, basename } from "node:path";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import "./node.ts";
import { withWasm } from "../app/formatWasm.ts";
import { parseDxf } from "@rodeo.build/dxf"; import { parseDxf as dxfTs } from "@rodeo.build/dxf/read";
import { parseDgn } from "@rodeo.build/dgn"; import { parseDgn as dgnTs } from "@rodeo.build/dgn/read";
import { parseSvgFile } from "@rodeo.build/svg"; import { parseSvg as svgTs } from "@rodeo.build/svg/read";
import { readEmf, readWmf } from "@rodeo.build/emf"; import { readEmf as emfTs } from "@rodeo.build/emf/read"; import { readWmf as wmfTs } from "@rodeo.build/emf/wmfRead";
await withWasm(import("@rodeo.build/dxf"), "dxf"); await withWasm(import("@rodeo.build/dgn"), "dgn"); await withWasm(import("@rodeo.build/svg"), "svg"); await withWasm(import("@rodeo.build/emf"), "emf");
const root = process.env.SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples");
const by: Record<string, [(b: Uint8Array) => unknown, (b: Uint8Array) => unknown]> = {
  ".dxf": [(b) => parseDxf(b), (b) => dxfTs(b)], ".dgn": [parseDgn, dgnTs], ".svg": [parseSvgFile, (b) => svgTs(new TextDecoder().decode(b))], ".emf": [readEmf, emfTs], ".wmf": [readWmf, wmfTs],
};
const files: string[] = [];
const walk = (d: string): void => { for (const f of readdirSync(d)) { const p = join(d, f); const s = statSync(p); if (s.isDirectory()) walk(p); else if (by[extname(f).toLowerCase()] && s.size < 60e6) files.push(p); } };
walk(root);
const kinds = new Map<string, number>();
/** The first real difference (a field that is undefined on one side and absent on the other is none), or "undef". */
function first(a: any, b: any, at: string): string {
  if (Object.is(a, b)) return "undef";
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return `${at}: ${String(JSON.stringify(a)).slice(0, 50)} | ${String(JSON.stringify(b)).slice(0, 50)}`;
  if (a.constructor && b.constructor && a.constructor !== b.constructor) return `${at} type ${a.constructor?.name} | ${b.constructor?.name}`;
  if (a instanceof Map || a instanceof Set) return first([...a], [...b], at + "()");
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const r = first(a[k], b[k], Array.isArray(a) ? `${at}[${k}]` : `${at}.${k}`); if (r !== "undef") return r; }
  return "undef";
}
const tot: Record<string, { n: number; diff: number; bytes: number; ts: number; w: number; slow: number }> = {};
for (const f of files) {
  const e = extname(f).toLowerCase(); const [w, t] = by[e]; const b = new Uint8Array(readFileSync(f));
  const go = (fn: (b: Uint8Array) => unknown): [unknown, number] => { const t0 = performance.now(); let r; try { r = fn(b); } catch (x) { r = "ERR " + (x as Error).message; } return [r, performance.now() - t0]; };
  const [a, ta] = go(w); const [c, tc] = go(t);
  const o = (tot[e] ??= { n: 0, diff: 0, bytes: 0, ts: 0, w: 0, slow: 0 }); o.n++; o.bytes += b.length; o.ts += tc; o.w += ta; if (ta > tc * 1.2 && ta - tc > 5) { o.slow++; console.log("slow", basename(f), b.length, ta.toFixed(0), tc.toFixed(0)); }
  if (!isDeepStrictEqual(a, c)) { const why = first(a, c, ""); const k = e + " " + why.replace(/\[\d+\]/g, "[]").slice(0, 150); kinds.set(k, (kinds.get(k) ?? 0) + 1); if (!why.startsWith("undef")) o.diff++; }
}
console.table(tot);
console.log([...kinds].map(([k,n])=>n+"  "+k).join("\n"));
const bad = Object.values(tot).reduce((n, o) => n + o.diff, 0);
if (bad) throw new Error(`${bad} files read differently`);
console.log(`ok, ${files.length} files read the same`);
