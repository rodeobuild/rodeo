// The crop of a viewport Rodeo made, as Vectorworks keeps one.
//
// Rodeo shows no more of a viewport than its box, and gives one it makes an empty crop. Vectorworks goes by the crop
// object alone: with none there it shows all of the layers' drawing, far out over the sheet (seen in Vectorworks 2026 on
// 2026-12-30, with drawings opened from Archicad). So the box becomes the crop: a rectangle in the crop group, in the
// sheet's millimetres times the viewport's scale (FORMAT.md §7).
//
// A viewport Vectorworks left uncropped can have an empty crop group too, and stays so. Its group has the dictionaries every
// group of Vectorworks' has beside its tag; Rodeo's has the tag alone.

import { builtinTemplates } from "./builtins.ts";
import { f64, setU32 } from "./bytes.ts";
import { writeGeometry } from "./encode.ts";
import { guidFrom, rectOf } from "./formParts.ts";
import { type Form, type FormNode, tagOf, typeOf } from "./formTree.ts";
import { setRect } from "./formWalls.ts";
import { viewportScaleAt } from "./geometry.ts";
import { layerKindAt } from "./model.ts";

const LAYER = 31;
const SHEET = 2;
const VIEWPORT = 122;
const GROUP = 11;
const RECT = 3;
const CLASS = 0x20;
/** the class None's name index */
const NONE = 2;
const CROP = "porc";

/** The empty crop group Rodeo gives a viewport it makes; undefined when `v` has a crop, or Vectorworks' own group. */
const bareCrop = (v: FormNode): FormNode | undefined => v.aux.find((g) => typeOf(g.data) === GROUP && !g.members.length && g.aux.length === 1 && tagOf(g.aux[0].data) === CROP);

/** Each viewport on a sheet with such a group, and its box there times its scale: left, top, right, bottom. */
function* uncropped(form: Form): Generator<{ crop: FormNode; box: readonly [number, number, number, number] }> {
  const look = function* (nodes: readonly FormNode[]): Generator<{ crop: FormNode; box: readonly [number, number, number, number] }> {
    for (const n of nodes) {
      if (typeOf(n.data) !== VIEWPORT) {
        yield* look(n.members);
        continue;
      }
      const crop = bareCrop(n);
      const at = crop ? viewportScaleAt(n.data) : null;
      const [l, t, r, b] = rectOf(n.data);
      if (!crop || at === null || !(l < r) || !(b < t)) continue;
      const scale = f64(n.data, at);
      yield { crop, box: [l * scale, t * scale, r * scale, b * scale] };
    }
  };
  for (const layer of form.layers) if (typeOf(layer.data) === LAYER && layer.data[layerKindAt(layer.data)] === SHEET) yield* look(layer.members);
}

/** Gives every viewport Rodeo made, and crops to its box, that box as its crop. */
export function settleCrops(form: Form): void {
  for (const { crop, box } of uncropped(form)) {
    const [x0, y1, x1, y0] = box;
    const rect = writeGeometry(builtinTemplates().get(RECT)!.recs[0].slice(), { kind: "rect", x0, y0, x1, y1 });
    setU32(rect, CLASS, NONE);
    guidFrom(rect, crop.data, 1);
    const group = crop.data.slice();
    setRect(group, box);
    crop.data = group;
    crop.members = [{ data: rect, aux: [], members: [], end: null }];
  }
}

/** The viewports Vectorworks would show more of than Rodeo does, as sentences. */
export const cropFaults = (form: Form): string[] => [...uncropped(form)].map(() => "a viewport cropped to its box has no crop object");
