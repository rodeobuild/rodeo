// Checks for Rodeo's own FreeCAD reader (fcstd.ts) and its place in native.ts. Run from web/:
//   npx tsx src/import/fcstd.check.ts
// A tiny .FCStd is built here (no file is read): a group "Plant" holding two boxes, "Hidden box" (Visibility off) and
// "Red box" (ShapeColor red). Both boxes' BREP text is a box of FreeCAD's Part::Box (LGPL-2.1, from FreeCAD's
// EngineBlock example), carried as a string. The checks: only the shown box comes in, as a part under its group, named
// by its Label, red; its extent is the BREP's own bounds as readBrep (step.ts) reads them; the Document's Placement is not
// applied a second time (the BREP already carries it); a file with a schema this reader doesn't take, with no Document.xml,
// or with nothing shown is refused, and readNative then gives the file to cadmpeg's reader (a stand-in here); and
// readNative titles and reads a FreeCAD file through this reader first. With FCSTD_SAMPLES set to a folder of .FCStd files
// (never committed), every .FCStd under it is read and a row printed: the shown parts, what was skipped, the time.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { readFcstd } from "@rodeo.build/fcstd";
import { type CadConvert, readNative } from "@rodeo.build/mcad/read";
import type { OcctLoader } from "@rodeo.build/brep";
import { occtLib } from "../app/occtLib.ts";
import { readBrep } from "@rodeo.build/step/read";
import { facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A Part::Box's BREP text (FreeCAD's EngineBlock example, LGPL-2.1): a box 140 by 80 by 110 mm, its origin at y -40 (a location in the text). */
const BOX_BREP: string = "\nCASCADE Topology V1, (c) Matra-Datavision\nLocations 2\n1\n1.000000000000000 0.000000000000000 0.000000000000000 0.000000000000000 \n0.000000000000000 1.000000000000000 0.000000000000000 -40.000000000000000 \n0.000000000000000 0.000000000000000 1.000000000000000 0.000000000000000 \n2  1 -1 0\nCurve2ds 24\n1 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 110.00000000000000000 0.00000000000000000 0.00000000000000000 -1.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 0.00000000000000000 -80.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 -1.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 140.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 110.00000000000000000 0.00000000000000000 0.00000000000000000 -1.00000000000000000 \n1 140.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 0.00000000000000000 -80.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 140.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 -1.00000000000000000 \n1 140.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 110.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 0.00000000000000000 80.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 110.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 0.00000000000000000 80.00000000000000000 1.00000000000000000 0.00000000000000000 \nCurves 12\n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 110.00000000000000000 -0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 80.00000000000000000 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 -0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 140.00000000000000000 0.00000000000000000 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 140.00000000000000000 0.00000000000000000 110.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 140.00000000000000000 80.00000000000000000 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 \n1 140.00000000000000000 0.00000000000000000 0.00000000000000000 -0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 -0.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 110.00000000000000000 1.00000000000000000 0.00000000000000000 -0.00000000000000000 \n1 0.00000000000000000 80.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 -0.00000000000000000 \n1 0.00000000000000000 80.00000000000000000 110.00000000000000000 1.00000000000000000 0.00000000000000000 -0.00000000000000000 \nPolygon3D 0\nPolygonOnTriangulations 0\nSurfaces 6\n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 -0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 -1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 -0.00000000000000000 1.00000000000000000 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 1.00000000000000000 0.00000000000000000 -0.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 110.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 1.00000000000000000 0.00000000000000000 -0.00000000000000000 -0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 0.00000000000000000 80.00000000000000000 0.00000000000000000 -0.00000000000000000 1.00000000000000000 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 1.00000000000000000 0.00000000000000000 -0.00000000000000000 \n1 0.00000000000000000 0.00000000000000000 0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 1.00000000000000000 0.00000000000000000 -0.00000000000000000 -0.00000000000000000 1.00000000000000000 0.00000000000000000 \n1 140.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 -0.00000000000000000 0.00000000000000000 0.00000000000000000 1.00000000000000000 0.00000000000000000 -1.00000000000000000 0.00000000000000000 \nTriangulations 0\n\nTShapes 34\nVe\n0.000000100000000\n0.000000000000000 -40.000000000000000 110.000000000000000\n0 0\n\n0101101\n*\nVe\n0.000000100000000\n0.000000000000000 -40.000000000000000 0.000000000000000\n0 0\n\n0101101\n*\nEd\n 0.000000100000000 1 1 0\n1  1 0 0.000000000000000 110.000000000000000\n2  1 1 0 0.000000000000000 110.000000000000000\n2  2 2 0 0.000000000000000 110.000000000000000\n0\n\n0101000\n-34 2 +33 2 *\nVe\n0.000000100000000\n0.000000000000000 40.000000000000000 110.000000000000000\n0 0\n\n0101101\n*\nEd\n 0.000000100000000 1 1 0\n1  2 0 0.000000000000000 80.000000000000000\n2  3 1 0 0.000000000000000 80.000000000000000\n2  4 3 0 0.000000000000000 80.000000000000000\n0\n\n0101000\n-31 2 +34 2 *\nVe\n0.000000100000000\n0.000000000000000 40.000000000000000 0.000000000000000\n0 0\n\n0101101\n*\nEd\n 0.000000100000000 1 1 0\n1  3 0 0.000000000000000 110.000000000000000\n2  5 1 0 0.000000000000000 110.000000000000000\n2  6 4 0 0.000000000000000 110.000000000000000\n0\n\n0101000\n-31 2 +29 2 *\nEd\n 0.000000100000000 1 1 0\n1  4 0 0.000000000000000 80.000000000000000\n2  7 1 0 0.000000000000000 80.000000000000000\n2  8 5 0 0.000000000000000 80.000000000000000\n0\n\n0101000\n-29 2 +33 2 *\nWi\n\n0101000\n-32 0 -30 0 +28 0 +27 0 *\nFa\n0  0.000000100000000 1 0\n\n0111000\n+26 0 *\nVe\n0.000000100000000\n140.000000000000000 -40.000000000000000 110.000000000000000\n0 0\n\n0101101\n*\nVe\n0.000000100000000\n140.000000000000000 -40.000000000000000 0.000000000000000\n0 0\n\n0101101\n*\nEd\n 0.000000100000000 1 1 0\n1  5 0 0.000000000000000 110.000000000000000\n2  9 6 0 0.000000000000000 110.000000000000000\n2  10 2 0 0.000000000000000 110.000000000000000\n0\n\n0101000\n-24 2 +23 2 *\nVe\n0.000000100000000\n140.000000000000000 40.000000000000000 110.000000000000000\n0 0\n\n0101101\n*\nEd\n 0.000000100000000 1 1 0\n1  6 0 0.000000000000000 80.000000000000000\n2  11 6 0 0.000000000000000 80.000000000000000\n2  12 3 0 0.000000000000000 80.000000000000000\n0\n\n0101000\n-21 2 +24 2 *\nVe\n0.000000100000000\n140.000000000000000 40.000000000000000 0.000000000000000\n0 0\n\n0101101\n*\nEd\n 0.000000100000000 1 1 0\n1  7 0 0.000000000000000 110.000000000000000\n2  13 6 0 0.000000000000000 110.000000000000000\n2  14 4 0 0.000000000000000 110.000000000000000\n0\n\n0101000\n-21 2 +19 2 *\nEd\n 0.000000100000000 1 1 0\n1  8 0 0.000000000000000 80.000000000000000\n2  15 6 0 0.000000000000000 80.000000000000000\n2  16 5 0 0.000000000000000 80.000000000000000\n0\n\n0101000\n-19 2 +23 2 *\nWi\n\n0101000\n-22 0 -20 0 +18 0 +17 0 *\nFa\n0  0.000000100000000 6 0\n\n0111000\n+16 0 *\nEd\n 0.000000100000000 1 1 0\n1  9 0 0.000000000000000 140.000000000000000\n2  17 2 0 0.000000000000000 140.000000000000000\n2  18 5 0 0.000000000000000 140.000000000000000\n0\n\n0101000\n-23 2 +33 2 *\nEd\n 0.000000100000000 1 1 0\n1  10 0 0.000000000000000 140.000000000000000\n2  19 2 0 0.000000000000000 140.000000000000000\n2  20 3 0 0.000000000000000 140.000000000000000\n0\n\n0101000\n-24 2 +34 2 *\nWi\n\n0101000\n-14 0 -22 0 +13 0 +32 0 *\nFa\n0  0.000000100000000 2 0\n\n0111000\n+12 0 *\nEd\n 0.000000100000000 1 1 0\n1  11 0 0.000000000000000 140.000000000000000\n2  21 4 0 0.000000000000000 140.000000000000000\n2  22 5 0 0.000000000000000 140.000000000000000\n0\n\n0101000\n-19 2 +29 2 *\nEd\n 0.000000100000000 1 1 0\n1  12 0 0.000000000000000 140.000000000000000\n2  23 4 0 0.000000000000000 140.000000000000000\n2  24 3 0 0.000000000000000 140.000000000000000\n0\n\n0101000\n-21 2 +31 2 *\nWi\n\n0101000\n-10 0 -18 0 +9 0 +28 0 *\nFa\n0  0.000000100000000 4 0\n\n0111000\n+8 0 *\nWi\n\n0101000\n-27 0 -10 0 +17 0 +14 0 *\nFa\n0  0.000000100000000 5 0\n\n0111000\n+6 0 *\nWi\n\n0101000\n-30 0 -9 0 +20 0 +13 0 *\nFa\n0  0.000000100000000 3 0\n\n0111000\n+4 0 *\nSh\n\n0101100\n-25 0 +15 0 -11 0 +7 0 -5 0 +3 0 *\nSo\n\n1100000\n+2 0 *\n\n+1 1 ";

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

