// Checks that the whole model's answer, written part by part through value.rs's Writer (operation 464, and 465 when the
// project's library has pictures), is to_bytes's very bytes: the same run with `valueAnswer` builds the model as one Value,
// which the module's call encodes with to_bytes. Byte for byte, on every public project (the answer's raw bytes, read from
// the module's memory before any decode), with a count of the strings the answer keeps (tags 21 and 22: strings of 4 to
// 1,024 bytes met again past the answer's first 64), so a run shows the kept-string table in play.
// The pictures are a stub (no canvas in Node), the same on both runs: each fill's colour a sum of its bytes, each texture
// image its bytes as they are.
// The projects are under ARCHICAD_SAMPLES (folders separated by ":"; default the public Archicad projects under
// ~/Desktop/openvwx-scratch/version-samples/pln, plan and format-teams/shots/batch29-ac30); without any the check says so and exits 0.
// Run from web/: node --expose-gc --max-old-space-size=12000 --import tsx packages/archicad/src/archicadWholeBytesWasm.check.ts </dev/null

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { decodeValue, encodeValue, wasmImports } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { paletteOf, paletteTable } from "./model.ts";
import { ARCHICAD_CLASSES } from "./read.ts";
import { LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { ROUTE_MAX_BYTES } from "./buildingRoute.ts";

const WANTED = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];
const gc = (globalThis as { gc?: () => void }).gc ?? (() => undefined);

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const ROOTS = (process.env.ARCHICAD_SAMPLES ?? ["version-samples/pln", "version-samples/plan", "format-teams/shots/batch29-ac30"].map((d) => join(homedir(), "Desktop/openvwx-scratch", d)).join(":")).split(":").filter((d) => existsSync(d));
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln|tpl)$/i.test(name)) out.push(p);
  }
  return out;
}
const projects = ROOTS.flatMap(filesUnder)
  .map((path) => ({ path, name: path.split("/").pop()!, size: statSync(path).size }))
  .filter((p) => p.size <= ROUTE_MAX_BYTES)
  .sort((a, b) => a.size - b.size);
if (!projects.length) {
  console.log(`skipped: no public projects under ${ROOTS.join(", ") || "ARCHICAD_SAMPLES"}`);
  process.exit(0);
}

// ---- the module, called directly: the answer's raw bytes ------------------------------------------------------------------
interface Exports {
  memory: WebAssembly.Memory;
  rodeo_alloc(n: number): number;
  rodeo_call(op: number, p: number, n: number): number;
  rodeo_out_ptr(): number;
  rodeo_out_len(): number;
}
const { instance } = await WebAssembly.instantiate(readFileSync(new URL("../archicad.wasm", import.meta.url)), wasmImports());
const e = instance.exports as unknown as Exports;
function raw(op: number, input: unknown): Uint8Array {
  const bytes = encodeValue(input);
  const p = e.rodeo_alloc(bytes.length) >>> 0;
  new Uint8Array(e.memory.buffer, p, bytes.length).set(bytes);
  const status = e.rodeo_call(op, p, bytes.length);
  const out = new Uint8Array(e.memory.buffer, e.rodeo_out_ptr() >>> 0, e.rodeo_out_len() >>> 0).slice();
  if (status !== 0) throw new Error(`operation ${op} gave status ${status}: ${new TextDecoder().decode(out.subarray(0, 300))}`);
  return out;
}

