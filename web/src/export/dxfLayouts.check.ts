// Node check of the DXF writer's layouts: a sheet layer is a layout in every version after R12. Run from web/:
// npx tsx src/export/dxfLayouts.check.ts. The built drawing has a design layer with two layers of objects, two sheet
// layers with their own objects, and a viewport on each sheet looking at a different part of the plan at a different
// scale; the second viewport hides the detail layer in it, which the file freezes. Each version from 2000 to 2018 is
// read back with Rodeo's DXF reader: the sheets come back as sheets with their names, paper and objects, their
// viewports with their centre, size, model point, scale and frozen layers, and model space holds the design layers only.
// The handles are unique and every owner, layout and frozen reference names one that exists. With EZDXF_PY set (run with
// -I), ezdxf audits each file with 0 errors and lists its layouts and viewports. With ROSETTA_DIR set, the public
// Vectorworks files with sheets and viewports are exported (2013) and read back the same way.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { BBox, Pt, VwxDocument } from "@rodeo.build/vwx/types";
import { type DxfDrawing, type DxfLayout, type DxfLayoutViewport, type DxfShape, parseDxf } from "@rodeo.build/dxf/read";
import { exportDxf } from "@rodeo.build/dxf/write";
import { dwgFromDxf, exportDwg } from "@rodeo.build/dwg/write";
import { parseDwg } from "@rodeo.build/dwg/read";
import { paperViewportsOf } from "@rodeo.build/dxf/dxfLayouts";

const VERSIONS = ["2000", "2004", "2007", "2010", "2013", "2018"] as const;

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The plan and the two sheets: names, the viewports' wanted geometry, and the objects each layer holds. */
function layoutDrawing(): { doc: VwxDocument; plan: string; detail: string; sheetA: string; sheetB: string; viewA: string; viewB: string } {
  const s = openVwx(blankDrawing("mm"), "dxf-layouts-check.vwx");
  const plan = s.doc.layers()[0].id;
  s.renameLayer(plan, "Plan");
  const detail = s.createLayer("Detail", "design", 50);
  const sheetA = s.createLayer("Sheet A", "sheet", 1);
  const sheetB = s.createLayer("Sheet B", "sheet", 1);
  s.setSheetPage(sheetA, { width: 297, height: 210 });
  s.setSheetPage(sheetB, { width: 420, height: 297 });
  s.addObject(plan, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });
  s.addObject(plan, { kind: "arc", center: { x: 2000, y: 1500 }, radius: 900, startAngle: 0, sweepAngle: 360 });
  s.addObject(detail, { kind: "line", a: { x: 20000, y: 0 }, b: { x: 21000, y: 800 } });
  s.addObject(sheetA, { kind: "rect", x0: -140, y0: -95, x1: 140, y1: 95 });
  s.addObject(sheetA, { kind: "text", at: { x: -130, y: 85 }, text: "Sheet A", height: 6 });
  s.addObject(sheetB, { kind: "rect", x0: -200, y0: -140, x1: 200, y1: 140 });
  s.addObject(sheetB, { kind: "line", a: { x: -200, y: 0 }, b: { x: 200, y: 0 } });
  // A looks at the plan at 1:100 with both layers shown; B looks at the detail's place at 1:50 with the detail layer hidden in it
  const viewA = s.createViewport(sheetA, {
    scale: 100,
    box: { x0: -130, y0: -80, x1: 0, y1: 80 },
    at: { x: 2000, y: 1500 },
    layers: [{ id: plan, visibility: "visible" }, { id: detail, visibility: "visible" }],
    classes: [],
  });
  const viewB = s.createViewport(sheetB, {
    scale: 50,
    box: { x0: 20, y0: -100, x1: 180, y1: 100 },
    at: { x: 20500, y: 500 },
    layers: [{ id: plan, visibility: "visible" }, { id: detail, visibility: "hidden" }],
    classes: [],
  });
  return { doc: s.doc, plan, detail, sheetA, sheetB, viewA, viewB };
}

