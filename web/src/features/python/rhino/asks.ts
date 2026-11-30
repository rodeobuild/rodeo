// The editor's side of the Rhino scripts' questions (lib/rhinoscriptsyntax/userinterface.py and
// lib/Rhino/Input): a point, an object, objects, a line of text and a colour, asked through the
// editor's prompt bar (pageUi.ts) or a small dialog (menubar.ts). Each host takes one JSON text
// argument and answers with JSON: null when the person cancels. Points go both ways in millimetres.
//
// Nothing here runs in a Node check: the checks answer the questions themselves (see
// userinterface.check.ts). The type mapping is in asksTypes.ts, which has no imports.

import { askEntities, askEntity, askPoint, askText } from "../../cadplugins/pageUi.ts";
import { showDialog } from "../../../app/menubar.ts";
import { h } from "../../../app/dom.ts";
import { store } from "../../../app/state.ts";
import { registerHost } from "../steps.ts";
import { filterAccepts, rhinoTypeBits } from "./asksTypes.ts";

export { filterAccepts, rhinoTypeBits } from "./asksTypes.ts";

/** Parses a host's JSON argument; a missing or broken one is an empty object. */
function args(raw: string | undefined): Record<string, unknown> {
  try {
    const v = JSON.parse(raw ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The Rhino bits of an object by its id, from the open drawing; 0 when there is no such object. */
function bitsOf(id: string): number {
  const o = store.session?.doc.object(id);
  if (!o) return 0;
  const shape = o.shape;
  const closed = shape !== null && "closed" in shape ? shape.closed : false;
  return rhinoTypeBits(o.typeName, closed);
}

/** The accept test for a filter and an optional list of allowed ids. */
function acceptFor(filter: number, allowed: readonly string[] | null): (id: string) => boolean {
  const ok = allowed ? new Set(allowed) : null;
  return (id) => (!ok || ok.has(id)) && filterAccepts(bitsOf(id), filter);
}

registerHost("RhinoGetPoint", async (raw) => {
  const a = args(raw[0]);
  const base = Array.isArray(a.base) ? (a.base as [number, number, number]) : undefined;
  const options = Array.isArray(a.options) ? (a.options as string[]) : [];
  const r = await askPoint({ prompt: String(a.prompt ?? ""), keywords: options, arbitrary: true, from: base, band: base ? "line" : undefined });
  if (r.kind === "value") return { point: [...r.value] };
  if (r.kind === "keyword") return { option: r.word };
  if (r.kind === "text") return { text: r.text };
  if (r.kind === "enter") return { enter: true };
  return null;
});

registerHost("RhinoGetObject", async (raw) => {
  const a = args(raw[0]);
  const filter = Number(a.filter ?? 0);
  const allowed = Array.isArray(a.allowed) ? (a.allowed as string[]) : null;
  const r = await askEntity({ prompt: String(a.prompt ?? ""), accept: acceptFor(filter, allowed) });
  if (r.kind !== "value") return null;
  return { id: r.value.id, point: [...r.value.at] };
});

registerHost("RhinoGetObjects", async (raw) => {
  const a = args(raw[0]);
  const filter = Number(a.filter ?? 0);
  const allowed = Array.isArray(a.allowed) ? (a.allowed as string[]) : null;
  const minimum = Math.max(0, Number(a.minimum ?? 1));
  const single = Number(a.maximum ?? 0) === 1;
  const prompt = String(a.prompt ?? "");
  for (;;) {
    const r = await askEntities({ prompt, single, accept: acceptFor(filter, allowed) });
    if (r.kind !== "value") return null;
    // fewer than the minimum: ask again, as Rhino's command line does
    if (r.value.length >= minimum) return [...r.value];
  }
});

registerHost("RhinoGetString", async (raw) => {
  const a = args(raw[0]);
  const options = Array.isArray(a.options) ? (a.options as string[]) : [];
  const fallback = typeof a.default === "string" ? a.default : "";
  const r = await askText({ prompt: String(a.prompt ?? ""), keywords: options, spaces: true, arbitrary: true });
  if (r.kind === "value") return { text: r.value };
  if (r.kind === "text") return { text: r.text };
  if (r.kind === "keyword") return { option: r.word };
  if (r.kind === "enter") return { text: fallback };
  return null;
});

/** "#rrggbb" for three 0 to 255 numbers, and back. */
function hexOf(rgb: readonly number[]): string {
  return "#" + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}

registerHost("RhinoGetColor", async (raw) => {
  const start = (JSON.parse(raw[0] ?? "[0,0,0]") as number[]) ?? [0, 0, 0];
  const input = h("input", { attrs: { type: "color", value: hexOf(start) } }) as HTMLInputElement;
  const got = await showDialog<number[]>({
    title: "Colour",
    okLabel: "OK",
    body: [h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: "Colour" }), input)],
    check: () => {
      const v = input.value;
      return { value: [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16)] };
    },
  });
  return got ?? null;
});
