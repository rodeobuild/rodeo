// The host calls behind Sketchup::Entities and the entity classes (api/30_entities.rb, 31, 32): reading
// the drawing's objects and adding, changing and erasing them, through the shared view of the drawing.
// Lengths cross the bridge in millimetres; Ruby keeps each object's data until the drawing changes.

import type { Affine } from "../../../../core/index.ts";
import type { EntLook, NewEnt } from "../../guestDoc.ts";
import { needDoc, registerRubyCall } from "../bridge.ts";

const ids = (v: unknown): string[] => (v as unknown[]).map(String);
const numbers = (v: unknown[]): number[] => v.map(Number);

/** The objects on the active design layer itself, or those a group holds. */
registerRubyCall("ents", (a, side) => {
  const doc = needDoc(side);
  return a[0] == null ? doc.all() : doc.children(String(a[0]));
});

/** One object, or null when there is none. */
registerRubyCall("ent", (a, side) => needDoc(side).get(String(a[0])));

registerRubyCall("ent_add", (a, side) => needDoc(side).add(a[0] as NewEnt, (a[1] ?? {}) as EntLook));

registerRubyCall("ent_erase", (a, side) => {
  needDoc(side).erase(ids(a[0]));
  return null;
});

/** New geometry for an object: the id it has afterwards (a new one when Rodeo draws it again). */
registerRubyCall("ent_reshape", (a, side) => needDoc(side).reshape(String(a[0]), a[1] as NewEnt));

/** A move of objects by dx dy dz, millimetres. */
registerRubyCall("ent_move", (a, side) => {
  const [dx, dy, dz] = numbers(a.slice(1));
  needDoc(side).move(ids(a[0]), dx ?? 0, dy ?? 0, dz ?? 0);
  return null;
});

/** A turn, scale or mirror in the plan: [a, b, c, d, e, f] as GuestDoc's affine, e and f in millimetres. */
registerRubyCall("ent_affine", (a, side) => {
  const [p, q, r, s, t, u] = numbers(a[1] as unknown[]);
  const m: Affine = { a: p ?? 1, b: q ?? 0, c: r ?? 0, d: s ?? 1, e: t ?? 0, f: u ?? 0 };
  needDoc(side).transform(ids(a[0]), m);
  return null;
});

/** Makes a drawing group of existing objects: its id. */
registerRubyCall("ent_group", (a, side) => needDoc(side).group(ids(a[0])));

/** Takes a group apart: the ids of what it held. */
registerRubyCall("ent_ungroup", (a, side) => needDoc(side).ungroup(ids(a[0])));

/** Sets colours, weight, class or name: look keys as GuestDoc.setLook takes them. */
registerRubyCall("ent_look", (a, side) => {
  needDoc(side).setLook(ids(a[0]), (a[1] ?? {}) as EntLook);
  return null;
});

/** The triangles a solid shows: x y z for each corner, millimetres, nine numbers a triangle. */
registerRubyCall("ent_triangles", (a, side) => Array.from(needDoc(side).triangles(String(a[0]))));

/** Copies of objects moved by dx dy: their new ids. */
registerRubyCall("ent_copy", (a, side) => {
  const [dx, dy] = numbers(a.slice(1));
  return needDoc(side).copy(ids(a[0]), dx ?? 0, dy ?? 0);
});
