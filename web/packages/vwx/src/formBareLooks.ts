// The looks Rodeo gives by drawing them and Vectorworks goes by the record for: a solid's fill, a door's or window's own, and
// the class its glass goes in.
//
// Rodeo's 3D view paints a solid without a fill in a plain colour; Vectorworks draws its edges alone. So in a drawing begun
// in Rodeo each of those is saved with the colour Rodeo shows. In one from Vectorworks they stay: having none is a choice there.
//
// Vectorworks draws a door or window again when it is edited, its parts in the object's own fill and its glass in the class
// its parameters name ("Glazing-Clear" for a new one). Rodeo left the first at none and the second out of the drawing, so an
// edited door came out as lines and a window's glass went opaque (reported 2026-12-30).

import { BY_CLASS, BY_CLASS_BITS, writeClassAttrs } from "./attrs.ts";
import { i32, setI32, setU16, u16 } from "./bytes.ts";
import { allOurs, drawnHere, eachOpening } from "./formOpenings.ts";
import { maker } from "./formParts.ts";
import type { Names } from "./formSkeleton.ts";
import { type Form, type FormNode, typeOf } from "./formTree.ts";
import { colourIndex } from "./formWallLooks.ts";
import { DEFAULT_COLOR } from "./model3d.ts";
import { setNewGuidBytes } from "./records.ts";

const NAME = 0x1a;
const FILL_FORE = 0x56;
const FILL_BACK = 0x58;
const OPACITY = 0x5e;
const FILL = 0x64;
const CLASS_LIST = 57;
const CLASS = 94;
const MESH = 40;
/** extrude, sweep, multiple extrude, mesh, solid, NURBS surface */
const SOLIDS: ReadonlySet<number> = new Set([24, 34, 38, MESH, 84, 113]);
/** a wall and a slab: their layers' solids are theirs to fill (formWallLooks.ts, formSlabs.ts) */
const OWN_LOOKS: ReadonlySet<number> = new Set([68, 71]);
/** the classes a door's or window's glass goes in, as its parameters name them */
const GLASS_CLASSES = ["GlazingClass", "SideLGlazingClass", "TransomGlazingClass"];
/** how Rodeo draws glass (web/src/app/doorWindow.ts), for a window with none drawn */
const GLASS = "#cfe6f2";
const GLASS_OPACITY = 30;

const bare = (d: Uint8Array): boolean => d.length >= FILL + 4 && i32(d, FILL) === 0 && (u16(d, BY_CLASS) & BY_CLASS_BITS.fill) !== BY_CLASS_BITS.fill;

function fill(n: FormNode, colour: number): void {
  n.data = n.data.slice();
  setU16(n.data, FILL_FORE, colour);
  setU16(n.data, FILL_BACK, colour);
  setI32(n.data, FILL, 1);
}

const classList = (form: Form): FormNode | undefined => form.document.find((n) => typeOf(n.data) === CLASS_LIST);

/** Whether the drawing was begun in Rodeo: by the first of its class list, classes and layers whose GUID is of one maker's kind. */
function begunHere(form: Form): boolean {
  const list = classList(form);
  if (!list) return false;
  const first = [list, ...list.members, ...form.layers].map((n) => maker(n.data)).find((m) => m !== "either");
  return first === "rodeo";
}

/** The solids without a fill of a drawing begun in Rodeo. */
function* bareSolids(form: Form): Iterable<FormNode> {
  if (!begunHere(form)) return;
  function* within(nodes: readonly FormNode[]): Iterable<FormNode> {
    for (const n of nodes) {
      const type = typeOf(n.data);
      if (SOLIDS.has(type) && maker(n.data) !== "vectorworks" && bare(n.data)) yield n;
      if (!OWN_LOOKS.has(type)) yield* within(n.members);
    }
  }
  yield* within(form.document);
  yield* within(form.layers);
}

/** The doors and windows Rodeo drew, each with the classes its glass goes in. */
function openingsHere(form: Form, names: ReadonlyMap<number, string>): { node: FormNode; glass: string[] }[] {
  const out: { node: FormNode; glass: string[] }[] = [];
  eachOpening(form, names, (node, value) => {
    if (allOurs(node) && drawnHere(node)) out.push({ node, glass: GLASS_CLASSES.map(value).filter((v): v is string => typeof v === "string" && v !== "") });
  });
  return out;
}

const classNames = (list: FormNode, names: ReadonlyMap<number, string>): Set<string | undefined> => new Set(list.members.filter((n) => typeOf(n.data) === CLASS).map((n) => names.get(u16(n.data, NAME))));

export function settleBareLooks(form: Form, names: Names): void {
  const solids = [...bareSolids(form)];
  const colour = solids.length ? colourIndex(form, DEFAULT_COLOR) : null;
  if (colour !== null) for (const n of solids) fill(n, colour);

  const openings = openingsHere(form, names.names);
  if (!openings.length) return;
  const white = openings.some((o) => bare(o.node.data)) ? colourIndex(form, "#ffffff") : null;
  if (white !== null) for (const { node } of openings) if (bare(node.data)) fill(node, white);

  const list = classList(form);
  const none = list?.members.find((n) => typeOf(n.data) === CLASS);
  if (!list || !none) return;
  const has = classNames(list, names.names);
  for (const { node, glass } of openings)
    for (const name of glass) {
      if (has.has(name)) continue;
      has.add(name);
      const pane = node.members.find((m) => typeOf(m.data) === MESH && m.data[OPACITY] < 100);
      const c = pane ? u16(pane.data, FILL_BACK) : colourIndex(form, GLASS);
      if (c === null) continue;
      const data = none.data.slice();
      setNewGuidBytes(data);
      setU16(data, NAME, names.of(name));
      writeClassAttrs(data, { fillPattern: 1, fillFore: c, fillBack: c, fillOpacity: pane ? pane.data[OPACITY] : GLASS_OPACITY });
      // after the drawing's other classes, before the list's own records
      const at = list.members.reduce((last, n, i) => (typeOf(n.data) === CLASS ? i : last), 0);
      list.members.splice(at + 1, 0, { ...none, data, aux: [], members: [] });
    }
}

/** What Vectorworks would draw as lines, or lose when it is edited. */
export function bareFaults(form: Form, names: ReadonlyMap<number, string>): string[] {
  const out = new Set<string>();
  for (const n of bareSolids(form)) out.add(`a solid (${typeOf(n.data)}) without a fill`);
  const list = classList(form);
  const has = list ? classNames(list, names) : new Set();
  for (const { node, glass } of openingsHere(form, names)) {
    if (bare(node.data)) out.add("a door or window without a fill");
    for (const name of glass) if (!has.has(name)) out.add("glass in a class the drawing hasn't");
  }
  return [...out];
}
