// Checks the converter end to end under Node. Run from web/:
//   npx tsx src/convert/check.ts
// Every format Rodeo writes is written from the fixture drawing and read back, so units, up axes and
// extents must survive the trip; then the DXF class layers, the placers' own rules, the errors readAny
// gives, the converter pages against the format table and, where the machine has them, the sample
// drawing and folders of public files. Sample files are read through a copy and never written.

import "./node.ts";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportDxf } from "@rodeo.build/dxf/write";
import { exportPdf } from "@rodeo.build/pdf/write";
import { parseDxf } from "@rodeo.build/dxf/read";
import { openPdf } from "@rodeo.build/pdf/read";
import { decodePng } from "@rodeo.build/codecs";
import { decodePicture } from "@rodeo.build/vwx/pictureRaster";
import { encodePng } from "@rodeo.build/codecs";
import { describe, formatById, formats, formatOfName, readAny, summaryLine, writeAs, type ReadOptions } from "./index.ts";
import { fixtureDrawing } from "./fixture.ts";
import { placeDxf, placePage } from "./place.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1): boolean => Math.abs(a - b) <= tol;

/** The first design layer of a blank drawing, where a placer puts what it reads. */
function designLayer(s: ReturnType<typeof openVwx>): string {
  const layer = s.doc.layers().find((l) => l.kind === "design");
  if (!layer) throw new Error("no design layer");
  return layer.id;
}

/** Runs `fn` and checks that it fails with a message containing `text`. */
async function rejects(what: string, fn: () => Promise<unknown>, text: string): Promise<void> {
  try {
    await fn();
    check(false, `${what}: no error`);
  } catch (err) {
    const message = (err as Error).message;
    check(message.includes(text), `${what}: ${message}`);
  }
}

// ---- round trip through every format the matrix names ----------------------------------------------

const ROUND_TRIP = ["vwx", "dxf", "pdf", "emf", "ifc", "skp", "3dm", "glb", "obj", "fbx", "dae", "stl", "ply", "3ds", "usdz", "step", "iges"];
/** The formats whose 3D model comes back: the fixture's ground box must keep its size. */
const THREE_D = new Set(["ifc", "skp", "3dm", "glb", "obj", "fbx", "dae", "stl", "ply", "3ds", "usdz", "step", "iges"]);
/** How each format's file says its units and up axis, when it doesn't say them itself. */
const READ_AS: Readonly<Record<string, ReadOptions>> = {
  obj: { units: "m", yUp: true },
  stl: { units: "mm", yUp: false },
  ply: { units: "m", yUp: false },
  "3ds": { units: "m", yUp: false },
};

for (const id of ROUND_TRIP) {
  const t0 = performance.now();
  try {
    const written = await writeAs(fixtureDrawing(), id);
    const drawing = await readAny(written.bytes, written.name, READ_AS[id] ?? {});
    const s = describe(drawing);
    const ms = Math.round(performance.now() - t0);
    if (THREE_D.has(id)) {
      const b = s.bounds3d;
      const extent = b ? `${Math.round(b.x1 - b.x0)} x ${Math.round(b.y1 - b.y0)} x ${Math.round(b.z1 - b.z0)} mm` : "none";
      check(b !== null && near(b.x1 - b.x0, 1000) && near(b.y1 - b.y0, 2000) && near(b.z1 - b.z0, 3000), `${id}: 3D extent ${extent} (${ms} ms)`);
    } else if (id === "vwx") {
      const names = s.layers.map((l) => l.name).join(",");
      check(names === "Ground,Upper", `vwx: layers ${names} (${ms} ms)`);
    } else {
      check(s.totalObjects >= 3, `${id}: ${s.totalObjects} objects (${ms} ms)`);
    }
  } catch (err) {
    check(false, `${id}: ${(err as Error).message}`);
  }
}

// ---- DXF class layers ----------------------------------------------------------------------------------

{
  const written = await writeAs(fixtureDrawing(), "dxf", { dxfLayers: "classes" });
  const drawing = await readAny(written.bytes, written.name);
  check(drawing.session.doc.classes().some((c) => c.name === "Walls"), "DXF written by class reads back with a Walls class");
}

