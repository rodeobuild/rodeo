// File > Export > Export STEP (3D only): the 3D model as STEP (ISO 10303-21), for mechanical CAD
// such as SolidWorks, Fusion, Inventor, FreeCAD or Rhino. It is AP214 unless another version is asked for:
// AP203 (edition 1, CONFIG_CONTROL_DESIGN) keeps the geometry and the configuration-management entities but
// has no colours and no layers, which that schema does not have, so they are left out; AP242 (edition 1,
// AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF) keeps AP214's colours and layers under its own protocol.
// Each object's flat faces (the 3D view's triangles merged back into the faces they were cut from,
// packages/vwx/src/faces3d.ts) become planar B-rep faces
// with straight edges, its pieces that join along their edges one body: a solid when its faces close
// round it (every edge shared by two faces running opposite ways), else a surface model, named as the
// object. With `trimmed` every face is a body of its own, as Vectorworks' Export Solid as Trimmed
// Surfaces exports a cube as six. Bodies take their object's colour (a face of another colour its own),
// and each layer is a presentation layer holding its bodies. Millimetres, z up, as the drawing holds
// them; all of it one part. Curved surfaces go as the 3D view draws them, flat-faceted.

import { closes, facePlane, gatherModel, objectBodies, sub, len, type Face, type V3 } from "./bodies.ts";
import { exportIgesWasm } from "./igesWrite.ts";
import { stepString } from "@rodeo.build/codecs";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { PartsWriter } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";


export interface StepExport {
  /** The file in pieces, which join to `text`; a big model's file is written from these. */
  readonly parts: string[];
  readonly text: string;
  readonly solids: number;
  readonly surfaces: number;
  readonly faces: number;
}

/** A STEP real: always with a point, to a millionth (1.E-07 for an exponent). */
function real(v: number): string {
  const r = Math.round(v * 1e6) / 1e6;
  const s = String(Object.is(r, -0) ? 0 : r);
  if (!s.includes("e")) return s.includes(".") ? s : `${s}.`;
  return s.includes(".") ? s.replace("e", "E") : s.replace("e", ".E");
}

/**
 * The configuration-management entities an AP203 file carries, as CATIA's and FreeCAD's sample files do: who
 * created the part and owns it, when, and that it is approved and unclassified. The author is the program,
 * written as "Rodeo", not a person.
 */
function configuration(
  add: (entity: string) => string,
  c: { product: string; formation: string; definition: string; when: Date },
): void {
  const pao = add(`PERSON_AND_ORGANIZATION(${add("PERSON('Rodeo',$,'Rodeo',$,$,$)")},${add("ORGANIZATION('Rodeo','Rodeo','')")})`);
  add(`CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT(${pao},${add("PERSON_AND_ORGANIZATION_ROLE('creator')")},(${c.definition}))`);
  add(`CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT(${pao},${add("PERSON_AND_ORGANIZATION_ROLE('design_owner')")},(${c.product}))`);
  // the moment the file is written, in UTC
  const d = c.when;
  const zone = add("COORDINATED_UNIVERSAL_TIME_OFFSET(0,0,.AHEAD.)");
  const time = add(`LOCAL_TIME(${d.getUTCHours()},${d.getUTCMinutes()},${real(d.getUTCSeconds())},${zone})`);
  const date = add(`CALENDAR_DATE(${d.getUTCFullYear()},${d.getUTCMonth() + 1},${d.getUTCDate()})`);
  const when = add(`DATE_AND_TIME(${date},${time})`);
  add(`CC_DESIGN_DATE_AND_TIME_ASSIGNMENT(${when},${add("DATE_TIME_ROLE('creation_date')")},(${c.definition}))`);
  const approval = add(`APPROVAL(${add("APPROVAL_STATUS('not_yet_approved')")},'')`);
  add(`APPROVAL_PERSON_ORGANIZATION(${pao},${approval},${add("APPROVAL_ROLE('APPROVER')")})`);
  add(`APPROVAL_DATE_TIME(${when},${approval})`);
  add(`CC_DESIGN_APPROVAL(${approval},(${c.formation},${c.definition}))`);
  const level = add("SECURITY_CLASSIFICATION_LEVEL('unclassified')");
  add(`CC_DESIGN_SECURITY_CLASSIFICATION(${add(`SECURITY_CLASSIFICATION('unclassified','',${level})`)},(${c.formation}))`);
}

