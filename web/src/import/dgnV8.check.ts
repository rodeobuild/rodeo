// Checks the MicroStation V8 design file reader (dgnV8.ts, through cadkit-wasm) under Node. Run from web/:
//   npx tsx src/import/dgnV8.check.ts
// Without any environment variable it checks what needs no real file: a V8 file is recognised by its
// compound-file signature, a damaged one is refused with an error (cadkit's, not a crash), a V7 file is not
// taken for a V8 one, and the V7 reader points a V8 file at the V8 reader. Nothing is read from disk.
//
// With DGN_SAMPLES set to a folder, it also walks the .dgn, .cel and .dgnlib files in it that are V8 and
// prints one row per file: cadkit's application, units, models, levels and top-level elements; the leaf
// entities by kind as cadkit holds them (inserts opened, groups emptied) and as the DXF route gives them;
// the extent of each; the texts each holds; the skipped counts; and the time and wasm memory the read takes.
// The walk needs files and prints, it never fails: where the two routes disagree (the texts, say) the row
// says DIFFER, and the DXF route is expected to lose what the ledger names, not to invent anything.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDgn } from "./dgn.ts";
import { deflateSync } from "node:zlib";
import { isDgnV8, loadCadkit, readDgnV8 } from "./dgnV8.ts";
import { inflateZlibHead, readDgnV8Revision, revisionOfInflated } from "./dgnV8Header.ts";
import type { DxfDrawing, DxfEntity } from "./dxf.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A compound file's header (the signature and zeros): recognised as one, with no streams to read. */
function emptyCompound(): Uint8Array {
  const b = new Uint8Array(1024);
  b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  return b;
}

// ---- what needs no file ----------------------------------------------------------------------------

{
  const v7Like = new Uint8Array(1536);
  v7Like[0] = 0x00;
  check(!isDgnV8(v7Like), "a V7 element stream is not taken for a V8 file");
  check(!isDgnV8(new Uint8Array(100)), "a file too short for a compound header is not a V8 file");
  check(isDgnV8(emptyCompound()), "a compound-file signature is recognised as a V8 file");
}

{
  const cad = await loadCadkit();
  check(cad.detect(emptyCompound()) === undefined, "cadkit does not recognise an empty compound file as a DGN");
  let msg = "";
  try {
    await readDgnV8(emptyCompound());
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
  }
  check(msg.length > 0 && msg.includes("not a MicroStation V8 design file"), `an empty compound file is refused with a message (${msg.slice(0, 80)})`);
}

{
  let msg = "";
  try {
    parseDgn(emptyCompound());
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
  }
  check(msg.includes("readDgnV8"), "the V7 reader names the V8 reader for a V8 file");
}

{
  // the revision sits at byte 280 of the inflated Dgn~H stream, as a little-endian u32
  const inflated = new Uint8Array(1576);
  new DataView(inflated.buffer).setUint32(280, 104, true);
  check(revisionOfInflated(inflated) === 104, "the revision is the u32 at byte 280 of the inflated Dgn~H stream");
  check(revisionOfInflated(new Uint8Array(200)) === null, "a Dgn~H stream too short to hold a revision gives none");
  // a Dgn~H stream is zlib data followed by padding: the head reads, and the padding is not an error
  const zlib = deflateSync(inflated);
  const padded = new Uint8Array(zlib.length + 64);
  padded.set(zlib, 0);
  padded.fill(0xa5, zlib.length);
  const head = await inflateZlibHead(padded, 284);
  check(head.length >= 284 && revisionOfInflated(head) === 104, "a zlib stream followed by padding inflates to at least its head, with the revision");
  let damaged = false;
  try {
    await inflateZlibHead(new Uint8Array([0x78, 0x9c, 0x01, 0x02]), 284);
  } catch {
    damaged = true;
  }
  check(damaged, "damaged zlib data is refused, not read as a revision");
  check((await readDgnV8Revision(emptyCompound())) === null, "a compound file with no Dgn~H stream states no revision");
}

// ---- real files, when a folder is given ------------------------------------------------------------

type Kinds = Record<string, number>;
/** A cadkit entity as the walk reads it: its kind (with its own fields), its colour and its layer. */
interface Leaf {
  readonly kind: { type: string } & Record<string, unknown>;
  readonly color: { type: string; r?: number; g?: number; b?: number };
  readonly layer?: string | null;
}
const add = (m: Kinds, k: string, n = 1): void => {
  m[k] = (m[k] ?? 0) + n;
};
const fmtKinds = (m: Kinds): string =>
  Object.entries(m)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, n]) => `${k}:${n}`)
    .join(" ") || "none";

/** DXF entity types grouped the way cadkit's kinds are. */
function dxfKind(e: DxfEntity): string {
  switch (e.type) {
    case "POINT":
      return "point";
    case "LINE":
      return "line";
    case "LWPOLYLINE":
    case "POLYLINE":
    case "SPLINE":
      return "polyline";
    case "CIRCLE":
      return "circle";
    case "ARC":
      return "arc";
    case "ELLIPSE":
      return "ellipse";
    case "TEXT":
    case "MTEXT":
      return "text";
    default:
      return e.type.toLowerCase();
  }
}

