// Checks the DWF and DWFx reader under Node. Run from web/:
//   npx tsx packages/dwf/src/dwf.check.ts
// Every package below is built here, in code: a DWF 6 file (its header, a Rodeo-written ZIP with a manifest, a
// descriptor and a W2D stream whose opcodes are written by hand), a DWFx file (an OPC package of XPS pages), and the
// files that must be refused (an older DWF, a damaged one, a 3D-only package). DWF_SAMPLES=<folder> also walks a
// folder of public DWF and DWFx files, one row per file (its format, version, sheets, entities by kind and what was
// left out); it prints and never fails.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import type { DxfDrawing, DxfEntity } from "@rodeo.build/dxf/read";
import { parseDwf, readDwf } from "./read.ts";
import { readW2d } from "./dwfW2d.ts";
import type { Affine } from "./dwfXps.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-3): boolean => Math.abs(a - b) <= tol;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const bytes = (...parts: (string | number)[]): Uint8Array => {
  const out: number[] = [];
  for (const p of parts) {
    if (typeof p === "number") out.push(p & 0xff);
    else for (const c of enc(p)) out.push(c);
  }
  return Uint8Array.from(out);
};
/** Little-endian 16- and 32-bit values, for the operands of the W2D opcodes. */
const i16 = (...v: number[]): number[] => v.flatMap((n) => [n & 0xff, (n >> 8) & 0xff]);
const i32 = (...v: number[]): number[] => v.flatMap((n) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff]);
const join2 = (...parts: (Uint8Array | number[])[]): Uint8Array => {
  const out: number[] = [];
  for (const p of parts) for (const b of p) out.push(b);
  return Uint8Array.from(out);
};

/** A DWF 6 header, then a Rodeo-written ZIP of the given files. */
function dwf6(files: [string, Uint8Array][], header = "(DWF V06.00)"): Uint8Array {
  return join2(enc(header), zipFiles(files));
}

const MM_PER_INCH = 25.4;

// --- the W2D stream, built by hand -------------------------------------------------------------------

/** A W2D with a colour, a polyline, a hidden line, a filled polygon, a circle, text, a partial arc and an unknown opcode. */
const W2D_PARTS: Uint8Array = join2(
  enc("(W2D V06.00)"),
  bytes(0x03, 255, 0, 0, 255), // colour red, opaque
  bytes(0x10, 3), i16(1000, 0, 0, 1000, 1000, 0), // polyline: (1000,0) (1000,1000) (2000,1000), relative
  bytes("v"), bytes(0x0c), i16(0, 0, 5000, 5000), bytes("V"), // a hidden line from (2000,1000) to (7000,6000): not drawn
  bytes("F"), bytes(0x10, 4), i16(-1000, 0, 0, -1000, 1000, 0, 0, 1000), // fill on: a polygon of four points
  bytes("f"),
  bytes(0x12), i16(0, 0), i16(500), // circle, 16-bit relative centre, radius 500 at (7000,6000)
  bytes("x"), i32(100, 100), bytes('"HI"'), // text "HI" at (100,100) relative
  bytes(0x92), i32(0, 0), i32(1000), i16(0, 0x4000), // partial circle: radius 1000, quarter turn from 0 degrees
  bytes(0x99, 1, 2, 3), // an opcode Rodeo does not know: the walk stops here
);

// --- 1. a DWF 6 sheet end to end ---------------------------------------------------------------------

const MANIFEST = `<?xml version="1.0"?>
<dwf:Manifest xmlns:dwf="DWF-Manifest:6.0" version="6.0">
  <dwf:Properties><dwf:Property name="DwfToolkitVersion" value="6.0.1.32"/></dwf:Properties>
  <dwf:Sections>
    <dwf:Section type="com.autodesk.dwf.ePlot" name="com.autodesk.dwf.ePlot_test" title="Test sheet">
      <dwf:Toc>
        <dwf:Resource dwf:role="2d streaming graphics" dwf:mime="application/x-w2d" dwf:href="com.autodesk.dwf.ePlot_test\\sheet.w2d"/>
      </dwf:Toc>
    </dwf:Section>
    <dwf:Section type="com.autodesk.dwf.eModel" name="com.autodesk.dwf.eModel_test" title="3D test">
      <dwf:Toc>
        <dwf:Resource dwf:role="3d streaming graphics" dwf:mime="application/x-w3d" dwf:href="com.autodesk.dwf.eModel_test\\model.w3d"/>
      </dwf:Toc>
    </dwf:Section>
  </dwf:Sections>
</dwf:Manifest>`;