/** The STEP versions exportStep writes, oldest first: AP203 edition 1, AP214 (the 2000 edition) and AP242 edition 1. */
export const STEP_VERSIONS = ["ap203", "ap214", "ap242"] as const;
export type StepVersion = (typeof STEP_VERSIONS)[number];
/** The version written when none is asked for. */
export const STEP_DEFAULT: StepVersion = "ap214";

/** Each version's FILE_SCHEMA name, as the CAx-IF files and OpenCascade's writer give it. */
const SCHEMA: Record<StepVersion, string> = {
  ap203: "CONFIG_CONTROL_DESIGN",
  ap214: "AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }",
  ap242: "AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }",
};

/** Each version's application context and protocol definition (the year and name the protocol gives). */
const PROTOCOL: Record<StepVersion, { context: string; name: string; year: number }> = {
  ap203: { context: "configuration controlled 3D designs of mechanical parts and assemblies", name: "config_control_design", year: 1994 },
  ap214: { context: "core data for automotive mechanical design processes", name: "automotive_design", year: 2000 },
  ap242: { context: "Managed model based 3d engineering", name: "ap242_managed_model_based_3d_engineering", year: 2011 },
};

/** The writer's answer as StepExport (the same shape whichever side wrote it). */
function stepOut(parts: string[], solids: number, surfaces: number, faces: number): StepExport {
  return { parts, get text() { return parts.join(""); }, solids, surfaces, faces };
}

/** The mesh numbers (nine a triangle) and the objects with pieces in a model: what moduleWritesStep judges. */
export function stepModelSize(model: Model3D): { floats: number; objects: number } {
  let floats = 0;
  let objects = 0;
  for (const layer of model.layers)
    for (const obj of layer.objects) {
      objects++;
      for (const p of obj.pieces) floats += p.triangles.length;
    }
  return { floats, objects };
}

/**
 * The route's gate (moduleWritesStep). Once operation 50 has run on the module (`wasm.warm(50)`: the warm-up below, which
 * the editor runs while Export STEP's options are asked, or an earlier export), every model with a triangle goes to it
 * (MODULE_STEP_WARM_FLOATS): its code is compiled, and its first export wins from one triangle. In fresh Node 22
 * processes (2026-12-14, stepExportRoute.check.ts, the median of three) a warmed module's first export of one triangle
 * takes 0.26 ms against the TypeScript's 1.84, one box 0.29 against 2.23, 30 boxes 1.5 against 8.0; in Chromium 156
 * (a fresh browser a sample, the median of five) one box 0.1 against 1.4, three 0.2 against 1.7.
 *
 * Until then (a program that hands over the module and never warms it), the module writes a model of at least this many
 * mesh numbers: its first call compiles the code it reaches (V8 compiles each function the first time it runs: about
 * 135 KB of it, 3 ms of the module's 3.5 on one box), which only a model this big makes up for. What the TypeScript
 * takes depends on the faces the triangles merge into, not on the numbers alone: boxes win from 19 in Chromium 156 (2,052
 * numbers: 4.5 ms against 4.7; Node from 10), but a flat grid, whose triangles all merge into one face, loses to 24 by 24
 * squares (10,368 numbers: 4.4 against 4.2) and wins from 32 by 32 (18,432: 4.6 against 6.0; Node from 16 by 16). So the
 * gate is 20,000, above the worst. Warm, the module wins at every size from one triangle (2.2 to 3.4 times the
 * TypeScript's speed on a box or more, 3.8 to 4 on a flat grid).
 */
export const MODULE_STEP_FLOATS = 20_000;

/** The gate once the module is warm (`wasm.warm(50)`): every model with a triangle (an empty one is 3 µs quicker in the TypeScript). */
export const MODULE_STEP_WARM_FLOATS = 9;

/**
 * The route's gate: whether step.wasm writes a model of `floats` mesh numbers, warm or big enough (stepExportRoute.check.ts
 * times both writers either side of it, unwarmed and warmed, each first call in a fresh process).
 */
export function moduleWritesStep(floats: number): boolean {
  return floats >= (wasm.warm(50) ? MODULE_STEP_WARM_FLOATS : MODULE_STEP_FLOATS);
}