/** A bounding box of the drawing's points, from its entities' own coordinates (arcs by their centre and radius). */
function dxfExtent(d: DxfDrawing): string {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const put = (x: number, y: number, z = 0): void => {
    for (const [i, v] of [x, y, z].entries()) {
      if (v < lo[i]) lo[i] = v;
      if (v > hi[i]) hi[i] = v;
    }
  };
  for (const e of d.entities) {
    const s = e.shape;
    switch (s.kind) {
      case "point":
        put(s.at.x, s.at.y, s.z ?? 0);
        break;
      case "line":
        put(s.a.x, s.a.y, s.z?.[0] ?? 0);
        put(s.b.x, s.b.y, s.z?.[1] ?? 0);
        break;
      case "polyline":
        s.points.forEach((p, i) => put(p.x, p.y, s.z?.[i] ?? 0));
        break;
      case "text":
        put(s.at.x, s.at.y);
        break;
      case "arc":
        put(s.center.x - s.radius, s.center.y - s.radius);
        put(s.center.x + s.radius, s.center.y + s.radius);
        break;
      default:
        break;
    }
  }
  if (!Number.isFinite(lo[0])) return "empty";
  return `${lo.map((v) => v.toFixed(2)).join(",")} .. ${hi.map((v) => v.toFixed(2)).join(",")}`;
}

/** A colour's hex from its channels. */
const hex = (r: number, g: number, b: number): string => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** A set's members, sorted and joined, for a row (at most a few, then a count). */
const listed = (set: Set<string>): string => {
  const a = [...set].sort();
  return a.length <= 6 ? a.join(" ") : `${a.slice(0, 6).join(" ")} (+${a.length - 6})`;
};

const samples = process.env.DGN_SAMPLES;
if (samples) {
  const cad = await loadCadkit();
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return walk(p);
      return /\.(dgn|cel|dgnlib)$/i.test(n) ? [p] : [];
    });
  for (const file of walk(samples).sort()) {
    const name = file.slice(samples.length + 1);
    const bytes = new Uint8Array(readFileSync(file));
    if (!isDgnV8(bytes)) continue;
    try {
      const t0 = performance.now();
      const { drawing: d, info } = await readDgnV8(bytes);
      const ms = Math.round(performance.now() - t0);
      const mem = (cad.memoryBytes() / (1024 * 1024)).toFixed(0);

      // cadkit's own leaves: inserts opened into their parts, groups and text nodes emptied to their members
      const doc = cad.read(bytes);
      const leaves: Kinds = {};
      const texts: string[] = [];
      const cadColours = new Set<string>();
      const cadLayers = new Set<string>();
      let cadExtent = "";
      try {
        const flat = doc.clone();
        flat.explodeInserts();
        const walkEntities = (list: readonly Leaf[]): void => {
          for (const ent of list) {
            const k = ent.kind;
            if (k.type === "group") {
              walkEntities((k.children as unknown as Leaf[]) ?? []);
              continue;
            }
            add(leaves, k.type);
            if (ent.color.type === "rgb") cadColours.add(hex(ent.color.r ?? 0, ent.color.g ?? 0, ent.color.b ?? 0));
            else cadColours.add(ent.color.type);
            cadLayers.add(ent.layer ?? "0");
            if (k.type === "text") texts.push(String(k.value));
            if (k.type === "m_text") texts.push(String(k.plain));
          }
        };
        // a model's entities come in pages (cadkit's output limit per page), so every page is read
        for (const m of flat.models()) {
          let offset: number | null = 0;
          while (offset !== null) {
            const page = flat.entities(m.index, { offset, limit: 20000, maxOutputBytes: 64 << 20 });
            walkEntities(page.entities.map((p) => p.entity as unknown as Leaf));
            offset = page.next;
          }
        }
        const bb = flat.bbox(0);
        cadExtent = bb ? `${bb.min.map((v: number) => v.toFixed(2)).join(",")} .. ${bb.max.map((v: number) => v.toFixed(2)).join(",")}` : "empty";
        flat.free();
      } finally {
        doc.free();
      }

      // the DXF route: its entities by kind, and its texts
      const dxfKinds: Kinds = {};
      const dxfTexts: string[] = [];
      const dxfColours = new Set<string>();
      const dxfLayers = new Set<string>();
      for (const e of d.entities) {
        add(dxfKinds, dxfKind(e));
        dxfColours.add(`#${e.style.color.toString(16).padStart(6, "0")}`);
        dxfLayers.add(e.layer);
        if (e.shape.kind === "text") dxfTexts.push(e.shape.text);
      }
      const sameTexts = JSON.stringify([...texts].sort()) === JSON.stringify([...dxfTexts].sort());
      const leafTotal = Object.entries(leaves).filter(([k]) => k !== "group" && k !== "unknown").reduce((n, [, v]) => n + v, 0);
      const dxfTotal = d.entities.length;
      const skipped = JSON.stringify(d.skipped);
      console.log(
        `row ${name} | ${info.application ?? "no application"} | revision ${info.revision ?? "none"} | ${info.metersPerUnit ?? "no"} m/unit | ${info.is3d ? "3D" : "2D"} | models ${info.models} levels ${info.levels} top ${info.elements} | cadkit leaves ${leafTotal} [${fmtKinds(leaves)}] | DXF ${dxfTotal} [${fmtKinds(dxfKinds)}] meshes ${d.meshes.length} | texts ${texts.length}/${dxfTexts.length} ${sameTexts ? "same" : "DIFFER"} | extent cadkit ${cadExtent} | DXF ${dxfExtent(d)} | colours cadkit ${listed(cadColours)} DXF ${listed(dxfColours)} | layers cadkit ${listed(cadLayers)} DXF ${listed(dxfLayers)} | skipped ${skipped} | cadkit warnings ${info.warnings.length} | ${ms} ms, wasm ${mem} MB`,
      );
    } catch (e) {
      console.log(`row ${name} | ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures === 0 ? "all dgn V8 checks passed" : `${failures} dgn V8 check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
