// Modify > Scale Objects, as Vectorworks has it. The dialog gives the scale one of three ways:
// Symmetric by Factor (one factor for X and Y), Asymmetric by Factor (an X and a Y factor) and
// Symmetric by Distance (a Current Distance, which Pick measures in the drawing with two clicks, and
// a New Distance; the factor is New over Current). Scale Text sizes text by the factor too; with it
// off, text only moves. Entire Drawing scales every object on the design layers instead of the
// selection. Viewports are left as they are, as their size follows their scale and crop. The
// whole scale is one undo step, labelled Scale Objects. The last choices are kept for the session,
// as Vectorworks keeps them.

import type { BBox, Pt } from "@rodeo.build/vwx";
import { attempt, selectionBounds, splitViewports, viewportsLeft } from "./commands.ts";
import { h } from "./dom.ts";
import { appContext, registerOverlay } from "./ext.ts";
import { dist } from "@rodeo.build/geom/geom";
import { showDialog } from "./menubar.ts";
import { unfold } from "./motion.ts";
import { ownLayout } from "./ownLayout.ts";
import type { Scene } from "./scene.ts";
import { distanceFactor, isFactor, scaleObjectsIn, type ScaleBy } from "./scaleObjectsMath.ts";
import { store } from "./state.ts";
import { toast } from "./toast.ts";
import { formatLengthValue, lengthSuffix, parseLength } from "@rodeo.build/vwx/units";

/** What the dialog holds: the way the scale is given, its numbers (lengths in millimetres) and the two checks. */
interface Choice {
  readonly by: ScaleBy;
  readonly factor: number;
  readonly fx: number;
  readonly fy: number;
  readonly current: number;
  readonly next: number;
  readonly text: boolean;
  readonly entire: boolean;
}

/** The last choices, kept for the session. Lengths start at a metre, so New and Current start alike. */
let last: Choice = { by: "factor", factor: 1, fx: 1, fy: 1, current: 1000, next: 1000, text: false, entire: false };

const BY: readonly { readonly by: ScaleBy; readonly label: string }[] = [
  { by: "factor", label: "Symmetric by Factor" },
  { by: "axes", label: "Asymmetric by Factor" },
  { by: "distance", label: "Symmetric by Distance" },
];

/** What the dialog returned: the choices, and whether Pick was pressed (the dialog then comes back once the points are clicked). */
interface Ask {
  readonly choice: Choice;
  readonly pick: boolean;
}

/** The scale dialog: asks, then scales (or measures a distance for it, and asks again). */
export async function scaleDialog(scene: Scene): Promise<void> {
  const units = store.session?.doc.info.units;
  for (;;) {
    const r = await ask(units);
    if (!r) return;
    last = r.choice;
    if (!r.pick) {
      scale(scene, r.choice);
      return;
    }
    // Pick: the dialog is reopened with the Symmetric by Distance choice, and the distance clicked in the drawing as its Current Distance
    last = { ...last, by: "distance" };
    const mm = await pickDistance();
    if (mm !== null && mm > 0) last = { ...last, current: mm };
    else if (mm === 0) toast("Those two points are in one place, so they measure no distance.", "info");
  }
}

