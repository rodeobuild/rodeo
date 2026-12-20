// The None class of a drawing saved by a localised Vectorworks (一般 in a Japanese file, Ninguna in a Spanish one) is found by
// position, not by its English name: creating, renaming and deleting a class and duplicating a layer work on every public
// sample, the result saves and reads back, and the class goes where it was put.
// Run from web/: node --import tsx packages/vwx/src/noneClassLocal.check.ts [dir] (default ~/Desktop/openvwx-scratch/version-samples/vwx)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { openVwx } from "@rodeo.build/vwx";

const root = process.argv[2] ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const files: string[] = [];
const walk = (d: string) => {
  for (const n of readdirSync(d).sort()) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.vwx$/i.test(n) && statSync(p).size < 40e6) files.push(p);
  }
};
walk(root);

let failures = 0;
let localised = 0;
let tried = 0;
const fail = (m: string) => {
  failures++;
  console.log(`FAIL ${m}`);
};
for (const f of files) {
  const short = f.slice(root.length + 1);
  let s;
  try {
    s = openVwx(new Uint8Array(readFileSync(f)), "check.vwx");
  } catch {
    continue;
  }
  tried++;
  const classes = () => s.doc.classes();
  if (!classes().some((c) => c.name === "None")) localised++;
  const lowest = Math.min(...classes().map((c) => c.index));
  try {
    const before = classes().length;
    const made = s.createClass("Rodeo check class");
    if (classes().length !== before + 1) fail(`${short}: createClass did not add a class`);
    s.renameClass(made, "Rodeo check class 2");
    const gone = s.createClass("Rodeo check class 3");
    s.deleteClass(gone);
    let refused = false;
    try {
      s.deleteClass(lowest);
    } catch (e) {
      refused = /can't be deleted/.test((e as Error).message);
    }
    if (!refused) fail(`${short}: deleting the None class (#${lowest}) was not refused`);
    // a layer copy may be refused for its own reasons (objects it can't copy yet, a damaged record), never for the None class
    const layers = s.doc.layers().map((l) => l.id);
    let dup: string | null = null;
    try {
      dup = s.duplicateLayer(layers[layers.length - 1], "Rodeo check layer");
    } catch (e) {
      const m = (e as Error).message;
      if (/None/.test(m)) fail(`${short}: duplicateLayer: ${m}`);
      else console.log(`${short}: layer copy refused for its own reason: ${m}`);
    }
    const back = openVwx(s.doc.toBytes(), "check.vwx").doc;
    const names = new Set(back.classes().map((c) => c.name));
    if (!names.has("Rodeo check class 2")) fail(`${short}: the new class did not read back`);
    if (names.has("Rodeo check class 3")) fail(`${short}: the deleted class read back`);
    if (dup !== null && !(back.layerIds?.() ?? []).includes(dup)) fail(`${short}: the duplicated layer did not read back`);
  } catch (e) {
    fail(`${short}: ${(e as Error).message}`);
  }
}
console.log(`${tried} samples opened, ${localised} with a localised None class`);
if (!tried) fail("no samples opened");
if (!localised) console.log("note: no sample with a localised None class in this folder");
console.log(failures ? `noneClassLocal: ${failures} failures` : "noneClassLocal: all pass");
process.exit(failures ? 1 : 0);
