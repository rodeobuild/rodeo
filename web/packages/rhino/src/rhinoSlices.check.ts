// Checks a .3dm file read in slices (rhinoSlices.ts) against the same file opened whole, and what is said of a file
// rhino3dm can't give all of. Run from web/:
//   node --expose-gc --import tsx packages/rhino/src/rhinoSlices.check.ts
// The files are built here with rhino3dm (meshes, breps, extrusions, points, a block placed twice, layers, a hidden
// object and lights), as Rhino 5 and 8, and cut as small as can be: every object that can be cut out is, a few to a
// slice. With RHINO_SAMPLES naming the folder of public files each of those is read both ways too. Files of version 1
// have no object ids and rhino3dm makes new ones at each reading, so ids are left out there.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import rhino3dm, { type InstanceReference, type Transform } from "rhino3dm";
import { read3dm, type Rhino, type RhinoMeshFile } from "./read.ts";
import { archiveOf, objectsIn, openSlices, type SliceSizes } from "./rhinoSlices.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}

const SMALL: SliceSizes = { heavy: [1], light: 0, batch: 4000, open: 2, most: 1e9 };
let rhino: Rhino = await rhino3dm();

function read(bytes: Uint8Array, sizes?: SliceSizes): RhinoMeshFile {
  const steps = read3dm(bytes, rhino, "a.3dm", sizes);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** A block instance; rhino3dm's typings leave its arguments out. */
const instanceOf = (id: string, xf: Transform): InstanceReference => new (rhino.InstanceReference as unknown as new (id: string, xf: Transform) => InstanceReference)(id, xf);

/** A drawing of every kind of object that is cut out, and some that aren't. */
function built(version: number): Uint8Array {
  const f = new rhino.File3dm();
  const objects = f.objects();
  const at = (name: string, layer = 0, visible = true) => {
    const a = new rhino.ObjectAttributes();
    a.name = name;
    a.layerIndex = layer;
    a.visible = visible;
    return a;
  };
  for (const name of ["Walls", "Roof"]) {
    const l = new rhino.Layer();
    l.name = name;
    f.layers().add(l);
  }
  for (let k = 0; k < 12; k++) {
    const m = new rhino.Mesh();
    for (let i = 0; i <= k; i++) {
      m.vertices().add(i, k, 0);
      m.vertices().add(i + 1, k, 0);
      m.vertices().add(i, k + 1, i);
      m.faces().addTriFace(3 * i, 3 * i + 1, 3 * i + 2);
    }
    objects.addMesh(m, at(`mesh ${k}`, k % 2, k !== 5));
    objects.addPoint([k, k, 0], at(`point ${k}`, 1));
  }
  objects.addSphere(new rhino.Sphere([5, 5, 5], 2), at("ball", 1));
  const inner = new rhino.Mesh();
  inner.vertices().add(0, 0, 0);
  inner.vertices().add(1, 0, 0);
  inner.vertices().add(0, 1, 0);
  inner.faces().addTriFace(0, 1, 2);
  const k = f.instanceDefinitions().add("Bolt", "", "", "", [0, 0, 0], [inner], [at("thread")]) as unknown as number;
  const id = f.instanceDefinitions().get(k).id;
  for (const x of [10, 20]) objects.addInstanceObject(instanceOf(id, rhino.Transform.translationXYZ(x, 0, 0)), at(`bolt ${x}`));
  const options = new rhino.File3dmWriteOptions();
  options.version = version;
  return f.toByteArrayOptions(options) as unknown as Uint8Array;
}

for (const version of [5, 6, 7, 8]) {
  const bytes = new Uint8Array(built(version));
  const whole = read(bytes);
  const cut = openSlices(bytes, rhino, SMALL);
  check(cut !== null && cut.bytes.length < bytes.length, `Rhino ${version}: the file is cut (${bytes.length} bytes to ${cut?.bytes.length})`);
  cut?.close();
  check(whole.tree!.top.parts.length === 12 && whole.tree!.symbols.length === 1 && whole.tree!.top.instances.length === 2, `Rhino ${version}: opened whole it has its 12 meshes and its block placed twice`);
  check(isDeepStrictEqual(read(bytes, SMALL), whole), `Rhino ${version}: read in slices it is the same`);
  check(isDeepStrictEqual(read(bytes, { ...SMALL, batch: 1, open: 1 }), whole), `Rhino ${version}: and with one object to a slice`);
  const tooBig = read(bytes, { ...SMALL, most: 1 });
  check((tooBig.skipped["object that couldn't be read"] ?? 0) === 12 + 1 + 1, `Rhino ${version}: objects too big to open are counted, not dropped (${JSON.stringify(tooBig.skipped)})`);
  check(objectsIn(bytes) === 12 + 12 + 1 + 1 + 2, `Rhino ${version}: its object table holds 28 (${objectsIn(bytes)})`);
}

// what is said of a file that isn't one, and of one cut short
const said = (bytes: Uint8Array): string => {
  try {
    read(bytes);
    return "read";
  } catch (err) {
    return (err as Error).message;
  }
};
check(said(new Uint8Array(400)) === "it isn't a Rhino 3DM file", "zeros aren't a Rhino file");
const bytes = new Uint8Array(built(8));
check(said(bytes.subarray(0, 200)) === "the Rhino file is damaged, or not all of it is here", "a Rhino file cut short is said to be damaged");
check(Number.isNaN(archiveOf(new Uint8Array(400))) && archiveOf(bytes) === 80, "the archive version is read from the header");

// a file with a block nothing places says that is what it holds
{
  const f = new rhino.File3dm();
  const m = new rhino.Mesh();
  m.vertices().add(0, 0, 0);
  m.vertices().add(1, 0, 0);
  m.vertices().add(0, 1, 0);
  m.faces().addTriFace(0, 1, 2);
  f.instanceDefinitions().add("Bolt", "", "", "", [0, 0, 0], [m], [new rhino.ObjectAttributes()]);
  const got = read(new Uint8Array(f.toByteArray() as unknown as Uint8Array));
  check(isDeepStrictEqual(got.skipped, { "block not placed": 1 }), `a block nothing places is said (${JSON.stringify(got.skipped)})`);
}

// memory: many slices opened and closed don't add up (each leaves nothing behind)
{
  let heap = 0;
  const grow = WebAssembly.Memory.prototype.grow;
  WebAssembly.Memory.prototype.grow = function (n: number) {
    const r = grow.call(this, n);
    heap = this.buffer.byteLength;
    return r;
  };
  rhino = await rhino3dm();
  const f = new rhino.File3dm();
  const m = new rhino.Mesh();
  for (let i = 0; i < 9000; i++) m.vertices().add(Math.sin(i * 1.7), Math.cos(i * 2.3), Math.sin(i * i * 0.37));
  for (let i = 0; i + 2 < 9000; i += 3) m.faces().addTriFace(i, i + 1, i + 2);
  for (let k = 0; k < 30; k++) f.objects().addMesh(m, new rhino.ObjectAttributes());
  const big = new Uint8Array(f.toByteArray() as unknown as Uint8Array);
  heap = 0;
  rhino = await rhino3dm();
  read(big);
  const whole = heap;
  heap = 0;
  rhino = await rhino3dm();
  read(big, { ...SMALL, batch: big.length / 12, open: 2 });
  check(heap < whole * 0.7, `${Math.round(big.length / 1e6)} MB read in slices holds ${Math.round(heap / 1e6)} MB, opened whole ${Math.round(whole / 1e6)} MB`);
  WebAssembly.Memory.prototype.grow = grow;
}

const root = process.env.RHINO_SAMPLES;
if (root && existsSync(root)) {
  const files: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (n.toLowerCase().endsWith(".3dm")) files.push(p);
    }
  };
  walk(root);
  let same = 0;
  let lost = 0;
  const other: string[] = [];
  for (const [i, p] of files.entries()) {
    if (i % 60 === 0) rhino = await rhino3dm();
    const b = new Uint8Array(readFileSync(p));
    // a mesh saved without an id is given a new one at each reading, as every object of version 1 is
    const plain = (m: RhinoMeshFile): string => JSON.stringify(m, (key, v: unknown) => (key === "source" ? undefined : ArrayBuffer.isView(v) ? [...(v as Float64Array)] : v));
    const whole = read(b);
    if (whole.skipped["object that couldn't be read"]) lost++;
    if (plain(read(b, { ...SMALL, batch: 50_000 })) === plain(whole)) same++;
    else other.push(p.slice(root.length));
  }
  check(other.length === 0, `${same} of ${files.length} public files read the same in slices ${other.slice(0, 5).join(", ")}`);
  check(lost === 0, `none of them has an object rhino3dm couldn't read (${lost})`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