// ---- placer rules ----------------------------------------------------------------------------------------

{
  const s = openVwx(blankDrawing("mm"));
  const layer = designLayer(s);
  const placed = placeDxf(s, layer, parseDxf(exportDxf(fixtureDrawing().session.doc)));
  const top = s.doc.objects(layer).filter((o) => o.parentId === null);
  check(placed.count >= 3 && top.every((o) => o.kind !== "group"), `placeDxf makes ${placed.count} objects, none of them a top-level group`);
}

{
  // a dashed line and a see-through one in a blank drawing: the dashes come in on a line type made from core's template
  // (the drawing had none), and the transparency (440, alpha 0x7f) as the pen's opacity
  const dxf = [
    "0", "SECTION", "2", "TABLES", "0", "TABLE", "2", "LTYPE", "0", "LTYPE", "2", "DASHED", "70", "0", "3", "Dashed __ __", "72", "65", "73", "2", "40", "15",
    "49", "10", "74", "0", "49", "-5", "74", "0", "0", "ENDTAB", "0", "ENDSEC",
    "0", "SECTION", "2", "ENTITIES",
    "0", "LINE", "8", "0", "6", "DASHED", "10", "0", "20", "0", "30", "0", "11", "100", "21", "0", "31", "0",
    "0", "LINE", "8", "0", "440", String(0x0200007f), "10", "0", "20", "10", "30", "0", "11", "100", "21", "10", "31", "0",
    "0", "ENDSEC", "0", "EOF", "",
  ].join("\n");
  const s = openVwx(blankDrawing("mm"));
  const layer = designLayer(s);
  placeDxf(s, layer, parseDxf(dxf));
  const lines = s.doc.objects(layer).filter((o) => o.kind === "line");
  const dashed = lines.find((o) => (o.attrs?.lineStyle ?? 2) < 0);
  const type = s.doc.lineTypes().find((t) => t.style === dashed?.attrs?.lineStyle);
  check(lines.length === 2 && !!type && type.dashes.length === 2, `placeDxf: a dashed line in a blank drawing comes in on a line type (${type?.name} ${JSON.stringify(type?.dashes)})`);
  check(lines.some((o) => o.attrs?.penOpacity === 50), `placeDxf: a see-through line keeps its opacity (${lines.map((o) => o.attrs?.penOpacity).join(", ")})`);
}

{
  const pdfBytes = exportPdf(fixtureDrawing().session.doc);
  const file = await openPdf(pdfBytes);
  const page = await file.page(0);
  const s = openVwx(blankDrawing("mm"));
  const placed = await placePage(s, designLayer(s), page, 1);
  const bounds = describe({ session: s, name: "page.pdf", from: "pdf", skipped: placed.skipped, notes: [] }).bounds2d;
  check(bounds !== null && bounds.x0 >= -1 && bounds.y0 >= -1, `placePage puts the page's lower left at the origin (${bounds ? `${bounds.x0.toFixed(1)}, ${bounds.y0.toFixed(1)}` : "none"})`);
}

// ---- refusals -------------------------------------------------------------------------------------------

await rejects("an unknown extension", () => readAny(new Uint8Array([1, 2, 3]), "x.xyz"), "Rodeo doesn't read .xyz files");
await rejects("a Revit family", () => readAny(new Uint8Array([1, 2, 3]), "x.rfa"), "Revit family or template");
await rejects("a Revit file that isn't one", () => readAny(new Uint8Array([1, 2, 3]), "x.rvt"), "this isn't a Revit file");
await rejects("a DWG that isn't one", () => readAny(new Uint8Array([1, 2, 3]), "x.dwg"), "DWG");
await rejects("a PDF page out of range", () => readAny(exportPdf(fixtureDrawing().session.doc), "fixture.pdf", { page: 9 }), "the PDF has pages 1 to 1");
// a DXF with an empty ENTITIES section, which is a drawing with nothing in it (no SECTION at all is not a DXF)
await rejects("an empty DXF", () => readAny(new TextEncoder().encode("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n"), "empty.dxf"), "there's nothing in it Rodeo can draw");

