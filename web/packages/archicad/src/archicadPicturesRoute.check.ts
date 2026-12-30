// Checks the whole-file route with pictures decoded (buildingRoute.ts: operation 464 answers the library's picture files and keeps
// its run, operation 465 finishes it with the decoded pictures) against the TypeScript path with the same pictures:
// - the model to the bit (differ), with each drawing and view item's drawing order, on every public project that holds pictures
//   an image fill or a surface texture names (listed), and the module's answer wherever it answers;
// - the run is kept while the pictures are decoded (wasm.held() is 1 after the first call) and finished by 465 (0 after);
//   a waiting run is let go by the next 464 (held 0 after a 464 that takes no pictures);
// - timings (ROUTE_FIRSTS fresh processes a side, default 3; 0 for none): the first call and the warm one, the routed path with
//   the decoder and the TypeScript with the same decoder. Node has no canvas, so the decoder is a stub: both sides run it, so the
//   numbers compare the module's work with the TypeScript's, not the browser's decode.
// The decoder is a stub (no canvas in Node): each picture's colour is a sum of its bytes, its texture image is its bytes as they are.
// The projects are under ARCHICAD_SAMPLES (folders separated by ":"; default the public Archicad projects under
// ~/Desktop/openvwx-scratch/version-samples/pln, plan and format-teams/shots/batch29-ac30); without any the check says so and exits 0.
// Run from web/: node --expose-gc --max-old-space-size=12000 --import tsx packages/archicad/src/archicadPicturesRoute.check.ts </dev/null

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { drawOrderOf } from "@rodeo.build/vwx/drawOrder";
import { archicadBuilding, type ArchicadModel } from "./building.ts";
import { archicadBuildingOfFile } from "./buildingRoute.ts";
import { imageFillKeys, libraryImages, textureKeys } from "./imageColors.ts";
import { type ArchicadPictures, paletteOf, paletteTable } from "./model.ts";
import { withPartPictures } from "./partPictures.ts";
import { ARCHICAD_CLASSES, readArchicad } from "./read.ts";
import { LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { wasm } from "./wasm.ts";

const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const WARM = 5;
const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => undefined);
const WANTED = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];

/** The stub decoder: a picture's colour is its bytes' sums (every 97th byte), its texture image the bytes as they are. */
let decoded = 0;
const stub: ArchicadPictures = {
  async imageFillColors(files) {
    decoded += files.size;
    const out = new Map<string, { r: number; g: number; b: number }>();
    for (const [key, f] of files) {
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < f.bytes.length; i += 97) {
        r += f.bytes[i]!;
        g += f.bytes[i]! * 3;
        b += f.bytes[i]! * 7;
      }
      out.set(key, { r: r % 256, g: g % 256, b: b % 256 });
    }
    return out;
  },
  async surfaceTextureImages(files) {
    decoded += files.size;
    const out = new Map<string, never>();
    for (const [key, f] of files) {
      const color: [number, number, number] = [f.bytes.length % 256, 64, 128];
      out.set(key, { image: f.bytes, mime: f.mime, width: 1, height: 1, color, previews: { large: f.bytes, small: f.bytes } } as never);
    }
    return out;
  },
};
const palette = () => paletteOf(openVwx(blankDrawing("mm")));

/** The TypeScript path with the stub's pictures: readArchicad, then archicadBuilding with the decoded pictures. */
async function tsModel(bytes: Uint8Array, name: string): Promise<ArchicadModel> {
  const r = await readArchicad(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length);
  const imageColors = await stub.imageFillColors(libraryImages(r, imageFillKeys(r)));
  const textureImages = await stub.surfaceTextureImages(libraryImages(r, textureKeys(r)));
  // and, as the program does after it, the pictures the library's parts show (photo trees and people)
  return withPartPictures(archicadBuilding(r, name, palette(), imageColors, textureImages), () => r.library ?? [], stub);
}

/** The routed path with the stub's pictures: archicadBuildingOfFile (null when the module hands the file back). */
async function routedModel(bytes: Uint8Array, name: string): Promise<ArchicadModel | null> {
  return archicadBuildingOfFile(bytes, name, paletteTable(openVwx(blankDrawing("mm"))), { decoder: stub, paletteOf: palette() });
}

// ---- a child: one side on one file, its first call and then warm --------------------------------------------------------
if (process.argv[2] === "--child") {
  const [path, side] = process.argv.slice(3);
  await wasm.use(await WebAssembly.compile(wasmBytes));
  const bytes = new Uint8Array(readFileSync(path!));
  const name = path!.split("/").pop()!;
  const run = side === "module" ? routedModel : tsModel;
  const once = async (): Promise<number> => {
    gc();
    const t = performance.now();
    await run(bytes, name);
    return performance.now() - t;
  };
  const first = await once();
  let warm = Infinity;
  for (let i = 0; i < WARM; i++) warm = Math.min(warm, await once());
  console.log(JSON.stringify({ first, warm, arrayBuffers: process.memoryUsage().arrayBuffers }));
  process.exit(0);
}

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
  .sort((a, b) => a.size - b.size);
