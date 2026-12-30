// Store-level operations shared by tools, panels, shortcuts and the menu bar.
// Every session mutation goes through attempt(), which turns thrown errors into
// toasts. Commands act on store.selection; the ones that need the geometry of
// the selection take the scene, and the ones that need the window take the view.

import { defaultLayer } from "./openLayer.ts";
import { jsonInSlices, nextTask } from "./clipboardText.ts";
import type {
  Affine,
  Arrange,
  BBox,
  ClipboardData,
  EditSession,
  NewShape,
  Pt,
  VwxDocument,
} from "@rodeo.build/vwx";
import { clipboardHolds, expandClipboard } from "@rodeo.build/vwx";
import { copiedFrom, cutFrom } from "./copyPicture.ts";
import { renumberCopies } from "./copyNumbers.ts";
import { prepareGraphicsPaste } from "./viewportOverrides.ts";
import { spaceSettings } from "./spaces.ts";
import { degToRad, unionBBox } from "@rodeo.build/geom/geom";
import { glide, stopGlide } from "./glide.ts";
import type { Scene } from "./scene.ts";
import { prefs } from "./prefs.ts";
import { layerInfo, setGrid, setSelection, store } from "./state.ts";
import { exitSymbol } from "./symbolEdit.ts";
import { gridStep } from "./snap.ts";
import { errorMessage, toast } from "./toast.ts";
import type { View } from "./view.ts";

/** Vectorworks' object types: a wall, and the plug-in objects and symbols set in one */
const WALL_TYPE = 68;
const PLUGIN_TYPE = 86;
const SYMBOL_TYPE = 15;
/** a viewport: its size follows its scale and crop, and it is not mirrored */
const VIEWPORT_TYPE = 122;

/** Runs a session call; on failure shows a toast and returns null. */
export function attempt<T>(label: string, fn: (s: EditSession) => T): { readonly value: T } | null {
  const s = store.session;
  if (!s) return null;
  try {
    const since = s.recordedSteps;
    const value = fn(s);
    // its steps carry its name, for the History palette
    s.nameSteps(since, label);
    // a door or window whose wall couldn't be wholly rebuilt in 3D: the edit stands, and says what it left
    const left = s.takeWallNote();
    if (left)
      toast(
        left.left === left.of
          ? "The wall is closed in plan, but its 3D couldn't be rebuilt, so the opening stays."
          : left.left === 1
            ? `The wall is changed in plan, but 1 of its ${left.of} components stays as it was in 3D.`
            : `The wall is changed in plan, but ${left.left} of its ${left.of} components stay as they were in 3D.`,
        "info",
      );
    return { value };
  } catch (err) {
    s.takeWallNote();
    toast(`${label} failed: ${errorMessage(err)}`);
    return null;
  }
}

export function undo(): void {
  if (store.session?.canUndo()) attempt("Undo", (s) => s.undo());
}

export function redo(): void {
  if (store.session?.canRedo()) attempt("Redo", (s) => s.redo());
}

// kept in state.ts, so what only needs to select (lockedObjects.ts) doesn't load every command
export { setSelection };

/**
 * True when `id` is a direct child of group `scope` (or top-level when scope is null), or a door,
 * window or symbol set in a wall that is (as a click picks it out, Scene.pickedUnitOf), on the active
 * layer or, with `anyLayer`, on any.
 */
function inScope(doc: VwxDocument, id: string, scope: string | null, anyLayer: boolean): boolean {
  const o = doc.object(id);
  if (!o || (!anyLayer && o.layerId !== store.activeLayerId)) return false;
  if (o.parentId === scope) return true;
  const wall = o.parentId ? doc.object(o.parentId) : null;
  return (o.type === PLUGIN_TYPE || o.type === SYMBOL_TYPE) && wall?.type === WALL_TYPE && wall.parentId === scope;
}

/**
 * Keeps only ids that still exist inside the group being edited, on the active layer; with `anyLayer`, top-level
 * ones on the other layers too (Shift adds those without changing the active layer). Leaves the group when it is
 * gone. Emits when something was dropped.
 */
export function pruneSelection(anyLayer = false): void {
  const doc = store.session?.doc;
  if (!doc) {
    store.editGroupId = null;
    if (store.selection.size > 0) setSelection([]);
    return;
  }
  const g = store.editGroupId ? doc.object(store.editGroupId) : null;
  if (store.editGroupId && (!g || g.layerId !== store.activeLayerId)) store.editGroupId = null;
  const kept = [...store.selection].filter((id) => inScope(doc, id, store.editGroupId, anyLayer && store.editGroupId === null && !store.symbolEdit));
  if (kept.length !== store.selection.size) setSelection(kept);
}