// ---- an IMAGE drawn as a picture: a quarter turn (exact), a 30 degree turn and a triangle clip (see-through outside)

{
  // the two pictures given beside the drawing by base name: a 4 by 2 PNG whose pixels all differ, and a 4 by 4 one
  const colour = (x: number, y: number): number[] => [40 + 50 * x, 30 + 90 * y, 200 - 30 * x - 40 * y];
  const pixels = new Uint8Array(4 * 2 * 3);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) pixels.set(colour(x, y), 3 * (y * 4 + x));
  const wide = encodePng(4, 2, 3, pixels);
  const square = encodePng(4, 4, 3, Uint8Array.from({ length: 4 * 4 * 3 }, (_, i) => (i * 5) & 255));
  const cos = Math.cos(Math.PI / 6);
  const sin = Math.sin(Math.PI / 6);
  // three IMAGEs: a quarter turn at the origin (rows up, columns to the left); a 30 degree turn at x 10; a square
  // picture clipped to the triangle of its top-left half (pixel corners -0.5 to 3.5) at x 20
  const dxf = [
    "0", "SECTION", "2", "ENTITIES",
    "0", "IMAGE", "8", "0", "340", "A1", "10", "0", "20", "0", "11", "0", "21", "1", "12", "-1", "22", "0", "13", "4", "23", "2", "70", "1",
    "0", "IMAGE", "8", "0", "340", "A1", "10", "10", "20", "0", "11", String(cos), "21", String(sin), "12", String(-sin), "22", String(cos), "13", "4", "23", "2", "70", "1",
    "0", "IMAGE", "8", "0", "340", "A2", "10", "20", "20", "0", "11", "1", "21", "0", "12", "0", "22", "1", "13", "4", "23", "4", "70", "1",
    "14", "-0.5", "24", "-0.5", "14", "3.5", "24", "-0.5", "14", "-0.5", "24", "3.5",
    "0", "ENDSEC",
    "0", "SECTION", "2", "OBJECTS",
    "0", "IMAGEDEF", "5", "A1", "1", "pic.png",
    "0", "IMAGEDEF", "5", "A2", "1", "sq.png",
    "0", "ENDSEC", "0", "EOF",
  ].join("\n");
  const s = openVwx(blankDrawing("mm"));
  const layer = designLayer(s);
  const placed = placeDxf(s, layer, parseDxf(dxf, new Map(), new Map([["PIC.PNG", wide], ["SQ.PNG", square]])));
  const pics = s.doc.objects(layer).filter((o) => o.kind === "image");
  const at = (x0: number) => pics.find((o) => o.shape !== null && o.shape.bbox !== null && near(o.shape.bbox.x0, x0, 0.01));
  check(pics.length === 3, `placeDxf draws the turned and clipped IMAGEs as pictures (${pics.length} of 3)`);
  const outlines = Object.keys(placed.skipped).filter((k) => /IMAGE/.test(k));
  check(outlines.length === 0, `no IMAGE is left as its outline (${JSON.stringify(placed.skipped)})`);
  const pixel = (o: ReturnType<typeof at>, x: number, y: number): number[] => {
    const png = decodePng(o?.shape?.image ?? new Uint8Array());
    return [...png.rgba.subarray(4 * (y * png.width + x), 4 * (y * png.width + x) + 4)];
  };
  const quarter = at(-2);
  check(!!quarter && quarter.shape?.imageMime === "image/png" && pixel(quarter, 0, 0).length === 4, "the quarter turn is a PNG on a canvas of its turned size");
  // by the canvas map of a quarter turn, picture pixel (x, y) lands at canvas (y, 3 - x) exactly
  check(!!quarter && pixel(quarter, 0, 3).join() === colour(0, 0).concat(255).join(), `a quarter turn's top-left pixel is exact at canvas (0, 3) (${quarter ? pixel(quarter, 0, 3) : "none"})`);
  check(!!quarter && pixel(quarter, 1, 0).join() === colour(3, 1).concat(255).join(), `a quarter turn's far pixel (3, 1) is exact at canvas (1, 0)`);
  const thirty = at(9);
  const thirtyPng = decodePng(thirty?.shape?.image ?? new Uint8Array());
  check(!!thirty && thirtyPng.width === 4 && thirtyPng.height === 4, "the 30 degree turn is a 4 by 4 canvas");
  // its pixels' opacity adds up to the picture's area on the canvas, its edges antialiased: 8 square units (4 by 2, a unit
  // a pixel) times the canvas's pixels per unit across and down (its placed box squeezed onto 4 by 4)
  const covered = thirtyPng.rgba.reduce((sum, v, i) => (i % 4 === 3 ? sum + v / 255 : sum), 0);
  const tb = thirty?.shape?.bbox;
  const area = tb ? (8 * thirtyPng.width * thirtyPng.height) / ((tb.x1 - tb.x0) * (tb.y1 - tb.y0)) : 0;
  check(!!thirty && pixel(thirty, 0, 0)[3] === 0 && Math.abs(covered - area) < 0.05, `the 30 degree turn is see-through at its corner and covers its own area on the canvas (${thirty ? `${pixel(thirty, 0, 0)[3]}, ${covered.toFixed(3)} of ${area.toFixed(3)}` : "none"})`);
  const tri = at(20);
  check(!!tri && pixel(tri, 0, 0)[3] === 255 && pixel(tri, 3, 3)[3] === 0, `a triangle clip is opaque inside (top-left) and see-through outside (bottom-right) (${tri ? `${pixel(tri, 0, 0)[3]}, ${pixel(tri, 3, 3)[3]}` : "none"})`);
}