const DESCRIPTOR = `<?xml version="1.0"?>
<ePlot:Page xmlns:ePlot="DWF-ePlot:1.2" version="1.2" name="Test sheet">
  <ePlot:Paper show="true" units="in" width="10" height="8" clip="0 0 10 8"/>
  <ePlot:Resources>
    <ePlot:GraphicResource role="2d streaming graphics" href="com.autodesk.dwf.ePlot_test\\sheet.w2d"
      transform="0.00083333333333333339 0 0 0 0 0.00083333333333333339 0 0 0 0 1 0 0 0 0 1"/>
  </ePlot:Resources>
</ePlot:Page>`;

const sheetFile = dwf6([
  ["manifest.xml", enc(MANIFEST)],
  ["com.autodesk.dwf.ePlot_test/descriptor.xml", enc(DESCRIPTOR)],
  ["com.autodesk.dwf.ePlot_test/sheet.w2d", W2D_PARTS],
].map(([n, b]) => [n as string, b as Uint8Array]));

// the DWF's own paths use backslashes, as Autodesk writes them: the same file with them
const sheetBackslash = dwf6([
  ["manifest.xml", enc(MANIFEST)],
  ["com.autodesk.dwf.ePlot_test\\descriptor.xml", enc(DESCRIPTOR)],
  ["com.autodesk.dwf.ePlot_test\\sheet.w2d", W2D_PARTS],
].map(([n, b]) => [n as string, b as Uint8Array]));

{
  const r = readDwf(sheetFile);
  check(r.format === "dwf6" && r.version === "06.00", "DWF 6 header and version read (06.00)");
  check(r.pages.length === 1, `one 2D sheet read (got ${r.pages.length}); the 3D section is counted, not read`);
  check(r.threeD === 1, "the eModel section is counted as 3D and not read");
  check(r.notes.some((n) => /6\.0\.1\.32/.test(n)), "the manifest's DWF Toolkit version is noted");
  const p = r.pages[0]!;
  check(p.title === "Test sheet" && p.kind === "w2d", "the sheet takes its section's title and is a W2D page");
  check(near(p.width, 254) && near(p.height, 203.2), `the paper is 10 by 8 inches (got ${p.width} by ${p.height} mm)`);
  const polys = p.entities.filter((e) => e.shape.kind === "polyline");
  check(polys.length === 1 && polys[0]!.shape.kind === "polyline", "one polyline: the drawn one, not the hidden line");
  if (polys[0] && polys[0].shape.kind === "polyline") {
    // (1000,0) is 1000/1200 inch from the paper's corner, so 21.1667 mm, which sits 127 mm from the sheet's centre
    const first = polys[0].shape.points[0]!;
    check(near(first.x, 1000 / 1200 * MM_PER_INCH - 127, 1e-3) && near(first.y, -101.6, 1e-3), `the first point maps to the sheet (got ${first.x.toFixed(4)}, ${first.y.toFixed(4)} mm)`);
    check(polys[0].shape.points.length === 3, "the polyline has its three points");
    check(polys[0].style.color === 0xff0000, "the colour set by 0x03 (red) reaches the entity");
  }
  check(p.entities.some((e) => e.shape.kind === "fill" && e.type === "HATCH"), "a filled polygon is a HATCH fill");
  check(p.entities.some((e) => e.shape.kind === "arc" && e.type === "CIRCLE" && near(e.shape.kind === "arc" ? e.shape.radius : 0, 500 / 1200 * MM_PER_INCH, 1e-3)), "the full circle is an arc of 360 degrees at 500 units' radius");
  check(p.entities.some((e) => e.shape.kind === "arc" && near(e.shape.kind === "arc" ? e.shape.sweepAngle : 0, 90, 1e-3)), "the partial circle sweeps a quarter turn (90 degrees)");
  check(p.entities.some((e) => e.shape.kind === "text" && e.shape.text === "HI"), "the text \"HI\" is a TEXT entity");
  check(p.stopReason !== undefined && /0x99/.test(p.stopReason), "the unknown opcode 0x99 stops the walk and is reported");
  check((p.opcodes["0x10"] ?? 0) === 2 && (p.opcodes["0x12"] ?? 0) === 1, "the opcode counts are kept (two 0x10 polylines and polygons, one 0x12 circle)");
  check((p.skipped["3D DWF section (not read)"] ?? r.skipped["3D DWF section (not read)"]) === 1, "the 3D section appears in the skipped counts");
  check(r.skipped["W2D stream stopped early"] === 1, "the early stop is counted in the skipped counts");
}
{
  const r = readDwf(sheetBackslash);
  check(r.pages.length === 1 && r.pages[0]!.entities.length === readDwf(sheetFile).pages[0]!.entities.length, "a package with backslash paths (Autodesk's own) reads the same sheet");
}
{
  const d: DxfDrawing = parseDwf(sheetFile);
  check(d.entities.length === 0 && d.layouts?.length === 1 && d.mmPerUnit === 1, "parseDwf gives one layout per sheet, the model empty, millimetres");
  const m = parseDwf(sheetFile, "model");
  check(m.layouts === undefined && m.entities.length === d.layouts![0]!.paper.entities.length && m.entities.length > 0, "model mode puts the first sheet's entities in the model, with no layouts");
  const lay = d.layouts![0]!;
  check(near(lay.width, 254) && lay.paper.entities.length > 0 && lay.paper.mmPerUnit === 1, "the layout's paper holds the sheet's entities in millimetres");
}