/**
 * Takes out of the selection the objects a click can no longer pick under the layer options (on a layer that Show or Gray
 * leaves out), so Delete and a move don't reach them. Run when the layer option changes; undo and agents' selections are not
 * touched.
 */
export function dropUnpickableFromSelection(scene: Scene): void {
  const doc = store.session?.doc;
  if (!doc || store.selection.size === 0) return;
  const pick = store.editGroupId ? [store.activeLayerId] : scene.pickableLayers(store.activeLayerId);
  const keep = [...store.selection].filter((id) => {
    const o = doc.object(id);
    return !o || pick.includes(o.layerId);
  });
  if (keep.length < store.selection.size) setSelection(keep);
}

/** Edits inside group `id` (null leaves group editing) and selects `select`. */
export function setEditGroup(id: string | null, select: Iterable<string> = []): void {
  store.editGroupId = id;
  setSelection(select);
}

/** The one selected group, which Modify > Edit Group opens; null when the selection is not one group. */
export function selectedGroup(): string | null {
  const doc = store.session?.doc;
  if (!doc || store.selection.size !== 1) return null;
  const [id] = store.selection;
  return doc.object(id)?.kind === "group" ? id : null;
}

/** Edits inside the selected group, with nothing selected in it. */
export function editSelectedGroup(): void {
  const id = selectedGroup();
  if (id) setEditGroup(id);
}

/** Leaves the group being edited for its parent group (or the layer) and selects it. */
export function exitEditGroup(): void {
  const doc = store.session?.doc;
  const id = store.editGroupId;
  if (!doc || !id) return;
  const parent = doc.object(id)?.parentId ?? null;
  setEditGroup(parent && doc.object(parent)?.kind === "group" ? parent : null, [id]);
}

/** Modify > Top Level: leaves every group being edited at once, the outermost one selected. */
export function exitToTopLevel(): void {
  const doc = store.session?.doc;
  let id = store.editGroupId;
  if (!doc || !id) return;
  for (let up = doc.object(id)?.parentId ?? null; up && doc.object(up)?.kind === "group"; up = doc.object(up)?.parentId ?? null) id = up;
  setEditGroup(null, [id]);
}

/** the shapes that carry line markers */
const MARKED_KINDS: ReadonlySet<NewShape["kind"]> = new Set(["line", "polygon", "polyline", "arc"]);

/**
 * Adds a shape to the active layer with the active class and selects it, drawn with the
 * attributes, markers and shadow for new objects: one undo step, which `finish` (further changes
 * to the new object) joins. When `finish` returns an id (an extrude or sweep made of the shape),
 * that object is the one selected.
 */
export function addAndSelect(shape: NewShape, classIndex?: number, finish?: (s: EditSession, id: string) => string | void): string | null {
  const layerId = store.activeLayerId;
  if (!layerId) return null;
  const cls = classIndex ?? store.activeClassIndex;
  const attrs = Object.keys(store.drawAttrs).length > 0 ? store.drawAttrs : undefined;
  const { start, end, shadow } = store.drawEffects;
  const marked = MARKED_KINDS.has(shape.kind) && (start || end);
  const r = attempt("Add object", (s) =>
    s.batch(() => {
      const id = s.addObject(layerId, shape, cls, attrs);
      if (marked) s.setLineMarkers([id], { ...(start ? { start } : {}), ...(end ? { end } : {}) });
      if (shadow) s.setDropShadow([id], shadow);
      return finish?.(s, id) ?? id;
    }),
  );
  if (!r) return null;
  // new objects go on the layer, not into the group being edited
  setEditGroup(null, [r.value]);
  return r.value;
}

/** For addAndSelect: turns a shape made in a rotated plan's coordinates into the drawing, so it lies square to the screen; undefined when the plan isn't rotated. */
export function inPlan(view: View): ((s: EditSession, id: string) => void) | undefined {
  return view.rotation === 0 ? undefined : (s, id) => s.transformObjects([id], view.planAffine());
}

export function deleteObjects(ids: string[]): void {
  if (ids.length === 0) return;
  if (attempt("Delete", (s) => s.deleteObjects(ids))) setSelection([]);
}

export function moveObjects(ids: string[], dx: number, dy: number): void {
  if (ids.length === 0 || (dx === 0 && dy === 0)) return;
  attempt("Move", (s) => s.moveObjects(ids, dx, dy));
}

export function duplicateObjects(ids: string[], step: number): void {
  if (ids.length === 0) return;
  const r = attempt("Duplicate", (s) =>
    s.batch(() => {
      const copies = s.duplicateObjects(ids, step, -step);
      renumberCopies(s, copies, spaceSettings);
      return copies;
    }),
  );
  if (r) setSelection(r.value);
}