/** An object's record in Document.xml: its Label, its groups, and the member of its shape. */
interface Entry {
  name: string;
  type: string;
  label: string;
  group?: string[];
  shape?: string;
  placement?: string;
}

/** A Document.xml for the entries (the objects, with their types and properties as FreeCAD writes them). */
function documentXml(entries: readonly Entry[], schema = "4"): string {
  const objects = entries.map((e, i) => `    <Object type="${e.type}" name="${e.name}" id="${i + 1}" />`).join("\n");
  const data = entries
    .map((e) => {
      const props = [
        `        <Property name="Label" type="App::PropertyString"><String value="${e.label}"/></Property>`,
        e.group
          ? `        <Property name="Group" type="App::PropertyLinkList"><LinkList count="${e.group.length}">${e.group.map((g) => `<Link value="${g}"/>`).join("")}</LinkList></Property>`
          : "",
        e.shape ? `        <Property name="Shape" type="Part::PropertyPartShape"><Part file="${e.shape}"/></Property>` : "",
        e.placement ? `        <Property name="Placement" type="App::PropertyPlacement">${e.placement}</Property>` : "",
      ].filter((p) => p !== "");
      return `    <Object name="${e.name}">\n      <Properties Count="${props.length}">\n${props.join("\n")}\n      </Properties>\n    </Object>`;
    })
    .join("\n");
  return `<?xml version='1.0' encoding='utf-8'?>\n<Document SchemaVersion="${schema}" ProgramVersion="1.1R0 (check)" FileVersion="1">\n  <Objects Count="${entries.length}">\n${objects}\n  </Objects>\n  <ObjectData Count="${entries.length}">\n${data}\n  </ObjectData>\n</Document>\n`;
}

