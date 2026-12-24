// Paint Material: the Materials palette (a tab of Object Info) and the tool that paints its material
// onto what is clicked, in plan or in the 3D view. A click on a building object paints its material
// setting (or the layer of its build-up) that the click was on; a straight wall of a type paints the
// layer clicked and is remade; anything else takes the material's colour, and its photo when it has
// one. Shift-click (or Option) picks up the material under the pointer. Esc returns to Select.
// The decisions are in paint.ts; the photos in textures.ts; the palette in palette.ts.

import { attempt, setSelection } from "../../../app/commands.ts";
import { toast } from "../../../app/toast.ts";
import { appContext, on3d, onReady, registerMenu, registerPalette } from "../../../app/ext.ts";
import { openContextMenu, type Row } from "../../../app/menu.ts";
import { pickObject } from "../../../app/hittest.ts";
import { ownLayout } from "../../../app/ownLayout.ts";
import { store } from "../../../app/state.ts";
import { BaseTool, type PointerInfo, type ToolEnv } from "../../../app/tools.ts";
import type { FaceHit } from "../../../app/view3d.ts";
import type { EditSession, Pt } from "@rodeo.build/vwx";
import { OVERALL, TEXTURE_NONE } from "@rodeo.build/vwx";
import { buildingOf, buildingsIn, drawBuilding } from "../engine.ts";
import {
  fieldDecision,
  layerAcross,
  layerDecision,
  materialFields,
  materialsInUse,
  materialUnder,
  nearestMesh,
  paintBuilding,
  paintPlain,
  paintWallLayers,
  pickedMaterial,
  pickMaterial,
  preparedTexture,
  setMaterialTaker,
  setPhotoTextures,
  targetKind,
  wantsPhoto,
  type PaintDecision,
  type PaintPick,
} from "./paint.ts";
import { materialsPalette } from "./palette.ts";
import { ensurePrepared } from "./textures.ts";
import { parseLayers } from "../layers.ts";
import { dressWall, wallTypeOf } from "../wallTypes.ts";
import { MATERIALS } from "../materials.ts";
import "./paint.css";

const ICON =
  '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="11" y="3" width="6" height="6" rx="1"/><rect x="3" y="11" width="6" height="6" rx="1"/><rect x="11" y="11" width="6" height="6" rx="1"/></svg>';

/** a press that moved more than this many CSS px was a drag, not a click */
const DRAG_PX = 4;

registerPalette({ id: "materials", title: "Materials", side: "right", icon: ICON, tabOf: "objectInfo", hidden: true, body: materialsPalette() });
setMaterialTaker((at) => {
  if (!paintSelected(at)) appContext()?.setTool("paintmaterial");
});

/** The tool on screen, for the 3D view's clicks. */
let current: PaintTool | null = null;

/** Where a click on a building object, a wall or a plain object lands, and the menu to offer. */
interface Spot {
  readonly id: string;
  /** the colour of the part clicked in 3D, when there is one */
  readonly colour: string | null;
  /** the point clicked (world mm), in 3D only */
  readonly at: Pt | null;
  /** where a menu opens (page px) */
  readonly x: number;
  readonly y: number;
  /** Shift or Option held: pick the material up instead of painting */
  readonly pickUp: boolean;
}

function canvasXY(screen: Pt): { x: number; y: number } {
  const r = document.getElementById("canvas")?.getBoundingClientRect();
  return { x: (r?.left ?? 0) + screen.x, y: (r?.top ?? 0) + screen.y };
}

function menuAt(options: readonly { label: string; pick: PaintPick }[], x: number, y: number, run: (pick: PaintPick) => void): void {
  const rows: Row[] = options.map((o) => ({ label: o.label, run: () => run(o.pick) }));
  openContextMenu(rows, x, y);
}

/** Picks up the material of `spot` for the palette and the tool. */
function pickUp(spot: Spot): void {
  const s = store.session;
  if (!s) return;
  const m = materialUnder(s, spot.id, spot.colour);
  if (m) pickMaterial(m);
  else toast("Can't tell the material here", "info");
}

/**
 * Paints the picked material on the selection, with Select in hand (Rodeo's own layout): one object as a
 * click on it would be, its menu of parts at `at`; several in one step, those with parts to choose between
 * left to the tool. False when there is nothing to paint that way, for the tool to be taken up instead.
 */