export function setActiveLayer(id: string): void {
  if (store.activeLayerId === id) return;
  // choosing a layer leaves the symbol being edited
  exitSymbol();
  store.activeLayerId = id;
  store.editGroupId = null;
  pruneSelection();
  store.emit("layer");
}

export function setActiveClass(index: number): void {
  if (store.activeClassIndex === index) return;
  store.activeClassIndex = index;
  store.emit("class");
}

/**
 * Brings active layer, active class and selection back to valid values after
 * the document changed. Does not emit the session topic itself.
 */
export function reconcile(): void {
  const s = store.session;
  if (!s) {
    store.activeLayerId = null;
    store.selection = new Set<string>();
    return;
  }
  // a symbol being edited stands in for the active layer until its definition is gone (an undone Create
  // Symbol), and a viewport's annotations until the viewport is
  const open = store.symbolEdit;
  const reopened = open?.viewport ? (open.part === "crop" ? s.doc.openCrop(open.viewport) : s.doc.openAnnotations(open.viewport)) : open ? s.doc.openSymbol(open.index) : undefined;
  if (open && reopened === null) {
    exitSymbol();
    return;
  }
  // the ids and class names are read from the records: layers() and classes() build the object index for their counts,
  // which this check doesn't read (the counts are taken only when a fallback needs a layer's record)
  const layerIds = s.doc.layerIds ? s.doc.layerIds() : s.doc.layers().map((l) => l.id);
  if (!store.symbolEdit && !layerIds.includes(store.activeLayerId ?? "")) {
    store.activeLayerId = defaultLayer(s.doc.layers())?.id ?? null;
  }
  const classes = s.doc.classRefs ? s.doc.classRefs() : s.doc.classes();
  if (!classes.some((c) => c.index === store.activeClassIndex)) {
    const fallback = classes.find((c) => c.name === "None") ?? classes[0];
    store.activeClassIndex = fallback ? fallback.index : 0;
  }
  pruneSelection(true);
}

// ---- selection ------------------------------------------------------------

/** Selects every visible top-level object (or group child) on the active layer. */
export function selectAll(scene: Scene): void {
  const layerId = store.activeLayerId;
  if (!layerId) return;
  setSelection(
    scene
      .topLevelEntries(layerId, store.editGroupId)
      .filter((e) => e.visible)
      .map((e) => e.id),
  );
}

/** Edit > Invert Selection: selects what Select All would that isn't selected, and lets go of what is. */
export function invertSelection(scene: Scene): void {
  const layerId = store.activeLayerId;
  if (!layerId) return;
  setSelection(
    scene
      .topLevelEntries(layerId, store.editGroupId)
      .filter((e) => e.visible && !store.selection.has(e.id))
      .map((e) => e.id),
  );
}

/** The layers the selection is on, the active one first: found once per selection and revision, as this is read on every paint. */
let selectionOn: { readonly sel: ReadonlySet<string>; readonly doc: VwxDocument; readonly rev: number; readonly active: string | null; readonly layers: readonly string[] } | null = null;
function selectionLayers(doc: VwxDocument): readonly string[] {
  const { selection: sel, activeLayerId: active } = store;
  const rev = doc.revision();
  if (selectionOn && selectionOn.sel === sel && selectionOn.doc === doc && selectionOn.rev === rev && selectionOn.active === active) return selectionOn.layers;
  const on = new Set<string>(active ? [active] : []);
  if (store.editGroupId === null) for (const id of sel) on.add(doc.object(id)?.layerId ?? active ?? "");
  on.delete("");
  selectionOn = { sel, doc, rev, active, layers: [...on] };
  return selectionOn.layers;
}

/** Each selected object with its layer and the bounds of its whole subtree; objects without geometry are left out. */
export function selectionEntries(scene: Scene): { readonly id: string; readonly layerId: string; readonly box: BBox }[] {
  const doc = store.session?.doc;
  if (!doc || !store.activeLayerId || store.selection.size === 0) return [];
  const out: { readonly id: string; readonly layerId: string; readonly box: BBox }[] = [];
  for (const layerId of selectionLayers(doc)) {
    for (const e of scene.topLevelEntries(layerId, store.editGroupId)) {
      if (e.bbox && store.selection.has(e.id)) out.push({ id: e.id, layerId, box: e.bbox });
    }
  }
  return out;
}

/** Bounds of the selection, or null when nothing selected has geometry. */
export function selectionBounds(scene: Scene): BBox | null {
  let box: BBox | null = null;
  for (const e of selectionEntries(scene)) box = unionBBox(box, e.box);
  return box;
}

// ---- clipboard ------------------------------------------------------------

const CLIPBOARD_FORMAT = "openvwx-objects-1";

