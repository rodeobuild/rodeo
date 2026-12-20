// The whole IFC reader (parseIfc, read.ts) with the module off and on, over made-up IFC files: annotation curves in
// placed representations (polylines, circles, trimmed curves by parameter and by point, indexed poly curves with arcs,
// composite curves), space boundaries on curve-bounded planes and on surfaces of linear extrusion of open profiles.
// The reading must come out equal to the bit, every file, both ways round. Then the public IFC samples under 2 MB (up to 40 of
// them, IFC_SAMPLES or the scratch folder of public samples), read whole the same two ways. Run from web/:
//   node --expose-gc --import tsx packages/ifc/src/ifcCurveBatchReader.check.ts </dev/null

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { IfcAPI } from "web-ifc";
import { wasm } from "./wasm.ts";
import { parseIfc, type IfcReader } from "./read.ts";

const FILES = Number(process.env.IFC_READER_FILES ?? 300);

function generator(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A STEP real (plain for ordinary sizes, else exponent form). */
function real(x: number): string {
  if (Math.abs(x) >= 1e-3 && Math.abs(x) < 1e15) return x.toFixed(6);
  return x.toExponential(9).toUpperCase();
}

/** One made-up file: the project and its units, a storey with a space, and the annotations and boundaries drawn with the curves. */
function makeFile(seed: number): string {
  const rnd = generator(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const body: string[] = [];
  let next = 100;
  const emit = (text: string): number => {
    const id = next++;
    body.push(`#${id}=${text};`);
    return id;
  };
  const point2 = (): number => emit(`IFCCARTESIANPOINT((${real(pick([0, 1000, -500, 2.5, 1e9]) + rnd() * 50)},${real(rnd() * 3000 - 1000)}))`);
  const point3 = (): number => emit(`IFCCARTESIANPOINT((${real(rnd() * 4000 - 2000)},${real(rnd() * 4000 - 2000)},${real(rnd() * 900)}))`);
  const dir2 = (): number => emit(`IFCDIRECTION((${pick(["1.,0.", "0.,1.", "-1.,0.", "0.6,0.8"])}))`);
  const ax2 = (): number => emit(`IFCAXIS2PLACEMENT2D(#${point2()},${rnd() < 0.7 ? `#${dir2()}` : "$"})`);
  const dir3 = (): number => emit(`IFCDIRECTION((${pick(["0.,0.,1.", "1.,0.,0.", "0.,-1.,0.", "0.6,0.,0.8"])}))`);
  const ax3 = (): number => emit(`IFCAXIS2PLACEMENT3D(#${point3()},${rnd() < 0.5 ? `#${dir3()}` : "$"},${rnd() < 0.5 ? `#${dir3()}` : "$"})`);
  const local = (): number => {
    const rel = rnd() < 0.5 ? "#9" : "$";
    return emit(`IFCLOCALPLACEMENT(${rel},#${rnd() < 0.5 ? ax3() : ax2Local()})`);
  };
  const ax2Local = (): number => ax2();
  const placements: number[] = [];
  const curves: number[] = [];
  for (let k = 0; k < 3; k++) placements.push(local());
  // curves: each a few kinds, some over a placement, some indexed
  for (let k = 0; k < 14; k++) {
    const kind = rnd();
    if (kind < 0.15) {
      const n = 2 + Math.floor(rnd() * 3);
      curves.push(emit(`IFCPOLYLINE((${Array.from({ length: n }, () => `#${point2()}`).join(",")}))`));
    } else if (kind < 0.3) {
      const c = emit(`IFCCIRCLE(#${ax2()},${real(1 + rnd() * 800)})`);
      curves.push(c);
    } else if (kind < 0.45) {
      const c = emit(`IFCCIRCLE(#${ax2()},${real(1 + rnd() * 800)})`);
      curves.push(emit(`IFCTRIMMEDCURVE(#${c},(IFCPARAMETERVALUE(${(rnd() * 3).toFixed(5)})),(IFCPARAMETERVALUE(${(rnd() * 6).toFixed(5)})),${rnd() < 0.5 ? ".T." : ".F."},.PARAMETER.)`));
    } else if (kind < 0.55) {
      const c = emit(`IFCCIRCLE(#${ax2()},${real(1 + rnd() * 800)})`);
      curves.push(emit(`IFCTRIMMEDCURVE(#${c},(#${point2()}),(#${point2()}),${rnd() < 0.5 ? ".T." : ".F."},.CARTESIAN.)`));
    } else if (kind < 0.75) {
      const n = 3 + Math.floor(rnd() * 3);
      const list = emit(`IFCCARTESIANPOINTLIST2D((${Array.from({ length: n }, () => `(${real(rnd() * 2000 - 500)},${real(rnd() * 2000 - 500)})`).join(",")}))`);
      const segs = [`IFCLINEINDEX((1,2))`, `IFCARCINDEX((1,2,3))`];
      if (n > 3) segs.push(`IFCLINEINDEX((3,${n}))`);
      curves.push(emit(`IFCINDEXEDPOLYCURVE(#${list},(${segs.join(",")}),$)`));
    } else {
      const seg = emit(`IFCTRIMMEDCURVE(#${emit(`IFCCIRCLE(#${ax2()},${real(100 + rnd() * 500)})`)},(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(${(1 + rnd() * 4).toFixed(4)})),.T.,.PARAMETER.)`);
      const cs1 = emit(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#${seg})`);
      const pl = emit(`IFCPOLYLINE((#${point2()},#${point2()}))`);
      const cs2 = emit(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,${rnd() < 0.5 ? ".T." : ".F."},#${pl})`);
      curves.push(emit(`IFCCOMPOSITECURVE((#${cs1},#${cs2}),.F.)`));
    }
  }
  // annotations: each one a representation of two or three of the curves, over a placement
  const ctx = 7;
  for (let k = 0; k < 12; k++) {
    const items = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => `#${pick(curves)}`).join(",");
    const rep = emit(`IFCSHAPEREPRESENTATION(#${ctx},'Annotation','Curve2D',(${items}))`);
    const pds = emit(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${rep}))`);
    emit(`IFCANNOTATION('GA${k}',$,'Note ${k}',$,$,#${pick(placements)},#${pds})`);
  }
  // space boundaries: a curve-bounded plane, and an extrusion of an open profile's curve
  const space = emit(`IFCSPACE('GSP1',$,'Room',$,$,#9,$,$,.ELEMENT.,.INTERNAL.,$)`);
  emit(`IFCRELAGGREGATES('GR4',$,$,$,#12,(#${space}))`);
  for (let k = 0; k < 10; k++) {
    let surface: number;
    if (rnd() < 0.5) {
      const outer = pick(curves);
      surface = emit(`IFCCURVEBOUNDEDPLANE(#${emit(`IFCPLANE(#6)`)},#${outer},())`);
    } else {
      const profile = emit(`IFCARBITRARYOPENPROFILEDEF(.CURVE.,$,#${pick(curves)})`);
      surface = emit(`IFCSURFACEOFLINEAREXTRUSION(#${profile},#6,#16,${real(rnd() < 0.1 ? 0 : rnd() * 3000)})`);
    }
    const cg = emit(`IFCCONNECTIONSURFACEGEOMETRY(#${surface},$)`);
    emit(`IFCRELSPACEBOUNDARY('GRB${k}',$,$,$,#${space},$,#${cg},.PHYSICAL.,.INTERNAL.)`);
  }
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('reader.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Check',$,$,$,$,(#7),#8);
#2=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#3=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);
#4=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);
#8=IFCUNITASSIGNMENT((#2,#3,#4));
#5=IFCCARTESIANPOINT((0.,0.,0.));
#6=IFCAXIS2PLACEMENT3D(#5,$,$);
#16=IFCDIRECTION((0.,0.,1.));
#7=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#6,$);
#9=IFCLOCALPLACEMENT($,#6);
#10=IFCSITE('GS',$,'Site',$,$,#9,$,$,.ELEMENT.,$,$,$,$,$);
#11=IFCBUILDING('GB',$,'Building',$,$,#9,$,$,.ELEMENT.,$,$,$);
#12=IFCBUILDINGSTOREY('GST',$,'Ground',$,$,#9,$,$,.ELEMENT.,0.);
#13=IFCRELAGGREGATES('GR1',$,$,$,#1,(#10));
#14=IFCRELAGGREGATES('GR2',$,$,$,#10,(#11));
#15=IFCRELAGGREGATES('GR3',$,$,$,#11,(#12));
${body.join("\n")}
ENDSEC;
END-ISO-10303-21;
`;
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const lib = await import("web-ifc");
const api: IfcAPI = new lib.IfcAPI();
await api.Init();
const reader: IfcReader = { lib, api };
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

let diffs = 0;
let first = "";
let readBytes = 0;
let boundaries = 0;
let measuredBoundaries = 0;
for (let i = 0; i < FILES; i++) {
  const bytes = enc(makeFile(30000 + i));
  await wasm.use(null);
  const off = parseIfc(bytes, reader);
  await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));
  const on = parseIfc(bytes, reader);
  if (!isDeepStrictEqual(on, off)) {
    diffs++;
    if (!first) first = `file ${i}`;
  }
  readBytes += JSON.stringify(off).length;
  boundaries += off.spaceBoundaries?.length ?? 0;
  measuredBoundaries += (off.spaceBoundaries ?? []).filter((b) => b.mm2 !== null).length;
}
check(wasm.inUse(), "the module is in use for the module-on reading");
check(readBytes > 0, `the made-up files read to a result (${readBytes.toLocaleString("en")} characters of reading)`);
check(boundaries > 0 && measuredBoundaries > 0, `space boundaries read and measured (${boundaries} read, ${measuredBoundaries} with an area)`);
check(diffs === 0, `${FILES} made-up files read the same with the module off and on${first ? `: first differs at ${first}` : ""}`);

// the public IFC samples, read whole by parseIfc with the module off and on (a file that is refused is refused the same way both ways)
const SAMPLES = process.env.IFC_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/ifc");
const samples: string[] = [];
const walk = (dir: string): void => {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.ifc$/i.test(name) && statSync(p).size <= 2_000_000) samples.push(p);
  }
};
walk(SAMPLES);
samples.sort();
const SAMPLE_READS = Number(process.env.IFC_READER_SAMPLE_FILES ?? 40);
let sampleDiffs = 0;
let sampleFirst = "";
let sampleRead = 0;
const outcome = (bytes: Uint8Array): unknown => {
  try {
    return parseIfc(bytes, reader);
  } catch (e) {
    return { refused: String(e) };
  }
};
for (const file of samples.slice(0, SAMPLE_READS)) {
  const bytes = new Uint8Array(readFileSync(file));
  await wasm.use(null);
  const off = outcome(bytes);
  await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));
  const on = outcome(bytes);
  if (!isDeepStrictEqual(on, off)) {
    sampleDiffs++;
    if (!sampleFirst) sampleFirst = file.slice(SAMPLES.length + 1);
  }
  if (!("refused" in (off as object))) sampleRead++;
}
check(sampleDiffs === 0, `${Math.min(samples.length, SAMPLE_READS)} of ${samples.length} public IFC samples under 2 MB read the same with the module off and on (${sampleRead} read, the rest refused alike)${sampleFirst ? `: first differs at ${sampleFirst}` : ""}`);
console.log(failures ? `${failures} check(s) failed` : "all checks passed");
if (failures) process.exitCode = 1;
