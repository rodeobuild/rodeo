// A drawing's records in the form Vectorworks itself writes them, for a .vwx that leaves Rodeo.
//
// Rodeo keeps an object it made as the plainest record that draws right here, and until December 2026 it saved it so. A
// drawing of such records crashed Vectorworks, so what a file may hold is learned from files it wrote (FORMAT.md, "What a
// genuine file always has") and, since 2026-12-30, from opening ours in its Viewer; vectorworksForm makes a drawing keep to it:
//
//   formTree.ts      the lists: every aux list, member list and terminator where Vectorworks looks for them
//   formSkeleton.ts  the records every drawing has beside its objects
//   formLayouts.ts   records an older file had, laid out as the drawing's year lays them out
//   formOpenings.ts  the parameters of plug-in objects, and what a door or window says of itself
//   formSlabs.ts     Rodeo's slabs as Vectorworks' own, and back
//   formArcs.ts      arcs and circles, which way round and how far
//   formJoins.ts     walls that meet, joined as Vectorworks joins them
//   formTexts.ts     texts laid out as Vectorworks lays them out
//   formPlanes.ts    the plane each 2D object lies in, and what a plug-in object, symbol or group says it holds
//   formCrops.ts     the crop of a viewport Rodeo made
//   formViews.ts     what the drawing says of its layers and classes: which is active, how each shows
//   formDirectory.ts  the directory that leads from a name index to its record
//   this file        resources in their own lists, names, viewports, and the objects (formObjects.ts)
//
// Records Vectorworks wrote already keep to it, and come back as the same arrays: a genuine file saved again is byte for
// byte what it was. A drawing Rodeo saved earlier is mended by opening it and saving it. The editor's own records are not
// changed (Model.toBytes): cloud saves, live editing and undo keep to those.

import { isActive, isObject, setActive, settledLayer } from "./activeLayer.ts";
import { type Form, formFaults, type FormNode, readForm, tagOf, typeOf, writeForm } from "./formTree.ts";
import { nameOf, writeDirectory } from "./formDirectory.ts";
import { settleArcs } from "./formArcs.ts";
import { settleBareLooks } from "./formBareLooks.ts";
import { settleFills } from "./formFills.ts";
import { completeJoins } from "./formJoins.ts";
import { completeObjects, type SolidTriangles } from "./formObjects.ts";
import { settleCameras } from "./formCameras.ts";
import { settleCrops } from "./formCrops.ts";
import { settleParameters } from "./formOpenings.ts";
import { toYear } from "./formLayouts.ts";
import { blankStyle, blankView, completeSkeleton, Names } from "./formSkeleton.ts";
import { settlePlanes } from "./formPlanes.ts";
import { settleSlabs } from "./formSlabs.ts";
import { completeTexts } from "./formTexts.ts";
import { settleViews } from "./formViews.ts";
import { settleWallLooks } from "./formWallLooks.ts";
import { LAYER_SCALE, layerKindAt } from "./model.ts";
import { fileYear } from "./yearExport.ts";
import { f64, u16 } from "./bytes.ts";

const NAME = 0x1a;
const CLASS_LIST = 57;
const CLASS = 94;
/** the class None's name index */
const NONE = 2;
const HATCHES = 65;
const HATCH = 66;
const LAYER = 31;
const GROUP = 11;
/** the class list's own records; everything else attached to it belongs with its members */
const CLASS_LIST_OWN: ReadonlySet<string> = new Set(["OUER", "TCMB", "TMFH", "TSKS", "CSSP", "MBFO", "LIFO", "lcwr"]);

/** The oldest year whose files these rules were learned from; an older layout is left as it is. */
const OLDEST = 2020;
const NEWEST = 2027;

/** Resources in the list Vectorworks keeps them in (record formats, textures and worksheets the class list's members, hatches the hatch list's), and None ahead of the other classes. */
function placeResources(form: Form): void {
  const list = form.document.find((n) => typeOf(n.data) === CLASS_LIST);
  const hatches = form.document.find((n) => typeOf(n.data) === HATCHES);
  if (!list) return;
  const own = (n: FormNode): boolean => typeOf(n.data) === 76 && CLASS_LIST_OWN.has(tagOf(n.data));
  if (!list.aux.every(own)) {
    list.members = [...list.members, ...list.aux.filter((n) => !own(n))];
    list.aux = list.aux.filter(own);
  }
  // None is the first of the classes
  const none = list.members.findIndex((n) => typeOf(n.data) === CLASS && u16(n.data, NAME) === NONE);
  const first = list.members.findIndex((n) => typeOf(n.data) === CLASS);
  if (none > first) list.members = [...list.members.slice(0, first), list.members[none], ...list.members.slice(first, none), ...list.members.slice(none + 1)];
  if (hatches && list.members.some((n) => typeOf(n.data) === HATCH)) {
    hatches.members = [...hatches.members, ...list.members.filter((n) => typeOf(n.data) === HATCH)];
    list.members = list.members.filter((n) => typeOf(n.data) !== HATCH);
  }
}

