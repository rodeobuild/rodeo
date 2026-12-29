// Checks Rodeo's slabs saved for Vectorworks (packages/vwx/src/formSlabs.ts) under Node. Run from web/:
//   npx tsx src/features/building/slabSave.check.ts
// A slab goes into the file as Vectorworks' own Slab, is Rodeo's again as the file is opened, with all it had, and stays
// Vectorworks' when it was changed there. Every slab here is made by the check.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { type EditSession, openVwx } from "@rodeo.build/vwx";
import { readContainer, writeContainer } from "../../../packages/vwx/src/container.ts";
import { f64, setF64, u16 } from "../../../packages/vwx/src/bytes.ts";
import { type FormNode, readForm, tagOf, typeOf, writeForm } from "../../../packages/vwx/src/formTree.ts";
import { whitePng } from "../../../packages/vwx/src/builtins.ts";
import { VWX_EXPORT_YEARS } from "../../../packages/vwx/src/info.ts";
import { exportForAnyYear } from "../../../packages/vwx/src/oldYearExport.ts";
import { joinRecordBytes, splitRecords } from "../../../packages/vwx/src/records.ts";
import { lintVectorworks } from "../../../packages/vwx/src/vectorworksLint.ts";
import { buildingKind, buildingOf, buildingsIn, editBuilding, placeBuilding, registerPartDresser } from "./engine.ts";
import "./kinds/index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const recordsOf = (bytes: Uint8Array): Uint8Array[] => splitRecords(readContainer(bytes).raw).map((r) => r.data);

const kind = buildingKind("Rodeo Slab")!;
const ELL = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 2500, y: 4000 }, { x: 2500, y: 2500 }, { x: 0, y: 2500 }];
const HOLES = [[{ x: 1000, y: 500 }, { x: 2000, y: 500 }, { x: 2000, y: 1500 }, { x: 1000, y: 1500 }], [{ x: 4000, y: 1000 }, { x: 4500, y: 1000 }, { x: 4250, y: 1600 }]];
const [path, holes] = [JSON.stringify(ELL), JSON.stringify(HOLES)];
const plain = { BuildUp: "Plain Concrete", Layers: "Slab | Concrete | 200" };

const SLABS: readonly (readonly [name: string, values: Record<string, string | number>, angle: number, elevation: number])[] = [
  ["a slab of one layer", { ...plain, Path: path }, 0, 0],
  ["a slab of four layers", { Path: path }, 0, 0],
  ["a slab with holes", { Path: path, Holes: holes }, 0, 0],
  ["a slab with a mark", { Path: path, Mark: "S1" }, 0, 0],
  ["a slab with an edge offset, raised", { Path: path, EdgeOffset: 150, Top: 450 }, 0, 0],
  ["a slab turned 30 degrees", { Path: path, Holes: holes, Mark: "S2" }, 30, 0],
  ["a slab on a raised layer", { Path: path, Mark: "S3", Top: -20 }, 90, 3000],
];

const AT = { x: 1500, y: -700 };
function drawing(values: Record<string, string | number>, angle: number, elevation: number): EditSession {
  const s = openVwx(blankDrawing("mm"), "check.vwx");
  s.batch(() => {
    const layer = elevation ? s.createLayer("Upper", "design", 50) : s.doc.layers().find((l) => l.kind === "design")!.id;
    if (elevation) s.setLayerElevation(layer, elevation);
    placeBuilding(s, layer, kind, AT, angle, values);
  });
  return s;
}