{
  // an inverted triangle clip (290 1) over the top-left half, and a fade of 50 (283): the picture is hidden inside the
  // triangle and shows outside it, its pixels kept, and the object is half see-through (its Photoshop Layer opacity)
  const sq = encodePng(4, 4, 3, Uint8Array.from({ length: 48 }, (_, i) => (i * 5) & 255));
  const dxf = [
    "0", "SECTION", "2", "ENTITIES",
    "0", "IMAGE", "8", "0", "340", "A2", "10", "0", "20", "0", "11", "1", "21", "0", "12", "0", "22", "1", "13", "4", "23", "4",
    "70", "1", "280", "1", "281", "50", "282", "50", "283", "50", "290", "1",
    "14", "-0.5", "24", "-0.5", "14", "3.5", "24", "-0.5", "14", "-0.5", "24", "3.5",
    "0", "ENDSEC",
    "0", "SECTION", "2", "OBJECTS",
    "0", "IMAGEDEF", "5", "A2", "1", "sq.png",
    "0", "ENDSEC", "0", "EOF",
  ].join("\n");
  const s = openVwx(blankDrawing("mm"));
  const layer = designLayer(s);
  placeDxf(s, layer, parseDxf(dxf, new Map(), new Map([["SQ.PNG", sq]])));
  const obj = s.doc.objects(layer).find((o) => o.kind === "image" && o.shape !== null && o.shape.bbox !== null);
  const png = decodePng(obj?.shape?.image ?? new Uint8Array());
  const at = (x: number, y: number): number[] => [...png.rgba.subarray(4 * (y * png.width + x), 4 * (y * png.width + x) + 4)];
  check(!!obj && png.width === 4 && png.height === 4, `an inverted IMAGE is placed as a picture on its 4 by 4 box (${obj ? `${png.width} by ${png.height}` : "none"})`);
  check(!!obj && at(0, 0)[3] === 0 && at(3, 3)[3] === 255, `an inverted triangle hides its corner and keeps the rest opaque in the picture (${obj ? `${at(0, 0)[3]}, ${at(3, 3)[3]}` : "none"})`);
  const opacity = obj ? s.doc.records(obj.id).find((r) => r.name === "Photoshop Layer")?.fields.find((f) => f.name === "Opacity")?.value : undefined;
  check(opacity === 50, `a fade of 50 makes the picture object 50% opaque (${String(opacity)})`);
}