/** The last copy made in this editor; used when the system clipboard holds nothing of ours. */
let clipboard: ClipboardData | null = null;
/** what the system clipboard was given of this window's copy: read back there, it is that copy, and isn't parsed */
let clipboardText = "";
/** set in this browser once anything is copied, so a window that copied nothing itself still offers Paste (the copy comes from the system clipboard) */
const COPIED_KEY = "openvwx.copied";

/** Whether Paste has something to paste: a copy made in this window, or in another window of this browser. */
export function canPaste(): boolean {
  if (clipboard !== null) return true;
  try {
    return localStorage.getItem(COPIED_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * The copies this window is still giving the system clipboard (publishCopy). While one is, a paste takes this window's copy:
 * the system clipboard may still hold the copy before it, and a write the browser has not answered is not waited for.
 */
let publishing = 0;

function rememberCopy(data: ClipboardData): void {
  clipboard = data;
  clipboardText = "";
  try {
    localStorage.setItem(COPIED_KEY, "1");
  } catch {
    // storage blocked: only this window knows of its copy
  }
  // the system clipboard carries the copy to other windows; its text is made after this copy's own frame, in slices
  publishing++;
  void publishCopy(data).finally(() => publishing--);
}

/**
 * Gives the system clipboard the copy's text. The text is made in tasks after the copy's (a copy of many objects takes long
 * to make its text, and the frame that copies should not wait for it), but the write is asked for at once, with a
 * promise of the text: Safari's engine (the Mac app's too) takes a write only from the click or key that asks for it. A denied
 * write is not an error, and an older copy is not written over a newer one.
 */
async function publishCopy(data: ClipboardData): Promise<void> {
  const text = copyText(data);
  // (a write that is refused at once leaves the text's own failure to no one)
  text.catch(() => undefined);
  try {
    if (typeof ClipboardItem === "function" && typeof navigator.clipboard?.write === "function") {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
        return;
      } catch {
        // a browser that takes no promise here: written once it is made
      }
    }
    await navigator.clipboard.writeText(await text);
  } catch {
    // no clipboard API here (insecure context), or the write was denied: the in-editor clipboard still works
  }
}

/** The copy's text, made a slice at a time; rejects once a newer copy takes its place. */
async function copyText(data: ClipboardData): Promise<string> {
  const current = (): void => {
    if (clipboard !== data) throw new Error("a newer copy took its place");
  };
  await nextTask();
  current();
  // parts of a big drawing left in its file (packages/vwx/src/held.ts) are put back for other windows, which can't read them
  const full = clipboardHolds(data) ? await expandClipboard(data) : data;
  current();
  const text = await jsonInSlices(full);
  current();
  // read back by a paste here, it is known for this window's copy, which needs no reading
  clipboardText = text;
  return text;
}

/** Copied objects read back from the system clipboard; null when it holds anything else. */
async function readSystemCopy(): Promise<ClipboardData | null> {
  // this window's own copy is the one a paste takes while its text is being given to the system clipboard
  if (publishing > 0 && clipboard) return clipboard;
  try {
    const text = await navigator.clipboard.readText();
    // this window's own copy holding parts left in a file: they stay there
    if (clipboard && clipboardText && text === clipboardText) return clipboard;
    const parsed = JSON.parse(text) as Partial<ClipboardData> | null;
    if (parsed?.format === CLIPBOARD_FORMAT && Array.isArray(parsed.records)) return parsed as ClipboardData;
  } catch {
    // denied, empty or not JSON: the in-editor copy is used instead
  }
  return null;
}

/** The layer's scale for a copy drawn as a bitmap: a design layer's, else 1. */
function copyScale(layerId: string): number {
  const layer = layerInfo(layerId);
  return layer?.kind === "design" && layer.scale > 0 ? layer.scale : 1;
}

export function copySelection(): void {
  const ids = [...store.selection];
  if (ids.length === 0) return;
  const r = attempt("Copy", (s) => s.copyObjects(ids));
  if (!r) return;
  rememberCopy(r.value);
  const session = store.session;
  const layerId = store.activeLayerId;
  if (session && layerId) copiedFrom(session, layerId, ids, copyScale(layerId));
}

export function cutSelection(): void {
  const ids = [...store.selection];
  if (ids.length === 0) return;
  const r = attempt("Cut", (s) => s.copyObjects(ids));
  if (!r) return;
  rememberCopy(r.value);
  const doc = store.session?.doc;
  const layerId = store.activeLayerId;
  if (doc && layerId) cutFrom(doc, layerId, ids, copyScale(layerId));
  deleteObjects(ids);
}

/**
 * Pastes onto the active layer, leaves group editing and selects the new
 * objects. With a view the copy's bounds are centred in it; with null (Paste in
 * Place) the objects keep their coordinates.
 */
async function pasteCopy(view: View | null): Promise<void> {
  const data = (await readSystemCopy()) ?? clipboard;
  // the read is asynchronous, so the document and layer are looked up after it
  const layerId = store.activeLayerId;
  if (!data || !layerId || data.records.length === 0) return;
  let dx = 0;
  let dy = 0;
  if (view && data.bbox) {
    dx = view.cx - (data.bbox.x0 + data.bbox.x1) / 2;
    dy = view.cy - (data.bbox.y0 + data.bbox.y1) / 2;
  }
  const r = attempt("Paste", (s) =>
    s.batch(() => {
      prepareGraphicsPaste(s, data);
      const ids = s.pasteObjects(layerId, data, dx, dy);
      renumberCopies(s, ids, spaceSettings);
      return ids;
    }),
  );
  if (r) setEditGroup(null, r.value);
}

export function paste(view: View): Promise<void> {
  return pasteCopy(view);
}

export function pasteInPlace(): Promise<void> {
  return pasteCopy(null);
}

// ---- edit -----------------------------------------------------------------

/** Duplicates the selection, offset by one grid step (or in place, as Preferences > Edit says). */
export function duplicateSelection(view: View): void {
  duplicateObjects([...store.selection], prefs().offsetDuplicates ? gridStep(view.scale) : 0);
}

// ---- objects --------------------------------------------------------------

/**
 * Groups the selection (two or more objects in one container) and selects the group. Objects on several layers are
 * grouped on the active one, as in Vectorworks: the others move to it, as high above it as they were above their own.
 */
export function groupSelection(): void {
  const ids = [...store.selection];
  if (ids.length < 2) return;
  const doc = store.session?.doc;
  const layerId = store.activeLayerId;
  const off = store.editGroupId === null && layerId ? ids.filter((id) => doc?.object(id)?.layerId !== layerId) : [];
  const r = attempt("Group", (s) =>
    s.batch(() => {
      if (off.length) s.setObjectLayer(off, layerId!);
      return s.groupObjects(ids);
    }),
  );
  if (r) setSelection([r.value]);
}

/** Releases the selected groups; the objects inside and the other selected objects stay selected. */
export function ungroupSelection(): void {
  const doc = store.session?.doc;
  if (!doc) return;
  const ids = [...store.selection];
  const groups = ids.filter((id) => doc.object(id)?.kind === "group");
  if (groups.length === 0) return;
  const groupSet = new Set(groups);
  const others = ids.filter((id) => !groupSet.has(id));
  const r = attempt("Ungroup", (s) => s.ungroupObjects(groups));
  if (r) setSelection([...r.value, ...others]);
}

export function arrangeSelection(to: Arrange): void {
  const ids = [...store.selection];
  if (ids.length === 0) return;
  attempt("Arrange", (s) => s.arrangeObjects(ids, to));
}

/** Moves the selection by (dx, dy) millimetres (world units). */
export function moveBy(dx: number, dy: number): void {
  moveObjects([...store.selection], dx, dy);
}

/** Moves the selection by (dx, dy) and raises it by dz, in millimetres (Modify > Move 3D…). */
export function moveBy3D(dx: number, dy: number, dz: number): void {
  const ids = [...store.selection];
  if (ids.length === 0 || (dx === 0 && dy === 0 && dz === 0)) return;
  const r = attempt("Move 3D", (s) => s.moveObjects3D(ids, dx, dy, dz));
  if (r && !r.value) toast("Move 3D: 2D objects have no height, so they moved in plan only.");
}

/**
 * Modify > Unrotate 3D Objects: turns the selected extrudes, sweeps, multiple extrudes, solids and
 * symbols holding 3D back to the layer's axes, each where it stands. One undo step.
 */
export function unrotate3D(): void {
  const ids = [...store.selection];
  if (ids.length === 0) return;
  const r = attempt("Unrotate 3D Objects", (s) => s.unrotateObjects3D(ids));
  if (r && r.value.length === 0) toast("Select a turned extrude, sweep, solid or 3D symbol.", "info");
}

/**
 * Applies `about(centre)` to the selection (or to `ids`), where the centre is the middle of the
 * selection's bounds. True when the transform went through.
 */
function transformSelection(scene: Scene, label: string, about: (centre: Pt) => Affine, ids = [...store.selection]): boolean {
  const box = selectionBounds(scene);
  if (ids.length === 0 || !box) return false;
  const centre = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
  return attempt(label, (s) => s.transformObjects(ids, about(centre))) !== null;
}

/** The ids in `ids` that are viewports, and the rest. */
export function splitViewports(ids: readonly string[]): { rest: string[]; viewports: string[] } {
  const rest: string[] = [];
  const viewports: string[] = [];
  for (const id of ids) {
    if (store.session?.doc.object(id)?.type === VIEWPORT_TYPE) viewports.push(id);
    else rest.push(id);
  }
  return { rest, viewports };
}

/**
 * The info toast for viewports that a scale or a mirror left as they are. `others` says whether the
 * rest of the selection was transformed too.
 */
export function viewportsLeft(kind: "scale" | "mirror", n: number, others: boolean): void {
  if (kind === "scale") {
    if (!others) toast("Scale Objects leaves viewports alone. Change a viewport's scale in the Object Info palette.", "info");
    else toast(n === 1 ? "Scaled the other objects. 1 viewport was left as it is." : `Scaled the other objects. ${n} viewports were left as they are.`, "info");
    return;
  }
  if (!others) toast("Viewports are not mirrored, so this one stays as it is.", "info");
  else toast(n === 1 ? "Mirrored the other objects. 1 viewport was left as it is." : `Mirrored the other objects. ${n} viewports were left as they are.`, "info");
}

/** sin and cos of an angle, exact at multiples of 90 degrees so right-angle turns stay exact. */
function sinCos(deg: number): { readonly s: number; readonly c: number } {
  const r = ((deg % 360) + 360) % 360;
  if (r === 0) return { s: 0, c: 1 };
  if (r === 90) return { s: 1, c: 0 };
  if (r === 180) return { s: 0, c: -1 };
  if (r === 270) return { s: -1, c: 0 };
  const t = degToRad(deg);
  return { s: Math.sin(t), c: Math.cos(t) };
}

/** A counter-clockwise turn of `deg` degrees about `p`. */
export function turnAbout(p: Pt, deg: number): Affine {
  const { s, c } = sinCos(deg);
  return { a: c, b: s, c: -s, d: c, e: p.x - c * p.x + s * p.y, f: p.y - s * p.x - c * p.y };
}

/** The doors and windows among the selection that are set in walls. */
export function selectedInWalls(): string[] {
  const s = store.session;
  return s ? [...store.selection].filter((id) => s.wallInsertPlace(id) !== null) : [];
}

/** The message when a turn would move a door or window set in a wall, which turns only with its wall. */
const TURNS_WITH_WALL = "A door in a wall turns with its wall. Flip it, or take it out of the wall first (Modify > Take Out of Wall).";

/**
 * A turn of the selection that holds doors or windows set in walls: a selection of only those takes the flip or
 * half turn the wall's own way (`way`, when it is one); anything else is refused. True when the turn was handled here.
 */
function turnWalled(way: "along" | "across" | "both" | null): boolean {
  const walled = selectedInWalls();
  if (!walled.length) return false;
  if (way !== null && walled.length === store.selection.size) flipInWall(way);
  else toast(TURNS_WITH_WALL, "info");
  return true;
}

/** Modify > Flip in Wall › Side, › Hinge and the half turn: turns the selected doors and windows set in walls, one undo step. */
export function flipInWall(way: "along" | "across" | "both"): void {
  const ids = selectedInWalls();
  if (!ids.length) return;
  attempt("Flip in Wall", (s) =>
    s.batch(() => {
      for (const id of ids) s.flipWallInsert(id, way);
    }),
  );
}

/** Modify > Take Out of Wall: takes the selected doors and windows out of their walls, one undo step. */
export function takeOutOfWall(): void {
  const ids = selectedInWalls();
  if (ids.length) attempt("Take Out of Wall", (s) => s.takeFromWall(ids));
}

/** Rotates the selection counter-clockwise by `deg` degrees about the centre of its bounds. */
export function rotateBy(scene: Scene, deg: number): void {
  if (((deg % 360) + 360) % 360 === 0) return;
  const half = ((deg % 360) + 360) % 360 === 180;
  if (turnWalled(half ? "both" : null)) return;
  transformSelection(scene, "Rotate", (p) => turnAbout(p, deg));
}

/**
 * Modify > Rotate Each Left 90° and Rotate Each Right 90°: turns each selected object
 * counter-clockwise by `deg` degrees about the centre of its own bounds, so each stays where it
 * was. One undo step.
 */
export function rotateEachBy(scene: Scene, deg: number): void {
  const entries = selectionEntries(scene);
  if (entries.length === 0 || ((deg % 360) + 360) % 360 === 0) return;
  const half = ((deg % 360) + 360) % 360 === 180;
  if (turnWalled(half ? "both" : null)) return;
  attempt("Rotate Each", (s) =>
    s.batch(() => {
      for (const { id, box } of entries) s.transformObjects([id], turnAbout({ x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }, deg));
    }),
  );
}

/** Mirrors the selection about the vertical (or horizontal) line through the centre of its bounds. Viewports are left as they are. */
export function flipSelection(scene: Scene, axis: "horizontal" | "vertical"): void {
  if (turnWalled(axis === "horizontal" ? "along" : "across")) return;
  const about = (p: Pt): Affine =>
    axis === "horizontal" ? { a: -1, b: 0, c: 0, d: 1, e: 2 * p.x, f: 0 } : { a: 1, b: 0, c: 0, d: -1, e: 0, f: 2 * p.y };
  const { rest, viewports } = splitViewports([...store.selection]);
  if (!viewports.length) transformSelection(scene, "Flip", about);
  else if (!rest.length) viewportsLeft("mirror", viewports.length, false);
  else if (transformSelection(scene, "Flip", about, rest)) viewportsLeft("mirror", viewports.length, true);
}

/** Scales the selection by `factor` about the centre of its bounds. */
export function scaleBy(scene: Scene, factor: number): void {
  if (!(factor > 0) || factor === 1) return;
  const about = (p: Pt): Affine => ({ a: factor, b: 0, c: 0, d: factor, e: p.x * (1 - factor), f: p.y * (1 - factor) });
  // a viewport's size follows its scale and crop: the others scale and it stays as it is
  const { rest, viewports } = splitViewports([...store.selection]);
  if (!viewports.length) transformSelection(scene, "Scale", about);
  else if (!rest.length) viewportsLeft("scale", viewports.length, false);
  else if (transformSelection(scene, "Scale", about, rest)) viewportsLeft("scale", viewports.length, true);
}

/** Which edge or centre of the selection's bounds the objects line up with. */
export type AlignEdge = "left" | "centre" | "right" | "top" | "middle" | "bottom";

export interface Move {
  readonly id: string;
  readonly dx: number;
  readonly dy: number;
}

/** Offsets below this many millimetres are rounding noise and are not applied. */
const MOVE_EPS = 1e-9;

/** Moves each object by its own offset, objects that need the same offset moved together, as one undo step. */
export function applyMoves(label: string, moves: readonly Move[]): void {
  const groups = movesByOffset(moves);
  if (groups.length) attempt(label, (s) => s.batch(() => groups.forEach(({ dx, dy, ids }) => s.moveObjects(ids, dx, dy))));
}

/** The moves grouped by offset, leaving out the ones too small to apply. */
function movesByOffset(moves: readonly Move[]): { readonly dx: number; readonly dy: number; readonly ids: string[] }[] {
  const batches = new Map<string, { readonly dx: number; readonly dy: number; readonly ids: string[] }>();
  for (const m of moves) {
    if (Math.abs(m.dx) < MOVE_EPS && Math.abs(m.dy) < MOVE_EPS) continue;
    const key = `${m.dx}|${m.dy}`;
    const batch = batches.get(key);
    if (batch) batch.ids.push(m.id);
    else batches.set(key, { dx: m.dx, dy: m.dy, ids: [m.id] });
  }
  return [...batches.values()];
}

/**
 * Modify > Align > Align to Grid: each selected object moves so its upper-left corner lands on the
 * nearest point of the snap grid (the grid shown, at its fixed spacing or the one the zoom gives
 * it), in one undo step.
 */
export function alignToGrid(scene: Scene, view: View): void {
  const items = selectionEntries(scene);
  if (items.length === 0) return;
  const g = gridStep(view.scale);
  const onGrid = (v: number): number => Math.round(v / g) * g;
  const groups = movesByOffset(items.map(({ id, box: b }): Move => ({ id, dx: onGrid(b.x0) - b.x0, dy: onGrid(b.y1) - b.y1 })));
  if (groups.length === 0) {
    toast("The selection is already on the grid.", "info");
    return;
  }
  attempt("Align to Grid", (s) => s.batch(() => groups.forEach(({ dx, dy, ids }) => s.moveObjects(ids, dx, dy))));
}

/** Lines up the selected objects on `edge` of the selection's bounds (needs two or more). */
export function alignSelection(scene: Scene, edge: AlignEdge): void {
  const items = selectionEntries(scene);
  if (items.length < 2) return;
  let box: BBox | null = null;
  for (const it of items) box = unionBBox(box, it.box);
  if (!box) return;
  const target = box;
  const moves = items.map(({ id, box: b }): Move => {
    switch (edge) {
      case "left":
        return { id, dx: target.x0 - b.x0, dy: 0 };
      case "right":
        return { id, dx: target.x1 - b.x1, dy: 0 };
      case "centre":
        return { id, dx: (target.x0 + target.x1) / 2 - (b.x0 + b.x1) / 2, dy: 0 };
      case "top":
        return { id, dx: 0, dy: target.y1 - b.y1 };
      case "bottom":
        return { id, dx: 0, dy: target.y0 - b.y0 };
      case "middle":
        return { id, dx: 0, dy: (target.y0 + target.y1) / 2 - (b.y0 + b.y1) / 2 };
    }
  });
  applyMoves("Align", moves);
}

/**
 * Spaces the selected objects evenly along an axis: the outermost ones stay
 * where they are and the gaps between neighbours become equal (needs three or more).
 */
export function distributeSelection(scene: Scene, axis: "horizontal" | "vertical"): void {
  const items = selectionEntries(scene);
  if (items.length < 3) return;
  const lo = (b: BBox): number => (axis === "horizontal" ? b.x0 : b.y0);
  const hi = (b: BBox): number => (axis === "horizontal" ? b.x1 : b.y1);
  const sorted = [...items].sort((p, q) => lo(p.box) - lo(q.box));
  const start = lo(sorted[0].box);
  let end = -Infinity;
  let sizes = 0;
  for (const it of sorted) {
    end = Math.max(end, hi(it.box));
    sizes += hi(it.box) - lo(it.box);
  }
  const gap = (end - start - sizes) / (sorted.length - 1);
  let cursor = start;
  const moves = sorted.map(({ id, box }): Move => {
    const d = cursor - lo(box);
    cursor += hi(box) - lo(box) + gap;
    return axis === "horizontal" ? { id, dx: d, dy: 0 } : { id, dx: 0, dy: d };
  });
  applyMoves("Distribute", moves);
}

// ---- view and display -----------------------------------------------------

/** How much one Zoom In or Zoom Out step changes the scale. */
export const ZOOM_STEP = 1.5;

/** Zooms by `factor` about the centre of the window. */
export function zoomBy(view: View, factor: number): void {
  stopGlide();
  view.zoomAt(view.width / 2, view.height / 2, factor);
  store.emit("view");
}

let zoom3d: ((factor: number) => void) | null = null;

/** Has Zoom In and Zoom Out move the 3D view (app.ts) while it is the view in use. */
export function setZoom3d(zoom: (factor: number) => void): void {
  zoom3d = zoom;
}

/** View > Zoom In and Zoom Out: the 3D view while it is in use, else the plan. */
export function zoomStep(view: View, factor: number): void {
  if (store.view3d && zoom3d) zoom3d(factor);
  else zoomBy(view, factor);
}

/** Fits the window to the bounds of the selection. */
export function zoomToSelection(scene: Scene, view: View): void {
  const box = selectionBounds(scene);
  if (!box) return;
  glide(view, () => view.fit(box));
}

/** CSS px a millimetre takes on screen: the browser draws an inch (25.4 mm) as 96 px. */
const SCREEN_PX_PER_MM = 96 / 25.4;
/** the page's margin in the window when it is fitted, a share of the window */
const PAGE_MARGIN = 0.04;

/** The active sheet layer's page (Page Setup), centred on its origin; null on a design layer, whose page isn't placed. */
function activePage(scene: Scene): BBox | null {
  const layer = store.activeLayerId ? scene.layer(store.activeLayerId) : undefined;
  const page = layer?.kind === "sheet" && !store.view3d ? layer.page : undefined;
  return page ? { x0: -page.width / 2, y0: -page.height / 2, x1: page.width / 2, y1: page.height / 2 } : null;
}

/** True when View > Fit to Page Area has a page to fit: the active layer is a sheet with its page set. */
export function canFitToPage(scene: Scene): boolean {
  return activePage(scene) !== null;
}

/** View > Fit to Page Area: the active sheet's page fills the window. */
export function fitToPage(scene: Scene, view: View): void {
  const page = activePage(scene);
  if (page) glide(view, () => view.fit(page, PAGE_MARGIN));
}

/** View > Normal Scale: the drawing as large on screen as it prints, at the active layer's scale, about the window's centre. */
export function normalScale(scene: Scene, view: View): void {
  const layer = store.activeLayerId ? scene.layer(store.activeLayerId) : undefined;
  if (!layer || store.view3d) return;
  const target = SCREEN_PX_PER_MM / (layer.kind === "sheet" ? 1 : layer.scale || 1);
  glide(view, () => view.zoomAt(view.width / 2, view.height / 2, target / view.scale));
}

export function toggleGrid(): void {
  setGrid({ show: !store.showGrid });
}

export function toggleSnapGrid(): void {
  setGrid({ snap: !store.snapGrid });
}

export function toggleSnapObjects(): void {
  store.snapObjects = !store.snapObjects;
  store.emit("snap");
}