if (!projects.length) {
  console.log(`skipped: no public projects under ${ROOTS.join(", ") || "ARCHICAD_SAMPLES"}`);
  process.exit(0);
}

await wasm.use(await WebAssembly.compile(wasmBytes));
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

/** Each drawing and view item's drawing order, in the model's order (null for none). */
function orders(m: ArchicadModel): unknown {
  return [m.drawing.map((it) => drawOrderOf(it) ?? null), m.views.map((v) => v.items.map((it) => drawOrderOf(it) ?? null))];
}

// ---- the run's life: kept while the pictures are decoded, finished by 465, let go by the next 464 -----------------------
{
  const bytes = new Uint8Array(readFileSync(projects.at(-1)!.path));
  const input = { wanted: WANTED, file: bytes, palette: paletteTable(openVwx(blankDrawing("mm"))) };
  const first = wasm.strict(464, { ...input, pictures: true }) as { pictureFiles?: unknown[] };
  if (first.pictureFiles) {
    check(wasm.held() === 1, `${projects.at(-1)!.name}: 464 answers the picture files and keeps its run (held ${wasm.held()})`);
    wasm.strict(464, { ...input, pictures: false });
    check(wasm.held() === 0, `a 464 that takes no pictures lets the waiting run go (held ${wasm.held()})`);
  } else {
    console.log(`skip: ${projects.at(-1)!.name} has no pictures to keep a run for`);
  }
}

// ---- the answers --------------------------------------------------------------------------------------------------------
const withPictures: string[] = [];
for (const p of projects) {
  const bytes = new Uint8Array(readFileSync(p.path));
  const before = decoded;
  const mod = await routedModel(bytes, p.name);
  const took = decoded - before;
  if (took > 0) withPictures.push(p.name);
  if (!mod) {
    // a file handed back is the TypeScript's from the start; one that answered its pictures and then came to nothing lost its run
    check(took === 0, `${p.name}: handed back before its pictures were decoded, not after (${took} decoded)`);
    console.log(`note ${p.name} (${(p.size / 1048576).toFixed(1)} MB): the module hands it back; the TypeScript path reads it`);
    continue;
  }
  check(wasm.held() === 0, `${p.name}: the run is finished (held ${wasm.held()})`);
  const ts = await tsModel(bytes, p.name);
  const d = differ(mod, ts) || differ(orders(mod), orders(ts));
  check(!d, `${p.name} (${(p.size / 1048576).toFixed(1)} MB, ${took} pictures decoded): the routed model with pictures is the TypeScript's (${ts.walls.length} walls, ${ts.drawing.length} drawn, ${ts.materials.filter((m) => m.texture).length} textured materials)${d ? `; first difference ${d.slice(0, 300)}` : ""}`);
}
console.log(`projects with pictures: ${withPictures.length ? withPictures.join(", ") : "none"}`);

// ---- the timings, each side in fresh processes --------------------------------------------------------------------------
if (FIRSTS > 0) {
  const self = fileURLToPath(import.meta.url);
  const child = (path: string, side: string) => JSON.parse(execFileSync(process.execPath, ["--expose-gc", "--max-old-space-size=12000", "--import", "tsx", self, "--child", path, side], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 20 }).trim().split("\n").pop()!) as { first: number; warm: number; arrayBuffers: number };
  const rows = ["| project | size | with pictures | TypeScript first | routed first | TypeScript warm | routed warm | routed arrayBuffers MB |", "|---|---|---|---|---|---|---|---|"];
  for (const p of projects.filter((q) => withPictures.includes(q.name))) {
    const best = { ts: { first: Infinity, warm: Infinity }, module: { first: Infinity, warm: Infinity, arrayBuffers: 0 } };
    for (let i = 0; i < FIRSTS; i++) {
      for (const side of ["ts", "module"] as const) {
        const t = child(p.path, side);
        best[side].first = Math.min(best[side].first, t.first);
        best[side].warm = Math.min(best[side].warm, t.warm);
        if (side === "module") best.module.arrayBuffers = Math.max(best.module.arrayBuffers, t.arrayBuffers);
      }
    }
    rows.push(`| ${p.name} | ${(p.size / 1048576).toFixed(1)} MB | yes | ${best.ts.first.toFixed(0)} | ${best.module.first.toFixed(0)} | ${best.ts.warm.toFixed(0)} | ${best.module.warm.toFixed(0)} | ${(best.module.arrayBuffers / 1048576).toFixed(0)} |`);
  }
  console.log(rows.join("\n"));
}

console.log(failures ? `${failures} FAILED` : "all ok");
process.exit(failures ? 1 : 0);