/**
 * The model as a STEP file whose product is named `title` (the file's base name, "drawing" if none); `trimmed` makes each
 * face a body of its own; `version` picks the AP. Routed: a model the gate sends to step.wasm (op 50, the same text to the
 * bit, stepWriteWasm.check) is written there, the rest by exportStepTs.
 */
export function exportStep(model: Model3D, trimmed: boolean, title: string, now = new Date(), version: StepVersion = STEP_DEFAULT): StepExport {
  if (!STEP_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write STEP ${version} (it writes ${STEP_VERSIONS.join(", ")})`);
  if (wasm.inUse() && moduleWritesStep(stepModelSize(model).floats)) {
    const out = exportStepWasm(model, trimmed, title, now, version);
    if (out !== NO_WASM) return out;
  }
  return exportStepTs(model, trimmed, title, now, version);
}

/**
 * exportStep written by step.wasm whatever the model's size (op 50, the model gathered as plain data by gatherModel), or
 * NO_WASM when no module is in use or it handed the model back.
 */
export function exportStepWasm(model: Model3D, trimmed: boolean, title: string, now: Date, version: StepVersion): StepExport | typeof NO_WASM {
  if (!wasm.inUse()) return NO_WASM;
  const out = wasm.call(50, [gatherModel(model), trimmed, title, now.getTime(), version]);
  if (out === NO_WASM) return NO_WASM;
  const o = out as { parts: string[]; solids: number; surfaces: number; faces: number };
  return stepOut(o.parts, o.solids, o.surfaces, o.faces);
}

/**
 * The writers' warm-up model: a box whose top is another colour (a closed solid, styled, with a face of its own colour) and
 * a lone triangle (an open surface), on one layer. Made up here.
 */
function warmModel(): Model3D {
  const c = (i: number): V3 => [i & 1 ? 1000 : 0, i & 2 ? 800 : 0, i & 4 ? 600 : 0];
  const quads = [[0, 2, 3, 1], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5], [4, 5, 7, 6]];
  const tris = (qs: number[][]): Float32Array => Float32Array.from(qs.flatMap(([a, b, d, e]) => [...c(a!), ...c(b!), ...c(d!), ...c(a!), ...c(d!), ...c(e!)]));
  const box = { id: "a", name: "Box", className: "None", pieces: [{ color: "#c08040", opacity: 1, triangles: tris(quads.slice(0, 5)) }, { color: "#4080c0", opacity: 1, triangles: tris(quads.slice(5)) }] };
  const sheet = { id: "b", name: "Sheet", className: "None", pieces: [{ color: "#808080", opacity: 1, triangles: Float32Array.from([2000, 0, 0, 3000, 0, 0, 2000, 1000, 500]) }] };
  return { layers: [{ id: "1", name: "Warm", elevation: 0, objects: [box, sheet] }] } as unknown as Model3D;
}

// step.wasm's writers' warm-up (format's WasmSlot.warmWith; the editor runs it while Export STEP's or Export IGES's options
// are asked, web/src/app/formatWarm.ts): the warm-up model written as STEP (operation 50) and as IGES (51, igesWrite.ts),
// so each writer's usual code runs once. Here (warmHere) through exportStepWasm and exportIgesWasm, so their gathering and
// the gates' count are compiled too. Registered here, which every writer's importer loads (igesWrite.ts imports this file;
// a bare import of either would be dropped by a bundler, the package having no side effects)
wasm.warmWith(
  () => {
    const g = gatherModel(warmModel());
    return [
      [50, [g, false, "warm", 0, "ap214"]],
      [51, [g, false, "warm", 0]],
    ];
  },
  () => {
    const m = warmModel();
    stepModelSize(m);
    exportStepWasm(m, false, "warm", new Date(0), "ap214");
    exportIgesWasm(m, false, "warm", new Date(0));
  },
);

/** exportStep in the TypeScript alone (the writer the route falls back to; stepExportRoute.check.ts compares the two). */
export function exportStepTs(model: Model3D, trimmed: boolean, title: string, now = new Date(), version: StepVersion = STEP_DEFAULT): StepExport {
  if (!STEP_VERSIONS.includes(version)) throw new Error(`Rodeo doesn't write STEP ${version} (it writes ${STEP_VERSIONS.join(", ")})`);
  const base = title || "drawing";
  // written as it goes, into pieces (a building's file can be gigabytes)
  const out = new PartsWriter();
  const stamp = now.toISOString().slice(0, 19);
  for (const line of [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('Rodeo 3D model'),'2;1');",
    `FILE_NAME(${stepString(`${base}.stp`)},'${stamp}',(''),(''),'Rodeo','Rodeo','');`,
    `FILE_SCHEMA(('${SCHEMA[version]}'));`,
    "ENDSEC;",
    "DATA;",
  ])
    out.line(line);
  let count = 0;
  const add = (entity: string): string => {
    count++;
    out.line(`#${count}=${entity};`);
    return `#${count}`;
  };
  // AP203 has no colours or layers; it is a configuration-controlled part, so it carries the configuration entities
  const config = version === "ap203";
  const styling = !config;

  // the part, its units and its frame
  const protocol = PROTOCOL[version];
  const app = add(`APPLICATION_CONTEXT('${protocol.context}')`);
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','${protocol.name}',${protocol.year},${app})`);
  const context = config ? add(`MECHANICAL_CONTEXT('',${app},'mechanical')`) : add(`PRODUCT_CONTEXT('',${app},'mechanical')`);
  const product = add(`PRODUCT(${stepString(base)},${stepString(base)},'',(${context}))`);
  add(`PRODUCT_RELATED_PRODUCT_CATEGORY('${config ? "detail" : "part"}',$,(${product}))`);
  const formation = config ? add(`PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE('','',${product},.NOT_KNOWN.)`) : add(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
  const frameOf = config ? add(`DESIGN_CONTEXT('',${app},'design')`) : add(`PRODUCT_DEFINITION_CONTEXT('part definition',${app},'design')`);
  const definition = add(`PRODUCT_DEFINITION('design','',${formation},${frameOf})`);
  const shape = add(`PRODUCT_DEFINITION_SHAPE('','',${definition})`);
  const mm = add("(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))");
  const radian = add("(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))");
  const steradian = add("(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())");
  const accuracy = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-04),${mm},'distance_accuracy_value','confusion accuracy')`);
  const ctx = add(
    `(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${accuracy})) GLOBAL_UNIT_ASSIGNED_CONTEXT((${mm},${radian},${steradian})) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`,
  );
  const origin = add("CARTESIAN_POINT('',(0.,0.,0.))");
  const frame = add(`AXIS2_PLACEMENT_3D('',${origin},${add("DIRECTION('',(0.,0.,1.))")},${add("DIRECTION('',(1.,0.,0.))")})`);
  const root = add(`SHAPE_REPRESENTATION('',(${frame}),${ctx})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(${shape},${root})`);
  if (config) configuration(add, { product, formation, definition, when: now });

  // a colour's style, made once
  const styles = new Map<string, string>();
  const styleOf = (css: string): string => {
    let s = styles.get(css);
    if (s) return s;
    const hex = /^#([0-9a-f]{6})$/i.exec(css)?.[1] ?? "808080";
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const colour = add(`COLOUR_RGB('',${real(r)},${real(g)},${real(b)})`);
    const fill = add(`FILL_AREA_STYLE('',(${add(`FILL_AREA_STYLE_COLOUR('',${colour})`)}))`);
    const side = add(`SURFACE_SIDE_STYLE('',(${add(`SURFACE_STYLE_FILL_AREA(${fill})`)}))`);
    s = add(`PRESENTATION_STYLE_ASSIGNMENT((${add(`SURFACE_STYLE_USAGE(.BOTH.,${side})`)}))`);
    styles.set(css, s);
    return s;
  };
  const styled: string[] = [];
  const solids: string[] = [];
  const surfaces: string[] = [];
  let faceCount = 0;

  for (const layer of model.layers) {
    const onLayer: string[] = [];
    for (const obj of layer.objects) {
      const { pts, bodies: turned } = objectBodies(obj.pieces);
      if (!turned.length) continue;

      // each vertex and edge written once for the body it bounds
      let vertexIds = new Map<number, { point: string; vertex: string }>();
      const vertexOf = (n: number): { point: string; vertex: string } => {
        let e = vertexIds.get(n);
        if (!e) {
          const point = add(`CARTESIAN_POINT('',(${pts[n].map(real).join(",")}))`);
          e = { point, vertex: add(`VERTEX_POINT('',${point})`) };
          vertexIds.set(n, e);
        }
        return e;
      };
      let edges = new Map<string, { id: string; from: number }>();
      const edgeOf = (a: number, b: number): { id: string; from: number } => {
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        let e = edges.get(key);
        if (!e) {
          const d = sub(pts[b], pts[a]);
          const l = len(d);
          const dir = add(`DIRECTION('',(${d.map((c) => real(c / l)).join(",")}))`);
          const line = add(`LINE('',${vertexOf(a).point},${add(`VECTOR('',${dir},${real(l)})`)})`);
          e = { id: add(`EDGE_CURVE('',${vertexOf(a).vertex},${vertexOf(b).vertex},${line},.T.)`), from: a };
          edges.set(key, e);
        }
        return e;
      };
      /** A face as a planar face bounded by its edges; null when its corners lie on a line. */
      const faceOf = (f: Face): string | null => {
        const plane = facePlane(f, pts);
        if (!plane) return null;
        const oriented = f.v.map((a, k) => {
          const b = f.v[(k + 1) % f.v.length];
          const e = edgeOf(a, b);
          return add(`ORIENTED_EDGE('',*,*,${e.id},${e.from === a ? ".T." : ".F."})`);
        });
        const bound = add(`FACE_OUTER_BOUND('',${add(`EDGE_LOOP('',(${oriented.join(",")}))`)},.T.)`);
        const axes = add(
          `AXIS2_PLACEMENT_3D('',${vertexOf(f.v[0]).point},${add(`DIRECTION('',(${plane.n.map(real).join(",")}))`)},${add(`DIRECTION('',(${plane.x.map(real).join(",")}))`)})`,
        );
        faceCount++;
        return add(`ADVANCED_FACE('',(${bound}),${add(`PLANE('',${axes})`)},.T.)`);
      };

      const name = stepString(obj.name);
      for (const body of trimmed ? turned.flat().map((f) => [f]) : turned) {
        vertexIds = new Map();
        edges = new Map();
        const written = body.map((f) => ({ f, id: faceOf(f) })).filter((w): w is { f: Face; id: string } => w.id !== null);
        if (!written.length) continue;
        const ids = written.map((w) => w.id).join(",");
        // the body takes the colour most of its faces have; the others keep theirs
        const counts = new Map<string, number>();
        for (const w of written) counts.set(w.f.color, (counts.get(w.f.color) ?? 0) + 1);
        const main = [...counts].sort((a, b) => b[1] - a[1])[0][0];
        let item: string;
        if (!trimmed && closes(body) && written.length === body.length) {
          item = add(`MANIFOLD_SOLID_BREP(${name},${add(`CLOSED_SHELL('',(${ids}))`)})`);
          solids.push(item);
        } else {
          item = add(`SHELL_BASED_SURFACE_MODEL(${name},(${add(`OPEN_SHELL('',(${ids}))`)}))`);
          surfaces.push(item);
        }
        onLayer.push(item);
        if (!styling) continue;
        styled.push(add(`STYLED_ITEM('color',(${styleOf(main)}),${item})`));
        for (const w of written) if (w.f.color !== main) styled.push(add(`STYLED_ITEM('color',(${styleOf(w.f.color)}),${w.id})`));
      }
    }
    if (onLayer.length && styling) add(`PRESENTATION_LAYER_ASSIGNMENT(${stepString(layer.name || "Layer")},'',(${onLayer.join(",")}))`);
  }

  if (solids.length) add(`SHAPE_REPRESENTATION_RELATIONSHIP('','',${root},${add(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${[frame, ...solids].join(",")}),${ctx})`)})`);
  if (surfaces.length) add(`SHAPE_REPRESENTATION_RELATIONSHIP('','',${root},${add(`MANIFOLD_SURFACE_SHAPE_REPRESENTATION('',(${[frame, ...surfaces].join(",")}),${ctx})`)})`);
  if (styled.length) add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styled.join(",")}),${ctx})`);

  out.line("ENDSEC;");
  out.line("END-ISO-10303-21;");
  const parts = out.done();
  return stepOut(parts, solids.length, surfaces.length, faceCount);
}