/** all that is seen of a drawing: its slabs' settings, what each is drawn with, and its 3D: of each part its colour, height and volume */
function seen(s: EditSession): { settings: string; plan: string; model: string } {
  const near = (v: number): number => Math.round(v * 1e3) / 1e3 || 0;
  const slabs = buildingsIn(s);
  const parts = slabs.map((b) => s.doc.object(b.id)!).flatMap((o) => [o, ...s.doc.objects(o.layerId).filter((q) => q.parentId === o.id)]);
  const model = s.doc.model3d().map((m) => {
    const t = Array.from(m.triangles);
    const at = (k: number): number[] => t.filter((_, i) => i % 3 === k);
    let volume = 0;
    for (let i = 0; i < t.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = t.slice(i, i + 9);
      volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
    }
    const { triangles: _, objectId: __, ...rest } = m;
    return [[0, 1, 2].map((k) => [near(Math.min(...at(k))), near(Math.max(...at(k)))]), Math.round(volume / 1e4), JSON.stringify(rest)];
  });
  return {
    settings: JSON.stringify(slabs.map((b) => buildingOf(s, b.id)!.values)),
    plan: JSON.stringify(parts, (k, v) => (k === "id" || k === "layerId" || k === "parentId" || k === "offset" || k === "guid" ? undefined : typeof v === "number" ? near(v) : v)),
    model: JSON.stringify(model),
  };
}

/** the records of each slab as the editor holds them, but for their GUIDs, the addresses of their lists and what only marks one as saved */
function held(s: EditSession): string[] {
  const out: string[] = [];
  const visit = (nodes: readonly FormNode[], inside: boolean): void => {
    for (const n of nodes) {
      const within = inside || typeOf(n.data) === 86;
      if (within) {
        // (a text's layout after its place, a mesh's faces, in another order, and a record's byte for each field are the save's)
        const upTo: Record<number, number> = { 10: 0xc8, 41: 0x68, 86: 0x68 };
        const d = n.data.slice(0, upTo[typeOf(n.data)]);
        d.fill(0, 0, typeOf(d) === 86 ? 0x20 : 0x18);
        d.fill(0, 0x26, 0x30);
        d.fill(0, 0x38, 0x48);
        if (typeOf(d) === 48) d.fill(0, 0x56, 0x56 + u16(d, 0x54));
        out.push([typeOf(d), ...(typeOf(d) === 40 ? [d.length, Buffer.from(d.subarray(0x18, 0xd4)).toString("hex")] : [Buffer.from(d).toString("hex")])].join(" "));
      }
      visit(n.aux, within);
      visit(n.members, within);
    }
  };
  const form = readForm(recordsOf(s.doc.toBytes()))!;
  visit(form.document, false);
  visit(form.layers, false);
  return out;
}

/** the slabs in a file: Vectorworks' own among its plug-in objects, by the number of theirs */
function slabsIn(bytes: Uint8Array): FormNode[] {
  const out: FormNode[] = [];
  const visit = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      if (typeOf(n.data) === 86 && u16(n.data, 0x152) === 0x1cb) out.push(n);
      visit(n.members);
    }
  };
  const form = readForm(recordsOf(bytes));
  visit(form?.document ?? []);
  visit(form?.layers ?? []);
  return out;
}
const tagged = (n: FormNode, tag: string): FormNode | undefined => n.aux.find((a) => typeOf(a.data) === 76 && tagOf(a.data) === tag);

/** `s` saved, checked, and opened again */
function saved(s: EditSession, name: string, slabs = 1): EditSession {
  const out = s.doc.toVectorworksBytes();
  const faults = lintVectorworks(readContainer(out).header, recordsOf(out));
  check(faults.length === 0 && slabsIn(out).length === slabs, `${name}: ${slabs === 1 ? "a slab" : `${slabs} slabs`} of Vectorworks' own, with nothing its files never have${faults.length ? ` (${faults.join("; ")})` : ""}`);
  const again = openVwx(out, "check.vwx");
  const [before, after] = [seen(s), seen(again)];
  if (process.env.SHOW) for (const k of ["settings", "plan", "model"] as const) if (before[k] !== after[k]) console.log(k, "\n ", before[k].slice(0, 1500), "\n ", after[k].slice(0, 1500));
  check(before.settings === after.settings && before.settings.length > 20, "  opened again it is Rodeo's, its settings what they were");
  check(before.plan === after.plan && before.model === after.model, "  drawn as it was, in plan and in 3D");
  const [h1, h2] = [held(s), held(again)];
  if (process.env.SHOW) h1.forEach((r, i) => r !== h2[i] && console.log("held", i, r.slice(0, 700), "\n   ", h2[i]?.slice(0, 700)));
  check(h1.length === h2.length && h1.every((r, i) => r === h2[i]), "  held as it was");
  check(s.doc.recordFormats().length === again.doc.recordFormats().length, "  with no record format of the save's left");
  // (a group's list may get its address in the first save, ahead of the slab's in the next)
  const twice = again.doc.toVectorworksBytes();
  check(same(twice, out) || (recordsOf(twice).length === recordsOf(out).length && same(openVwx(twice, "check.vwx").doc.toVectorworksBytes(), twice)), "  and saved again as the same file");
  return again;
}