// ---- a PDF page's and an EMF page's pictures: placePage places them as the app does (pageShapes) -----------

/** A test JPEG: 8 by 8 pixels, baseline, 4:4:4 (made with Pillow; its bytes are the picture's own). */
const JPEG8_B64 = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAIAAgDAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCH4d/Gv7P5X7/Ocd+lLM8h/s2+l7/+S/ne9/l+Xn8DcM8/J7p//9k=";

/** Builds a PDF of the given objects (1-based in order): dictionary text, or a stream of its dictionary and bytes. */
function pdfOf(objects: readonly (string | { dict: string; data: Uint8Array })[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let size = 0;
  const push = (b: Uint8Array | string): void => {
    const u = typeof b === "string" ? enc.encode(b) : b;
    parts.push(u);
    size += u.length;
  };
  const offsets: number[] = [];
  push("%PDF-1.4\n");
  objects.forEach((o, i) => {
    offsets.push(size);
    if (typeof o === "string") push(`${i + 1} 0 obj\n${o}\nendobj\n`);
    else {
      push(`${i + 1} 0 obj\n<< ${o.dict} /Length ${o.data.length} >>\nstream\n`);
      push(o.data);
      push("\nendstream\nendobj\n");
    }
  });
  const xref = size;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

{
  const jpeg = Uint8Array.from(atob(JPEG8_B64), (c) => c.charCodeAt(0));
  const decodedJpeg = decodePicture(jpeg);
  if (typeof decodedJpeg === "string") throw new Error(`the test JPEG is ${decodedJpeg}`);
  // a 4 by 4 raw RGB picture, its pixels all different; an 8 by 8 mask whose values differ too
  const raw = new Uint8Array(4 * 4 * 3);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) raw.set([40 + 50 * x, 30 + 90 * y, 200 - 30 * x - 40 * y], 3 * (y * 4 + x));
  const mask = Uint8Array.from({ length: 64 }, (_, i) => 16 * (i % 8) + 2 * Math.floor(i / 8));
  const K = 25.4 / 72;
  // four pictures on a 200 point page: a raw one at (10, 10), a JPEG at (60, 10), a JPEG with an SMask at (110, 10), and
  // a JPEG at (10, 70) of 80 points whose clip keeps its left half (x 10 to 50)
  const content = "q 40 0 0 40 10 10 cm /A Do Q q 40 0 0 40 60 10 cm /B Do Q q 40 0 0 40 110 10 cm /C Do Q q 10 70 40 80 re W n 80 0 0 80 10 70 cm /D Do Q";
  const file = pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /A 4 0 R /B 5 0 R /C 6 0 R /D 7 0 R >> >> /Contents 8 0 R >>",
    { dict: "/Type /XObject /Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceRGB /BitsPerComponent 8", data: raw },
    { dict: "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", data: jpeg },
    { dict: "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /SMask 9 0 R", data: jpeg },
    { dict: "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", data: jpeg },
    { dict: "", data: new TextEncoder().encode(content) },
    { dict: "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 8", data: mask },
  ]);
  const s = openVwx(blankDrawing("mm"));
  const layer = designLayer(s);
  const placed = await placePage(s, layer, await (await openPdf(file)).page(0), 1);
  const pics = s.doc.objects(layer).filter((o) => o.kind === "image" && o.shape?.bbox).sort((a, b) => (a.shape!.bbox!.x0 - b.shape!.bbox!.x0) || (a.shape!.bbox!.y0 - b.shape!.bbox!.y0));
  check(pics.length === 4 && placed.pictures === 4 && placed.skipped.pictures === undefined, `placePage places the four PDF pictures (${pics.length}, ${placed.pictures} counted, left out ${JSON.stringify(placed.skipped)})`);
  const at = (i: number): { x0: number; y0: number; x1: number; y1: number; png: ReturnType<typeof decodePng> | null; bytes: Uint8Array; mime: string | undefined } => {
    const sh = pics[i]?.shape;
    const b = sh?.bbox ?? { x0: NaN, y0: NaN, x1: NaN, y1: NaN };
    const bytes = sh?.image ?? new Uint8Array();
    return { ...b, bytes, mime: sh?.imageMime, png: sh?.imageMime === "image/png" ? decodePng(bytes) : null };
  };
  const near2 = (a: number, b: number): boolean => Math.abs(a - b) < 0.01;
  const boxOk = (i: number, x0: number, y0: number, w: number, h: number): boolean => {
    const p = at(i);
    return near2(p.x0, x0 * K) && near2(p.y0, y0 * K) && near2(p.x1, (x0 + w) * K) && near2(p.y1, (y0 + h) * K);
  };
  // the picture order is by lower left: D (10, 70) sorts after A (10, 10), so A is 0, D 1, B 2, C 3
  const a = at(0);
  const rawOk = a.png !== null && a.png.width === 4 && a.png.height === 4 && [...Array(16).keys()].every((i) => [0, 1, 2].every((c) => a.png!.rgba[4 * i + c] === raw[3 * i + c]) && a.png!.rgba[4 * i + 3] === 255);
  check(boxOk(0, 10, 10, 40, 40) && rawOk, "a raw RGB picture is placed at its box with its pixels exact");
  const b = at(2);
  check(boxOk(2, 60, 10, 40, 40) && b.mime === "image/jpeg" && b.bytes.length === jpeg.length && b.bytes.every((v, i) => v === jpeg[i]), "a JPEG the clip doesn't touch keeps its bytes");
  const c = at(3);
  let cMismatch = 0;
  if (c.png) for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const o = 4 * (y * 8 + x);
    const d = decodedJpeg.rgba;
    if (c.png.rgba.length !== 256 || [0, 1, 2].some((k) => c.png!.rgba[o + k] !== d[4 * (y * 8 + x) + k]) || c.png.rgba[o + 3] !== mask[y * 8 + x]) cMismatch++;
  }
  check(boxOk(3, 110, 10, 40, 40) && c.mime === "image/png" && c.png?.width === 8 && cMismatch === 0, `a JPEG with an SMask is composited to a PNG: colours and alpha exact (${cMismatch} pixels off)`);
  const dPic = at(1);
  let dMismatch = 0;
  if (dPic.png) for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) {
    const o = 4 * (y * 4 + x);
    if ([0, 1, 2].some((k) => dPic.png!.rgba[o + k] !== decodedJpeg.rgba[4 * (y * 8 + x) + k]) || dPic.png!.rgba[o + 3] !== 255) dMismatch++;
  }
  check(boxOk(1, 10, 70, 40, 80) && dPic.mime === "image/png" && dPic.png?.width === 4 && dPic.png?.height === 8 && dMismatch === 0, `a JPEG a clip crosses is cut to the 4 by 8 pixels that show, as a PNG (${dMismatch} pixels off)`);
}