/** The dialog. Resolves with the choices when OK is pressed, or with `pick` set when Pick is; null when cancelled. */
async function ask(units: string | undefined): Promise<Ask | null> {
  const suffix = lengthSuffix(units);
  let pickRequested = false;
  const radios = BY.map((o) => h("input", { checked: last.by === o.by, attrs: { type: "radio", name: "scale-by", value: o.by } }));
  const factor = h("input", { cls: "menu-dialog-input", value: String(last.factor), attrs: { type: "text", inputmode: "decimal", "aria-label": "Factor" } });
  const fx = h("input", { cls: "menu-dialog-input", value: String(last.fx), attrs: { type: "text", inputmode: "decimal", "aria-label": "X Factor" } });
  const fy = h("input", { cls: "menu-dialog-input", value: String(last.fy), attrs: { type: "text", inputmode: "decimal", "aria-label": "Y Factor" } });
  const current = h("input", { cls: "menu-dialog-input", value: formatLengthValue(last.current, units), attrs: { type: "text", inputmode: "decimal", "aria-label": "Current Distance" } });
  const next = h("input", { cls: "menu-dialog-input", value: formatLengthValue(last.next, units), attrs: { type: "text", inputmode: "decimal", "aria-label": "New Distance" } });
  const pickBtn = h("button", {
    cls: "btn",
    text: "Pick",
    attrs: { type: "button", title: "Click two points to measure" },
  });
  // Pick sends the dialog through its own submit, which reads the fields without checking them (the Current Distance may be empty)
  pickBtn.addEventListener("click", () => {
    pickRequested = true;
    pickBtn.form?.requestSubmit();
  });
  const text = h("input", { checked: last.text, attrs: { type: "checkbox" } });
  const entire = h("input", { checked: last.entire, attrs: { type: "checkbox" } });

  const field = (label: string, input: HTMLElement, unit: string): HTMLElement =>
    h("label", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label", text: label }), input, unit ? h("span", { cls: "menu-dialog-unit", text: unit }) : null);

  // the fields of the chosen way are shown; the others fold away (unfold eases the dialog's height)
  const chosen = (): ScaleBy => (radios.find((r) => r.checked)?.value as ScaleBy | undefined) ?? "factor";
  // Rodeo's own layout folds the others away; a Work Like layout greys them (as its program does), in place
  const own = ownLayout();
  const factorBlock = h("div", { hidden: own && last.by !== "factor" }, field("Factor", factor, ""));
  const axesBlock = h("div", { hidden: own && last.by !== "axes" }, field("X Factor", fx, ""), field("Y Factor", fy, ""));
  const distanceBlock = h(
    "div",
    { hidden: own && last.by !== "distance" },
    field("Current Distance", current, suffix),
    h("div", { cls: "menu-dialog-field" }, h("span", { cls: "menu-dialog-label" }), pickBtn),
    field("New Distance", next, suffix),
  );
  const sync = (): void => {
    const by = chosen();
    if (own) {
      unfold(factorBlock, by === "factor");
      unfold(axesBlock, by === "axes");
      unfold(distanceBlock, by === "distance");
      return;
    }
    factor.disabled = by !== "factor";
    fx.disabled = by !== "axes";
    fy.disabled = by !== "axes";
    current.disabled = by !== "distance";
    next.disabled = by !== "distance";
    pickBtn.disabled = by !== "distance";
  };
  for (const r of radios) r.addEventListener("change", sync);
  if (!own) sync();

  const factorOf = (el: HTMLInputElement): number => Number(el.value.trim().replace(",", "."));

  return showDialog<Ask>({
    title: "Scale Objects",
    okLabel: "OK",
    body: [
      ...BY.map((o, i) => h("label", { cls: "menu-dialog-check" }, radios[i], o.label)),
      factorBlock,
      axesBlock,
      distanceBlock,
      h("label", { cls: "menu-dialog-check" }, text, "Scale Text"),
      h("label", { cls: "menu-dialog-check" }, entire, "Entire Drawing"),
    ],
    check: () => {
      const by = chosen();
      const fromFields = (): Choice => {
        const cur = parseLength(current.value, units);
        const nxt = parseLength(next.value, units);
        const f = factorOf(factor);
        const x = factorOf(fx);
        const y = factorOf(fy);
        return {
          by,
          factor: isFactor(f) ? f : last.factor,
          fx: isFactor(x) ? x : last.fx,
          fy: isFactor(y) ? y : last.fy,
          current: cur !== null && cur > 0 ? cur : last.current,
          next: nxt !== null && nxt > 0 ? nxt : last.next,
          text: text.checked,
          entire: entire.checked,
        };
      };
      // Pick takes what is in the fields as it stands; OK checks the ones the chosen way uses
      if (pickRequested) return { value: { choice: fromFields(), pick: true } };
      if (by === "factor" && !isFactor(factorOf(factor))) return { error: "Factor: enter a number more than 0.", focus: factor };
      if (by === "axes" && !isFactor(factorOf(fx))) return { error: "X Factor: enter a number more than 0.", focus: fx };
      if (by === "axes" && !isFactor(factorOf(fy))) return { error: "Y Factor: enter a number more than 0.", focus: fy };
      const cur = parseLength(current.value, units);
      if (by === "distance" && (cur === null || cur <= 0)) return { error: "Current Distance: enter a length more than 0.", focus: current };
      const nxt = parseLength(next.value, units);
      if (by === "distance" && (nxt === null || nxt <= 0)) return { error: "New Distance: enter a length more than 0.", focus: next };
      return { value: { choice: fromFields(), pick: false } };
    },
  });
}

/** Scales what the choices name by their factor, about the middle of what is scaled. */
function scale(scene: Scene, c: Choice): void {
  let fx = c.fx;
  let fy = c.fy;
  if (c.by !== "axes") {
    const f = c.by === "distance" ? distanceFactor(c.current, c.next) : c.factor;
    if (f === null) {
      toast("Scale Objects: enter a distance more than 0.", "info");
      return;
    }
    fx = f;
    fy = f;
  }
  const { ids, box } = c.entire ? entireDrawing(scene) : selectionTargets(scene);
  // a viewport's size follows its scale and crop, so it is left as it is
  const { rest, viewports } = splitViewports(ids);
  if (viewports.length > 0) viewportsLeft("scale", viewports.length, rest.length > 0);
  if (rest.length === 0 || !box) {
    if (viewports.length === 0) toast("Nothing to scale.", "info");
    return;
  }
  const centre = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
  attempt("Scale Objects", (s) => scaleObjectsIn(s, rest, { fx, fy, centre, text: c.text }));
}

/** The selection, and the bounds of it. */
function selectionTargets(scene: Scene): { ids: string[]; box: BBox | null } {
  return { ids: [...store.selection], box: selectionBounds(scene) };
}

/** Every visible top-level object on every design layer, and the bounds of them. Locked and hidden objects are not in it. */
function entireDrawing(scene: Scene): { ids: string[]; box: BBox | null } {
  const ids: string[] = [];
  let box: BBox | null = null;
  for (const layer of store.session?.doc.layers() ?? []) {
    if (layer.kind !== "design") continue;
    for (const e of scene.topLevelEntries(layer.id)) {
      if (!e.visible) continue;
      ids.push(e.id);
      const b = e.bbox;
      if (!b) continue;
      box = box
        ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) }
        : { ...b };
    }
  }
  return { ids, box };
}

