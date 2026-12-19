// Modify > Hatch…, as Vectorworks has it: with one closed object selected, choose one of the
// drawing's hatches, then click where the hatch starts and click again to turn it (the Hatch tool,
// tools/hatch.ts). The hatch's lines fill the object out to its edge, as a group of lines in each
// line family's colour and weight, just above the object, which stays. It is drawn once, not tied
// to the object or the hatch (Vectorworks' non-associative hatch). A hatch sized on the page is
// drawn at the layer's scale. One undo step.

import type { HatchFill, Pt, Shape } from "@rodeo.build/vwx";
import { attempt, setSelection } from "./commands.ts";
import { h } from "./dom.ts";
import { ellipsePoints } from "@rodeo.build/geom/geom";
import { clippedHatchLinesTs, packHatchFamilies } from "@rodeo.build/geom/hatchLines";
import { hatchPreviews } from "./hatchEditor.ts";
import { showDialog } from "./menubar.ts";
import { isDerivedId } from "./scene.ts";
import { isFullArc } from "@rodeo.build/geom/appShapes";
import { store } from "./state.ts";
import { toast } from "./toast.ts";

/** the most lines one hatch may draw */
export const MAX_HATCH_LINES = 20000;
/** points round a circle or oval's outline */
const ROUND_STEPS = 180;

/** One drawn piece of a hatch line, with its family's colour index and weight (mils). */
export interface HatchSegment {
  readonly a: Pt;
  readonly b: Pt;
  readonly color: number;
  readonly weight: number;
}

/** The object being hatched and the hatch chosen, between the dialog and the clicks. */
export interface HatchJob {
  readonly id: string;
  readonly outline: readonly Pt[];
  readonly hatch: HatchFill;
  readonly name: string;
  /** what one hatch millimetre is in the drawing: the layer's scale for a hatch sized on the page */
  readonly scale: number;
}

let job: HatchJob | null = null;

/** The hatch the Hatch tool places, once Modify > Hatch… has chosen one. */
export function hatchJob(): HatchJob | null {
  return job;
}

export function endHatchJob(): void {
  job = null;
}

/** The closed outline of `shape`, or null when it isn't closed. */
function outlineOf(shape: Shape): Pt[] | null {
  if (shape.kind === "arc") {
    if (!isFullArc(shape) || !shape.center || !shape.rx) return null;
    return ellipsePoints(shape.center, shape.rx, shape.ry ?? shape.rx, shape.startAngle ?? 0, 360, ROUND_STEPS);
  }
  const closed = shape.kind === "rect" || ((shape.kind === "polygon" || shape.kind === "polyline") && shape.closed);
  return closed && shape.points.length >= 3 ? shape.points : null;
}

/** The one selected closed object of the edit scope, with its outline. */
function target(): { id: string; outline: Pt[]; layerId: string } | null {
  const doc = store.session?.doc;
  if (!doc || store.selection.size !== 1 || store.symbolEdit !== null) return null;
  const [id] = store.selection;
  const o = doc.object(id);
  if (!o?.shape || isDerivedId(id) || o.parentId !== store.editGroupId) return null;
  const outline = outlineOf(o.shape);
  return outline ? { id, outline, layerId: o.layerId } : null;
}

export function hasHatchTarget(): boolean {
  return target() !== null;
}

export function canHatch(): boolean {
  return target() !== null && hasHatches();
}

/** Whether the drawing has a hatch to fill with. */
export function hasHatches(): boolean {
  return !!store.session?.doc.resources().some((r) => r.kind === "hatch" && r.hatch);
}

/**
 * The hatch's lines over `outline` (one closed loop), its origin at `origin`, turned `angle`
 * degrees, each hatch millimetre `scale` drawing units: every line cut to the outline (even-odd),
 * then to its dashes. Null when there would be more than `max` pieces.
 */
export function hatchSegments(outline: readonly Pt[], hatch: HatchFill, origin: Pt, angle: number, scale: number, max: number): HatchSegment[] | null {
  const flat = new Float64Array(2 * outline.length);
  outline.forEach((p, i) => {
    flat[2 * i] = p.x;
    flat[2 * i + 1] = p.y;
  });
  // the cut itself is geom's clippedHatchLines (the same maths the Hatch tool always ran)
  const cut = clippedHatchLinesTs(flat, packHatchFamilies(hatch.lines), origin, angle, scale, max);
  if (!cut) return null;
  const out: HatchSegment[] = [];
  for (let s = 0; s < cut.family.length; s++) {
    const fam = hatch.lines[cut.family[s]];
    const o = 4 * s;
    out.push({
      a: { x: cut.ends[o], y: cut.ends[o + 1] },
      b: { x: cut.ends[o + 2], y: cut.ends[o + 3] },
      color: fam.color,
      weight: fam.weight,
    });
  }
  return out;
}