/** The segments of a read-back shape: a line, and the edges of a polyline (closed or not). */
function segmentsOf(s: DxfShape): [Pt, Pt][] {
  if (s.kind === "line") return [[s.a, s.b]];
  if (s.kind === "polyline") {
    const out: [Pt, Pt][] = [];
    for (let i = 0; i + 1 < s.points.length; i++) out.push([s.points[i], s.points[i + 1]]);
    if (s.closed && s.points.length > 2) out.push([s.points[s.points.length - 1], s.points[0]]);
    return out;
  }
  return [];
}

/** The four edges of a rectangle. */
function rectSegments(b: BBox): [Pt, Pt][] {
  const p = [
    { x: b.x0, y: b.y0 },
    { x: b.x1, y: b.y0 },
    { x: b.x1, y: b.y1 },
    { x: b.x0, y: b.y1 },
  ];
  return p.map((q, i): [Pt, Pt] => [q, p[(i + 1) % 4]]);
}

/** Whether two lists of segments are the same, each one matched by one of the other within 1e-6 mm. */
function sameSegments(a: [Pt, Pt][], b: [Pt, Pt][]): boolean {
  const near = (p: Pt, q: Pt): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= 1e-6;
  if (a.length !== b.length) return false;
  const left = [...b];
  for (const [p, q] of a) {
    const at = left.findIndex(([r, t]) => (near(p, r) && near(q, t)) || (near(p, t) && near(q, r)));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return left.length === 0;
}

/** The same within a tolerance on each number, for the viewports' geometry as the file's six decimals and the transform give it. */
const close = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const ptClose = (a: Pt, b: Pt, tol = 1e-6): boolean => close(a.x, b.x, tol) && close(a.y, b.y, tol);

/** The strings and numbers of a value in key order, so two read-backs of one shape can be compared leaf by leaf. */
function leavesOf(v: unknown, out: (string | number | boolean)[] = []): (string | number | boolean)[] {
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") out.push(v);
  else if (Array.isArray(v)) for (const x of v) leavesOf(x, out);
  else if (v && typeof v === "object") for (const k of Object.keys(v).sort()) leavesOf((v as Record<string, unknown>)[k], out);
  return out;
}

/** Two leaf lists agree: numbers within 1e-6, everything else exactly. */
function sameLeaves(a: readonly (string | number | boolean)[], b: readonly (string | number | boolean)[]): boolean {
  return a.length === b.length && a.every((x, i) => (typeof x === "number" && typeof b[i] === "number" ? close(x, b[i] as number) : x === b[i]));
}

/** Each object of one list matched by one of the other (its layer and shape leaves), with none left over. */
function sameObjects(a: readonly { layer: string; shape: unknown }[], b: readonly { layer: string; shape: unknown }[]): boolean {
  if (a.length !== b.length) return false;
  const left = b.map((e) => leavesOf([e.layer, e.shape]));
  for (const e of a) {
    const want = leavesOf([e.layer, e.shape]);
    const at = left.findIndex((l) => sameLeaves(want, l));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return left.length === 0;
}

/** Each viewport of one sheet matched by one of the other: centre, size, model point, scale and frozen layers. */
function sameViewports(a: readonly DxfLayoutViewport[], b: readonly DxfLayoutViewport[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...b];
  for (const v of a) {
    const at = left.findIndex((g) => ptClose(g.centre, v.centre) && close(g.width, v.width) && close(g.height, v.height) && ptClose(g.at, v.at) && close(g.scale, v.scale) && JSON.stringify(g.frozen) === JSON.stringify(v.frozen));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return left.length === 0;
}

/** The handles a file names: its own (group 5, except the header's $HANDSEED) and the ones its groups 330, 331, 340 and 350 point at. */
function handleProblems(text: string): string[] {
  const own = new Map<string, number>();
  const refs: { code: string; value: string }[] = [];
  const lines = text.split("\n");
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const value = lines[i + 1].trim();
    if (code === "5" && !(i >= 2 && lines[i - 1].trim() === "$HANDSEED")) own.set(value, (own.get(value) ?? 0) + 1);
    if (code === "330" || code === "340" || code === "350" || code === "331") refs.push({ code, value });
  }
  const problems: string[] = [];
  for (const [h, n] of own) if (n > 1) problems.push(`handle ${h} is given ${n} times`);
  for (const r of refs) if (r.value !== "0" && !own.has(r.value)) problems.push(`group ${r.code} names no handle: ${r.value}`);
  return problems;
}

/** What ezdxf reads of a file: its audit error count, its layouts in tab order with their viewports and the model's layers. */
const EZDXF_READ = `
import sys, json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
out = {"version": doc.dxfversion, "errors": len(auditor.errors), "layouts": [], "model_layers": sorted({e.dxf.layer for e in doc.modelspace()})}
for name in doc.layouts.names_in_taborder():
    lo = doc.layouts.get(name)
    vps = []
    for vp in (lo.viewports() if name != "Model" else []):
        d = vp.dxf
        frozen = [str(n) for n in vp.frozen_layers]
        vps.append({"id": d.id, "centre": [d.center.x, d.center.y], "width": d.width, "height": d.height,
                    "view_height": d.view_height, "view_centre": [d.view_center_point.x, d.view_center_point.y],
                    "frozen": sorted(frozen)})
    out["layouts"].append({"name": name, "tab": lo.dxf.get("taborder", 0), "paper": [lo.dxf.get("paper_width", 0), lo.dxf.get("paper_height", 0)],
                           "entities": len(list(lo.entity_space)), "viewports": vps})
print(json.dumps(out))
`;

/**
 * The DXF text with new groups in one VIEWPORT record (the one whose ID, group 69, is `id`, and whose centre's X, group 10,
 * is `centreX`: each sheet has a viewport 2): a code the record has is replaced, one it lacks is added at its end.
 */
function patchViewport(text: string, id: string, centreX: string, values: Readonly<Record<number, string>>): string {
  const groups: { code: string; value: string }[] = [];
  const lines = text.split("\n");
  for (let i = 0; i + 1 < lines.length; i += 2) groups.push({ code: lines[i].trim(), value: lines[i + 1] });
  for (let k = 0; k < groups.length; k++) {
    if (groups[k].code !== "0" || groups[k].value.trim() !== "VIEWPORT") continue;
    let e = k + 1;
    while (e < groups.length && groups[e].code !== "0") e++;
    const rec = groups.slice(k, e);
    if (rec.find((g) => g.code === "69")?.value.trim() !== id || rec.find((g) => g.code === "10")?.value.trim() !== centreX) continue;
    for (const [code, value] of Object.entries(values)) {
      const at = rec.findIndex((g) => g.code === code);
      if (at >= 0) rec[at] = { code, value };
      else rec.push({ code, value });
    }
    groups.splice(k, e - k, ...rec);
    return groups.map((g) => `${g.code}\n${g.value}\n`).join("");
  }
  throw new Error(`no VIEWPORT with id ${id}`);
}

/** The groups of one VIEWPORT record of DXF text (by its ID and centre's X), as code and value lists. */
function viewportGroupsOf(text: string, id: string, centreX: string): Map<number, string[]> {
  const lines = text.split("\n");
  const groups: { code: number; value: string }[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) groups.push({ code: Number(lines[i].trim()), value: lines[i + 1].trim() });
  for (let k = 0; k < groups.length; k++) {
    if (groups[k].code !== 0 || groups[k].value !== "VIEWPORT") continue;
    let e = k + 1;
    while (e < groups.length && groups[e].code !== 0) e++;
    const rec = groups.slice(k, e);
    if (rec.find((g) => g.code === 69)?.value !== id || rec.find((g) => g.code === 10)?.value !== centreX) continue;
    const out = new Map<number, string[]>();
    for (const g of rec) out.set(g.code, [...(out.get(g.code) ?? []), g.value]);
    return out;
  }
  return new Map();
}

const ezdxfPython = process.env.EZDXF_PY;

/** A version's file checked with ezdxf: its audit errors, layouts and the viewports of each. */
function ezdxfRead(text: string, version: string): { version: string; errors: number; layouts: { name: string; tab: number; entities: number; viewports: { id: number; centre: number[]; width: number; height: number; view_height: number; view_centre: number[]; frozen: string[] }[] }[]; model_layers: string[] } | null {
  if (!ezdxfPython) return null;
  const path = join(tmpdir(), `dxf-layouts-${version}-${process.pid}.dxf`);
  writeFileSync(path, text);
  const run = spawnSync(ezdxfPython, ["-I", "-c", EZDXF_READ, path], { encoding: "utf8" });
  rmSync(path, { force: true });
  if (run.status !== 0) {
    check(false, `${version}: ezdxf could not read the file (${run.stderr.split("\n").slice(-2).join(" ")})`);
    return null;
  }
  return JSON.parse(run.stdout);
}

const built = layoutDrawing();
const planName = "Plan";
const detailName = "Detail";
const sheetARect: BBox = { x0: -140, y0: -95, x1: 140, y1: 95 };
const sheetBRect: BBox = { x0: -200, y0: -140, x1: 200, y1: 140 };
const wantA = { centre: { x: -65, y: 0 }, width: 130, height: 160, at: { x: 2000, y: 1500 }, scale: 100 };
const wantB = { centre: { x: 100, y: 0 }, width: 160, height: 200, at: { x: 20500, y: 500 }, scale: 50 };

for (const version of VERSIONS) {
  const text = exportDxf(built.doc, { version });
  const d: DxfDrawing = parseDxf(text);
  const layouts: readonly DxfLayout[] = d.layouts ?? [];
  check(layouts.length === 2, `${version}: two sheets come back as two layouts (${layouts.map((l) => l.name).join(", ")})`);
  const [a, b] = layouts;
  if (!a || !b) continue;
  check(a.name === "Sheet A" && b.name === "Sheet B", `${version}: the layouts keep their names and tab order`);
  check(a.width === 297 && a.height === 210 && b.width === 420 && b.height === 297, `${version}: the paper sizes come back in millimetres`);

  // model space holds the design layers only, and the sheets' objects are on their paper
  const modelLayers = new Set(d.entities.map((e) => e.layer));
  check(modelLayers.has(planName) && modelLayers.has(detailName) && !modelLayers.has("Sheet A") && !modelLayers.has("Sheet B"), `${version}: model space holds the design layers only (${[...modelLayers].join(", ")})`);
  check(d.entities.length === 3, `${version}: the three design objects are in model space (${d.entities.length})`);
  const paperA = a.paper.entities.flatMap((e) => segmentsOf(e.shape));
  check(sameSegments(paperA, rectSegments(sheetARect)), `${version}: sheet A's rectangle is on its paper at its sheet coordinates`);
  check(JSON.stringify(a.paper.entities).includes("Sheet A"), `${version}: sheet A's title text is on its paper`);
  const paperB = b.paper.entities.flatMap((e) => segmentsOf(e.shape));
  check(sameSegments(paperB, [...rectSegments(sheetBRect), [{ x: -200, y: 0 }, { x: 200, y: 0 }]]), `${version}: sheet B's rectangle and line are on its paper`);

  // the viewports: the paper's own (id 1) is left out, and each sheet's plan viewport comes back with its geometry
  check(a.viewports.length === 1 && b.viewports.length === 1, `${version}: one plan viewport on each sheet comes back`);
  const va = a.viewports[0];
  const vb = b.viewports[0];
  if (va) {
    check(ptClose(va.centre, wantA.centre) && close(va.width, wantA.width) && close(va.height, wantA.height), `${version}: viewport A's centre and size on sheet A`);
    check(ptClose(va.at, wantA.at) && close(va.scale, wantA.scale), `${version}: viewport A looks at its model point at 1:${wantA.scale}`);
    check(va.frozen.length === 0, `${version}: viewport A freezes nothing`);
  }
  if (vb) {
    check(ptClose(vb.centre, wantB.centre) && close(vb.width, wantB.width) && close(vb.height, wantB.height), `${version}: viewport B's centre and size on sheet B`);
    check(ptClose(vb.at, wantB.at) && close(vb.scale, wantB.scale), `${version}: viewport B looks at its model point at 1:${wantB.scale}`);
    check(JSON.stringify(vb.frozen) === JSON.stringify([detailName]), `${version}: viewport B freezes the detail layer (${vb.frozen.join(", ")})`);
  }

  const problems = handleProblems(text);
  check(problems.length === 0, `${version}: every handle is unique and every reference names one (${problems.slice(0, 3).join("; ")})`);

  const ez = ezdxfRead(text, version);
  if (ez) {
    check(ez.errors === 0, `${version}: ezdxf audits the file with 0 errors (${ez.errors})`);
    check(JSON.stringify(ez.layouts.map((l) => l.name)) === JSON.stringify(["Model", "Sheet A", "Sheet B"]), `${version}: ezdxf reads Model, Sheet A and Sheet B in tab order`);
    check(JSON.stringify(ez.model_layers) === JSON.stringify([detailName, planName]), `${version}: ezdxf finds the design layers in model space (${ez.model_layers.join(", ")})`);
    const ezA = ez.layouts.find((l) => l.name === "Sheet A")?.viewports.filter((v) => v.id !== 1) ?? [];
    const ezB = ez.layouts.find((l) => l.name === "Sheet B")?.viewports.filter((v) => v.id !== 1) ?? [];
    check(ezA.length === 1 && close(ezA[0].view_height, wantA.height * wantA.scale, 1e-4), `${version}: ezdxf reads viewport A's view height as its box times 1:${wantA.scale}`);
    check(ezB.length === 1 && JSON.stringify(ezB[0].frozen) === JSON.stringify([detailName]), `${version}: ezdxf reads viewport B's frozen layer`);
    console.log(`     ezdxf ${ez.version}: ${ez.layouts.map((l) => `${l.name} (${l.entities} entities, ${l.viewports.length} viewports)`).join("; ")}`);
  }
}

// A symbol on a sheet (a title block, say) is a BLOCK and an INSERT in the sheet's paper space, as a symbol on a design layer
// is in model space. The symbol is made from two lines on the design layer (which keeps one instance at the origin) and placed
// on the sheet at (100, -60): the paper holds its two lines there, and the block is in BLOCKS.
{
  const s = openVwx(blankDrawing("mm"), "dxf-layouts-symbol.vwx");
  const plan = s.doc.layers()[0].id;
  const sheet = s.createLayer("Title", "sheet", 1);
  s.setSheetPage(sheet, { width: 297, height: 210 });
  const pair = [
    s.addObject(plan, { kind: "line", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } }),
    s.addObject(plan, { kind: "line", a: { x: 0, y: 500 }, b: { x: 1000, y: 500 } }),
  ];
  s.createSymbol(pair, "Pair", { x: 0, y: 0 });
  const index = s.doc.symbolDefs().find((d) => d.name === "Pair")?.index;
  if (index === undefined) throw new Error("the symbol was not made");
  s.insertSymbol(sheet, index, { x: 100, y: -60 });
  const wanted: [Pt, Pt][] = [
    [{ x: 100, y: -60 }, { x: 1100, y: -60 }],
    [{ x: 100, y: 440 }, { x: 1100, y: 440 }],
  ];
  for (const version of VERSIONS) {
    const text = exportDxf(s.doc, { version });
    const d = parseDxf(text);
    const sheetBack = d.layouts?.find((l) => l.name === "Title");
    const onPaper = sheetBack?.paper.entities.flatMap((e) => segmentsOf(e.shape)) ?? [];
    check(sameSegments(onPaper, wanted), `${version}: a symbol on a sheet is drawn on its paper at its place (${onPaper.length} segments)`);
    check(text.includes("\nINSERT\n") && text.includes("\nBLOCK\n"), `${version}: the sheet's symbol is an INSERT of a BLOCK`);
    const atOrigin: [Pt, Pt][] = [
      [{ x: 0, y: 0 }, { x: 1000, y: 0 }],
      [{ x: 0, y: 500 }, { x: 1000, y: 500 }],
    ];
    check(sameSegments(d.entities.flatMap((e) => segmentsOf(e.shape)), atOrigin) && d.entities.every((e) => e.layer === s.doc.layers()[0].name), `${version}: model space keeps the symbol's instance at the origin, on the plan layer`);
  }
}

// A viewport turned on its sheet: its twist and view centre say so, and it comes back looking at the same place, turned as it was
{
  const s = openVwx(blankDrawing("mm"), "dxf-layouts-turned.vwx");
  const plan = s.doc.layers()[0].id;
  s.addObject(plan, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });
  const sheet = s.createLayer("Turned", "sheet", 1);
  s.setSheetPage(sheet, { width: 297, height: 210 });
  const layers = [{ id: plan, visibility: "visible" as const }];
  s.createViewport(sheet, { scale: 50, box: { x0: -140, y0: -80, x1: -10, y1: 80 }, at: { x: 2000, y: 1500 }, rotation: 30, layers, classes: [] });
  s.createViewport(sheet, { scale: 50, box: { x0: 10, y0: -80, x1: 140, y1: 80 }, at: { x: 2000, y: 1500 }, rotation: -90, layers, classes: [] });
  for (const version of VERSIONS) {
    const text = exportDxf(s.doc, { version });
    const back = parseDxf(text).layouts?.[0]?.viewports ?? [];
    check(back.length === 2 && close(back[0].rotation, 30) && close(back[1].rotation, -90), `${version}: turned viewports come back turned (${back.map((v) => v.rotation).join(", ")})`);
    check(back.every((v) => ptClose(v.at, { x: 2000, y: 1500 }, 1e-5) && close(v.scale, 50, 1e-6) && !v.tilted), `${version}: they look at the same place at the same scale`);
    // the view centre is what AutoCAD turns: at 30 degrees, the model point turned by 30 degrees
    const t = Math.PI / 6;
    const centre = `\n 12\n${(2000 * Math.cos(t) - 1500 * Math.sin(t)).toFixed(4)}`;
    check(text.replace(/\n12\n/g, "\n 12\n").includes(centre.slice(0, -1)), `${version}: the first one's view centre is on the turned axes (${centre.trim().split("\n")[1]})`);
  }
}