/** A GuiDocument.xml: each object's visibility, and its shape colour (a 0xRRGGBBAA word) where it has one. */
function guiXml(views: readonly { name: string; visible: boolean; colour?: number }[]): string {
  const rows = views
    .map((v) => {
      const colour = v.colour === undefined ? "" : `\n        <Property name="ShapeColor" type="App::PropertyColor"><PropertyColor value="${v.colour}"/></Property>`;
      return `    <ViewProvider name="${v.name}" expanded="1">\n      <Properties Count="2">\n        <Property name="Visibility" type="App::PropertyBool"><Bool value="${v.visible}"/></Property>${colour}\n      </Properties>\n    </ViewProvider>`;
    })
    .join("\n");
  return `<?xml version='1.0' encoding='utf-8'?>\n<GuiDocument SchemaVersion="1">\n  <ViewProviderData Count="${views.length}">\n${rows}\n  </ViewProviderData>\n</GuiDocument>\n`;
}

/** A .FCStd (a ZIP) of the document and its members. */
function fcstd(doc: string, gui: string | null, members: readonly (readonly [string, Uint8Array])[]): Uint8Array {
  return zipFiles([["Document.xml", bytesOf(doc)], ...(gui === null ? [] : [["GuiDocument.xml", bytesOf(gui)] as const]), ...members]);
}

