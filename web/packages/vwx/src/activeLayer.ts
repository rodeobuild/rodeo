// The layer a drawing opens on: bit 0 of a layer record's flags (+0x1f). Every file Vectorworks saved flags exactly one, design
// layer or sheet (FORMAT.md §5). Until December 2026 Rodeo's own blank flagged none, and a layer made in Rodeo was a copy of a
// flagged one, so its drawings can hold none or several. settledLayer says which one a drawing's should be, model.ts settles a
// drawing as it opens and vectorworksForm.ts one as it is written.

import { u16 } from "./bytes.ts";
import { LAYER_VIS, layerKindAt } from "./model.ts";

const FLAGS = 0x1f;
const ACTIVE = 0x01;
/** seen once, on the design layer last worked on while a sheet was active */
const LAST_DESIGN = 0x04;
const DESIGN = 1;
/** a layer's records that are not objects: terminators, records and dictionaries, previews */
const NOT_OBJECTS: ReadonlySet<number> = new Set([0, 48, 76, 119]);

/** Whether a record in a layer is something drawn on it, not a record attached to it (2 in the low bits of +0x2f). */
export const isObject = (d: Uint8Array): boolean => (d[0x2f] & 15) !== 2 && !NOT_OBJECTS.has(d[0x19]);

/** A layer of a drawing: its record, and whether it holds an object. */
export interface LayerSeen {
  readonly data: Uint8Array;
  readonly objects: boolean;
}

export const isActive = (layer: Uint8Array): boolean => (layer[FLAGS] & ACTIVE) !== 0;

/** Marks a layer's record as the active one, or not, in place. */
export function setActive(layer: Uint8Array, on: boolean): void {
  layer[FLAGS] = on ? (layer[FLAGS] | ACTIVE) & ~LAST_DESIGN : layer[FLAGS] & ~ACTIVE;
}

/**
 * Which of `layers` is the active one: `told` when it is one of them, else the one the file flags. Where it flags none, or
 * several, the first (of those flagged) that is a visible design layer with objects, a visible design layer, a design layer,
 * or a layer at all. −1 when there are no layers.
 */
export function settledLayer(layers: readonly LayerSeen[], told?: Uint8Array | null): number {
  const asked = told ? layers.findIndex((l) => l.data === told) : -1;
  if (asked >= 0) return asked;
  const flagged = layers.filter((l) => isActive(l.data));
  if (flagged.length === 1) return layers.indexOf(flagged[0]);
  const among = flagged.length ? flagged : layers;
  const design = (l: LayerSeen): boolean => l.data[layerKindAt(l.data)] === DESIGN;
  const visible = (l: LayerSeen): boolean => l.data.length >= LAYER_VIS + 2 && u16(l.data, LAYER_VIS) === 0;
  const pick = among.find((l) => design(l) && visible(l) && l.objects) ?? among.find((l) => design(l) && visible(l)) ?? among.find(design) ?? among[0];
  return pick ? layers.indexOf(pick) : -1;
}

const LAYER = 31;

/** Settles which layer a drawing just read is on, in its own records: a drawing Vectorworks saved is left as it is. */
export function settleOnOpen(records: Iterable<Uint8Array>): void {
  const layers: { data: Uint8Array; objects: boolean }[] = [];
  for (const d of records) {
    if (d[0x19] === LAYER) layers.push({ data: d, objects: false });
    else if (layers.length && isObject(d)) layers[layers.length - 1].objects = true;
  }
  if (layers.filter((l) => isActive(l.data)).length === 1) return;
  const at = settledLayer(layers);
  layers.forEach((l, i) => setActive(l.data, i === at));
}