/** Where two byte runs first differ (-1 when they are the same). */
function firstDiff(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

/**
 * The strings the answer keeps, as value.rs's KeptStrs decides in the order the value is written (keys aside): past the
 * first KEEP_AFTER (64) strings, one of 4 to 1,024 bytes goes in full, then kept (21), then by number (22). Counted from the
 * decoded answer without the slot table's evictions, so a little over what the bytes hold: enough to show the table in play.
 */
function keptCount(v: unknown): { strings: number; kept: number; again: number } {
  const enc = new TextEncoder();
  const seen = new Map<string, number>();
  let strings = 0, kept = 0, again = 0;
  const walk = (x: unknown): void => {
    if (typeof x === "string") {
      strings++;
      const n = enc.encode(x).length;
      if (strings <= 64 || n < 4 || n > 1024) return;
      const c = (seen.get(x) ?? 0) + 1;
      seen.set(x, c);
      if (c === 2) kept++;
      else if (c > 2) again++;
    } else if (Array.isArray(x)) for (const y of x) walk(y);
    else if (x instanceof Map) for (const [k, y] of x) (walk(k), walk(y));
    else if (x && typeof x === "object" && !ArrayBuffer.isView(x)) for (const y of Object.values(x)) walk(y);
  };
  walk(v);
  return { strings, kept, again };
}

type PictureFile = { key: string; mime: string; bytes: Uint8Array; fill: boolean; texture: boolean };

/** The stub pictures for 465's input, from 464's pictureFiles. */
function picturesInput(files: PictureFile[]): unknown {
  const nearest = paletteOf(openVwx(blankDrawing("mm")));
  const imageFills = files.filter((f) => f.fill).map((f) => {
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < f.bytes.length; i += 97) {
      r += f.bytes[i]!;
      g += f.bytes[i]! * 3;
      b += f.bytes[i]! * 7;
    }
    return { key: f.key, fill: nearest({ r: r % 256, g: g % 256, b: b % 256 }) };
  });
  const textureImages = files.filter((f) => f.texture).map((f) => ({
    key: f.key,
    image: { image: f.bytes, mime: f.mime, width: 1, height: 1, color: [f.bytes.length % 256, 64, 128], previews: { large: f.bytes, small: f.bytes } },
  }));
  return { imageFills, textureImages };
}

function same(label: string, streamed: Uint8Array, valued: Uint8Array): void {
  const at = firstDiff(streamed, valued);
  check(at < 0, `${label}: the Writer's ${streamed.length.toLocaleString("en")} bytes ${at < 0 ? "are to_bytes's" : `differ from to_bytes's ${valued.length.toLocaleString("en")}, first at byte ${at}`}`);
}

const palette = paletteTable(openVwx(blankDrawing("mm")));
let compared = 0, pictureRuns = 0, keptTotal = 0;
for (const p of projects) {
  const file = new Uint8Array(readFileSync(p.path));
  const input = { wanted: WANTED, file, palette, pictures: true };
  gc();
  const first = raw(464, input);
  const firstValue = decodeValue(first) as { pictureFiles?: PictureFile[] };
  let streamed: Uint8Array;
  let valued: Uint8Array;
  let label: string;
  if (firstValue.pictureFiles) {
    // the picture run: 464 answers the files (no model yet) and 465 writes the model; the same pictures on both runs
    const pics = picturesInput(firstValue.pictureFiles);
    streamed = raw(465, pics);
    const again = decodeValue(raw(464, { ...input, valueAnswer: true })) as { pictureFiles?: unknown[] };
    check(!!again.pictureFiles, `${p.name}: with valueAnswer 464 answers the picture files too`);
    valued = raw(465, pics);
    label = `${p.name} (${(p.size / 1048576).toFixed(1)} MB) op 465, ${firstValue.pictureFiles.length} pictures`;
    pictureRuns++;
  } else {
    streamed = first;
    valued = raw(464, { ...input, valueAnswer: true });
    label = `${p.name} (${(p.size / 1048576).toFixed(1)} MB) op 464`;
  }
  same(label, streamed, valued);
  const k = keptCount(decodeValue(streamed));
  console.log(`     ${k.strings.toLocaleString("en")} strings, about ${k.kept.toLocaleString("en")} kept (21) and ${k.again.toLocaleString("en")} by number (22)`);
  keptTotal += k.kept;
  compared++;
}
check(pictureRuns > 0, `a project with pictures ran through 465 (${pictureRuns})`);
check(keptTotal > 0, `the kept-string table was in play (about ${keptTotal.toLocaleString("en")} strings kept across the answers)`);
console.log(`${compared} projects compared byte for byte, ${pictureRuns} through 465`);
console.log(failures ? `${failures} failure(s)` : "all ok");
process.exit(failures ? 1 : 0);