const RED = 0xff000000; // FreeCAD's colour word: red 255, green 0, blue 0, alpha 0
const GREY = 0xcccccc00;

/** The demo document: a group "Plant" holding the hidden box and the red box. */
function demo(opts: { hiddenVisible?: boolean; redVisible?: boolean; placement?: string; schema?: string } = {}): Uint8Array {
  const entries: Entry[] = [
    { name: "Plant", type: "App::DocumentObjectGroup", label: "Plant", group: ["Hidden", "Red"] },
    { name: "Hidden", type: "Part::Feature", label: "Hidden box", shape: "Hidden.Shape.brp" },
    { name: "Red", type: "Part::Feature", label: "Red box", shape: "Red.Shape.brp", ...(opts.placement ? { placement: opts.placement } : {}) },
  ];
  const gui = guiXml([
    { name: "Plant", visible: true },
    { name: "Hidden", visible: opts.hiddenVisible ?? false, colour: GREY },
    { name: "Red", visible: opts.redVisible ?? true, colour: RED },
  ]);
  return fcstd(documentXml(entries, opts.schema ?? "4"), gui, [
    ["Hidden.Shape.brp", bytesOf(BOX_BREP)],
    ["Red.Shape.brp", bytesOf(BOX_BREP)],
  ]);
}

/** A tree's parts, each with the names of the groups above it. */
function placed(f: MeshFile): { path: string[]; part: MeshPart }[] {
  const out: { path: string[]; part: MeshPart }[] = [];
  const visit = (n: MeshTreeNode, path: string[]): void => {
    for (const p of n.parts) out.push({ path: [...path, p.name], part: p });
    for (const g of n.groups) visit(g, [...path, g.name]);
  };
  if (f.tree) visit(f.tree.top, []);
  return out;
}

/** The lowest and highest corner of a set of parts' faces. */
function extentOf(parts: readonly MeshPart[]): { lo: number[]; hi: number[] } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (const f of facesOf(p)) for (let i = 0; i < f.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], f[i + k]);
    hi[k] = Math.max(hi[k], f[i + k]);
  }
  return { lo, hi };
}

const near = (a: readonly number[], b: readonly number[]): boolean => a.every((v, k) => Math.abs(v - (b[k] ?? NaN)) < 1e-3);
const triangles = (p: MeshPart): number => facesOf(p).reduce((a, f) => a + f.length / 9, 0);

const occt = await occtLib();
const load: OcctLoader = async () => occt;

// the demo: the shown box only, under its group, named by its Label, red
{
  const f = await readFcstd(demo(), load);
  check("file" in f, "fcstd: the demo document is read by the own reader");
  if ("file" in f) {
    const rows = placed(f.file);
    check(rows.length === 1, `fcstd: one shown part comes in, the hidden box does not (${rows.length})`);
    const row = rows[0];
    check(row !== undefined && row.path.join(" / ") === "Plant / Red box", `fcstd: the red box is a part named by its Label under its group (${row?.path.join(" / ")})`);
    check(row !== undefined && row.part.color !== undefined && near([row.part.color.r, row.part.color.g, row.part.color.b], [1, 0, 0]), "fcstd: its ShapeColor is red");
    check(row !== undefined && row.part.opacity === undefined, "fcstd: an opaque object has no opacity");
    check(row !== undefined && triangles(row.part) === 12, `fcstd: a box is 12 triangles (${row ? triangles(row.part) : "none"})`);
    // the extent is the BREP's own bounds, as readBrep reads the same text
    const brep = await readBrep(bytesOf(BOX_BREP), load);
    const own = extentOf(placed(brep).map((r) => r.part));
    const mine = extentOf(row ? [row.part] : []);
    check(near(mine.lo, own.lo) && near(mine.hi, own.hi), `fcstd: the extent is the BREP's own bounds (${mine.lo.map((v) => v.toFixed(1)).join(",")} .. ${mine.hi.map((v) => v.toFixed(1)).join(",")})`);
    check(near(own.lo, [0, -40, 0]) && near(own.hi, [140, 40, 110]), "fcstd: the box is 140 by 80 by 110 mm, from y -40 (the BREP's location)");
    check(f.file.warnings?.some((w) => w.includes("schema 4")) === true, "fcstd: its warnings name the schema");
    check(Object.keys(f.file.skipped).length === 0, `fcstd: nothing is skipped in the demo (${JSON.stringify(f.file.skipped)})`);
  }
}

