// Checks qr.wasm's hyperlinkQr points (op 2 in ../rust/src/hyperlink.rs) against hyperlinkShapes.ts's TypeScript
// hyperlinkQrTs: the same points to the bit, the same message for a text too long for any version, and the routed
// hyperlinkQr the same drawing. Run from web/:
//   npx tsx packages/qr/src/hyperlinkShapesWasm.check.ts </dev/null
// On 1,200 made-up texts (seeded: short and up to the longest one, ASCII, Unicode, lone surrogates) at widths from
// 0.001 to 500 mm, the error answers, and a typical link timed both ways. `npx tsx scripts/rust.ts check` makes sure
// qr.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { hyperlinkQr, hyperlinkQrTs, QUIET_MODULES, type HyperlinkDrawing } from "./hyperlinkShapes.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../qr.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `qr.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const TOO_LONG = "That's too long for a QR code: it holds up to 2,331 bytes.";

let seed = 0x2545f491;
const rand = (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pieces: (() => string)[] = [
  () => String.fromCharCode(0x21 + Math.floor(rand() * 94)),
  () => String.fromCharCode(0xc0 + Math.floor(rand() * 0x3f)),
  () => String.fromCharCode(0x4e00 + Math.floor(rand() * 0x5000)),
  () => String.fromCodePoint(0x1f300 + Math.floor(rand() * 0x300)),
  () => String.fromCharCode(0xd800 + Math.floor(rand() * 0x800)),
];

/** the module's points, as the TypeScript's drawing would hold them, with its back square from the TypeScript */
function fromModule(text: string, width: number, ts: HyperlinkDrawing): HyperlinkDrawing {
  const flat = wasm.strict(2, [new TextEncoder().encode(text), width, QUIET_MODULES]) as Float64Array;
  const dark: { x: number; y: number }[] = [];
  for (let i = 1; i < flat.length; i += 2) dark.push({ x: flat[i]!, y: flat[i + 1]! });
  return { links: [], texts: [], qr: { back: ts.qr!.back, dark } };
}

let compared = 0;
let firstDiff = "";
for (let t = 0; t < 1200; t++) {
  const len = t < 1100 ? Math.floor(rand() * rand() * 300) : Math.floor(rand() * 2331);
  let text = "";
  for (let i = 0; i < len; i++) text += rand() < 0.8 ? String.fromCharCode(0x21 + Math.floor(rand() * 94)) : pieces[Math.floor(rand() * pieces.length)]!();
  const width = t % 7 === 0 ? 0.001 + rand() * 0.5 : 0.001 + rand() * 500;
  const ts = hyperlinkQrTs(text, width);
  compared++;
  // an empty text is refused before the module is asked (the early return both sides share)
  if (!text) {
    if (differ(hyperlinkQr(text, width), ts) && !firstDiff) firstDiff = "an empty text: routed answer differs";
    continue;
  }
  const flat = wasm.strict(2, [new TextEncoder().encode(text), width, QUIET_MODULES]) as Float64Array;
  if (flat[0] === 0) {
    if (ts !== TOO_LONG && !firstDiff) firstDiff = `module says too long, TypeScript gave ${JSON.stringify(ts).slice(0, 80)}`;
    continue;
  }
  if (typeof ts === "string") {
    if (!firstDiff) firstDiff = `TypeScript says "${ts}", module drew it`;
    continue;
  }
  const d = differ(fromModule(text, width, ts), ts);
  if (d && !firstDiff) firstDiff = `${d}\n     at width ${width}, ${text.length} chars`;
  // the routed export draws the same
  const routed = hyperlinkQr(text, width);
  const dr = differ(routed, ts);
  if (dr && !firstDiff) firstDiff = `routed: ${dr}`;
}
check(compared >= 1000, `${compared.toLocaleString("en")} texts compared, each point to the bit`);
check(firstDiff === "", `the module's points and the routed drawing are the TypeScript's${firstDiff ? `: ${firstDiff}` : ""}`);

// the answers for a text that isn't there, a width that isn't over 0, and a text too long for any version
check(hyperlinkQr("", 20) === hyperlinkQrTs("", 20) && hyperlinkQr("", 20) === "Enter the text or URL the QR code holds.", "an empty text is refused the same way");
check(hyperlinkQr("a", 0) === hyperlinkQrTs("a", 0) && hyperlinkQr("a", 0) === "Set the QR code's image width over 0.", "a width of 0 is refused the same way");
check(hyperlinkQr("a", Number.NaN) === hyperlinkQrTs("a", Number.NaN), "a width of NaN is refused the same way");
const long = "x".repeat(2332);
check(hyperlinkQr(long, 20) === TOO_LONG && hyperlinkQrTs(long, 20) === TOO_LONG, "a text too long for any version gives the message both ways");
const flatLong = wasm.strict(2, [new TextEncoder().encode(long), 20, QUIET_MODULES]) as Float64Array;
check(flatLong.length === 1 && flatLong[0] === 0, "the module answers [0] for a text too long for any version");

// a typical link: the TypeScript against the module, warm, best of five of 100 calls
const timeIt = (f: () => unknown): number => {
  let best = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) f();
    best = Math.min(best, (performance.now() - t0) / 100);
  }
  return best;
};
const typical = "https://rodeo.build/en/drawings/site-plan-rev3?from=hyperlink&page=2";
const tsMs = timeIt(() => hyperlinkQrTs(typical, 30));
const rustMs = timeIt(() => hyperlinkQr(typical, 30));
console.log(`time  a ${typical.length}-byte link at 30 mm: TypeScript ${tsMs.toFixed(3)} ms, module ${rustMs.toFixed(3)} ms per drawing (warm, best of 5 x 100)`);

console.log(failures ? `\n${failures} failed` : "\nall checks pass");
process.exit(failures ? 1 : 0);