function paintSelected(at: { readonly x: number; readonly y: number }): boolean {
  const s = store.session;
  const ids = [...store.selection];
  if (!s || !ownLayout() || store.tool !== "select" || !ids.length) return false;
  appContext()?.view3d()?.showSelectedPlain();
  if (ids.length === 1) {
    void paintSpot({ id: ids[0], colour: null, at: null, x: at.x, y: at.y, pickUp: false });
    return true;
  }
  const material = pickedMaterial();
  if (!material) return false;
  void (async () => {
    if (wantsPhoto(material) && !preparedTexture(material.label)) await ensurePrepared(material);
    if (store.session !== s) return;
    const spec = wantsPhoto(material) ? preparedTexture(material.label) ?? null : null;
    const kept: string[] = [];
    let left = 0;
    attempt("Paint Material", (s2) =>
      s2.batch(() => {
        for (const id of ids) {
          if (!s2.doc.object(id)) continue;
          const found = buildingOf(s2, id);
          const type = found ? null : wallTypeOf(s2, id);
          const fields = found ? materialFields(found.kind, found.values) : [];
          const text = found ? found.values.Layers : type?.layers;
          const decision: PaintDecision | null = fields.length ? fieldDecision(fields, null) : typeof text === "string" ? layerDecision(parseLayers(text), null, null) : null;
          if (decision && !("auto" in decision)) {
            left++;
            kept.push(id);
          } else if (decision && found) {
            paintBuilding(s2, id, decision.auto, material);
            kept.push(id);
          } else if (decision) kept.push(paintWallLayers(s2, id, decision.auto, material));
          else {
            paintPlain(s2, id, material, spec);
            kept.push(id);
          }
        }
      }),
    );
    setSelection(kept);
    if (left > 0) {
      appContext()?.setTool("paintmaterial");
      toast("Click the part to paint", "info");
    }
  })();
  return true;
}

/** Paints the picked material onto what `spot` is, asking which part when the click can't tell. */
async function paintSpot(spot: Spot): Promise<void> {
  const material = pickedMaterial();
  const s = store.session;
  if (!material || !s) return;
  // a photo is read before anything is drawn, so the drawing takes it at once
  if (wantsPhoto(material) && !preparedTexture(material.label)) await ensurePrepared(material);
  const live = store.session;
  if (live !== s || !s.doc.object(spot.id)) return;
  const kind = targetKind(s, spot.id);
  if (kind === "building") {
    const found = buildingOf(s, spot.id)!;
    const fields = materialFields(found.kind, found.values);
    const text = found.values.Layers;
    const decision: PaintDecision | null = fields.length
      ? fieldDecision(fields, spot.colour)
      : typeof text === "string"
        ? layerDecision(parseLayers(text), spot.colour, null)
        : null;
    if (decision) return decide(decision, spot, (picks) => attempt("Paint Material", (s2) => s2.batch(() => paintBuilding(s2, spot.id, picks, material))));
    // a building object with no material to change is painted as any object is
  }
  if (kind === "wall") {
    const type = wallTypeOf(s, spot.id)!;
    const w = s.doc.wall(spot.id);
    const layers = parseLayers(type.layers);
    const band = w && spot.at ? layerAcross(w.start, w.end, type.side, layers, spot.at) : null;
    return decide(layerDecision(layers, spot.colour, band), spot, (picks) => {
      const made = attempt("Paint Material", (s2) => s2.batch(() => paintWallLayers(s2, spot.id, picks, material)));
      if (made) setSelection([made.value]);
    });
  }
  const spec = wantsPhoto(material) ? preparedTexture(material.label) ?? null : null;
  attempt("Paint Material", (s2) => s2.batch(() => paintPlain(s2, spot.id, material, spec)));
}

/** Makes the change the decision gives, or offers its menu at the spot. */
function decide(decision: PaintDecision, spot: Spot, make: (picks: readonly PaintPick[]) => void): void {
  if ("auto" in decision) make(decision.auto);
  else menuAt(decision.options, spot.x, spot.y, (pick) => make([pick]));
}

/** The 3D view's click: the part clicked, from the model's meshes. */
function faceClicked(hit: FaceHit | null, shift: boolean, e: MouseEvent): void {
  current?.face(hit, shift, e);
}

function claim(): void {
  const v = appContext()?.view3d();
  if (!v) return;
  if (store.tool === "paintmaterial") v.onFacePick = faceClicked;
  else if (v.onFacePick === faceClicked) v.onFacePick = null;
}

store.on("tool", claim);
on3d(claim);

class PaintTool extends BaseTool {
  readonly id = "paintmaterial";
  readonly cursor = "crosshair";
  /** the press under way in plan: where it went down */
  private press: { screen: Pt; shift: boolean; alt: boolean } | null = null;

  constructor(env: ToolEnv) {
    super(env);
    current = this;
  }

  hint(): string {
    const m = pickedMaterial();
    return m ? `Click an object to paint it ${m.label} · Shift-click to pick up its material` : "Pick a material in the Materials palette";
  }

  key(e: KeyboardEvent): boolean {
    if (e.key !== "Escape") return false;
    appContext()?.setTool("select");
    return true;
  }

