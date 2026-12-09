// File › Import › Import BCF…: a BIM Collaboration Format file's issues (topics) brought into the open drawing.
// Each viewpoint with a camera becomes a saved view named after its topic, opening in 3D through that camera,
// so an issue raised on an IFC model is seen where it was raised once that model is imported (BCF cameras are
// in the IFC model's own frame, metres, z up, and Rodeo places an IFC at its own coordinates). Every topic, its
// status, priority, assignee, due date, description, models, documents, related topics and comments, goes into a
// "BCF Issues" worksheet, one row for the topic and one for each of the rest, with the saved views it made. The components a viewpoint selects,
// shows, hides or colours, its lines, clipping planes and snapshot are counted in the message and left out:
// they name components by IfcGuid, which Rodeo's objects do not keep yet.

import type { BcfFile } from "@rodeo.build/bcf";
import { bcfRows, bcfViews, freeName } from "@rodeo.build/bcf";
import { countOf } from "@rodeo.build/vwx/meshFile";
import { attempt } from "./commands.ts";
import { withWasm } from "./formatWasm.ts";
import { h } from "./dom.ts";
import { appContext } from "./ext.ts";
import { savedViews } from "./panels/views.ts";
import { placeNamedViews } from "./rhinoLayouts.ts";
import { store } from "./state.ts";
import { errorMessage, toast } from "./toast.ts";
import { editWorksheet } from "./worksheetEditor.ts";

const ACCEPT = ".bcf,.bcfzip";
const SHEET = "BCF Issues";

/** A .bcf or .bcfzip by its name. */
export function isBcfName(name: string): boolean {
  return /\.(bcf|bcfzip)$/i.test(name);
}

/** File › Import › Import BCF…: asks for the file, then imports it. */
export function importBcfFile(): void {
  if (!store.session) return;
  const input = h("input", { attrs: { type: "file", accept: ACCEPT }, hidden: true });
  document.body.append(input);
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (file) void importBcf(file);
  });
  input.addEventListener("cancel", () => input.remove());
  input.click();
}

/** What the viewpoints hold that the import leaves out, counted by kind. */
function leftOut(file: BcfFile): Record<string, number> {
  const n: Record<string, number> = {};
  const add = (kind: string, k = 1): void => {
    if (k > 0) n[kind] = (n[kind] ?? 0) + k;
  };
  for (const t of file.topics)
    for (const v of t.viewpoints) {
      if (v.selected.length) add("component selection");
      if (v.visibility?.exceptions.length || v.visibility?.defaultVisible === false) add("visibility list");
      add("colouring", v.colorings.length);
      add("line", v.lines.length);
      add("clipping plane", v.clippingPlanes.length);
      if (v.snapshot) add("snapshot");
    }
  return n;
}

/** Reads `file` as BCF and brings its topics into the open drawing: saved views and the issues worksheet. */
export async function importBcf(file: File): Promise<void> {
  const s = store.session;
  if (!s) return;
  let bcf: BcfFile;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    bcf = (await withWasm(import("@rodeo.build/bcf"), "bcf")).readBcf(bytes, file.name);
  } catch (err) {
    toast(`Could not read ${file.name}: ${errorMessage(err)}`);
    return;
  }
  if (!bcf.topics.length) {
    toast(`${file.name} has no topics to bring in.`);
    return;
  }
  const sv = savedViews();
  // the drawing area the 3D view shows in, so a camera wider than it is widened to keep what it showed in sight
  const area = appContext()?.canvas;
  const available = area && area.clientWidth > 0 && area.clientHeight > 0 ? area.clientWidth / area.clientHeight : undefined;
  const { views, names } = bcfViews(bcf, new Set(sv?.names() ?? []), available);
  const placed = sv ? placeNamedViews(views) : 0;
  const sheets = new Set(s.doc.resources().filter((r) => r.kind === "worksheet").map((r) => r.name));
  const name = freeName(SHEET, sheets);
  const made = attempt("Import BCF", (e) => e.createWorksheet({ name, widths: [260, 60, 60, 100, 72, 110, 72, 160], rowHeight: 14, rows: bcfRows(bcf, names) }));
  const said = [countOf("topic", bcf.topics.length)];
  if (placed) said.push(countOf("saved view", placed));
  const left = Object.entries(leftOut(bcf));
  toast(`Imported ${file.name} (BCF ${bcf.version}): ${said.join(", ")}, listed in the ${name} worksheet${left.length ? `; left out ${left.map(([k, n]) => countOf(k, n)).join(", ")}` : ""}.`, "info");
  // the editor resolves when it is closed, so the import does not wait on it
  if (made) void editWorksheet(made.value);
}