// --- 2. the W2D reader alone -------------------------------------------------------------------------

{
  const identity: Affine = [1, 0, 0, 1, 0, 0];
  const b = join2(enc("(W2D V06.00)"), bytes(0x10, 2), i16(0, 0, 10, 10), bytes(0x0c), i16(1, 1, 2, 2));
  const r = readW2d(b, identity);
  check(r.entities.length === 2 && r.entities[0]!.shape.kind === "polyline", "a 16-bit polyline and a line are read with the identity map");
  check(r.revision === "06.00" && r.opcodes === 3 && r.byOpcode["0x10"] === 1 && r.byOpcode["0x0c"] === 1 && r.byOpcode["("] === 1, "the header's revision is 06.00 and each opcode is counted by its key");
  // a poly-Bezier with one curve: 0x02 (16-bit) from (0,0), controls (0,1000) and (1000,1000), end (1000,0); the points are relative
  const bz = readW2d(join2(enc("(W2D V06.00)"), bytes(0x02, 1), i16(0, 0, 0, 1000, 1000, 0, 0, -1000)), identity);
  const bzShape = bz.entities[0]?.shape;
  check(bzShape?.kind === "polyline" && bzShape.points.length === 13, "a poly-Bezier curve is sampled to 13 points (start, 12 steps)");
  if (bzShape?.kind === "polyline") {
    const last = bzShape.points[bzShape.points.length - 1]!;
    check(near(last.x, 1000) && near(last.y, 0), "the Bezier ends at its end point");
    check(near(bzShape.points[6]!.y, 750, 1), "the midpoint of the Bezier sits at 0.75 of the control height (cubic symmetry)");
  }
  // a line weight of 600 logical units under a 0.001 map is 0.6 mm; zero is no weight
  const lw = readW2d(join2(enc("(W2D V06.00)"), bytes(0x17), i32(600), bytes(0x0c), i16(0, 0, 10, 0)), [0.001, 0, 0, 0.001, 0, 0]);
  check(lw.entities[0] !== undefined && near(lw.entities[0].style.weight ?? -1, 0.6, 1e-9), "a line weight of 600 units under a 0.001 map is 0.6 mm");
  const bad = readW2d(join2(enc("(W2D V06.00)"), bytes(0x0c), i16(1)), [1, 0, 0, 1, 0, 0]);
  check(bad.stopReason !== undefined && /end of stream/.test(bad.stopReason), "a truncated operand stops the walk with a reason, not a crash");
}

// --- 3. DWFx (XPS) ------------------------------------------------------------------------------------

