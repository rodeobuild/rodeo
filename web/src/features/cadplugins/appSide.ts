// The editor's side of a drawing as guestDoc.ts asks for it: the active design layer and class, the
// selection, and what new objects are drawn with, from the editor's own state. Every host's page
// side makes its view of the drawing with this.

import { setActiveClass, setSelection } from "../../app/commands.ts";
import { store } from "../../app/state.ts";
import type { EditSession } from "../../core/index.ts";
import { GuestDoc, type AppSide } from "./guestDoc.ts";

export const pageAppSide: AppSide = {
  activeSpace: () => store.activeLayerId ?? store.session?.doc.layers()[0]?.id ?? "",
  activeClass: () => store.activeClassIndex,
  setActiveClass: (index) => setActiveClass(index),
  selection: () => [...store.selection],
  select: (ids) => setSelection(ids),
  drawAttrs: () => store.drawAttrs,
};

const views = new WeakMap<EditSession, GuestDoc>();

/** The guest view of an open drawing: one per drawing, kept while it is open. */
export function guestDocOf(session: EditSession): GuestDoc {
  let doc = views.get(session);
  if (!doc) {
    doc = new GuestDoc(session, pageAppSide);
    views.set(session, doc);
  }
  return doc;
}