// R12 has no layouts: the sheets' objects stay in model space, as they always were
{
  const text = exportDxf(built.doc, { version: "r12" });
  const d = parseDxf(text);
  check(!text.includes("LAYOUT"), "r12: no LAYOUT objects (R12 has no layouts)");
  // R12 names its layers in underscores (no spaces are kept in a layer name there)
  check(d.entities.some((e) => e.layer === "Sheet_A"), "r12: the sheet's objects stay in model space as before");
}

// the rosetta files with sheets and viewports: each sheet comes back as a layout, and each plan viewport with its geometry
// where the sheets' entities sit, as AutoCAD writes a DXF: the first layout's in the ENTITIES section, flagged paper space
// (67 1) and owned by *Paper_Space's record, with that BLOCK empty; the second layout's in its *Paper_Space0 block
{
  const text = exportDxf(built.doc, { version: "2000" });
  const sectionAt = text.indexOf("\nENTITIES\n");
  const entitiesText = text.slice(sectionAt, text.indexOf("\nENDSEC\n", sectionAt));
  const paperCount = (entitiesText.match(/\n67\n1\n/g) ?? []).length;
  check(paperCount >= 3 && /\n0\nVIEWPORT\n/.test(entitiesText), `the first layout's paper entities are in ENTITIES flagged 67 (${paperCount}, its two viewports among them)`);
  // the BLOCK section: *Paper_Space's block holds nothing, *Paper_Space0's holds the second sheet's
  const blocksText = text.slice(text.indexOf("\nBLOCKS\n"), text.indexOf("\nENTITIES\n"));
  const blockOf = (name: string): string => {
    const at = blocksText.indexOf(`\n2\n${name}\n`);
    return at < 0 ? "" : blocksText.slice(at, blocksText.indexOf("\nENDBLK\n", at));
  };
  const first = blockOf("*Paper_Space");
  const second = blockOf("*Paper_Space0");
  check(first !== "" && !/\n0\n/.test(first.slice(first.indexOf("AcDbBlockBegin"))), "the *Paper_Space block is empty");
  check(/\n0\nVIEWPORT\n/.test(second) && /\n67\n1\n/.test(second), "the *Paper_Space0 block holds the second sheet's entities and its viewports");
}

