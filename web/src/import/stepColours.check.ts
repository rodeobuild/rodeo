// Checks the STEP colours read straight from the file's text (stepColours.ts) and the sRGB conversion of
// occt-import-js's colours. Run from web/:
//   npx tsx src/import/stepColours.check.ts
// Built in: a hand-written chain of styled-item references, the sRGB inverse, and Rodeo's own writer's grey and
// brown read back (the file says #808080 and #a0522d; occt gives linear light, and the import must return the
// file's own numbers). From the occt-import-js package's CAx-IF colour files (no environment variable): each
// file's STYLED_ITEM colours read directly, set against the colours occt gives its parts once encoded back to
// sRGB. A file with no styled item is a hollow pass for the colours and is printed as such.

import "../convert/node.ts";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { exportStep } from "@rodeo.build/step/write";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { occtLib } from "../app/occtLib.ts";
import { readStep } from "@rodeo.build/step/read";
import { srgbEncode, styledColours } from "@rodeo.build/step/stepColours";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V3 = [number, number, number];
type Rgb3 = readonly [number, number, number];

/** A box's 12 triangles, counter-clockwise from outside, in millimetres. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Every part of a tree, its groups' too. */
function partsOf(n: MeshTreeNode): MeshPart[] {
  return [...n.parts, ...n.groups.flatMap(partsOf)];
}

/** The colours of a file's parts as the file would write them: occt's, encoded back to sRGB. */
function occtColours(f: MeshFile): Rgb3[] {
  const seen = new Map<string, Rgb3>();
  for (const p of partsOf(f.tree!.top)) {
    if (!p.color) continue;
    const c: Rgb3 = [p.color.r, p.color.g, p.color.b];
    seen.set(c.map((v) => v.toFixed(4)).join(","), c);
  }
  return [...seen.values()];
}

/** Whether two colours agree to 0.002 a channel (the file's text has six decimals; the float round trip is far less). */
const same = (a: Rgb3, b: Rgb3): boolean => a.every((v, k) => Math.abs(v - (b[k] ?? 0)) < 0.002);

const occt = await occtLib();
const load = async () => occt;

// the sRGB inverse: the ends fixed, and a mid grey's linear value goes back to its sRGB value
check(srgbEncode(0) === 0 && Math.abs(srgbEncode(1) - 1) < 1e-12, "sRGB: 0 and 1 stay put");
check(Math.abs(srgbEncode(0.21586069) - 128 / 255) < 1e-6, "sRGB: linear 0.21586 is #80 (0.50196) as sRGB");
check(Math.abs(srgbEncode(0.0031308 / 2) - 12.92 * (0.0031308 / 2)) < 1e-12, "sRGB: the linear toe below 0.0031308 is straight");

// a hand-written chain: two styled items, the first reached through every link of the presentation chain, the
// second through a bare COLOUR_RGB; names with ';' and '#' inside quotes must not split a statement
{
  const text = [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    "ENDSEC;",
    "DATA;",
    "#1=MANIFOLD_SOLID_BREP('Body; #9',#2);",
    "#2=CLOSED_SHELL('',());",
    "#3=COLOUR_RGB('Colour',0.827450980392,0.698039215686,0.490196078431);",
    "#4=FILL_AREA_STYLE_COLOUR(' ',#3);",
    "#5=FILL_AREA_STYLE(' ',(#4));",
    "#6=SURFACE_STYLE_FILL_AREA(#5);",
    "#7=SURFACE_SIDE_STYLE(' ',(#6));",
    "#8=SURFACE_STYLE_USAGE(.BOTH.,#7);",
    "#9=PRESENTATION_STYLE_ASSIGNMENT((#8));",
    "#10=STYLED_ITEM(' ',(#9),#1);",
    "#11=MANIFOLD_SOLID_BREP('Lid',#2);",
    "#12=COLOUR_RGB('Blue',0.,0.,1.);",
    "#13=SURFACE_STYLE_RENDERING_WITH_PROPERTIES(.FLAT.,#12,$);",
    "#14=STYLED_ITEM('',(#13),#11);",
    "#15=MANIFOLD_SOLID_BREP('Plain',#2);",
    "ENDSEC;",
    "END-ISO-10303-21;",
  ].join("\n");
  const sc = styledColours(text);
  check(sc.length === 2, `styled colours: two styled items read (${sc.length})`);
  const first = sc[0];
  check(first?.item === 1 && first.itemType === "MANIFOLD_SOLID_BREP" && first.name === "Body; #9", `styled colours: the first item is the body, its name kept (${first?.name})`);
  check(first !== undefined && Math.abs(first.color[0] - 0.827450980392) < 1e-9 && Math.abs(first.color[2] - 0.490196078431) < 1e-9, "styled colours: the chain's COLOUR_RGB numbers as written");
  check(sc[1]?.name === "Lid" && sc[1].color.join(",") === "0,0,1", "styled colours: a rendering style reaches its colour too");
  check(styledColours("DATA;\n#1=CARTESIAN_POINT('',(0.,0.,0.));\nENDSEC;").length === 0, "styled colours: none in a file with no styled item");
}