// the Document's Placement is not applied again: the BREP carries the placement (a shift of 500 would move the extent)
{
  const f = await readFcstd(demo({ placement: '<PropertyPlacement Px="500" Py="0" Pz="0" Q0="0" Q1="0" Q2="0" Q3="1"/>' }), load);
  const row = "file" in f ? placed(f.file)[0] : undefined;
  const mine = extentOf(row ? [row.part] : []);
  check(row !== undefined && mine.lo[0] < 1, `fcstd: a Document Placement is not applied twice (x from ${mine.lo[0]?.toFixed(1)})`);
}

// a per-face colour list: a ColorList member of six colours on the six faces of the box, each face its own colour
{
  const words = [0xff000000, 0x00ff0000, 0x0000ff00, 0xffff0000, 0xff00ff00, 0x00ffff00];
  const list = new Uint8Array(4 + 4 * words.length);
  const view = new DataView(list.buffer);
  view.setUint32(0, words.length, true);
  words.forEach((w, i) => view.setUint32(4 + 4 * i, w, true));
  const gui = `<?xml version='1.0' encoding='utf-8'?>\n<GuiDocument SchemaVersion="1">\n  <ViewProviderData Count="2">\n    <ViewProvider name="Plant"><Properties Count="1"><Property name="Visibility" type="App::PropertyBool"><Bool value="true"/></Property></Properties></ViewProvider>\n    <ViewProvider name="Red"><Properties Count="3"><Property name="Visibility" type="App::PropertyBool"><Bool value="true"/></Property><Property name="ShapeColor" type="App::PropertyColor"><PropertyColor value="${GREY}"/></Property><Property name="DiffuseColor" type="App::PropertyColorList"><ColorList file="Red.DiffuseColor"/></Property></Properties></ViewProvider>\n  </ViewProviderData>\n</GuiDocument>\n`;
  const entries: Entry[] = [
    { name: "Plant", type: "App::DocumentObjectGroup", label: "Plant", group: ["Red"] },
    { name: "Red", type: "Part::Feature", label: "Faces", shape: "Red.Shape.brp" },
  ];
  const f = await readFcstd(fcstd(documentXml(entries), gui, [["Red.Shape.brp", bytesOf(BOX_BREP)], ["Red.DiffuseColor", list]]), load);
  const rows = "file" in f ? placed(f.file) : [];
  const colours = new Set(rows.map((r) => (r.part.color ? [r.part.color.r, r.part.color.g, r.part.color.b].map((v) => Math.round(v * 255)).join(",") : "none")));
  check(rows.length === 6, `fcstd: a per-face colour list of as many colours as faces gives one part per face (${rows.length})`);
  check(colours.size === 6 && colours.has("255,0,0") && colours.has("0,255,255"), `fcstd: each face takes its own colour (${[...colours].join(" | ")})`);
  check(rows.reduce((a, r) => a + triangles(r.part), 0) === 12, "fcstd: the six parts hold the box's 12 triangles");
}