for (const [name, values, angle, elevation] of SLABS) {
  const s = drawing(values, angle, elevation);
  const again = saved(s, name);
  const [n] = slabsIn(s.doc.toVectorworksBytes());
  const settings = buildingOf(s, buildingsIn(s)[0].id)!.values;
  const layers = String(settings.Layers).split(";").length;
  const list = n.aux.find((a) => typeOf(a.data) === 69)!.data;
  const height = f64(tagged(n, "nbSO")!.data, tagged(n, "nbSO")!.data.length - 12);
  const corners = ELL.length + (values.Holes ? HOLES.flat().length : 0);
  check(
    u16(list, 0x50) === layers && n.members.filter((m) => typeOf(m.data) === 84).length === layers && Math.abs(height - Number(settings.Top)) < 1e-6 && Math.abs(f64(n.data, 0x9c + 16) - Number(settings.Top) - elevation) < 1e-6,
    `  of ${layers} layer${layers === 1 ? "" : "s"}, its top where it was`,
  );
  check(n.aux.filter((a) => typeOf(a.data) === 100).length === corners, `  with a record for each of its ${corners} sides`);
  const id = buildingsIn(again)[0].id;
  again.batch(() => editBuilding(again, id, { Top: 1234, Mark: "Z" }));
  const other = openVwx(again.doc.toVectorworksBytes(), "check.vwx");
  check(buildingOf(other, buildingsIn(other)[0].id)?.values.Top === 1234 && seen(other).model === seen(again).model, "  changed, saved and opened, it has the change");
}

// ---- in other places -------------------------------------------------------------------------------------------
{
  const s = drawing({ Path: path, Mark: "A", Holes: holes }, 15, 0);
  const layer = s.doc.layers()[0].id;
  s.batch(() => {
    const cls = s.createClass("Floors");
    placeBuilding(s, layer, kind, { x: 20000, y: 0 }, 0, { Path: path }, cls);
    s.setAttributes([placeBuilding(s, layer, kind, { x: 40000, y: 0 }, 200, { ...plain, Path: path })], { fillFore: 7 });
  });
  const f = s.createRecordFormat("Asset", [{ name: "Note", kind: "text", value: "a" }]);
  s.attachRecord([buildingsIn(s)[0].id], f);
  s.groupObjects([buildingsIn(s)[1].id]);
  saved(s, "three, in classes, a group and with a record", 3);
}
{
  // (put on as its parts are drawn, as a material's photo is)
  let boards = 0;
  registerPartDresser((s, _, meshes) => void (boards && s.setObjectTexture(meshes[0], 3, { texture: boards, scale: 1.5, rotation: 20 })));
  const s = openVwx(blankDrawing("mm"), "check.vwx");
  boards = s.addImageTexture("Boards", { image: whitePng(16, 16), mime: "image/png", width: 16, height: 16, size: 600, color: [200, 160, 120], previews: { large: whitePng(256, 256), small: whitePng(64, 64) } });
  s.batch(() => placeBuilding(s, s.doc.layers()[0].id, kind, AT, 15, { Path: path, Mark: "A" }));
  boards = 0;
  saved(s, "one with a texture on a layer");
}
{
  const s = openVwx(blankDrawing("mm"), "check.vwx");
  const layer = s.doc.layers()[0].id;
  s.batch(() => {
    const id = placeBuilding(s, layer, kind, AT, 0, { Path: path });
    s.createSymbol([id], "Deck");
  });
  s.insertSymbol(layer, s.doc.resources().find((r) => r.kind === "symbol")!.index, { x: 3000, y: 0 });
  const out = s.doc.toVectorworksBytes();
  const again = openVwx(out, "check.vwx");
  check(slabsIn(out).length === 1 && slabsIn(again.doc.toBytes()).length === 0 && seen(s).model === seen(again).model && lintVectorworks(readContainer(out).header, recordsOf(out)).length === 0, "one in a symbol: Vectorworks' own, and Rodeo's again");
}

