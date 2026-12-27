// What a .vwx file always holds, learned from files Vectorworks 2020 to 2027 saved itself (FORMAT.md, "What a genuine file
// always has"), and how a drawing departs from it. vectorworksForm.ts makes a drawing keep to these; vectorworksForm.check.ts
// runs them over drawings Rodeo makes, and over the public files the rules came from, which must come out clean.

import { formFaults, type FormNode, readForm, tagOf, typeOf } from "./formTree.ts";
import { kindOf, missingRecords } from "./formSkeleton.ts";
import { isActive } from "./activeLayer.ts";
import { u16, u32 } from "./bytes.ts";

const NAME = 0x1a;

/** Everything about a drawing's records that no file Vectorworks saved shows, as plain sentences. */
export function lintVectorworks(header: Uint8Array, records: readonly Uint8Array[]): string[] {
  const out = formFaults(records, 20);
  const form = readForm(records);
  if (!form) return [...out, "the records don't read as lists"];
  const say = (what: string): void => {
    if (!out.includes(what)) out.push(what);
  };
  for (const what of missingRecords(form)) say(what);
  let highest = 0;
  const each = (nodes: readonly FormNode[], parent: FormNode | null): void => {
    for (const n of nodes) {
      highest = Math.max(highest, u16(n.data, NAME));
      place(n, parent);
      each(n.aux, n);
      each(n.members, n);
    }
  };
  const place = (n: FormNode, parent: FormNode | null): void => {
    const type = typeOf(n.data);
    const under = parent ? typeOf(parent.data) : 0;
    const attached = parent?.aux.includes(n) ?? false;
    if (type === 66 && under !== 65 && under !== 92) say("a hatch outside the hatch list");
    if (under === 57 && attached && type !== 76) say(`a record of type ${type} attached to the class list, not one of its members`);
    if (type === 76 && under === 11 && attached && tagOf(n.data) === "mnna") say("a viewport's annotation settings attached to the group, not a member of it");
  };
  each(form.document, null);
  each(form.layers, null);
  const layers = form.layers.filter((l) => typeOf(l.data) === 31).map((l) => u16(l.data, NAME));
  if (layers.includes(0)) say("a layer with no name index");
  if (new Set(layers).size !== layers.length) say("two layers with one name index");
  const active = form.layers.filter((l) => typeOf(l.data) === 31 && isActive(l.data)).length;
  if (active !== 1) say(`${active} layers are flagged as the active one, not 1`);
  const document = form.document.find((n) => kindOf(n.data) === "33");
  if (document && u32(document.data, 0x50) <= highest) say("the next free name index is one already in use");
  void header;
  return out;
}