/** Every layer has a name index of its own (few are in the name table: the layer's record holds its name). */
function nameLayers(form: Form, names: Names): void {
  const seen = new Set<number>();
  for (const layer of form.layers) {
    if (typeOf(layer.data) !== LAYER) continue;
    const k = u16(layer.data, NAME);
    if (k !== 0 && !seen.has(k)) {
      seen.add(k);
      continue;
    }
    layer.data = layer.data.slice();
    const made = names.fresh();
    layer.data[NAME] = made & 0xff;
    layer.data[NAME + 1] = made >> 8;
    seen.add(made);
  }
}

/** A viewport's annotation settings (tag "mnna") are the first member of its annotation group, not attached to the group. */
function placeAnnotationSettings(nodes: readonly FormNode[]): void {
  const settings = (n: FormNode): boolean => typeOf(n.data) === 76 && tagOf(n.data) === "mnna";
  for (const n of nodes) {
    if (typeOf(n.data) === GROUP && n.aux.some(settings)) {
      n.members = [...n.aux.filter(settings), ...n.members];
      n.aux = n.aux.filter((a) => !settings(a));
    }
    placeAnnotationSettings(n.aux);
    placeAnnotationSettings(n.members);
  }
}

/** What is attached to an object for its IFC data from 2026 on ("IhPO"), and to none in a file of a year before. */
const HINTS = "IhPO";
const HINTS_YEAR = 2026;
function leaveOutHints(nodes: readonly FormNode[]): void {
  for (const n of nodes) {
    if (n.aux.some((a) => typeOf(a.data) === 76 && tagOf(a.data) === HINTS)) n.aux = n.aux.filter((a) => typeOf(a.data) !== 76 || tagOf(a.data) !== HINTS);
    leaveOutHints(n.aux);
    leaveOutHints(n.members);
  }
}

/** A layer's scale, 1 where it says none. */
function scaleOf(layer: Uint8Array): number {
  const scale = f64(layer, LAYER_SCALE);
  return scale > 0 && scale < 1e9 ? scale : 1;
}

/** The scale of the drawing's first design layer, 1 where there is none. */
function drawingScale(form: Form): number {
  const layer = form.layers.find((n) => typeOf(n.data) === LAYER && n.data[layerKindAt(n.data)] === 1);
  return layer ? scaleOf(layer.data) : 1;
}

/** One layer is the active one: `told` (a layer's record) when given, else as settledLayer says. */
function markActiveLayer(form: Form, told?: Uint8Array | null): void {
  const layers = form.layers.filter((n) => typeOf(n.data) === LAYER);
  const at = settledLayer(layers.map((n) => ({ data: n.data, objects: n.members.some((m) => isObject(m.data)) })), told);
  layers.forEach((n, i) => {
    if (isActive(n.data) === (i === at)) return;
    n.data = n.data.slice();
    setActive(n.data, i === at);
  });
}

/**
 * The drawing in Vectorworks' own form: `records` itself, and `header`, when it is already. `active` is the record of the
 * layer to open on; `solids` works out what a solid addition or subtraction makes of its operands; `forYear` is the year the
 * file is to be made one of after this, when not its own.
 */
export function vectorworksForm(header: Uint8Array, records: readonly Uint8Array[], active?: Uint8Array | null, solids?: SolidTriangles, forYear?: number | null): { header: Uint8Array; records: readonly Uint8Array[] } {
  const year = fileYear(header);
  if (year === null || year < OLDEST || year > NEWEST) return { header, records };
  const form = readForm(records);
  if (!form) return { header, records };
  markActiveLayer(form, active);
  const oldest = Math.min(year, forYear ?? year);
  if (oldest < HINTS_YEAR) leaveOutHints(form.layers);
  settleCrops(form);
  toYear(form.document, year, blankStyle);
  toYear(form.layers, year, blankStyle);
  const names = new Names(form);
  const head = completeSkeleton(header, form, names, year);
  placeResources(form);
  placeAnnotationSettings(form.layers);
  settleCameras(form, names.names, year, drawingScale(form), scaleOf);
  settleParameters(form, names.names, year);
  settleArcs(form);
  settleSlabs(form, names, year, oldest);
  completeObjects(form, year, drawingScale(form), () => names.fresh(), solids);
  settleWallLooks(form, names.names, year);
  settleBareLooks(form, names);
  completeJoins(form, year, () => names.fresh());
  completeTexts(form, year, drawingScale(form), scaleOf);
  nameLayers(form, names);
  if (oldest < HINTS_YEAR) leaveOutHints(form.layers);
  settlePlanes(form, year);
  settleViews(form, year, () => blankView(year));
  settleFills(form);
  names.finish();
  const named = new Map<number, { type: number; address: bigint }>();
  const written = writeForm(form, (d, address) => {
    const k = nameOf(d);
    if (k !== 0) named.set(k, { type: typeOf(d), address: BigInt(address) });
  });
  const out = writeDirectory(written, named);
  // nothing is written that doesn't read back by the grammar the form is for
  if (formFaults(out).length) return { header, records };
  const same = head === header && out.length === records.length && out.every((d, i) => d === records[i]);
  return same ? { header, records } : { header: head, records: out };
}