/**
 * Modify > Scale Objects is open when something is selected, or when the drawing has an object on a
 * design layer for Entire Drawing to scale.
 */
export function canScaleObjects(scene: Scene): boolean {
  if (store.selection.size > 0) return true;
  return (store.session?.doc.layers() ?? []).some((l) => l.kind === "design" && scene.topLevelEntries(l.id).some((e) => e.visible));
}

/** The pick in progress: the first click (once made) and the pointer, which the overlay draws. */
let picking: { first: Pt | null; at: Pt | null } | null = null;

registerOverlay((p) => {
  if (!picking?.at) return;
  const { ctx } = p;
  const at = p.toScreen(picking.at);
  ctx.strokeStyle = "#2f7cf6";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(at.x - 8, at.y);
  ctx.lineTo(at.x + 8, at.y);
  ctx.moveTo(at.x, at.y - 8);
  ctx.lineTo(at.x, at.y + 8);
  if (picking.first) {
    const from = p.toScreen(picking.first);
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(at.x, at.y);
  }
  ctx.stroke();
});

/**
 * Two clicks in the drawing, snapped as a tool's clicks are. Resolves with the distance between them
 * in millimetres, or null when Esc cancels. The canvas's pointer goes to this until then, though the
 * middle button still pans, as the script points do.
 */
function pickDistance(): Promise<number | null> {
  const app = appContext();
  if (!app) return Promise.resolve(null);
  toast("Click two points to measure. Esc cancels.", "info");
  return new Promise((resolve) => {
    const pts: Pt[] = [];
    const pick = { first: null as Pt | null, at: null as Pt | null };
    picking = pick;
    const world = (e: PointerEvent): Pt => {
      const r = app.canvas.getBoundingClientRect();
      return app.view.toWorld(e.clientX - r.left, e.clientY - r.top);
    };
    // the second point snaps along the line from the first, as a dimension's second point does
    const snapped = (e: PointerEvent): Pt => app.snap.snap(world(e), app.view, undefined, pts[0] ?? null).pos;
    const finish = (mm: number | null): void => {
      app.controller.setPointerGate(null);
      window.removeEventListener("keydown", key, true);
      picking = null;
      app.requestDraw();
      resolve(mm);
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      finish(null);
    };
    window.addEventListener("keydown", key, true);
    app.controller.setPointerGate((e, phase) => {
      if (phase === "cancel") return false;
      if (phase === "move") {
        pick.first = pts[0] ?? null;
        pick.at = snapped(e);
        app.requestDraw();
        return (e.buttons & 4) === 0;
      }
      if (e.button !== 0) return false;
      if (phase === "down") {
        pts.push(snapped(e));
        pick.first = pts[0];
        return true;
      }
      // the second point is made on its press and the distance taken on its release, which is swallowed too
      if (pts.length >= 2) finish(dist(pts[0], pts[1]));
      return true;
    });
    app.requestDraw();
  });
}