/** Modify > Hatch…: picks the hatch for the selected closed object; the Hatch tool then takes the clicks. False when given up. */
export async function chooseHatch(): Promise<boolean> {
  const doc = store.session?.doc;
  const t = target();
  if (!doc || !t) {
    toast("Hatch fills one closed object: select a rectangle, polygon, closed polyline, circle or oval.", "info");
    return false;
  }
  const hatches = doc.resources().filter((r) => r.kind === "hatch" && r.hatch);
  if (!hatches.length) {
    toast("The drawing has no hatches: make one in the Resource Manager first.", "info");
    return false;
  }
  const list = h(
    "select",
    { cls: "menu-dialog-input hatch-pick", attrs: { size: String(Math.min(10, Math.max(4, hatches.length))), "aria-label": "Hatches" } },
    ...hatches.map((r) => h("option", { attrs: { translate: "no" }, value: String(r.index), text: r.name })),
  );
  list.value = String(hatches[0].index);
  const preview = h("img", { cls: "hatch-preview", attrs: { alt: "" } });
  let url: string | null = null;
  const show = (): void => {
    const r = hatches.find((x) => String(x.index) === list.value);
    if (url) URL.revokeObjectURL(url);
    url = null;
    if (!r?.hatch) return;
    const pngs = hatchPreviews(doc, r.hatch, r);
    const biggest = [...pngs.keys()].sort((a, b) => b - a)[0];
    const png = biggest === undefined ? undefined : pngs.get(biggest);
    if (png) preview.src = url = URL.createObjectURL(new Blob([png as BlobPart], { type: "image/png" }));
  };
  list.addEventListener("change", show);
  show();
  const index = await showDialog<number>({
    title: "Hatches",
    okLabel: "OK",
    body: [
      h("p", { cls: "muted", text: "Choose the hatch, then click in the drawing where it starts and click again to turn it." }),
      h("div", { cls: "hatch-top" }, list, preview),
    ],
    check: () => {
      const v = Number(list.value);
      return Number.isFinite(v) && list.value !== "" ? { value: v } : { error: "Choose a hatch.", focus: list };
    },
  });
  if (url) URL.revokeObjectURL(url);
  if (index === null) return false;
  const r = hatches.find((x) => x.index === index)!;
  const layer = doc.layers().find((l) => l.id === t.layerId);
  const scale = r.hatch!.page && layer?.kind === "design" && layer.scale > 0 ? layer.scale : 1;
  job = { id: t.id, outline: t.outline, hatch: r.hatch!, name: r.name, scale };
  return true;
}

/** Draws the chosen hatch from `origin`, turned `angle` degrees; the new group is selected. False when it couldn't. */
export function placeHatch(origin: Pt, angle: number): boolean {
  const j = job;
  if (!j) return false;
  const segments = hatchSegments(j.outline, j.hatch, origin, angle, j.scale, MAX_HATCH_LINES);
  if (segments === null) {
    toast(`That hatch would draw more than ${MAX_HATCH_LINES} lines in this object: choose a coarser one.`, "error");
    return false;
  }
  if (segments.length === 0) {
    toast("The hatch draws no lines in this object.", "info");
    return false;
  }
  const r = attempt("Hatch", (s) =>
    s.batch(() => {
      // the lines take the object's place in the stacking, just above it, as a copy of it would
      const ids = s.replaceObjects(s.duplicateObjects([j.id], 0, 0), segments.map((g) => ({ kind: "line", a: g.a, b: g.b })));
      // each line family in its own colour and weight
      const byPen = new Map<string, string[]>();
      segments.forEach((g, i) => {
        const key = `${g.color}:${g.weight}`;
        const family = byPen.get(key);
        if (family) family.push(ids[i]);
        else byPen.set(key, [ids[i]]);
      });
      for (const [key, family] of byPen) {
        const [color, weight] = key.split(":").map(Number);
        s.setAttributes(family, { penFore: color, lineWeight: weight, lineStyle: 2 });
      }
      return ids.length > 1 ? s.groupObjects(ids) : ids[0];
    }),
  );
  if (!r) return false;
  setSelection([r.value]);
  toast(`Hatched with ${j.name}: ${segments.length} line${segments.length === 1 ? "" : "s"} in a group.`, "info");
  return true;
}
