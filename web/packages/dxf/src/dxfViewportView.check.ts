// Checks what a sheet's VIEWPORT looks at (read.ts viewportOf, viewportView, clipOutline), in the TypeScript and in
// dxf.wasm: a view turned by its twist, one clipped to a shape, and one from before AutoCAD 2000, whose view is in its
// MVIEW extended data. Run from web/:
//   npx tsx packages/dxf/src/dxfViewportView.check.ts </dev/null
// The files are made up here. What each viewport must look at is worked out from the format's own rule: a point in the
// view's coordinates is the model point less the target, turned anticlockwise by the twist.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { parseDxf } from "./read.ts";
import { parseDxfWasm } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;
type P = { x: number; y: number };
const at = (p: P | undefined, x: number, y: number, tol = 1e-6): boolean => p !== undefined && near(p.x, x, tol) && near(p.y, y, tol);
const pairs = (...p: (string | number)[]): string => p.map((v) => `${v}\n`).join("");

/** The file read by the TypeScript, after checking that the module reads the same sheets. */
function read(text: string, what: string): ReturnType<typeof parseDxf> {
  const d = parseDxf(text);
  const w = parseDxfWasm(text);
  check(w !== NO_WASM && JSON.stringify(w.layouts) === JSON.stringify(d.layouts), `${what}: dxf.wasm gives the same sheets as the TypeScript`);
  return d;
}

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