// the DWG writer: both sheets come back as layouts, with the DXF read's names, pages, objects and viewports, and nothing skipped
{
  const dxfDrawing = parseDxf(exportDxf(built.doc, { version: "2000" }));
  const { bytes, report } = exportDwg(built.doc);
  const dwg = parseDwg(bytes, new Map(), new Map(), { strictCrc: true });
  check(Object.keys(report.skipped).length === 0, `DWG: nothing is skipped (${JSON.stringify(report.skipped)})`);
  const want = dxfDrawing.layouts ?? [];
  const got = dwg.layouts ?? [];
  check(want.length === 2 && got.length === 2, `DWG: both sheets come back as layouts (${got.map((l) => l.name).join(", ")})`);
  want.forEach((a, i) => {
    const b = got[i];
    if (!b) return;
    check(a.name === b.name, `DWG: sheet ${i + 1} is named as the DXF's (${b.name})`);
    check(close(a.width, b.width) && close(a.height, b.height), `DWG: ${a.name}'s page is the DXF's (${b.width} by ${b.height} mm)`);
    check(sameObjects(a.paper.entities, b.paper.entities), `DWG: ${a.name}'s objects read back as the DXF's (kind, layer and coordinates to 1e-6, ${b.paper.entities.length})`);
    check(sameViewports(a.viewports, b.viewports), `DWG: ${a.name}'s viewports read back as the DXF's (centre, size, model point, scale and frozen layers, ${b.viewports.length})`);
  });
  // sheet A's viewport with the fields the app does not set (twist, lens, clips, snap angle), given in its DXF: the DWG keeps
  // them and reads each back as the DXF has it (the angles in degrees, as the DXF does). It is the first sheet's, whose
  // viewports the reader gives on the drawing (the later sheets' are on their own layouts)
  const centreA = String(wantA.centre.x);
  const patched = patchViewport(exportDxf(built.doc, { version: "2000" }), "2", centreA, { 42: "35", 43: "2.5", 44: "-1.75", 50: "7.5", 51: "15" });
  const dxfVp = viewportGroupsOf(patched, "2", centreA);
  const dwgPatched = parseDwg(dwgFromDxf(patched).bytes, new Map(), new Map(), { strictCrc: true });
  const dwgVp = (dwgPatched.viewports ?? []).map((pairs) => {
    const out = new Map<number, string[]>();
    for (const p of pairs) out.set(p.code, [...(out.get(p.code) ?? []), p.value]);
    return out;
  });
  const matching = dwgVp.filter((vp) => close(Number(vp.get(40)?.[0]), wantA.width) && close(Number(vp.get(41)?.[0]), wantA.height));
  const codes = [10, 20, 40, 41, 12, 22, 16, 26, 36, 17, 27, 37, 42, 43, 44, 45, 50, 51];
  const missing = codes.filter((c) => {
    const want = dxfVp.get(c)?.[0];
    const got = matching[0]?.get(c)?.[0];
    return want === undefined || got === undefined || !close(Number(want), Number(got), 1e-6);
  });
  check(matching.length === 1 && missing.length === 0, `DWG: sheet A's viewport keeps its twist, lens, clips and snap angle as its DXF gives them (${missing.join(", ") || "all equal"})`);
  const modelLayers = new Set(dwg.entities.map((e) => e.layer));
  check(modelLayers.has(planName) && modelLayers.has(detailName) && !modelLayers.has("Sheet A") && !modelLayers.has("Sheet B"), `DWG: model space holds the design layers only (${[...modelLayers].join(", ")})`);
}