{
  // an EMF picture: a PNG image written by Rodeo's EMF writer (its STRETCHDIBITS record) and read back, placed by placePage
  const colour = (x: number, y: number): number[] => [20 + 60 * x, 240 - 80 * y, 100 + 20 * x + 40 * y];
  const pixels = new Uint8Array(4 * 2 * 3);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) pixels.set(colour(x, y), 3 * (y * 4 + x));
  const src = openVwx(blankDrawing("mm"));
  src.addObjects(designLayer(src), [{ kind: "image", x0: 0, y0: 0, x1: 40, y1: 20, bytes: encodePng(4, 2, 3, pixels), mime: "image/png", width: 4, height: 2 }]);
  const written = await writeAs({ session: src, name: "picture.vwx", from: "vwx", skipped: {}, notes: [] }, "emf");
  const drawing = await readAny(written.bytes, written.name);
  const layer = designLayer(drawing.session);
  const pics = drawing.session.doc.objects(layer).filter((o) => o.kind === "image" && o.shape !== null);
  const png = pics[0]?.shape?.image ? decodePng(pics[0].shape.image) : null;
  const exact = !!png && png.width === 4 && png.height === 2 && [0, 1, 2, 3, 4, 5, 6, 7].every((i) => [0, 1, 2].every((k) => png.rgba[4 * i + k] === pixels[3 * i + k]));
  check(pics.length === 1 && exact, `an EMF picture is placed as one image with its pixels exact (${pics.length} pictures, ${png ? `${png.width} by ${png.height}` : "none"})`);
}

