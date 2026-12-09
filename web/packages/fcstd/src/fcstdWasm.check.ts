// Checks fcstd.wasm (the Rust in ../rust) against document.ts's documentOfTs: the same objects and views, to the bit, on
// documents made up here (every attribute the reader looks at, present, missing, duplicated, malformed, NaN, -0, huge),
// then on the public FreeCAD samples, and the whole reader (readFcstd, with OpenCascade) against its TypeScript on those
// samples. Run from web/:
//   npx tsx packages/fcstd/src/fcstdWasm.check.ts </dev/null
// FCSTD_WASM_ROUNDS sets how many made-up documents (default 600); FCSTD_SAMPLES sets the samples' folder (default
// ~/Desktop/openvwx-scratch/version-samples/fcstd). A check of a file the module hands back counts as handed, not as a
// failure: the TypeScript reads it, as it does without the module.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import { unzip } from "@rodeo.build/codecs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { loadOcct } from "@rodeo.build/brep";
import { documentOf, documentOfTs, type DocOutcome } from "./document.ts";
import { readFcstd } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../fcstd.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `fcstd.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// A seeded generator, so a failing case can be run again.
let seed = 20261209;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)]!;

const TYPES = ["Part::Feature", "PartDesign::Body", "App::Part", "App::DocumentObjectGroup", "App::Link", "Arch::Building", "Sketcher::SketchObject", ""];
const NUMBERS = ["0", "1", "-0", "0.5", "1e-13", "NaN", "Infinity", "-2.5", "abc", "", " 3 ", "0x10", "1e400", "2", "-1", "4294967295"];
const LABELS = ["Pad", "Body", "Part &amp; Co", "Fillet", "Dup", "", "Link001", "Floor"];

/** A number as an attribute: mostly a plain one, sometimes a bad one. */
function num(): string {
  return rnd() < 0.8 ? String(Math.round((rnd() * 2 - 1) * 1000) / 100) : pick(NUMBERS);
}

/** An object name: a few repeat on purpose, so a name keeps its first place and its last value. */
function objectName(names: string[]): string {
  if (names.length > 0 && rnd() < 0.12) return pick(names);
  const n = `${pick(["Pad", "Sketch", "Part", "Link", "Group", "Body"])}${int(40)}`;
  names.push(n);
  return n;
}

/** The text of a Document.xml with a made-up set of objects (their properties mostly as FreeCAD writes them). */
function documentXml(schema: string | null, count: number, names: string[]): string {
  const attrs = schema === null ? "" : ` SchemaVersion="${schema}"`;
  const objects: string[] = [];
  const data: string[] = [];
  for (let i = 0; i < count; i++) {
    const name = rnd() < 0.02 ? "" : objectName(names);
    if (rnd() < 0.9) objects.push(`<Object name="${name}" type="${pick(TYPES)}"/>`);
    const props: string[] = [];
    if (rnd() < 0.8) props.push(`<Property name="Label" type="App::PropertyString"><String value="${pick(LABELS)}"/></Property>`);
    if (rnd() < 0.6) {
      const part = rnd() < 0.9 ? `<Part file="${pick([`${name}.brp`, "", "missing.brp"])}"/>` : "";
      props.push(`<Property name="Shape" type="Part::PropertyPartShape"><Shape>${part}</Shape></Property>`);
    }
    if (rnd() < 0.5) {
      const links = Array.from({ length: int(4) }, () => `<Link value="${pick(["Pad1", "Body3", "", "Floor", "Part7", name])}"/>`).join("");
      props.push(`<Property name="Group" type="App::PropertyLinkList"><LinkList count="1">${links}</LinkList></Property>`);
    }
    if (rnd() < 0.3) {
      const list = ["Wall", "Door", "", "Window"].map((v) => `<Enum value="${v}"/>`).join("");
      props.push(`<Property name="IfcType" type="App::PropertyEnumeration"><Enumeration value="1"><CustomEnumList count="4">${list}</CustomEnumList></Enumeration><Integer value="${pick(["0", "1", "2", "9", "-1", "1.5", "x"])}"/></Property>`);
    }
    if (rnd() < 0.2) {
      props.push(`<Property name="LinkedObject" type="App::PropertyLink"><XLink name="${pick(names.length > 0 ? names : ["Pad1"])}" file="${pick(["", "other.FCStd"])}"/></Property>`);
    }
    if (rnd() < 0.4) {
      const quat = rnd() < 0.3 ? `Q0="0" Q1="0" Q2="0" Q3="1"` : `Q0="${num()}" Q1="${num()}" Q2="${num()}" Q3="${num()}"`;
      const at = rnd() < 0.7 ? `Px="${num()}" Py="${num()}" Pz="${num()}"` : "";
      props.push(`<Property name="Placement" type="App::PropertyPlacement"><PropertyPlacement ${quat} ${at}/></Property>`);
    }
    if (rnd() < 0.2) props.push(`<Property name="Junk"><Other value="1"/></Property>`);
    if (rnd() < 0.05) props.push(`<Property name="Label"><String value="again"/></Property>`);
    data.push(`<Object name="${name}"><Properties Count="${props.length}">${props.join("")}</Properties></Object>`);
  }
  return `<?xml version="1.0" encoding="utf-8"?>\n<Document${attrs}><Objects Count="${objects.length}">${objects.join("")}</Objects><ObjectData Count="${data.length}">${data.join("")}</ObjectData></Document>`;
}

/** The GuiDocument.xml of the names, each with a visibility, colours and colour lists or materials (or none of those). */
function guiXml(names: string[]): { xml: string; members: [string, Uint8Array][] } {
  const members: [string, Uint8Array][] = [];
  const views: string[] = [];
  for (const name of names) {
    if (rnd() < 0.15) continue;
    const props: string[] = [];
    props.push(`<Property name="Visibility" type="App::PropertyBool"><Bool value="${rnd() < 0.7 ? "true" : "false"}"/></Property>`);
    if (rnd() < 0.6) props.push(`<Property name="ShapeColor"><PropertyColor value="${pick(["4278190335", "4294967295", "0", "NaN", "", "123456"])}"/></Property>`);
    if (rnd() < 0.5) props.push(`<Property name="Transparency"><Integer value="${pick(["0", "30", "100", "150", "-5", "abc"])}"/></Property>`);
    if (rnd() < 0.4) {
      const file = `${name}-diffuse.bin`;
      props.push(`<Property name="DiffuseColor"><ColorList file="${rnd() < 0.9 ? file : "gone.bin"}"/></Property>`);
      if (rnd() < 0.9) members.push([file, colourList(int(6), rnd() < 0.8)]);
    }
    if (rnd() < 0.3) {
      const file = `${name}-material.bin`;
      props.push(`<Property name="ShapeAppearance"><MaterialList file="${file}"/></Property>`);
      if (rnd() < 0.9) members.push([file, materialList(int(4), rnd() < 0.8)]);
    }
    views.push(`<ViewProvider name="${name}"><Properties Count="${props.length}">${props.join("")}</Properties></ViewProvider>`);
  }
  return {
    xml: `<?xml version="1.0"?><Document><ViewProviderData Count="${views.length}">${views.join("")}</ViewProviderData></Document>`,
    members,
  };
}

/** A ColorList member: a u32 count, then the colour words (the count may disagree with the bytes). */
function colourList(n: number, honest: boolean): Uint8Array {
  const words = Array.from({ length: n }, () => int(0xffffffff) >>> 0);
  const declared = honest ? n : int(9);
  const out = new Uint8Array(4 + 4 * words.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, declared, true);
  words.forEach((w, i) => v.setUint32(4 + 4 * i, w, true));
  return out;
}

/** A MaterialList member: a u32 count, then 24 bytes per material (colour word at 4, transparency f32 at 20). */
function materialList(n: number, honest: boolean): Uint8Array {
  const declared = honest ? n : int(9);
  const out = new Uint8Array(4 + 24 * n + (rnd() < 0.1 ? 3 : 0));
  const v = new DataView(out.buffer);
  v.setUint32(0, declared, true);
  for (let i = 0; i < n; i++) {
    const at = 4 + 24 * i;
    v.setUint32(at + 4, int(0xffffffff) >>> 0, true);
    const t = pick([0.25, 0, 1, 2, -1, NaN, 0.5, Infinity]);
    v.setFloat32(at + 20, t, true);
  }
  return out;
}

/** A made-up .FCStd: the documents Document.xml and GuiDocument.xml and their members, as a ZIP. */
function fcstdBytes(rng: () => boolean): Uint8Array {
  const schema = rng() ? pick(["2", "3", "4"]) : pick(["1", "5", "", "x", null]) as string | null;
  const names: string[] = [];
  const count = 1 + int(14);
  const doc = documentXml(schema, count, names);
  const gui = rnd() < 0.85 ? guiXml(names) : null;
  const entries: [string, Uint8Array][] = [["Document.xml", new TextEncoder().encode(doc)]];
  if (gui) {
    entries.push(["GuiDocument.xml", new TextEncoder().encode(gui.xml)]);
    entries.push(...gui.members);
  }
  if (rnd() < 0.05) entries.push(["Document.xml", new TextEncoder().encode("<broken>")]);
  return zipFiles(entries, rnd() < 0.5);
}

/** A DocOutcome in comparable form: the views' colour lists read, and a throw in one of them named. */
function materialize(out: DocOutcome): unknown {
  if ("refused" in out) return { refused: out.refused };
  const d = out.doc;
  const views = d.views === null ? null : [...d.views.entries()].map(([k, v]) => {
    try {
      return [k, { visible: v.visible, shapeColour: v.shapeColour, transparency: v.transparency, diffuse: v.diffuse ? v.diffuse() : null, appearance: v.appearance ? v.appearance() : null }];
    } catch (e) {
      return [k, { throws: (e as Error).message }];
    }
  });
  return { schema: d.schema, objects: [...d.objects.entries()], views };
}

/** Whether the module hands this file back (or refuses it): the TypeScript reads those. */
function handsBack(file: Uint8Array): boolean {
  try {
    wasm.strict(0, [file]);
    return false;
  } catch (e) {
    if (e instanceof HandedToTypeScript) return true;
    throw e;
  }
}

let compared = 0;
let handed = 0;
let refused = 0;
const failed: string[] = [];

/** One document: the module's reading (where it takes the file) against the TypeScript's, to the bit. */
function compareDocument(label: string, file: Uint8Array): void {
  let members: Map<string, () => Uint8Array>;
  try {
    members = unzip(file);
  } catch {
    members = new Map();
  }
  const ts = materialize(documentOfTs(members));
  if (handsBack(file)) {
    handed++;
    if ((ts as { refused?: string }).refused !== undefined) refused++;
    return;
  }
  const routed = materialize(documentOf(file, members));
  compared++;
  const d = differ(routed, ts);
  if (d !== "") failed.push(`${label}: ${d}`);
}

const rounds = Number(process.env.FCSTD_WASM_ROUNDS ?? 600);
const bad = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]);
compareDocument("not a zip", bad);
compareDocument("empty", new Uint8Array(0));
compareDocument("zip without Document.xml", zipFiles([["Other.xml", new TextEncoder().encode("<a/>")]]));
compareDocument("zip with a truncated Document.xml", zipFiles([["Document.xml", new TextEncoder().encode("<Document SchemaVersion=\"4\"><Objects/>")]]));
for (let i = 0; i < rounds; i++) {
  compareDocument(`made-up document ${i}`, fcstdBytes(() => rnd() < 0.85));
}
// a document with a duplicated name in the archive (the last entry is the one read) and a truncated archive
const doubled = zipFiles([
  ["Document.xml", new TextEncoder().encode(documentXml("4", 3, []))],
  ["Document.xml", new TextEncoder().encode(documentXml("3", 2, []))],
]);
compareDocument("archive with Document.xml twice", doubled);
compareDocument("archive cut short", doubled.subarray(0, doubled.length - 9));

check(failed.length === 0, `${compared} made-up documents read as the TypeScript does (${handed} handed back, ${refused} of them refusals)`);
for (const f of failed.slice(0, 10)) console.log(`     ${f}`);

// the public samples: the document, then the whole reader with OpenCascade on each
const samples = process.env.FCSTD_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/fcstd");
function found(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...found(p));
    else if (name.toLowerCase().endsWith(".fcstd")) out.push(p);
  }
  return out.sort();
}
let files: string[] = [];
try {
  files = found(samples);
} catch {
  console.log(`skip samples: no folder at ${samples}`);
}
if (files.length > 0) {
  const before = failed.length;
  let sampleCompared = 0;
  let sampleHanded = 0;
  for (const file of files) {
    const b = new Uint8Array(readFileSync(file));
    const label = file.slice(samples.length + 1);
    const members = unzip(b);
    const ts = materialize(documentOfTs(members));
    if (handsBack(b)) {
      sampleHanded++;
    } else {
      sampleCompared++;
      const d = differ(materialize(documentOf(b, members)), ts);
      if (d !== "") failed.push(`${label}: ${d}`);
    }
  }
  check(failed.length === before, `${sampleCompared} public samples read as the TypeScript does (${sampleHanded} handed back)`);
  for (const f of failed.slice(before, before + 10)) console.log(`     ${f}`);

  // the whole reader: each sample's FreeCAD parts, with the module and without it, to the bit
  const occt = loadOcct();
  const load = () => occt;
  let readFailed = 0;
  let readOk = 0;
  const t0 = performance.now();
  for (const file of files) {
    const b = new Uint8Array(readFileSync(file));
    await wasm.use(null);
    const ts = await readFcstd(b, load);
    await wasm.use(bytes);
    const mod = await readFcstd(b, load);
    const d = differ(mod, ts);
    if (d === "") readOk++;
    else {
      readFailed++;
      console.log(`     ${file.slice(samples.length + 1)}: ${d}`);
    }
  }
  check(readFailed === 0, `the whole reader gives the same parts on ${readOk} samples, with and without the module (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

// timing: a large made-up document, the TypeScript's reading against the module's
{
  const names: string[] = [];
  const big = zipFiles([["Document.xml", new TextEncoder().encode(documentXml("4", 20000, names))]]);
  const members = unzip(big);
  const time = (f: () => unknown): number => {
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      const t = performance.now();
      f();
      best = Math.min(best, performance.now() - t);
    }
    return best;
  };
  const tsMs = time(() => documentOfTs(members));
  const modMs = time(() => documentOf(big, members));
  console.log(`     20,000 objects: TypeScript ${tsMs.toFixed(0)} ms, module ${modMs.toFixed(0)} ms (best of 3, document only)`);
}

check(failures === 0, "all checks pass");
if (failures > 0) process.exit(1);