const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  const cases = ["annotation.sheet.multiple", "annotation.viewport.sheet", "ix.mech.viewport-crop-annotation-visibility"];
  let sheetsWanted = 0;
  let sheetsBack = 0;
  let viewsWanted = 0;
  let viewsBack = 0;
  let notPlan = 0;
  let outlines = 0;
  let turned = 0;
  for (const c of cases) {
    const bytes = new Uint8Array(readFileSync(`${rosetta}/files/${c}/${c}.v2023.vwx`));
    const doc = openVwx(bytes, `${c}.v2023.vwx`).doc;
    const sheets = doc.layers().filter((l) => l.kind === "sheet");
    const text = exportDxf(doc, { version: "2013", report: {} });
    const d = parseDxf(text);
    const layouts = (d.layouts ?? []).filter((l) => l.name !== "Model");
    const ez = ezdxfRead(text, c);
    if (ez) check(ez.errors === 0, `rosetta ${c}: ezdxf audits its 2013 layouts with 0 errors (${ez.errors})`);
    sheetsWanted += sheets.length;
    sheetsBack += Math.min(sheets.length, layouts.length);
    sheets.forEach((sheet, i) => {
      const pv = paperViewportsOf(doc, sheet.id);
      notPlan += pv.notPlans;
      const back = layouts[i]?.viewports ?? [];
      for (const v of pv.plans) {
        if (v.outline) outlines++;
        if (v.twist !== 0) turned++;
        viewsWanted++;
        const w = { x: (v.box.x0 + v.box.x1) / 2, y: (v.box.y0 + v.box.y1) / 2 };
        const got = back.find((g) => ptClose(g.centre, w, 1e-6) && close(g.width, v.box.x1 - v.box.x0) && close(g.height, v.box.y1 - v.box.y0));
        if (got && close(got.scale, v.scale, 1e-6) && ptClose(got.at, v.at, 1e-6)) viewsBack++;
      }
    });
    console.log(`     ${c}: ${sheets.length} sheet(s), ${layouts.length} layout(s) back, ${paperViewportsOf(doc, sheets[0]?.id ?? "").plans.length} viewport(s) on the first sheet`);
  }
  console.log(`     rosetta: ${sheetsBack} of ${sheetsWanted} sheets back as layouts, ${viewsBack} of ${viewsWanted} plan viewports back equal (not plans left out: ${notPlan}; cropped to an outline: ${outlines}; turned: ${turned})`);
  check(sheetsBack === sheetsWanted, `rosetta: every sheet comes back as a layout (${sheetsBack} of ${sheetsWanted})`);
  check(viewsBack === viewsWanted, `rosetta: every plan viewport comes back with its geometry (${viewsBack} of ${viewsWanted})`);
} else {
  check(true, "rosetta: skipped, set ROSETTA_DIR to the Vectorworks rosetta folder");
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures > 0) process.exit(1);