// a modern file in millimetres, with a 297 by 210 sheet and the viewports given
const modern = (...viewports: string[]): string =>
  [
    pairs(0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1027", 9, "$INSUNITS", 70, 4, 0, "ENDSEC"),
    pairs(0, "SECTION", 2, "TABLES", 0, "TABLE", 2, "BLOCK_RECORD", 0, "BLOCK_RECORD", 5, "1B", 2, "*Paper_Space", 0, "ENDTAB", 0, "ENDSEC"),
    pairs(0, "SECTION", 2, "ENTITIES"),
    pairs(0, "LINE", 5, "30", 330, "1F", 8, "0", 10, 0, 20, 0, 11, 5, 21, 5),
    ...viewports,
    pairs(0, "ENDSEC"),
    pairs(0, "SECTION", 2, "OBJECTS"),
    pairs(0, "LAYOUT", 5, "21", 100, "AcDbPlotSettings", 1, "", 44, 297, 45, 210, 72, 1, 73, 0, 100, "AcDbLayout", 1, "Sheet", 71, 1, 330, "1B"),
    pairs(0, "ENDSEC", 0, "EOF"),
  ].join("");
const viewport = (handle: string, id: number, ...more: (string | number)[]): string =>
  pairs(0, "VIEWPORT", 5, handle, 67, 1, 330, "1B", 8, "0", 10, 148.5, 20, 105, 40, 100, 41, 50, 68, id, 69, id, 45, 5000, ...more);

{
  // turned a quarter about a target of 1000, 200: the model point p shows at view centre (-(p.y - 200), p.x - 1000)
  const d = read(modern(viewport("40", 2, 12, -30, 22, 40, 17, 1000, 27, 200, 16, 0, 26, 0, 36, 1, 51, 90)), "a turned view");
  const v = d.layouts?.[0]?.viewports[0];
  check(v?.rotation === 90 && !v.tilted, `its drawing is turned 90 degrees (${v?.rotation})`);
  check(at(v?.at, 1040, 230), `it looks at the model point under its middle (${v?.at.x}, ${v?.at.y})`);
  check(near(v?.scale ?? 0, 100), `at 1:100 (${v?.scale})`);
}

{
  // no twist: the middle is the target and the view centre added, to the last bit
  const d = read(modern(viewport("40", 2, 12, 0.1, 22, 0.2, 17, 0.7, 27, 0.4)), "a square-on view");
  const v = d.layouts?.[0]?.viewports[0];
  check(v?.at.x === 0.7 + 0.1 && v.at.y === 0.4 + 0.2 && v.rotation === 0 && v.clip === undefined, "it looks at its target and view centre added, and is neither turned nor clipped");
}

{
  // a view from the side is a plan here, and said so
  const d = read(modern(viewport("40", 2, 16, 0, 26, -1, 36, 0)), "a view from the side");
  check(d.layouts?.[0]?.viewports[0]?.tilted === true, "it is marked as one a plan can't show");
}

{
  // clip boundaries: a lightweight polyline with a half-circle end, a circle, an ellipse, an old polyline, and a handle nothing has
  const text = modern(
    viewport("40", 2, 340, "50"),
    viewport("41", 3, 340, "51"),
    viewport("42", 4, 340, "52"),
    viewport("43", 5, 340, "53"),
    viewport("44", 6, 340, "99"),
    pairs(0, "LWPOLYLINE", 5, "50", 67, 1, 330, "1B", 8, "0", 90, 4, 70, 1, 10, 108.5, 20, 80, 10, 188.5, 20, 80, 42, 1, 10, 188.5, 20, 130, 10, 108.5, 20, 130),
    pairs(0, "CIRCLE", 5, "51", 67, 1, 330, "1B", 8, "0", 10, 148.5, 20, 105, 40, 25),
    pairs(0, "ELLIPSE", 5, "52", 67, 1, 330, "1B", 8, "0", 10, 148.5, 20, 105, 11, 0, 21, 25, 40, 0.4, 41, 0, 42, 6.283185307179586),
    pairs(0, "POLYLINE", 5, "53", 67, 1, 330, "1B", 8, "0", 66, 1, 70, 1, 10, 0, 20, 0),
    pairs(0, "VERTEX", 5, "54", 67, 1, 330, "53", 8, "0", 10, 148.5, 20, 130),
    pairs(0, "VERTEX", 5, "55", 67, 1, 330, "53", 8, "0", 10, 98.5, 20, 80),
    pairs(0, "VERTEX", 5, "56", 67, 1, 330, "53", 8, "0", 10, 198.5, 20, 80),
    pairs(0, "SEQEND", 5, "57", 67, 1, 330, "53", 8, "0"),
  );
  const [rounded, circle, ellipse, triangle, lost] = read(text, "clipped views").layouts?.[0]?.viewports ?? [];
  const right = Math.max(...(rounded?.clip ?? []).map((p) => p.x));
  check(near(right, 65, 0.1) && at(rounded?.clip?.[0], -40, -25), `a polyline's arcs are followed: its half circle reaches 65 mm right of the sheet's centre (${right})`);
  check((circle?.clip?.length ?? 0) > 20 && circle!.clip!.every((p) => near(Math.hypot(p.x, p.y), 25)), "a circle is a ring of its radius");
  check((ellipse?.clip?.length ?? 0) > 20 && ellipse!.clip!.every((p) => near((p.x / 10) ** 2 + (p.y / 25) ** 2, 1)), "an ellipse is a ring on it, 25 along its long axis and 10 across");
  check(triangle?.clip?.length === 3 && at(triangle.clip[0], 0, 25) && at(triangle.clip[1], -50, -25) && at(triangle.clip[2], 50, -25), "an old polyline is its vertices");
  check([rounded, circle, ellipse, triangle].every((v) => v?.clipped === false), "each of them is read, so none is counted as lost");
  check(lost?.clip === undefined && lost?.clipped === true, "a boundary that isn't in the file is counted, and its view is the full rectangle");
}

{
  // R12: the view is in the extended data, its twist in radians, its frozen layers by name; the paper is in inches
  const quarter = Math.PI / 2;
  const mview = (twist: number, ...frozen: string[]): string =>
    pairs(1001, "ACAD", 1000, "MVIEW", 1002, "{", 1070, 16, 1010, 100, 1020, 20, 1030, 0, 1010, 0, 1020, 0, 1030, 1, 1040, twist, 1040, 120, 1040, -3, 1040, 4, 1040, 50, 1040, 0, 1040, 0) +
    pairs(1070, 0, 1070, 100, 1070, 1, 1070, 1, 1070, 0, 1070, 0, 1070, 0, 1070, 0, 1040, 0, 1040, 0, 1040, 0, 1040, 1, 1040, 1, 1040, 1, 1040, 1, 1070, 0, 1002, "{") +
    pairs(...frozen.flatMap((n) => [1003, n]), 1002, "}", 1002, "}");
  const old = (limits: [number, number]): string =>
    [
      pairs(0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1009", 9, "$PLIMMIN", 10, 0, 20, 0, 9, "$PLIMMAX", 10, limits[0], 20, limits[1], 0, "ENDSEC"),
      pairs(0, "SECTION", 2, "ENTITIES"),
      pairs(0, "LINE", 8, "0", 10, 0, 20, 0, 11, 5, 21, 5),
      pairs(0, "VIEWPORT", 8, "0", 67, 1, 10, 5.5, 20, 4.25, 40, 11, 41, 8.5, 68, 1, 69, 1) + mview(0),
      pairs(0, "VIEWPORT", 8, "0", 67, 1, 10, 5.5, 20, 4.25, 40, 4, 41, 3, 68, 2, 69, 2) + mview(quarter, "WALLS", "NOTES"),
      pairs(0, "ENDSEC", 0, "EOF"),
    ].join("");
  const sheet = read(old([11, 8.5]), "an R12 sheet").layouts?.[0];
  check(sheet?.width === 11 * 25.4 && sheet.height === 8.5 * 25.4, `limits of 11 by 8.5 are inches (${sheet?.width} by ${sheet?.height} mm)`);
  check(sheet?.viewports.length === 1, `one viewport, the paper's own left out (${sheet?.viewports.length})`);
  const v = sheet?.viewports[0];
  check(at(v?.centre, 0, 0) && near(v?.width ?? 0, 101.6) && near(v?.height ?? 0, 76.2), "it sits at the middle of the sheet, 4 by 3 inches");
  check(near(v?.rotation ?? 0, 90, 1e-9) && at(v?.at, 104, 23), `its view is the one in the extended data, turned a quarter (${v?.rotation}; ${v?.at.x}, ${v?.at.y})`);
  check(near(v?.scale ?? 0, 120 / 76.2), `120 units on 3 inches (1:${v?.scale})`);
  check(JSON.stringify(v?.frozen) === JSON.stringify(["WALLS", "NOTES"]), `its frozen layers are the ones it names (${v?.frozen.join(", ")})`);
  const metric = read(old([420, 297]), "an R12 sheet in millimetres").layouts?.[0];
  check(metric?.width === 420 && metric.height === 297, `limits of 420 by 297 are millimetres (${metric?.width} by ${metric?.height})`);
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
