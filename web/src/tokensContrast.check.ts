// Checks the text tokens of src/tokens.css against the surfaces they sit on, in every theme block, to WCAG AA (4.5 to 1
// for text). Run from web/: npx tsx src/tokensContrast.check.ts. Reads the file as text: a declaration is the last one in
// its block, and a var() reference resolves within the block that holds it.

import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

function luminance(c: readonly number[]): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

function ratio(a: readonly number[], b: readonly number[]): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function parse(v: string): { c: number[]; a: number } | null {
  const t = v.trim();
  if (t.startsWith("#")) {
    const h = t.length === 4 ? [...t.slice(1)].map((x) => x + x).join("") : t.slice(1);
    return { c: [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)), a: 1 };
  }
  const m = t.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(",").map((s) => parseFloat(s));
  return { c: p.slice(0, 3), a: p[3] ?? 1 };
}

const TEXT = ["text", "text-soft", "text-2", "text-3"];
const SURFACES = ["base", "chrome", "surface-2", "surface", "surface-3", "viewport"];

// the blocks that set the Rodeo 2 tokens for the dark and light themes (the Work Like layouts keep the values they were tuned on)
const blocks = [...css.matchAll(/(:root[^{}]*)\{([^{}]*)\}/g)]
  .map((m) => ({ sel: m[1].trim(), body: m[2] }))
  .filter((b) => /^:root(\[data-theme="light"\])?$/.test(b.sel) || /^:root\[data-theme="system"\]$/.test(b.sel));

let failures = 0;
let checked = 0;
for (const b of blocks) {
  const vars: Record<string, string> = {};
  for (const m of b.body.matchAll(/--([\w-]+):\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
  const get = (name: string, depth = 0): { c: number[]; a: number } | null => {
    const v = vars[name];
    if (!v || depth > 5) return null;
    const ref = v.match(/^var\(--([\w-]+)\)$/);
    return ref ? get(ref[1], depth + 1) : parse(v);
  };
  for (const s of SURFACES) {
    const bg = get(s);
    if (!bg) continue;
    for (const t of TEXT) {
      const fg0 = get(t);
      if (!fg0) continue;
      // a translucent text colour is laid over the surface it sits on
      const fg = fg0.a < 1 ? { c: fg0.c.map((x, i) => x * fg0.a + bg.c[i] * (1 - fg0.a)), a: 1 } : fg0;
      const r = ratio(fg.c, bg.c);
      checked++;
      if (r < 4.5) {
        failures++;
        console.log(`FAIL ${b.sel} --${t} on --${s}: ${r.toFixed(2)} to 1`);
      }
    }
  }
}
console.log(`${checked} text and surface pairs checked, ${failures} below 4.5 to 1`);
if (checked === 0) failures++;
process.exitCode = failures > 0 ? 1 : 0;