// Rodeo's writer: grey and brown, written as the file's numbers, read back as the same numbers
{
  const model = {
    layers: [
      {
        id: "L",
        name: "Design Layer-1",
        elevation: 0,
        objects: [
          { id: "o", name: "Grey", className: "None", pieces: [{ color: "#808080", opacity: 1, triangles: new Float32Array(box(0, 0, 0, 1000, 1000, 1000)) }] },
          { id: "p", name: "Brown", className: "None", pieces: [{ color: "#a0522d", opacity: 1, triangles: new Float32Array(box(3000, 0, 0, 4000, 1000, 1000)) }] },
        ],
      },
    ],
  } as unknown as Model3D;
  const r = exportStep(model, false, "Colours", new Date("2026-12-06T12:00:00Z"));
  const written = styledColours(r.text);
  const f = await readStep(bytesOf(r.text), load);
  const got = occtColours(f);
  const want: Rgb3[] = [
    [0x80 / 255, 0x80 / 255, 0x80 / 255],
    [0xa0 / 255, 0x52 / 255, 0x2d / 255],
  ];
  check(written.length >= 2 && want.every((w) => written.some((s) => same(s.color, w))), "writer: the file holds #808080 and #a0522d as its own numbers");
  check(want.every((w) => got.some((c) => same(c, w))), `STEP round trip: grey and brown come back as the file's numbers (${got.map((c) => c.map((v) => Math.round(v * 255)).join("/")).join(" ")})`);
}

// the CAx-IF colour files that occt-import-js ships: each file's styled colours set against the parts' colours
const SHAPES = new Set(["MANIFOLD_SOLID_BREP", "ADVANCED_FACE", "SHELL_BASED_SURFACE_MODEL", "CLOSED_SHELL", "OPEN_SHELL"]);
const cax = join(dirname(createRequire(import.meta.url).resolve("occt-import-js/package.json")), "test/testfiles/cax-if");
const env = process.env.STEP_SAMPLES; // optional: a folder of public STEP files (AP242 and others), each row compared as the CAx-IF files are
const files = ["sg1-c5-214.stp", "as1-oc-214.stp", "as1-tu-203.stp", "dm1-pe-214.stp", "dm1-id-214.stp", "io1-cm-214.stp", "io1-tu-203.stp", "as1_pe_203.stp", "dm1-oc-214.stp"];
const sources = [...files.map((n) => join(cax, n)), ...(env ? [join(env, "AP242", "inkbox-all-screen-keyboard-lidLeft.step")] : [])];
for (const path of sources) {
  const name = path.split("/").slice(-1)[0] as string;
  if (!existsSync(path)) {
    check(false, `${name}: present in occt-import-js's test files`);
    continue;
  }
  const text = readFileSync(path, "utf8");
  // only the styled items of shapes: occt gives colours of shapes, not of curves or text
  const direct = styledColours(text).filter((s) => SHAPES.has(s.itemType));
  const distinct = (cs: Rgb3[]): Rgb3[] => cs.reduce<Rgb3[]>((acc, c) => (acc.some((a) => same(a, c)) ? acc : [...acc, c]), []);
  const dc = distinct(direct.map((s) => s.color));
  const f = await readStep(bytesOf(text), load);
  const oc = distinct(occtColours(f));
  const hit = (a: Rgb3[], b: Rgb3[]): number => a.filter((c) => b.some((d) => same(c, d))).length;
  // every colour occt gives a part is one the file styles a shape with, and every face override shows in occt
  const overrides = distinct(direct.filter((s) => s.overriding).map((s) => s.color));
  const ok = direct.length === 0 || (hit(oc, dc) === oc.length && hit(overrides, oc) === overrides.length);
  console.log(`  ${name}: ${direct.length} styled items in ${dc.length} colours; ${oc.length} colours from occt (encoded to sRGB); ${f.tree ? partsOf(f.tree.top).length : 0} parts`);
  check(ok, direct.length === 0 ? `${name}: no shape styled, so nothing compared (hollow pass)` : `${name}: the styled colours are the parts' colours after the sRGB encode`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