const FDSEQ = `<?xml version="1.0" encoding="utf-8"?>
<FixedDocumentSequence xmlns="http://schemas.microsoft.com/xps/2005/06">
  <DocumentReference Source="Documents/1/FixedDocument.fdoc"/>
</FixedDocumentSequence>`;
const FDOC = `<?xml version="1.0" encoding="utf-8"?>
<FixedDocument xmlns="http://schemas.microsoft.com/xps/2005/06">
  <PageContent Source="Pages/1.fpage" Width="96" Height="96"/>
</FixedDocument>`;
const FPAGE = `<?xml version="1.0" encoding="utf-8"?>
<FixedPage xmlns="http://schemas.microsoft.com/xps/2005/06" Width="96" Height="96">
  <Canvas>
    <Path Data="M 0,0 L 96,0 L 96,96 L 0,96 Z" Fill="#FF00FF00"/>
    <Path Data="M 0,0 A 50,50 0 0 1 100,0" Stroke="#FF000000" StrokeThickness="1.5"/>
    <Canvas Canvas.Left="10" Canvas.Top="20">
      <Glyphs OriginX="0" OriginY="0" FontRenderingEmSize="96" UnicodeString="Hi" Fill="#FF112233"/>
    </Canvas>
  </Canvas>
</FixedPage>`;
const DWFX_CT = `<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`;
const dwfx = zipFiles([
  ["[Content_Types].xml", enc(DWFX_CT)],
  ["FixedDocumentSequence.fdseq", enc(FDSEQ)],
  ["Documents/1/FixedDocument.fdoc", enc(FDOC)],
  ["Documents/1/Pages/1.fpage", enc(FPAGE)],
]);

{
  const r = readDwf(dwfx);
  check(r.format === "dwfx" && r.pages.length === 1, "a DWFx read: one XPS page through the FixedDocumentSequence");
  const p = r.pages[0]!;
  check(p.kind === "xps" && near(p.width, MM_PER_INCH) && near(p.height, MM_PER_INCH), "a 96 by 96 XPS page is one inch square (25.4 mm)");
  const fill = p.entities.find((e) => e.shape.kind === "fill");
  check(fill !== undefined && fill.shape.kind === "fill" && fill.shape.rings[0]!.length === 4, "the filled square is a HATCH of four points");
  if (fill && fill.shape.kind === "fill") {
    const q = fill.shape.rings[0]!;
    const xs = q.map((v) => v.x), ys = q.map((v) => v.y);
    check(near(Math.min(...xs), -12.7) && near(Math.max(...ys), 12.7), "the square lands on the sheet with Y up and the centre at 0, 0");
  }
  const stroke = p.entities.find((e) => e.type === "LWPOLYLINE");
  check(stroke !== undefined && stroke.style.weight !== null && near(stroke.style.weight ?? 0, 1.5 * MM_PER_INCH / 96, 1e-6), "the StrokeThickness (1.5 units of 1/96 inch) is a weight in millimetres");
  if (stroke && stroke.shape.kind === "polyline") {
    // the arc from (0,0) to (100,0) of radius 50 is a half circle about (50,0) in page units; every sampled point is 50 from it
    const s = MM_PER_INCH / 96;
    const centre = { x: 50 * s - 12.7, y: 12.7 };
    const pts = stroke.shape.points;
    const radii = pts.slice(1, -1).map((q) => Math.hypot(q.x - centre.x, q.y - centre.y));
    check(pts.length > 4 && radii.every((r) => near(r, 50 * s, 1e-3)), "the arc's sampled points lie on its circle (radius 50 units)");
  }
  const text = p.entities.find((e) => e.shape.kind === "text");
  check(text !== undefined && text.shape.kind === "text" && text.shape.text === "Hi", "the glyph run reads as text \"Hi\"");
  if (text && text.shape.kind === "text") {
    // origin (10,20) in the canvas (Left 10, Top 20), so (20,20) in page units: x 20/96 in, y (96-20) units up from the bottom
    // the glyph origin (0,0) sits in a canvas at Canvas.Left 10 and Canvas.Top 20, so at page units (10,20): y counts down from the top
    check(near(text.shape.at.x, 10 * MM_PER_INCH / 96 - 12.7) && near(text.shape.at.y, (96 - 20) * MM_PER_INCH / 96 - 12.7), `the text origin takes the canvas offset (got ${text.shape.at.x.toFixed(3)}, ${text.shape.at.y.toFixed(3)})`);
    check(near(text.shape.height, 96 * MM_PER_INCH / 96 * 0.72), "the em size gives a DXF cap height of 0.72 em");
  }
}

// --- 4. refusals -------------------------------------------------------------------------------------

function refuses(f: () => unknown, text: RegExp): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && text.test(e.message);
  }
}