// a hidden shape with a visible body feature: the feature is drawn when the body's shape is empty, and left out when it has one
{
  const entries: Entry[] = [
    { name: "Body", type: "PartDesign::Body", label: "Body", group: ["Tip"], shape: "Body.Shape.brp" },
    { name: "Tip", type: "PartDesign::Pad", label: "Tip", shape: "Tip.Shape.brp" },
  ];
  const gui = guiXml([
    { name: "Body", visible: true, colour: GREY },
    { name: "Tip", visible: true, colour: GREY },
  ]);
  const withShape = fcstd(documentXml(entries), gui, [
    ["Body.Shape.brp", bytesOf(BOX_BREP)],
    ["Tip.Shape.brp", bytesOf(BOX_BREP)],
  ]);
  const f1 = await readFcstd(withShape, load);
  check("file" in f1 && placed(f1.file).length === 1 && placed(f1.file)[0]?.path.join(" / ") === "Body", "fcstd: a body with a shape of its own is drawn, and its feature is not");
  const emptyBody = fcstd(documentXml(entries), gui, [
    ["Body.Shape.brp", new Uint8Array(0)],
    ["Tip.Shape.brp", bytesOf(BOX_BREP)],
  ]);
  const f2 = await readFcstd(emptyBody, load);
  check("file" in f2 && placed(f2.file).length === 1 && placed(f2.file)[0]?.path.join(" / ") === "Tip", "fcstd: a body with an empty shape shows its visible feature");
}

// refusals: a schema it doesn't take, no Document.xml, nothing shown, not a ZIP
{
  check("refused" in (await readFcstd(demo({ schema: "5" }), load)), "fcstd: a document schema 5 is refused");
  check("refused" in (await readFcstd(zipFiles([["Other.xml", bytesOf("<x/>")]]), load)), "fcstd: a ZIP with no Document.xml is refused");
  check("refused" in (await readFcstd(bytesOf("not a zip at all"), load)), "fcstd: a file that is not a ZIP is refused");
  const none = await readFcstd(demo({ redVisible: false }), load);
  check("refused" in none && none.refused.includes("no shown shape"), "fcstd: a document with nothing shown is refused");
}

// FreeCAD 1.0 colours: ShapeAppearance (a MaterialList member) in place of ShapeColor and DiffuseColor. One material is the
// object's colour and transparency; one per face colours each face. A link with no colours of its own shows its target's,
// moved by its placement, and the target is then not drawn where it lies
{
  /** A MaterialList member: a u32 count, per material four colour words (ambient, diffuse, specular, emissive), shininess and transparency (f32), then three empty strings each. */
  const materials = (list: readonly { diffuse: number; transparency: number }[]): Uint8Array => {
    const out = new DataView(new ArrayBuffer(4 + 24 * list.length + 12 * list.length));
    out.setUint32(0, list.length, true);
    list.forEach((m, i) => {
      const at = 4 + 24 * i;
      out.setUint32(at, 0x33333300, true);
      out.setUint32(at + 4, m.diffuse, true);
      out.setFloat32(at + 16, 0.2, true);
      out.setFloat32(at + 20, m.transparency, true);
    });
    return new Uint8Array(out.buffer);
  };
  const BLUE = 0x0000ff00;
  const faceColours = [0xff000000, 0x00ff0000, 0x0000ff00, 0xffff0000, 0x00ffff00, 0xff00ff00];
  const entries: Entry[] = [
    { name: "Blue", type: "Part::Feature", label: "Blue box", shape: "Blue.Shape.brp" },
    { name: "Faces", type: "Part::Feature", label: "Painted box", shape: "Faces.Shape.brp" },
  ];
  const doc = documentXml(entries).replace(
    "  </ObjectData>",
    `    <Object name="Copy">\n      <Properties Count="3">\n        <Property name="Label" type="App::PropertyString"><String value="Blue copy"/></Property>\n        <Property name="LinkedObject" type="App::PropertyXLink"><XLink name="Blue"/></Property>\n        <Property name="Placement" type="App::PropertyPlacement"><PropertyPlacement Px="1000" Py="0" Pz="0" Q0="0" Q1="0" Q2="0" Q3="1" A="0" Ox="0" Oy="0" Oz="1"/></Property>\n      </Properties>\n    </Object>\n  </ObjectData>`,
  ).replace("  </Objects>", `    <Object type="App::Link" name="Copy" id="3" />\n  </Objects>`);
  const view = (name: string, appearance: string | null): string =>
    `    <ViewProvider name="${name}" expanded="0">\n      <Properties Count="2">\n        <Property name="Visibility" type="App::PropertyBool"><Bool value="true"/></Property>${appearance ? `\n        <Property name="ShapeAppearance" type="App::PropertyMaterialList"><MaterialList file="${appearance}" version="3"/></Property>` : ""}\n      </Properties>\n    </ViewProvider>`;
  const gui = `<?xml version='1.0' encoding='utf-8'?>\n<GuiDocument SchemaVersion="1">\n  <ViewProviderData Count="3">\n${[view("Blue", "ShapeAppearance"), view("Faces", "ShapeAppearance1"), view("Copy", null)].join("\n")}\n  </ViewProviderData>\n</GuiDocument>\n`;
  const file = fcstd(doc, gui, [
    ["Blue.Shape.brp", bytesOf(BOX_BREP)],
    ["Faces.Shape.brp", bytesOf(BOX_BREP)],
    ["ShapeAppearance", materials([{ diffuse: BLUE, transparency: 0.5 }])],
    ["ShapeAppearance1", materials(faceColours.map((diffuse) => ({ diffuse, transparency: 0 })))],
  ]);
  const read = await readFcstd(file, load);
  const parts = "file" in read ? placed(read.file) : [];
  const copy = parts.filter((p) => p.part.name === "Blue copy").map((p) => p.part);
  const painted = parts.filter((p) => p.part.name === "Painted box").map((p) => p.part);
  check(copy.length === 1 && copy[0].color?.r === 0 && copy[0].color?.g === 0 && copy[0].color?.b === 1 && copy[0].opacity === 0.5, `fcstd 1.0: a link shows its target's ShapeAppearance, blue at half transparency (${JSON.stringify(copy.map((p) => [p.color, p.opacity]))})`);
  check(parts.every((p) => p.part.name !== "Blue box") && "file" in read && read.file.skipped["object drawn by its link"] === 1, "fcstd 1.0: the linked box is drawn by its link only");
  const moved = extentOf(copy);
  check(near(moved.lo, [1000, -40, 0]) && near(moved.hi, [1140, 40, 110]), `fcstd 1.0: the link's copy is moved by its placement (${JSON.stringify(moved)})`);
  const seen = new Set(painted.map((p) => `${p.color?.r},${p.color?.g},${p.color?.b}`));
  check(painted.length === 6 && seen.size === 6 && seen.has("1,0,0") && seen.has("1,0,1"), `fcstd 1.0: one material per face colours each face (${[...seen].join(" ")})`);
}