// ---- files of other years --------------------------------------------------------------------------------------
{
  const s = drawing({ Path: path, Holes: holes, Mark: "S1" }, 30, 3000);
  const was = seen(s);
  for (const year of VWX_EXPORT_YEARS) {
    const out = exportForAnyYear(s.doc.toVectorworksBytes(null, year), year);
    const again = openVwx(out.bytes, "check.vwx");
    const now = seen(again);
    if (year < 2023) {
      // (a file of before 2018 keeps less of any plug-in object)
      check(slabsIn(out.bytes).length === 0 && (year < 2018 || (now.settings === was.settings && now.model === was.model)), `for ${year}: Rodeo's own, as Vectorworks had none such`);
      continue;
    }
    const faults = lintVectorworks(readContainer(out.bytes).header, recordsOf(out.bytes));
    check(slabsIn(out.bytes).length === 1 && faults.length === 0, `for ${year}: Vectorworks' own${faults.length ? ` (${faults.join("; ")})` : ""}`);
    check(now.settings === was.settings && now.plan === was.plan && now.model === was.model, "  and Rodeo's when opened");
  }
}

// ---- changed in Vectorworks -----------------------------------------------------------------------------------
{
  const s = drawing({ Path: path, Mark: "S1" }, 0, 0);
  const out = s.doc.toVectorworksBytes();
  /** the file with something of its slab changed */
  const changed = (change: (slab: FormNode) => void): EditSession => {
    const c = readContainer(out);
    const form = readForm(recordsOf(out))!;
    const visit = (nodes: readonly FormNode[]): void => {
      for (const n of nodes) {
        if (typeOf(n.data) === 86) change(n);
        visit(n.members);
      }
    };
    visit(form.layers);
    return openVwx(writeContainer(c.header, joinRecordBytes(writeForm(form))), "check.vwx");
  };
  const edit = (n: FormNode, f: (d: Uint8Array) => void): void => {
    n.data = n.data.slice();
    f(n.data);
  };
  const pathOf = (n: FormNode): FormNode => n.members.find((m) => typeOf(m.data) === 11 && tagged(m, "gtap"))!.members[0];
  const kept = (e: EditSession): boolean => buildingsIn(e).length === 0 && slabsIn(e.doc.toBytes()).length === 1;
  check(!kept(changed(() => undefined)), "one nobody changed is Rodeo's");
  const moved = changed((n) => edit(pathOf(n), (d) => setF64(d, 0x98, f64(d, 0x98) + 100)));
  check(kept(moved), "one with a corner moved in Vectorworks stays Vectorworks'");
  check(slabsIn(moved.doc.toVectorworksBytes()).length === 1 && kept(openVwx(moved.doc.toVectorworksBytes(), "check.vwx")), "  saved from here too");
  check(kept(changed((n) => edit(n.aux.find((a) => typeOf(a.data) === 69)!, (d) => setF64(d, 0x52 + 0x9a, 999)))), "so does one with a layer changed");
  check(kept(changed((n) => edit(n, (d) => (d[0x64] = 0)))), "and one given another look");
  const drawnAgain = changed((n) => {
    n.aux = n.aux.filter((a) => typeOf(a.data) !== 100 && !(typeOf(a.data) === 76 && tagOf(a.data) === "lsew"));
    for (const m of n.members) if (typeOf(m.data) === 84) edit(m, (d) => (d[0x1f] = 0x48));
  });
  check(!kept(drawnAgain), "one Vectorworks only drew again is Rodeo's");
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