check(refuses(() => readDwf(enc("(DWF V05.50)") as Uint8Array), /V05\.50/), "a DWF 5.50 header is refused by its version");
check(refuses(() => readDwf(enc("(DWF V00.34)\n(Author 'x')") as Uint8Array), /older text DWF/), "a DWF V00.34 ASCII file is refused as older text");
check(refuses(() => readDwf(enc("(DWF V06.20)this is not a zip archive") as Uint8Array), /ZIP is missing/), "a DWF 6.20 with no package (a damaged file) is refused, not crashed on");
check(refuses(() => readDwf(enc("just some text")), /isn't a DWF or DWFx/), "a file with no DWF header and no package is refused");
check(refuses(() => readDwf(dwf6([["descriptor.xml", enc(DESCRIPTOR)]])), /no manifest/), "a DWF 6 package with no manifest is refused");
{
  const threeDOnly = dwf6([
    ["manifest.xml", enc(`<dwf:Manifest xmlns:dwf="DWF-Manifest:6.0"><dwf:Sections><dwf:Section type="com.autodesk.dwf.eModel" name="m" title="3D"><dwf:Toc><dwf:Resource dwf:role="3d streaming graphics" dwf:href="m.w3d"/></dwf:Toc></dwf:Section></dwf:Sections></dwf:Manifest>`)],
    ["m.w3d", enc("not read")],
  ]);
  check(refuses(() => readDwf(threeDOnly), /only 3D sections/), "a package with only 3D sections is refused with the 3D reason");
}

// --- 5. public files, when a folder is given -----------------------------------------------------------

const folder = process.env.DWF_SAMPLES;
if (folder) {
  const rows: string[] = [];
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) out.push(...walk(path));
      else if (/\.dwfx?$/i.test(name)) out.push(path);
    }
    return out;
  };
  for (const file of walk(folder)) {
    const short = file.slice(folder.length + 1);
    try {
      const r = readDwf(new Uint8Array(readFileSync(file)));
      const kinds: Record<string, number> = {};
      for (const p of r.pages) for (const e of p.entities as DxfEntity[]) kinds[e.shape.kind] = (kinds[e.shape.kind] ?? 0) + 1;
      const opcodes: Record<string, number> = {};
      for (const p of r.pages) for (const [k, v] of Object.entries(p.opcodes)) opcodes[k] = (opcodes[k] ?? 0) + v;
      rows.push(`${short}\t${r.format} ${r.version || "-"}\tsheets ${r.pages.length}\t3D ${r.threeD}\tentities ${JSON.stringify(kinds)}\tskipped ${JSON.stringify(r.skipped)}\topcodes ${JSON.stringify(opcodes)}`);
    } catch (e) {
      rows.push(`${short}\trefused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  console.log(`samples in ${folder}:`);
  for (const row of rows) console.log(row);
}

// a DWFx page nested far past the cap: the deep part is skipped and counted, the shallow paths still read
{
  const deep = 4000;
  const page = `<?xml version="1.0" encoding="utf-8"?><FixedPage xmlns="http://schemas.microsoft.com/xps/2005/06" Width="96" Height="96"><Canvas><Path Data="M 0,0 L 10,0 L 10,10 Z" Fill="#FF00FF00"/>${"<Canvas>".repeat(deep)}<Path Data="M 0,0 L 50,50" Stroke="#FF000000"/>${"</Canvas>".repeat(deep)}</Canvas></FixedPage>`;
  const deepDwfx = zipFiles([
    ["[Content_Types].xml", enc(DWFX_CT)],
    ["FixedDocumentSequence.fdseq", enc(FDSEQ)],
    ["Documents/1/FixedDocument.fdoc", enc(FDOC)],
    ["Documents/1/Pages/1.fpage", enc(page)],
  ]);
  const r = readDwf(deepDwfx);
  const p = r.pages[0]!;
  check(r.pages.length === 1 && p.entities.length === 1, "a DWFx page nested 4000 deep reads: its shallow path is there, the deep one is left out");
  check(Object.keys(p.skipped).some((k) => /nested too deep/.test(k)), "the deep subtree is counted as skipped, not refused");
}

// a DWF whose records run past its end is refused as damaged, in plain words
check(refuses(() => readDwf(new Uint8Array([0x50, 0x4b, 3, 4, ...new Array(40).fill(0)])), /damaged|isn't a zip|zip/), "a package that is short is refused, not crashed on");

console.log(failures === 0 ? "all DWF checks passed" : `${failures} DWF check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