// native.ts: a FreeCAD file goes through this reader first and is titled as a part; a refused one goes on to cadmpeg
{
  let asked = 0;
  const refuse: CadConvert = async () => {
    asked++;
    throw new Error("stand-in cadmpeg");
  };
  const f = await readNative(demo(), "Plant.FCStd", refuse, load);
  check(asked === 0, "native: a FreeCAD document is read by the own reader, cadmpeg is not asked");
  check(f.title === "Plant (FreeCAD part)", `native: its title names the file and FreeCAD (${f.title})`);
  check(f.tree !== undefined && placed(f).length === 1, "native: the shown part comes in");
  const nothing = demo({ redVisible: false });
  let fallback = 0;
  const cadmpeg: CadConvert = async () => {
    fallback++;
    throw new Error("stand-in cadmpeg refuses");
  };
  await readNative(nothing, "Plant.FCStd", cadmpeg, load).catch(() => undefined);
  check(fallback === 1, "native: a FreeCAD document with nothing shown goes to cadmpeg");
}

// the real files, when FCSTD_SAMPLES names a folder: each file's shown parts, what was skipped and its time
const samples = process.env.FCSTD_SAMPLES;
if (!samples) {
  console.log("skip  FCSTD_SAMPLES is not set: no FreeCAD document read from disk");
} else {
  const files = readdirSync(samples, { recursive: true })
    .map(String)
    .filter((rel) => /\.fcstd$/i.test(rel) && statSync(join(samples, rel)).isFile())
    .sort();
  console.log("file | parts | skipped | warnings | ms");
  for (const rel of files) {
    const t0 = performance.now();
    const f = await readFcstd(new Uint8Array(readFileSync(join(samples, rel))), load);
    const ms = Math.round(performance.now() - t0);
    if ("refused" in f) console.log(`${rel} | refused: ${f.refused} | | | ${ms}`);
    else console.log(`${rel} | ${placed(f.file).length} | ${JSON.stringify(f.file.skipped)} | ${f.file.warnings?.length ?? 0} | ${ms}`);
  }
  check(files.length > 0, `samples: ${files.length} FreeCAD documents read`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