  down(p: PointerInfo): void {
    this.press = { screen: p.screen, shift: p.shift, alt: p.alt };
  }

  up(p: PointerInfo): void {
    const press = this.press;
    this.press = null;
    if (!press) return;
    if (Math.hypot(p.screen.x - press.screen.x, p.screen.y - press.screen.y) > DRAG_PX) return;
    const s = store.session;
    if (!s) return;
    if (!pickedMaterial() && !(press.shift || press.alt)) {
      appContext()?.palettes.show("materials");
      return;
    }
    const layerIds = s.doc.layers().map((l) => l.id);
    const hit = pickObject(this.env.scene, this.env.view, press.screen, layerIds);
    const id = hit ? this.env.scene.unitOf(hit, store.editGroupId) : null;
    if (!id) return;
    const xy = canvasXY(press.screen);
    const spot: Spot = { id, colour: null, at: null, x: xy.x, y: xy.y, pickUp: press.shift || press.alt };
    if (spot.pickUp) pickUp(spot);
    else void paintSpot(spot);
  }

  /** A click on the model in 3D (View3D.onFacePick). */
  face(hit: FaceHit | null, shift: boolean, e: MouseEvent): void {
    const s = store.session;
    if (!hit || !hit.objectId || !s) return;
    if (!pickedMaterial() && !(shift || e.altKey)) {
      appContext()?.palettes.show("materials");
      return;
    }
    const near = nearestMesh(s.doc.model3d(), hit.objectId, hit.point);
    const spot: Spot = { id: hit.objectId, colour: near?.mesh.color ?? null, at: { x: hit.point[0], y: hit.point[1] }, x: e.clientX, y: e.clientY, pickUp: shift || e.altKey };
    if (spot.pickUp) pickUp(spot);
    else void paintSpot(spot);
  }
}

onReady((ctx) => {
  ctx.controller.addTools((env) => [new PaintTool(env)]);
});

/** Photo textures on: every material of the drawing's building objects and typed walls gets its photo, in one step. */
async function texturesForDrawing(): Promise<void> {
  const s = store.session;
  if (!s) return;
  setPhotoTextures(true);
  const photos = materialsInUse(s).filter((m) => m.texture);
  for (const m of photos) await ensurePrepared(m);
  const ids = buildingsIn(s).map((b) => b.id);
  const walls = typedWalls(s);
  if (!ids.length && !walls.length) {
    toast("No walls, roofs or slabs yet", "info");
    return;
  }
  const done = attempt("Texture Building Materials", (s2) =>
    s2.batch(() => {
      ids.forEach((id) => drawBuilding(s2, id));
      walls.forEach((id) => dressWall(s2, id));
    }),
  );
  // photos show in the Textured rendering: a 3D view still Shaded turns to it
  const ctx = appContext();
  if (done && ctx && ctx.renderMode() === "shaded") ctx.setRenderMode("textured");
  if (done) {
    const n = ids.length + walls.length;
    toast(`${n} ${n === 1 ? "object" : "objects"} textured`, "info");
  }
}

/** Every straight wall of a type in the drawing. */
function typedWalls(s: EditSession): string[] {
  const out: string[] = [];
  for (const layer of s.doc.layers()) {
    if (layer.kind !== "design") continue;
    for (const o of s.doc.objects(layer.id)) if (o.parentId === null && s.doc.wall(o.id) && wallTypeOf(s, o.id)) out.push(o.id);
  }
  return out;
}

/** Takes the photos off the drawing's material parts, in one step. */
function removeTextures(): void {
  const s = store.session;
  if (!s) return;
  setPhotoTextures(false);
  const buildings = new Set(buildingsIn(s).map((b) => b.id));
  const labels = new Set(MATERIALS.map((m) => m.label));
  const ours = new Set(s.doc.resources().filter((r) => r.kind === "texture" && labels.has(r.name)).map((r) => r.index));
  attempt("Remove Material Textures", (s2) =>
    s2.batch(() => {
      [...buildings].forEach((id) => drawBuilding(s2, id));
      const done = new Set<string>();
      for (const m of s2.doc.model3d()) {
        const target = m.partId ?? m.objectId;
        if (!ours.has(m.texture) || buildings.has(m.objectId) || done.has(target)) continue;
        done.add(target);
        try {
          s2.setObjectTexture(target, OVERALL, { texture: TEXTURE_NONE });
        } catch {
          // an object that takes no texture has none to take off
        }
      }
    }),
  );
}

registerMenu("AEC", () => [
  { label: "Materials", run: () => appContext()?.palettes.show("materials") },
  { label: "Texture Building Materials", enabled: () => store.session !== null, run: () => void texturesForDrawing() },
  { label: "Remove Material Textures", enabled: () => store.session !== null, run: removeTextures },
]);