// ---- the converter pages agree with the format table ----------------------------------------------------

const pages = await import("./pages.ts").catch(() => null);
if (!pages) {
  console.log("skip pages");
} else {
  const f = formats();
  // one line for the pairs that agree, and one for each that doesn't
  const badPairs = pages.PAIRS.filter(([from, to]) => !(f.read.includes(from) && (f.write.includes(to) || to === "png")));
  check(badPairs.length === 0, `${pages.PAIRS.length - badPairs.length} of ${pages.PAIRS.length} page pairs are in the format table${badPairs.map(([a, b]) => ` (not: ${a} to ${b})`).join("")}`);
  // a page may say it writes PNG, which the core does not: the page makes that from the SVG
  // a page's id may be an extension of a format with another id (sldprt is read by "cad")
  const reads = (id: string): boolean => f.read.includes(id) || f.read.includes(formatOfName(`x.${id}`) ?? "");
  const badFormats = pages.PAGE_FORMATS.filter((page) => !(page.read === reads(page.id) && (page.id === "png" ? page.write : page.write === f.write.includes(page.id))));
  check(badFormats.length === 0, `${pages.PAGE_FORMATS.length - badFormats.length} of ${pages.PAGE_FORMATS.length} page formats have the read and write flags of the format table${badFormats.map((p) => ` (not: ${p.id})`).join("")}`);
}

// ---- real files, when the machine has them -------------------------------------------------------------

/** The sample drawing, read through a copy in a temporary folder that is removed after. */
function readCopy(path: string): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), "rodeo-convert-check-"));
  try {
    const copy = join(dir, basename(path));
    copyFileSync(path, copy);
    return new Uint8Array(readFileSync(copy));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SAMPLE = fileURLToPath(new URL("../../../samples/sample.vwx", import.meta.url));
if (existsSync(SAMPLE)) {
  const bytes = readCopy(SAMPLE);
  const drawing = await readAny(bytes, "sample.vwx").catch((err: unknown) => (check(false, `sample: ${(err as Error).message}`), null));
  if (drawing) {
    const has3d = describe(drawing).triangles > 0;
    for (const id of ["pdf", "dxf", "ifc", "glb"]) {
      // a plan with no 3D model has nothing for a 3D format, which the writer refuses by design
      if (THREE_D.has(id) && !has3d) {
        console.log(`skip sample to ${id}: it has no 3D model`);
        continue;
      }
      const t0 = performance.now();
      try {
        const written = await writeAs(drawing, id);
        console.log(`ok   sample to ${id}: ${written.bytes.length} bytes (${Math.round(performance.now() - t0)} ms)`);
      } catch (err) {
        check(false, `sample to ${id}: ${(err as Error).message}`);
      }
    }
  }
} else {
  console.log("skip sample");
}

// folders of public files, named by environment variable; each file is read and written in memory
const FOLDERS = ["DWG_SAMPLES", "RVT_SAMPLES", "PLN_SAMPLES", "SKP_DIR"];
for (const env of FOLDERS) {
  const dir = process.env[env];
  if (!dir) {
    console.log(`skip ${env} (not set)`);
    continue;
  }
  for (const file of readdirSync(dir).sort()) {
    const path = join(dir, file);
    if (!statSync(path).isFile() || formatOfName(file) === null) continue;
    const t0 = performance.now();
    try {
      const drawing = await readAny(new Uint8Array(readFileSync(path)), file);
      const line = summaryLine(describe(drawing));
      // a 2D drawing is written as a PDF, a model as an IFC
      const to = formatById(drawing.from)?.kind === "2d" ? "pdf" : "ifc";
      const written = await writeAs(drawing, to);
      console.log(`ok   ${file}: ${line}; ${to} ${written.bytes.length} bytes (${Math.round(performance.now() - t0)} ms)`);
    } catch (err) {
      check(false, `${file}: ${(err as Error).message}`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
