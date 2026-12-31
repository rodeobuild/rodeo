// The Object Info palette and the Attributes palette. Object Info's Shape tab
// has three states: nothing selected (the active layer and class), one object
// (class, layer, geometry, text, a symbol instance's definition, a viewport's,
// a light's, a wall's or a slab's settings, a linear dimension's points, offset
// and value, a Heliodon's sun and its plug-in parameters; a
// polygon's or polyline's vertices one by one, as Vectorworks' Reshape by
// numbers), several objects (shared class and layer, move by X and Y offsets). Its Data
// tab lists the records attached to the object, and its Render tab the
// object's texture parts: the texture on each (none, the class's or one of the
// drawing's), how it is mapped and its offset, scale and rotation. Attributes shows the
// selection's pen and fill, its line markers and drop shadow, or, with nothing
// selected, the attributes new objects are drawn with.
import type {
  Affine,
  Attributes,
  BBox,
  ByClassGroup,
  DropShadow,
  EditSession,
  HeliodonSun,
  LayerInfo,
  Light3D,
  LightChange,
  LinearDimensionInfo,
  LineMarker,
  LineMarkers,
  NewShape,
  ObjectInfo,
  ObjectRecord,
  Pt,
  RecordField,
  RecordValue,
  ResourceKind,
  Shape,
  TextStyle,
  TexturePartChange,
  TextureMapType,
  VertexKind,
  Vec3,
  SlabInfo,
  ViewportInfo,
  Visibility,
  VwxDocument,
  WallInfo,
} from "@rodeo.build/vwx";
import { TEXT_STYLE_BY_CLASS, TEXTURE_BY_CLASS, TEXTURE_NONE } from "@rodeo.build/vwx";
import { isLightingDevice } from "@rodeo.build/vwx/lightingDevice";
import { gelMeaning, patchMeaning } from "../lightFields.ts";
import { attempt, moveObjects, setActiveClass, setSelection } from "../commands.ts";
import { classMenuItems, hierarchyOn } from "../classTree.ts";
import { toast } from "../toast.ts";
import { dimensionValue, measureShape } from "../dimension.ts";
import { showTab, tabbed } from "../dock.ts";
import { h } from "../dom.ts";
import { emptyInfoSections, infoSections, pluginDriver, type FieldMeaning, type PluginDriver, type PluginWidget } from "../ext.ts";
import { bboxOfPoints, clamp } from "@rodeo.build/geom/geom";
import { MONTHS, dayOfYear, hourLabel, readHour } from "../heliodon.ts";
import { TAB_ICON } from "../icons.ts";
import { canAimLight, setLightToView, setViewToLight } from "../lightView.ts";
import { lineTypePreviews } from "../lineTypeEditor.ts";
import { openContextMenu } from "../menu.ts";
import { isDerivedId } from "../scene.ts";
import { CORNER_TYPES, type CornerType, chooseCornerType, clampDiameter, cornerTypeOf, diametersAfterResize, diametersForEdit, sameDiameters } from "./roundRectCorners.ts";
import { layerInfo, setViz, store } from "../state.ts";
import { onLayoutChange, ownLayout } from "../ownLayout.ts";
import { drawingKey, drawingPanel, quietLine, type DrawingPanel } from "./drawingInfo.ts";
import { suggestRow } from "../suggestRow.ts";
import { kindCalled } from "../toolbar.ts";
import { H_ALIGN, INSTALLED_FONT, MM_PER_PT, V_ALIGN, chooseInstalledFonts, followClassStyle, followStyle, fontChoices, fontOf, installedFontOption, textStyles } from "../textMenu.ts";
import { textureRows } from "../textureMapping.ts";
import { DRAWING_STAMP, PARAMETERS, linkOf, setTextLink, type LinkPlace } from "../textFields.ts";
import { inTitleBlock } from "../titleBlockLayout.ts";
import { formatArea, formatLength, parseLength } from "@rodeo.build/vwx/units";
import { markerList, markerText, mils, sameMarker, thicknessList } from "../optionLists.ts";
import { closeColorPicker, colorSwatch } from "./colorPicker.ts";
import { measureTotals, type MeasureTotals } from "./measureTotals.ts";
import { groupByFolder, symbolDefsOf } from "./resources.ts";
import { cropVisible, graphicsOf, setCropVisible } from "../viewportOverrides.ts";
import { clipOf } from "../viewportGrips.ts";
import { isInternalRecord } from "@rodeo.build/vwx/viewportGraphics";
import { foldAll, foldingSection } from "./sections.ts";
import { checkBox, field, infoRow, section, selectInput } from "./infoFields.ts";
import { arrive } from "../motion.ts";
import { keepFocus, noteTabKey } from "./keepFocus.ts";
import { onActivePane } from "../viewPanes.ts";
import { wallSourceOf, wallSources } from "../wallSources.ts";
import { markOf } from "../perDrawing.ts";

const MIXED = "— mixed —";
/** select value for "From template"; "" is reserved for MIXED */
const TEMPLATE = "template";
const FROM_TEMPLATE = "From template";
const NO_PEN_STYLE = 0;
const SOLID_STYLE = 2;
const NO_FILL = 0;
const SOLID_FILL = 1;
/** Attributes.lineWeight is in mils (1/1000 inch) */
const MM_PER_MIL = 0.0254;
/** the texture part id of the whole object */
const OVERALL_PART = 3;
/** Resource kinds the Fill style select offers, stored as the negative of their index */
const FILL_KINDS: readonly ResourceKind[] = ["hatch", "tile", "gradient"];

export function mountObjectInfo(root: HTMLElement): void {
  const shape = h("div", { cls: "panel-body" });
  const data = h("div", { cls: "panel-body" });
  const render = h("div", { cls: "panel-body" });
  root.replaceChildren(
    tabbed("oip", [
      { id: "shape", label: "Shape", title: "Shape and parameters", icon: TAB_ICON.shape, body: shape },
      { id: "data", label: "Data", title: "Records", icon: TAB_ICON.data, body: data },
      { id: "render", label: "Render", title: "Textures", icon: TAB_ICON.render, body: render },
    ]),
  );
  // what kind of thing is selected, as the panel last showed it: only a change of kind fades the new body in
  let shownKind: string | null = null;
  let pressed = false;
  // Rodeo's own layout, with nothing selected: the drawing's panel (drawingInfo.ts), kept while its controls are the same
  let shownDrawing: DrawingPanel | null = null;
  let shownDoc: VwxDocument | null = null;
  // a rebuild the panel put off while a control in it had focus; done when focus leaves the panel
  let drawingPending = false;
  window.addEventListener("pointerdown", () => (pressed = true), true);
  window.addEventListener("pointerup", () => (pressed = false), true);
  window.addEventListener("pointercancel", () => (pressed = false), true);
  const fadeIn = (changed: boolean): void => {
    // a fade, never a move, and never under a pointer that is dragging or a field being typed in
    const focused = document.activeElement;
    const typing = root.contains(focused) && (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement || focused instanceof HTMLSelectElement);
    if (changed && !pressed && !typing) {
      for (const body of [shape, data, render]) arrive(body, 0, 0, FADE_MS);
    }
  };
  /** Rodeo's own layout with nothing selected: the drawing's settings. Set in place while they are the same controls; rebuilt only when not in a field. */
  const paintDrawing = (doc: VwxDocument, changed: boolean): void => {
    const key = drawingKey(doc);
    // another drawing's panel reads and sets that drawing, whatever the two have in common
    if (shownDoc !== doc) shownDrawing = null;
    if (shownDrawing && shownDrawing.key === key) {
      shownDrawing.sync();
      return;
    }
    if (shownDrawing && root.contains(document.activeElement)) {
      // a field or open menu has focus: its rebuild waits until focus leaves the panel
      drawingPending = true;
      shownDrawing.sync();
      return;
    }
    drawingPending = false;
    closeColorPicker();
    const d = drawingPanel(doc);
    shape.replaceChildren(d.el);
    data.replaceChildren(quietLine("Select an object to see its data"));
    render.replaceChildren(quietLine("Select an object to see its look"));
    shownDrawing = d;
    shownDoc = doc;
    fadeIn(changed);
  };
  const paint = (): void => {
    const kind = selectionKind();
    const changed = shownKind !== null && kind !== shownKind;
    shownKind = kind;
    const s = store.session;
    if (ownLayout() && kind === "none" && s) {
      paintDrawing(s.doc, changed);
      return;
    }
    shownDrawing = null;
    keepFocus(root, () => {
      closeColorPicker();
      const c = content();
      shape.replaceChildren(c.shape);
      data.replaceChildren(c.data);
      render.replaceChildren(c.render);
      // a fade, never a move, and never under a pointer that is dragging or a field being typed in
      fadeIn(changed);
    });
  };
  // a Tab press that commits a field moves on from it, even though the commit repaints the panel
  root.addEventListener("keydown", noteTabKey);
  store.on(["session", "selection", "class", "layer", "attrs"], paint);
  // the grid and snap switches are the drawing's settings, shown with nothing selected
  store.on("snap", () => {
    if (ownLayout()) paint();
  });
  root.addEventListener("focusout", () => {
    if (!drawingPending) return;
    requestAnimationFrame(() => {
      if (drawingPending && !root.contains(document.activeElement)) paint();
    });
  });
  onLayoutChange(paint);
  // with nothing selected the panel can describe the active view pane (the Rhino look's Viewport and Camera
  // sections), so it follows the pane made active or maximized, once a frame
  let queued = false;
  onActivePane(() => {
    if (store.selection.size > 0 || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (store.selection.size === 0) paint();
    });
  });
  paint();
}

/** a change of what is selected fades the Object Info body in over this long */
const FADE_MS = 110;

/** The kind of the selection, for Object Info: none, several, or one kind of object (a wall, a door, a symbol…). */
function selectionKind(): string {
  const s = store.session;
  if (!s) return "none";
  const objs = selectedObjects(s.doc);
  if (objs.length === 0) return "none";
  if (objs.length > 1) return "many";
  return `${objs[0].kind}/${objs[0].type}`;
}

export function mountAttributes(root: HTMLElement): void {
  const paint = (): void =>
    keepFocus(root, () => {
      closeColorPicker();
      root.replaceChildren(attributesContent());
    });
  root.addEventListener("keydown", noteTabKey);
  store.on(["session", "selection", "attrs"], paint);
  paint();
}

/**
 * The selected objects, kept while the selection and the drawing are unchanged: the Shape and the Attributes panels both
 * paint on each selection change, and read the same list (store.selection is replaced, never changed in place). Held by the
 * drawing, so a closed one is let go.
 */
const picked = new WeakMap<VwxDocument, { readonly rev: number; readonly sel: ReadonlySet<string>; readonly objs: ObjectInfo[] }>();

function selectedObjects(doc: VwxDocument): ObjectInfo[] {
  const p = picked.get(doc);
  if (p && p.rev === doc.revision() && p.sel === store.selection) return p.objs;
  const objs: ObjectInfo[] = [];
  for (const id of store.selection) {
    const o = doc.object(id);
    if (o) objs.push(o);
  }
  picked.set(doc, { rev: doc.revision(), sel: store.selection, objs });
  return objs;
}

/**
 * What the panels take from a list of selected objects, read in one pass over the list and kept with it (the list is the
 * one selectedObjects keeps while nothing changes): the ids, the attributes and the class styles of those that have
 * attributes, the summary's counts, the class and layer the selection shares, and the values read from all of them.
 */
interface Facts {
  readonly ids: string[];
  readonly attrIds: string[];
  readonly attrs: Attributes[];
  readonly byClass: (readonly ByClassGroup[])[];
  readonly drawn: ObjectInfo[];
  readonly marked: ObjectInfo[];
  readonly counts: Map<string, number>;
  readonly classShared: number | null;
  readonly layerShared: string | null;
  /** the totals measureTotals gives, made on first use */
  totals?: MeasureTotals;
  /** the values the attribute controls read from every object, by what they read */
  readonly read: Map<string, unknown>;
}
const factsOf = new WeakMap<readonly ObjectInfo[], Facts>();

function factsFor(objs: readonly ObjectInfo[]): Facts {
  const known = factsOf.get(objs);
  if (known) return known;
  const ids: string[] = [];
  const attrIds: string[] = [];
  const attrs: Attributes[] = [];
  const byClass: (readonly ByClassGroup[])[] = [];
  const drawn: ObjectInfo[] = [];
  const marked: ObjectInfo[] = [];
  const counts = new Map<string, number>();
  const first = objs[0];
  let sameClass = true;
  let sameLayer = true;
  for (const o of objs) {
    ids.push(o.id);
    counts.set(o.typeName, (counts.get(o.typeName) ?? 0) + 1);
    if (o.classIndex !== first.classIndex) sameClass = false;
    if (o.layerId !== first.layerId) sameLayer = false;
    if (o.attrs) {
      attrIds.push(o.id);
      attrs.push(o.attrs);
      byClass.push(o.byClass ?? []);
      drawn.push(o);
      if (MARKED_TYPES.has(o.type)) marked.push(o);
    }
  }
  const made: Facts = {
    ids,
    attrIds,
    attrs,
    byClass,
    drawn,
    marked,
    counts,
    classShared: first && sameClass ? first.classIndex : null,
    layerShared: first && sameLayer ? first.layerId : null,
    read: new Map(),
  };
  factsOf.set(objs, made);
  return made;
}

function content(): { shape: HTMLElement; data: HTMLElement; render: HTMLElement } {
  const s = store.session;
  if (!keptSession.is(s)) {
    kept.clear();
    keptSession = markOf(s);
  }
  if (!s) return { shape: note("No drawing open"), data: note("No drawing open"), render: note("No drawing open") };
  const doc = s.doc;
  const objs = selectedObjects(doc);
  if (objs.length === 0) return { shape: emptyPanel(doc), data: note("Nothing selected"), render: note("Nothing selected") };
  if (objs.length === 1) return singlePanel(doc, objs[0]);
  return { shape: multiPanel(doc, objs), data: note("Select one object"), render: note("Select one object") };
}

function attributesContent(): HTMLElement {
  const s = store.session;
  if (!s) return note("No drawing open");
  const doc = s.doc;
  const objs = selectedObjects(doc);
  if (objs.length === 0) return h("div", { cls: "info" }, newObjectSection(doc));
  const attrs = attributeSection(doc, objs);
  if (!attrs) return h("div", { cls: "info" }, note("No pen or fill"));
  return h("div", { cls: "info" }, attrs, effectsSection(doc, objs));
}

// ---- small builders -------------------------------------------------------

const fmt = (v: number): string => String(Math.round(v * 1e6) / 1e6);

function note(text: string): HTMLElement {
  return h("div", { cls: "note", text });
}

/** A plug-in's name as Rodeo's own layout says it: its own kinds without the program's name ("Rodeo Stair" is a stair). */
function plainName(name: string): string {
  return ownLayout() ? kindCalled(name.replace(/^Rodeo /, "")) : name;
}

const LOCUS3D = 9;

function grid(...fields: HTMLElement[]): HTMLElement {
  return h("div", { cls: "grid" }, ...fields);
}

/** Spans both grid columns. */
function wide(el: HTMLElement): HTMLElement {
  el.classList.add("wide");
  return el;
}

/** Number input that commits on change (Enter or blur). `null` shows "mixed". */
function numberInput(value: number | null, onChange: (v: number) => void): HTMLInputElement {
  const input = h("input", {
    cls: "num",
    value: value === null ? "" : fmt(value),
    placeholder: value === null ? "mixed" : "",
    attrs: { type: "number", step: "any" },
  });
  input.addEventListener("change", () => {
    const v = input.value.trim() === "" ? NaN : Number(input.value);
    if (!Number.isFinite(v)) {
      input.value = value === null ? "" : fmt(value);
      return;
    }
    onChange(v);
  });
  return input;
}

/**
 * Length input in the document's units: shows the length with its unit (feet and inches with their
 * marks), and takes typed lengths (see parseLength). Commits on change (Enter or blur); text that is
 * not a length is put back.
 */
function lengthInput(mm: number, onChange: (mm: number) => void): HTMLInputElement {
  const units = store.session?.doc.info.units;
  const input = h("input", {
    cls: "num",
    value: formatLength(mm, units),
    attrs: { type: "text", inputmode: "decimal" },
  });
  input.addEventListener("change", () => {
    const v = parseLength(input.value, units);
    if (v === null) {
      input.value = formatLength(mm, units);
      return;
    }
    onChange(v);
  });
  return input;
}

/** The value shared by every item, or null when they differ. */
function shared<T>(values: readonly T[]): T | null {
  if (values.length === 0) return null;
  const first = values[0];
  return values.every((v) => v === first) ? first : null;
}

function classOptions(doc: VwxDocument): { value: string; label: string; own?: boolean }[] {
  // the None class reads in the interface's language, as Vectorworks shows it
  return doc.classes().map((c) => ({ value: String(c.index), label: c.name, own: c.name !== "None" }));
}

function layerLabel(l: LayerInfo): string {
  return l.kind === "design" ? `${l.name} (1:${l.scale})` : `Sheet ${l.name}`;
}

function classField(doc: VwxDocument, objs: readonly ObjectInfo[]): HTMLElement {
  const f = factsFor(objs);
  const ids = f.ids;
  const current = f.classShared;
  const options = classMenuItems(doc.classes(), hierarchyOn());
  if (current === null) options.unshift({ value: "", label: MIXED });
  const control = selectInput(options, current === null ? "" : String(current), (v) => {
    const r = attempt("Set class", (s) => s.setObjectClass(ids, Number(v)));
    // an object with attributes of its own keeps them in its new class: say how to take the class's look
    if (r !== null && objs.some((o) => o.attrs && (o.byClass?.length ?? 0) < 5)) {
      toast("Its look stays. Use Modify › Attributes › Make All Attributes by Class.", "info");
    }
  });
  return field("Class", control);
}

/** The object's own name, unique in the document; emptied, it has none. Symbol contents are read-only. */
function nameField(o: ObjectInfo): HTMLElement {
  const input = committedText(o.name ?? "", (v) => attempt("Name", (s) => s.setObjectName(o.id, v)) !== null);
  input.placeholder = "None";
  input.disabled = isDerivedId(o.id);
  input.setAttribute("aria-label", "Name");
  return field("Name", input);
}

function layerField(doc: VwxDocument, objs: readonly ObjectInfo[]): HTMLElement {
  const f = factsFor(objs);
  const ids = f.ids;
  const current = f.layerShared;
  // a viewport's annotations are in the sheet's coordinates times its scale: they stay in it
  const open = store.symbolEdit;
  if (open?.viewport && current === open.layer.id) return field("Layer", h("span", { cls: "value", text: `${open.part === "crop" ? "Crop of" : "Annotations of"} ${open.layer.name}` }));
  const options = doc.layers().map((l) => ({ value: l.id, label: layerLabel(l) }));
  if (current === null) options.unshift({ value: "", label: MIXED });
  const control = selectInput(options, current ?? "", (v) =>
    attempt("Move to layer", (s) => s.setObjectLayer(ids, v)),
  );
  return field("Layer", control);
}

/** The Move row: offsets along X and Y, applied with the Move button. */
function moveRow(ids: string[]): HTMLElement {
  let dx = 0;
  let dy = 0;
  const ix = lengthInput(0, (v) => {
    dx = v;
  });
  const iy = lengthInput(0, (v) => {
    dy = v;
  });
  const btn = h("button", { cls: "btn small", text: "Move", title: "Move by the X and Y offsets" });
  btn.addEventListener("click", () => moveObjects(ids, dx, dy));
  return section("Move", grid(field("Offset X", ix), field("Offset Y", iy)), h("div", { cls: "row-end" }, btn));
}

// ---- panels ---------------------------------------------------------------

function emptyPanel(doc: VwxDocument): HTMLElement {
  const layer = layerInfo(store.activeLayerId);
  const open = store.symbolEdit;
  const layerText = layer ? (layer === open?.layer ? `${open.viewport ? (open.part === "crop" ? "Crop of" : "Annotations of") : "Symbol"} ${layer.name}` : layerLabel(layer)) : "None";
  return h(
    "div",
    { cls: "info" },
    note("Nothing selected"),
    section(
      "Active",
      field("Layer", h("span", { cls: "value", text: layerText, attrs: layer?.kind === "design" && layer !== open?.layer ? { translate: "no" } : undefined })),
      field(
        "Class",
        selectInput(classMenuItems(doc.classes(), hierarchyOn()), String(store.activeClassIndex), (v) => setActiveClass(Number(v))),
      ),
    ),
    // what features add with nothing selected (the Rhino look's Viewport and Layout properties)
    ...emptyInfoSections(doc),
  );
}

/** Type names Vectorworks writes otherwise than as their words in Title Case. */
const TYPE_TITLES: Readonly<Record<string, string>> = { locus: "2D Locus", "nurbs-surface": "NURBS Surface", "plug-in-object": "Plug-in Object" };

/**
 * A type name as the palette shows it, in Title Case as Vectorworks names it ("rounded-rectangle" as
 * "Rounded Rectangle", "3d-polygon" as "3D Polygon"); null for a type openvwx has no name for ("type-130").
 */
function typeTitle(typeName: string): string | null {
  if (!typeName || /^type-\d+$/.test(typeName)) return null;
  const words = typeName.split("-").map((w) => (w === "3d" ? "3D" : w.charAt(0).toUpperCase() + w.slice(1)));
  return TYPE_TITLES[typeName] ?? words.join(" ");
}

function singlePanel(doc: VwxDocument, o: ObjectInfo): { shape: HTMLElement; data: HTMLElement; render: HTMLElement } {
  // a plug-in object goes by its plug-in's name (Lighting Device, Door), as Vectorworks shows it
  const plugin = o.typeName === "plug-in-object" ? doc.records(o.id).find((r) => r.parametric)?.name : undefined;
  const title = typeTitle(o.typeName);
  const named = !plugin && ownLayout() ? o.name : undefined;
  const head = (): HTMLElement =>
    h(
      "div",
      { cls: "info-head" },
      // an object someone named goes by its name, its kind beside it (Rodeo's own layout)
      named ? h("strong", { text: named, attrs: { translate: "no" } }) : h("strong", { text: (plugin && plainName(plugin)) || title || "Object" }),
      named && title ? h("span", { cls: "muted", text: title }) : null,
      // under a plug-in's name its kind, in a layout that copies a program that says so; under an object openvwx has no name for, its record type
      plugin ? (ownLayout() ? null : h("span", { cls: "muted", text: "Plug-in Object" })) : title ? null : h("span", { cls: "muted", text: `Type ${o.type}` }),
    );
  const shape = h("div", { cls: "info" }, head(), suggestRow(doc, [o]), section("Object", classField(doc, [o]), layerField(doc, [o]), nameField(o)));
  if (o.kind === "symbol") shape.append(symbolSection(doc, o));
  // what features put first (the Rhino look's Detail section, above the viewport's own fields)
  shape.append(...infoSections(doc, o, "first"));
  const geo = geometrySection(o) ?? extrudeSection(doc, o);
  if (geo) shape.append(geo);
  const measure = measurementSection(doc, o);
  if (measure) shape.append(measure);
  const dim = store.session?.linearDimension(o.id);
  if (dim) shape.append(dimensionSection(doc, o.id, dim));
  const vp = doc.viewport(o.id);
  if (vp) shape.append(viewportSection(doc, o.id, vp));
  // a light object, or a lighting device's own light
  const light = doc.lights3d().find((l) => l.id === o.id) ?? doc.lights3d().find((l) => l.device && l.objectId === o.id);
  if (light) shape.append(lightSection(o.id, light));
  const wall = doc.wall(o.id);
  if (wall) shape.append(wallSection(doc, o.id, wall));
  const slab = doc.slab(o.id);
  if (slab) shape.append(slabSection(doc, slab));
  const sun = doc.heliodon(o.id);
  if (sun) shape.append(sunSection(o.id, sun));
  // a plug-in's parameters belong on Shape, as in Vectorworks; attached records on Data
  const records = doc.records(o.id);
  const primary = records.find((r) => r.parametric);
  // what features add for this object (a Marionette node's ports and script)
  shape.append(...infoSections(doc, o));
  if (primary) shape.append(recordPanel(doc, o.id, primary, true));
  const others = records.filter((r) => r !== primary && !isInternalRecord(r.name));
  const data = h("div", { cls: "info" }, head());
  if (others.length) for (const rec of others) data.append(recordPanel(doc, o.id, rec, false));
  else data.append(note("No records"));
  const attach = attachRecordField(doc, o.id, others);
  if (attach) data.append(attach);
  return { shape, data, render: renderPanel(doc, o, head()) };
}

/**
 * A wall, as Vectorworks' Object Info shows it: its style and thickness, its height (its bottom and
 * top above the layer), its length and the ends of its control line. The ends, the length (from
 * the start) and the heights set it, its drawing, its 3D and the doors and windows set in it
 * carried along (EditSession.setWallLine and setWallHeights); what it can't carry it refuses,
 * saying why. The style offers the drawing's walls a new one can copy, one per style and
 * thickness (EditSession.setWallStyle), which gives the wall that style and thickness in its
 * place; the thickness follows the style.
 */
function wallSection(doc: VwxDocument, id: string, w: WallInfo): HTMLElement {
  const units = doc.info.units;
  const length = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
  const line = (label: string, start: Pt, end: Pt): boolean => tryEdit(label, (s) => s.setWallLine(id, start, end));
  // a wall of a feature's type is made again at its new height, so its layers keep their offsets; it may come back as another object
  const heights = (bottom: number, top: number): boolean => {
    const r = attempt("Wall Height", (s) =>
      s.batch(() => {
        s.setWallHeights(id, bottom, top);
        return wallSources().reduce((now, src) => src.reheighted(s, now), id);
      }),
    );
    if (r && r.value !== id) setSelection([r.value]);
    return r !== null;
  };
  const stretch = (v: number): boolean => {
    const k = v / length;
    return line("Wall Length", w.start, { x: w.start.x + (w.end.x - w.start.x) * k, y: w.start.y + (w.end.y - w.start.y) * k });
  };
  return section(
    "Wall",
    grid(
      field("Style", wallStyleSelect(id, w, units)),
      field("Thickness", readOnly(formatLength(w.thickness, units))),
      field("Height", committedLength(w.top - w.bottom, (v) => heights(w.bottom, w.bottom + v))),
      field("Length", committedLength(length, stretch)),
      field("Bottom", committedLength(w.bottom, (v) => heights(v, v + w.top - w.bottom))),
      field("Top", committedLength(w.top, (v) => heights(w.bottom, v))),
      field("Start X", committedLength(w.start.x, (v) => line("Move Wall End", { x: v, y: w.start.y }, w.end))),
      field("Start Y", committedLength(w.start.y, (v) => line("Move Wall End", { x: w.start.x, y: v }, w.end))),
      field("End X", committedLength(w.end.x, (v) => line("Move Wall End", w.start, { x: v, y: w.end.y }))),
      field("End Y", committedLength(w.end.y, (v) => line("Move Wall End", w.start, { x: w.end.x, y: v }))),
    ),
  );
}

/**
 * The styles a wall can take: one per style and thickness the drawing has a wall to copy in,
 * the wall's own chosen (or shown apart when there is none to copy, as when it holds a door).
 */
function wallStyleSelect(id: string, w: WallInfo, units: string | undefined): HTMLSelectElement {
  const session = store.session;
  // the wall types features offer, as high as this wall, then the walls the drawing has to copy
  const typed = wallSources().flatMap((src) => [...src.templates(w.top - w.bottom)]);
  const kinds = [...typed, ...(session?.wallTemplates() ?? [])];
  const label = (style: string | null, thickness: number): string => `${style ?? "Unstyled"} · ${formatLength(thickness, units)}`;
  const mine = session ? wallSources().map((src) => src.templateOf(session, id)).find((t) => t !== null) : null;
  const own = mine ? kinds.find((k) => k.id === mine) : kinds.find((k) => !typed.includes(k) && k.style === w.style && Math.abs(k.thickness - w.thickness) <= 1e-6);
  const select = h(
    "select",
    { cls: "select", attrs: { "aria-label": "Wall style" } },
    ...(own ? [] : [h("option", { text: label(w.style, w.thickness), disabled: true, attrs: { value: "" } })]),
    ...kinds.map((k) => h("option", { text: label(k.style, k.thickness), attrs: { value: k.id } })),
  );
  select.value = own?.id ?? "";
  select.addEventListener("change", () => {
    if (!select.value || select.value === own?.id) return;
    const template = select.value;
    const r = attempt("Wall Style", (s) =>
      s.batch(() => {
        const source = wallSourceOf(template);
        if (source) return source.restyle(s, id, template);
        const next = s.setWallStyle(id, template);
        for (const src of wallSources()) src.cleared(s, next);
        return next;
      }),
    );
    if (r) setSelection([r.value]);
    else select.value = own?.id ?? "";
  });
  return select;
}

/** A slab or roof face: its style and thickness, read only. */
function slabSection(doc: VwxDocument, sl: SlabInfo): HTMLElement {
  return section(
    "Slab",
    grid(...(sl.style ? [field("Style", readOnly(sl.style))] : []), field("Thickness", readOnly(formatLength(sl.thickness, doc.info.units)))),
  );
}

/** a dimension whose value reads as its length to within this (mm) shows its measurement */
const MEASURED_MM = 2;

/**
 * A linear dimension: the length it measures, the points it measures, the way its dimension line
 * runs and how far that lies from the first point, and the value it shows. Moving a point or
 * turning it measures again, and the value follows unless it was set to say something else.
 */
function dimensionSection(doc: VwxDocument, id: string, dim: LinearDimensionInfo): HTMLElement {
  const units = doc.info.units;
  // the value says the length (as this drawing writes lengths, to within its rounding), not words of its own
  const shown = parseLength(dim.value, units);
  const measured = shown !== null && Math.abs(shown - dim.length) < MEASURED_MM;
  const set = (label: string, change: Partial<Pick<LinearDimensionInfo, "a" | "b" | "u" | "offset" | "value">>): boolean => {
    const a = change.a ?? dim.a;
    const b = change.b ?? dim.b;
    const u = change.u ?? dim.u;
    const length = Math.abs((b.x - a.x) * u.x + (b.y - a.y) * u.y);
    const value = change.value ?? (measured ? dimensionValue(length, units) : undefined);
    return tryEdit(label, (s) => s.setLinearDimension(id, { ...change, value }));
  };
  const angle = Math.round(((Math.atan2(dim.u.y, dim.u.x) * 180) / Math.PI) * 100) / 100;
  const turn = (deg: number): boolean => {
    const rad = (deg * Math.PI) / 180;
    return set("Turn Dimension", { u: { x: Math.cos(rad), y: Math.sin(rad) } });
  };
  return section(
    "Dimension",
    grid(
      field("Length", readOnly(formatLength(dim.length, units))),
      field("Angle °", committedNumber(angle, turn)),
      field("Start X", committedLength(dim.a.x, (v) => set("Move Dimension Point", { a: { x: v, y: dim.a.y } }))),
      field("Start Y", committedLength(dim.a.y, (v) => set("Move Dimension Point", { a: { x: dim.a.x, y: v } }))),
      field("End X", committedLength(dim.b.x, (v) => set("Move Dimension Point", { b: { x: v, y: dim.b.y } }))),
      field("End Y", committedLength(dim.b.y, (v) => set("Move Dimension Point", { b: { x: dim.b.x, y: v } }))),
      field("Offset", committedLength(dim.offset, (v) => set("Dimension Offset", { offset: v }))),
      field("Value", committedText(dim.value, (v) => set("Dimension Value", { value: v }))),
    ),
  );
}

const MONTH_CHOICES: readonly Choice[] = MONTHS.map((m, i) => ({ value: String(i + 1), label: m }));

/**
 * A Heliodon's sun: the latitude (south negative), the date and the solar time it is set to, and
 * where that puts the sun and when it rises and sets (by the Heliodon's clock: its longitude, time
 * zone and daylight saving). A change works out what the Heliodon shows again and turns its lights;
 * "Light the 3D view" puts the 3D view's sun there.
 */
function sunSection(id: string, sun: HeliodonSun): HTMLElement {
  const set = (change: Partial<Pick<HeliodonSun, "latitude" | "month" | "day" | "hour">>): boolean =>
    tryEdit("Set Sun", (s) => s.setHeliodonSun(id, { latitude: sun.latitude, month: sun.month, day: sun.day, hour: sun.hour, ...change }));
  const round = (deg: number): number => Math.round(deg * 100) / 100;
  const time = committedText(hourLabel(sun.hour), (v) => {
    const hour = readHour(v);
    return hour !== null && set({ hour });
  });
  const view = h("button", { cls: "btn small", text: "Light the 3D view", title: "Put the 3D view's sun where this Heliodon's is" });
  view.addEventListener("click", () =>
    setViz({ sun: "heliodon", latitude: sun.latitude, dayOfYear: dayOfYear(sun.month, sun.day), hour: sun.hour, north: 0 }),
  );
  return section(
    "Sun",
    grid(
      field("Latitude °", committedNumber(round(sun.latitude), (v) => set({ latitude: v }))),
      field("Solar time", time),
      field("Month", committedSelect(MONTH_CHOICES, String(sun.month), (v) => set({ month: Number(v) }))),
      field("Day", committedNumber(sun.day, (v) => set({ day: v }))),
      field("Longitude °", committedNumber(round(sun.longitude), (v) => tryEdit("Set Longitude", (s) => s.setHeliodonPlace(id, { longitude: v })))),
      field("Time zone", readOnly(/GMT\s*[+-]\d{1,2}:\d{2}/.exec(sun.zone)?.[0] ?? (sun.zone || "None"))),
      field("Altitude °", readOnly(String(round(sun.altitude)))),
      field("Azimuth °", readOnly(String(round(sun.azimuth)))),
      field("Sunrise", readOnly(sun.sunrise)),
      field("Sunset", readOnly(sun.sunset)),
    ),
    h(
      "label",
      { cls: "class-style-item" },
      checkBox(sun.daylightSaving, (v) => tryEdit("Set Daylight Saving", (s) => s.setHeliodonPlace(id, { daylightSaving: v }))),
      "Daylight saving",
    ),
    h("div", { cls: "row-end" }, view),
    note("Press Light the 3D view. Shadows show in Realistic (View › Rendering)."),
  );
}

const LIGHT_KINDS: readonly Choice[] = [
  { value: "directional", label: "Directional" },
  { value: "point", label: "Point" },
  { value: "spot", label: "Spot" },
];

/**
 * A light object, as Vectorworks' Object Info shows it: whether it is on, its kind, brightness and
 * colour, where it is (on its layer, or in its symbol) and where it shines, and a spot's spread and
 * beam. One a plug-in places is redrawn from the plug-in's parameters.
 */
function lightSection(id: string, l: Light3D): HTMLElement {
  if (l.placedBy === "plugin" && !l.device) return section("Light", note("A plug-in places and redraws this light."));
  const set = (label: string, change: LightChange): boolean => tryEdit(label, (s) => s.setLight(id, change));
  const degrees = (rad: number): number => Math.round(((rad * 180) / Math.PI) * 10) / 10;
  const radians = (deg: number): number => (deg * Math.PI) / 180;
  const colour = h("input", { cls: "info-colour", value: l.color, attrs: { type: "color", "aria-label": "Light colour" } });
  colour.addEventListener("change", () => {
    if (!set("Light Colour", { color: colour.value })) colour.value = l.color;
  });
  const [x, y, z] = l.own.position;
  const brightness = field("Brightness %", committedNumber(Math.round(l.brightness * 1000) / 10, (v) => set("Light Brightness", { brightness: v / 100 })));
  // a lighting device's light stays a spot at its lens: it is aimed, not moved
  const fields = l.device
    ? [brightness, field("Colour", colour)]
    : [
        field("Kind", committedSelect(LIGHT_KINDS, l.kind, (v) => set("Light Kind", { kind: v as Light3D["kind"] }))),
        brightness,
        field("Colour", colour),
        field("X", committedLength(x, (v) => set("Move Light", { position: [v, y, z] }))),
        field("Y", committedLength(y, (v) => set("Move Light", { position: [x, v, z] }))),
        field("Z", committedLength(z, (v) => set("Move Light", { position: [x, y, v] }))),
      ];
  if (l.kind !== "point") {
    // a spot by where it points: pan clockwise from the drawing's north, tilt down from level. A
    // directional light by where it comes from, as the Heliodon's sun: azimuth, and elevation above the
    // horizon. A lighting device's is in the drawing (its own Pan and Tilt parameters are the fixture's)
    const [dx, dy, dz] = l.device ? l.direction : l.own.direction;
    const spot = l.kind === "spot";
    const bearing = (((Math.atan2(spot ? dx : -dx, spot ? dy : -dy) * 180) / Math.PI + 360) % 360) || 0;
    const fall = (Math.atan2(-dz, Math.hypot(dx, dy)) * 180) / Math.PI;
    const aim = (b: number, f: number): Vec3 => {
      const [sb, cb, sf, cf] = [Math.sin(radians(b)), Math.cos(radians(b)), Math.sin(radians(f)), Math.cos(radians(f))];
      return spot ? [cf * sb, cf * cb, -sf] : [-cf * sb, -cf * cb, -sf];
    };
    const round = (deg: number): number => Math.round(deg * 10) / 10;
    fields.push(
      field(l.device ? "Bearing °" : spot ? "Pan °" : "Azimuth °", committedNumber(round(bearing), (v) => set("Aim Light", { direction: aim(v, fall) }))),
      field(l.device ? "Down °" : spot ? "Tilt °" : "Elevation °", committedNumber(round(fall), (v) => Math.abs(v) <= 90 && set("Aim Light", { direction: aim(bearing, v) }))),
    );
  }
  if (l.kind === "spot") {
    fields.push(
      field(l.device ? "Field °" : "Spread °", committedNumber(degrees(l.spread), (v) => set("Spot Spread", { spread: radians(v) }))),
      field("Beam °", committedNumber(degrees(l.beam), (v) => set("Spot Beam", { beam: radians(v) }))),
    );
  }
  const on = h("label", { cls: "class-style-item" }, checkBox(l.on, (v) => set(v ? "Turn Light On" : "Turn Light Off", { on: v })), "On");
  if (l.kind === "point") return section("Light", on, grid(...fields));
  const about = l.device ? [note("The fixture's light in the 3D view and renders.")] : [];
  // a directional or spot light aimed the way the view looks, or the view turned the way it shines
  const toView = h("button", { cls: "btn small", text: "Set Light to View", attrs: { type: "button", title: "Aim the light the way the view looks" } });
  toView.addEventListener("click", () => setLightToView(id));
  toView.disabled = !canAimLight(id);
  const toLight = h("button", { cls: "btn small", text: "Set View to Light", attrs: { type: "button", title: "Turn the 3D view to look the way the light shines" } });
  toLight.addEventListener("click", () => void setViewToLight(id));
  return section("Light", on, grid(...fields), h("div", { cls: "row-end" }, toView, toLight), ...about);
}

/** Map types the Map Type select lists, by the name it shows. */
const MAP_TYPES: readonly Choice[] = [
  { value: "autoPlane", label: "Auto-Align Plane" },
  { value: "plane", label: "Plane" },
  { value: "sphere", label: "Sphere" },
  { value: "cylinder", label: "Cylinder" },
  { value: "perimeter", label: "Perimeter" },
  { value: "surfaceUV", label: "Surface UV" },
];
/** Stored mapping kinds the Map Type select lists only as the one the part has (choosing another sets a listed one). */
const STORED_MAP_TYPES: Partial<Record<TextureMapType, string>> = { imported: "Imported", default: "Default", shader: "Shader" };
const STORED_NOTES: Partial<Record<TextureMapType, string>> = {
  imported: "Mapped by the object's own UV map. Choose a map type to change it.",
  default: "Choose a map type to change it.",
  shader: "Mapped by a shader. Choose a map type to change it.",
};

/**
 * The Render tab: each texture part of the object, named as Vectorworks names it (Overall, and the
 * further parts walls, slabs, solids and some plug-ins hold; an extrude's Top, Bottom and Sides), with
 * the texture on it, how it is mapped and the settings that mapping takes. An object without parts
 * yet takes a texture on the whole of it, and an extrude, sweep or multiple extrude can take one on
 * its top, bottom or sides of its own.
 */
function renderPanel(doc: VwxDocument, o: ObjectInfo, head: HTMLElement): HTMLElement {
  const out = h("div", { cls: "info" }, head);
  const parts = doc.objectTextures(o.id);
  if (parts === null) {
    out.append(note("This object takes no texture"));
    return out;
  }
  const textures = doc
    .resources()
    .filter((r) => r.kind === "texture")
    .sort((a, b) => a.name.localeCompare(b.name));
  const ofClass = doc.classes().find((c) => c.index === o.classIndex)?.texture ?? 0;
  const classLabel = ofClass > 0 ? `Class texture (${textures.find((t) => t.index === ofClass)?.name ?? `#${ofClass}`})` : "Class texture (none)";
  const options = (current: number): Choice[] => [
    { value: String(TEXTURE_NONE), label: "None" },
    { value: String(TEXTURE_BY_CLASS), label: classLabel },
    ...textures.map((t) => ({ value: String(t.index), label: t.name })),
    ...(current > 0 && !textures.some((t) => t.index === current) ? [{ value: String(current), label: `Texture #${current}` }] : []),
  ];
  const set = (part: number, label: string, change: TexturePartChange): boolean => tryEdit(label, (s) => s.setObjectTexture(o.id, part, change));
  if (!parts.length) {
    out.append(section("Overall", grid(wide(field("Texture", committedSelect(options(TEXTURE_NONE), String(TEXTURE_NONE), (v) => set(OVERALL_PART, "Texture", { texture: Number(v) })))))));
    return out;
  }
  for (const p of parts) {
    const stored = STORED_MAP_TYPES[p.mapType];
    const mapOptions: Choice[] = [...(stored ? [{ value: p.mapType, label: stored }] : []), ...MAP_TYPES];
    const flag = (text: string, on: boolean, label: string, key: "flip" | "repeatH" | "repeatV" | "longestEdge" | "worldZ" | "worldOrigin"): HTMLElement =>
      h("label", { cls: "class-style-item" }, checkBox(on, (v) => set(p.part, label, { [key]: v } as TexturePartChange)), text);
    const notes: HTMLElement[] = [];
    const storedNote = STORED_NOTES[p.mapType];
    if (storedNote) notes.push(note(storedNote));
    if (!p.initialized) notes.push(note("Mapped by default until a setting here changes it"));
    const part = section(
      p.name,
      grid(
        wide(field("Texture", committedSelect(options(p.texture), String(p.texture), (v) => set(p.part, "Texture", { texture: Number(v) })))),
        wide(field("Map Type", committedSelect(mapOptions, p.mapType, (v) => v === p.mapType || set(p.part, "Texture map type", { mapType: v as TexturePartChange["mapType"] })))),
        field("Offset H", committedLength(p.offsetU, (v) => set(p.part, "Texture offset", { offsetU: v }))),
        field("Offset V", committedLength(p.offsetV, (v) => set(p.part, "Texture offset", { offsetV: v }))),
        field("Scale", committedNumber(p.scale, (v) => v !== 0 && set(p.part, "Texture scale", { scale: v }))),
        field("Rotation", committedNumber(p.rotation, (v) => set(p.part, "Texture rotation", { rotation: v }))),
        ...(p.mapType === "sphere" || p.mapType === "cylinder" ? [field("Radius", committedLength(p.radius, (v) => set(p.part, "Texture radius", { radius: v })))] : []),
      ),
      ...notes,
      flag("Flip Horizontal", p.flip, "Texture flip", "flip"),
      flag("Repeat Horizontally", p.repeatH, "Texture repeat", "repeatH"),
      flag("Repeat Vertically", p.repeatV, "Texture repeat", "repeatV"),
      ...(p.mapType === "autoPlane"
        ? [
            flag("Align to Longest Edge", p.longestEdge, "Texture alignment", "longestEdge"),
            flag("Use World Z", p.worldZ, "Texture alignment", "worldZ"),
            flag("Use World Origin", p.worldOrigin, "Texture alignment", "worldOrigin"),
          ]
        : []),
    );
    // as Vectorworks' texture list: the part's texture commands, then folding every part
    part.querySelector<HTMLElement>(":scope > h3")?.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const rows = textureRows(o.id, p.part);
      openContextMenu(
        [...rows, ...(rows.length ? ["-" as const] : []), { label: "Expand All", run: () => foldAll(part, false) }, { label: "Collapse All", run: () => foldAll(part, true) }],
        e.clientX,
        e.clientY,
      );
    });
    out.append(part);
  }
  const choices = doc.texturePartChoices(o.id);
  if (choices.length) {
    // its own section, its caption as the heading (it wraps) and the buttons on the line below
    out.append(
      section(
        "Texture a part on its own",
        h(
          "div",
          { cls: "row-end" },
          ...choices.map((c) => {
            const button = h("button", { cls: "btn small", text: c.name, attrs: { type: "button" } });
            button.addEventListener("click", () => tryEdit("Texture Part", (s) => s.addTexturePart(o.id, c.part)));
            return button;
          }),
        ),
      ),
    );
  }
  return out;
}

function multiPanel(doc: VwxDocument, objs: readonly ObjectInfo[]): HTMLElement {
  const summary = [...factsFor(objs).counts].map(([name, n]) => `${n} × ${typeTitle(name) ?? "Object"}`).join(", ");
  return h(
    "div",
    { cls: "info" },
    h("div", { cls: "info-head" }, h("strong", { text: `${objs.length} objects` }), h("span", { cls: "muted", text: summary })),
    suggestRow(doc, objs),
    section("Selection", classField(doc, objs), layerField(doc, objs)),
    ...[measurementTotals(doc, objs)].filter((el): el is HTMLElement => el !== null),
    moveRow(objs.map((o) => o.id)),
    ...[sharedLight(doc, objs), sharedParameters(doc, objs)].filter((el): el is HTMLElement => el !== null),
  );
}

// ---- several objects ------------------------------------------------------

/** A text box for a value the selection may not share: empty and marked "Mixed" when they differ; an empty box is not a change. */
function mixedBox(shown: string, mixed: boolean, commit: (text: string) => boolean): HTMLInputElement {
  const input = h("input", { cls: "info-text", value: mixed ? "" : shown, placeholder: mixed ? "Mixed" : "", attrs: { type: "text" } });
  input.addEventListener("change", () => {
    if (input.value.trim() === "" || !commit(input.value)) input.value = mixed ? "" : shown;
  });
  return input;
}

/** A select that reads "Mixed" while the selection differs; choosing sets every object. */
function mixedSelect(options: readonly Choice[], current: string | null, commit: (v: string) => boolean): HTMLSelectElement {
  const sel = h(
    "select",
    { cls: "select" },
    ...(current === null ? [h("option", { text: "Mixed", disabled: true, attrs: { value: "" } })] : []),
    ...options.map((o) => h("option", { text: o.label, attrs: { value: o.value } })),
  );
  sel.value = current ?? "";
  sel.addEventListener("change", () => {
    if (sel.value !== "" && !commit(sel.value)) sel.value = current ?? "";
  });
  return sel;
}

/** A check box that shows a dash while the selection differs; ticking it sets every object. */
function mixedCheck(on: boolean | null, commit: (v: boolean) => boolean): HTMLInputElement {
  const box = h("input", { attrs: { type: "checkbox" }, checked: on === true });
  box.indeterminate = on === null;
  box.addEventListener("change", () => {
    const next = box.checked;
    if (!commit(next)) {
      box.checked = on === true;
      box.indeterminate = on === null;
    }
  });
  return box;
}

/**
 * The parameters the selected objects share when they are all one plug-in kind (doors, plants, lights a plug-in
 * places…): one row for each parameter they all have, in the plug-in's own order and names, showing "Mixed" where
 * they differ. An edit goes to every object through the plug-in as one undo step. Null for a mixed selection.
 */
function sharedParameters(doc: VwxDocument, objs: readonly ObjectInfo[]): HTMLElement | null {
  const recs: ObjectRecord[] = [];
  for (const o of objs) {
    const rec = doc.records(o.id).find((r) => r.parametric);
    if (!rec) return null;
    recs.push(rec);
  }
  const first = recs[0];
  if (recs.some((r) => r.name !== first.name)) return null;
  const driver = pluginDriver(first.name);
  const lower = (r: ObjectRecord): Map<string, RecordField> => new Map(r.fields.map((f): [string, RecordField] => [f.name.toLowerCase(), f]));
  const maps = recs.map(lower);
  // the plug-in's own order and names where it has a layout, else the record's
  const layout = driver?.layout(() => {}, first);
  type Item = { field?: string; label: string; divider?: boolean };
  const order: Item[] = layout
    ? layout.flatMap((w): Item[] => (w.kind === "param" && w.field ? [{ field: w.field, label: w.label }] : w.kind === "divider" ? [{ label: w.label, divider: true }] : []))
    : first.fields.map((f): Item => ({ field: f.name, label: "" }));
  const rows: ListRow[] = [];
  let divider: HTMLElement | null = null;
  for (const item of order) {
    if (item.divider) {
      divider = h("div", { cls: "info-divider", text: item.label });
      continue;
    }
    const key = item.field!.toLowerCase();
    if (key.startsWith("__") || driver?.readOnly(item.field!)) continue;
    const fields = maps.map((m) => m.get(key));
    const f0 = fields[0];
    if (!f0 || fields.some((f) => !f || f.kind !== f0.kind)) continue;
    const name = f0.name;
    const label = item.label || driver?.label(name) || name;
    const same = new Set(fields.map((f) => String(f!.value))).size === 1;
    const control = sharedControl(doc, objs, recs, driver, f0, same);
    if (!control) continue;
    if (divider) {
      rows.push({ name: "", el: divider, internal: false });
      divider = null;
    }
    rows.push({ name: label, el: infoRow(f0.kind === "angle" ? `${label} °` : label, control), internal: false });
  }
  if (rows.length === 0) return null;
  // as with one object, a long list gets the filter box
  return section(ownLayout() ? "Parameters" : `Parameters: ${first.name}`, note("Shared by the selected objects: a change goes to all of them."), ...filterableList(rows, keptState(`shared/${first.name}`)));
}

/** The control for one shared parameter: its value when the objects agree (`same`), "Mixed" when they do not; null for a kind not edited here. */
function sharedControl(doc: VwxDocument, objs: readonly ObjectInfo[], recs: readonly ObjectRecord[], driver: PluginDriver | undefined, f: RecordField, same: boolean): HTMLElement | null {
  const units = doc.info.units;
  // every object takes the value, through the plug-in that draws it, in one undo step
  const set = (value: RecordValue): boolean =>
    tryEdit(`Set ${f.name}`, (s) =>
      s.batch(() => {
        objs.forEach((o, i) => {
          if (driver) driver.edit(o.id, { [f.name]: value });
          else s.setRecordField(o.id, recs[i].format, f.name, value);
        });
      }),
    );
  const choices = driver?.choices(f.name);
  const n = Number(f.value);
  if (choices?.length) return mixedSelect(choices, same ? String(f.value) : null, set);
  switch (f.kind) {
    case "boolean":
      return mixedCheck(same ? f.value === true : null, set);
    case "dimension":
      return mixedBox(formatLength(n, units), !same, (text) => {
        const mm = parseLength(text, units);
        return mm !== null && set(mm);
      });
    case "number":
    case "angle":
      return mixedBox(fmt(n), !same, (text) => Number.isFinite(Number(text)) && set(Number(text)));
    case "integer":
    case "color":
      return mixedBox(fmt(n), !same, (text) => Number.isInteger(Number(text)) && set(Number(text)));
    case "text":
    case "choice":
      return mixedBox(String(f.value), !same, set);
    case "class":
      return mixedSelect(doc.classes().map((c) => ({ value: c.name, label: c.name })), same ? String(f.value) : null, set);
    case "layer":
      return mixedSelect(doc.layers().filter((l) => l.kind === "design").map((l) => ({ value: l.name, label: l.name })), same ? String(f.value) : null, set);
    default:
      return null;
  }
}

/** The lights among the selection, when every selected object is one of the document's own (not plug-in or device) lights; else null. */
function sharedLight(doc: VwxDocument, objs: readonly ObjectInfo[]): HTMLElement | null {
  const all = doc.lights3d();
  const lights: Light3D[] = [];
  for (const o of objs) {
    const l = all.find((x) => x.id === o.id);
    if (!l || l.device || l.placedBy === "plugin") return null;
    lights.push(l);
  }
  const ids = lights.map((l) => l.id);
  const one = <T,>(pick: (l: Light3D) => T): T | null => {
    const v = pick(lights[0]);
    return lights.every((l) => pick(l) === v) ? v : null;
  };
  const set = (label: string, change: LightChange): boolean => tryEdit(label, (s) => s.batch(() => ids.forEach((id) => s.setLight(id, change))));
  const on = one((l) => l.on);
  const kind = one((l) => l.kind);
  const brightness = one((l) => Math.round(l.brightness * 1000) / 10);
  const colour = one((l) => l.color);
  const colourBox = h("input", { cls: "info-colour", value: colour ?? lights[0].color, attrs: { type: "color", "aria-label": "Light colour", title: colour === null ? "The lights differ in colour: choosing one sets them all" : "" } });
  colourBox.addEventListener("change", () => {
    if (!set("Light Colour", { color: colourBox.value })) colourBox.value = colour ?? lights[0].color;
  });
  const bright = mixedBox(brightness === null ? "" : fmt(brightness), brightness === null, (text) => Number.isFinite(Number(text)) && Number(text) >= 0 && set("Light Brightness", { brightness: Number(text) / 100 }));
  return section(
    "Light",
    h("label", { cls: "class-style-item" }, mixedCheck(on, (v) => set(v ? "Turn Light On" : "Turn Light Off", { on: v })), "On"),
    grid(
      field("Kind", mixedSelect(LIGHT_KINDS, kind, (v) => set("Light Kind", { kind: v as Light3D["kind"] }))),
      field("Brightness %", bright),
      field(colour === null ? "Colour (mixed)" : "Colour", colourBox),
    ),
  );
}

// ---- symbol ---------------------------------------------------------------

/**
 * A symbol instance: the definition it shows and a select to replace it with
 * another.
 */
function symbolSection(doc: VwxDocument, o: ObjectInfo): HTMLElement {
  const defs = symbolDefsOf(doc);
  const current = o.symbol ?? null;
  const name = defs.find((d) => d.index === current)?.name;
  const options: HTMLElement[] = [h("option", { text: "Choose a symbol…", disabled: true, attrs: { value: "" } })];
  for (const [folder, items] of groupByFolder(defs)) {
    const choices = items.map((d) => h("option", { text: d.name, attrs: { translate: "no", value: String(d.index) } }));
    if (folder === "") options.push(...choices);
    else options.push(h("optgroup", { attrs: { label: folder } }, ...choices));
  }
  const select = h("select", { cls: "select", attrs: { "aria-label": "Replace symbol" } }, ...options);
  select.value = current === null ? "" : String(current);
  select.addEventListener("change", () => {
    const index = Number(select.value);
    if (select.value === "" || index === current) return;
    attempt("Replace symbol", (s) => s.replaceSymbol([o.id], index));
  });
  return section(
    "Symbol",
    field("Definition", h("span", { cls: "value", text: name ?? "Not identified" })),
    field("Replace with", select),
  );
}

// ---- geometry -------------------------------------------------------------

function geometrySection(o: ObjectInfo): HTMLElement | null {
  const shape = o.shape;
  if (!shape) return null;
  const id = o.id;
  const apply = (label: string, next: NewShape): void => {
    attempt(label, (s) => s.setGeometry(id, next));
  };
  // a rounded rectangle is a rectangle with its corners: its outline is the arcs, so it takes the rectangle's section
  if (shape.roundRect) return rectSection(id, shape, apply);
  switch (shape.kind) {
    case "line":
      return lineSection(shape, apply);
    case "rect":
      return rectSection(id, shape, apply);
    case "arc":
      return arcSection(shape, apply);
    case "polygon":
    case "polyline":
      return vertexSection(id, shape, apply);
    case "text":
      return textSection(o, shape);
    case "image":
      return imageSection(id, shape);
    case "locus":
      return o.type === LOCUS3D ? locus3dSection(o) : locusSection(shape, apply);
    default:
      return null;
  }
}

/** an extrude's and a multiple extrude's record types */
const EXTRUDES: ReadonlySet<number> = new Set([24, 38]);

/**
 * An extrude's or a multiple extrude's footprint in plan, from its lower left corner, and its bottom
 * and height above its layer. The footprint moves and stretches (moveObjects, transformObjects) and
 * the bottom raises or lowers it (moveObjects3D); the edit session has no way to set an extrusion's
 * height, so Height is shown, not set.
 */
function extrudeSection(doc: VwxDocument, o: ObjectInfo): HTMLElement | null {
  const bb = o.bounds;
  const heights = EXTRUDES.has(o.type) ? doc.heightsOf(o.id) : null;
  if (!bb || !heights) return null;
  const id = o.id;
  const width = bb.x1 - bb.x0;
  const depth = bb.y1 - bb.y0;
  // stretched from the footprint's lower left corner, which stays put
  const stretch = (kx: number, ky: number): boolean =>
    tryEdit("Resize extrude", (s) => s.transformObjects([id], { a: kx, b: 0, c: 0, d: ky, e: bb.x0 * (1 - kx), f: bb.y0 * (1 - ky) }));
  return section(
    "Geometry",
    grid(
      field("X", lengthInput(bb.x0, (x) => moveObjects([id], x - bb.x0, 0))),
      field("Y", lengthInput(bb.y0, (y) => moveObjects([id], 0, y - bb.y0))),
      field("Width", committedLength(width, (v) => v > 0 && width > 0 && stretch(v / width, 1))),
      field("Depth", committedLength(depth, (v) => v > 0 && depth > 0 && stretch(1, v / depth))),
      field("Bottom", committedLength(heights.min, (z) => tryEdit("Move extrude", (s) => s.moveObjects3D([id], 0, 0, z - heights.min)))),
      field("Height", readOnly(formatLength(heights.max - heights.min, doc.info.units))),
    ),
  );
}

// ---- vertices -------------------------------------------------------------

/** the vertex Object Info last showed, so it stays shown while the palette is rebuilt after an edit */
let shownVertex: { readonly id: string; readonly index: number } | null = null;

/** The right-click menu's Select Vertex in Object Info Palette: the vertex `index` of `id` shown on the Shape tab. */
export function showVertexInObjectInfo(id: string, index: number): void {
  shownVertex = { id, index };
  showTab("oip", "shape");
  store.emit("selection");
}

const VERTEX_KINDS: readonly { value: VertexKind; label: string }[] = [
  { value: "corner", label: "Corner" },
  { value: "bezier", label: "Bezier" },
  { value: "cubic", label: "Cubic" },
  { value: "arc", label: "Arc" },
  { value: "through", label: "Point on Arc" },
];

interface EditVertex {
  readonly p: Pt;
  readonly kind: VertexKind;
  readonly radius: number;
}

/**
 * A polygon's or polyline's vertices, one at a time (◀ ▶ step through them): its position, a
 * polyline vertex's kind and an arc vertex's radius, adding a vertex after it, deleting it, and
 * whether the outline is closed. A polyline's own vertices are edited, not its drawn curve.
 */
function vertexSection(id: string, shape: Shape, apply: (label: string, next: NewShape) => void): HTMLElement | null {
  const poly = shape.kind === "polyline";
  const verts: EditVertex[] =
    poly && shape.vertices
      ? shape.vertices.map((v) => ({ ...v }))
      : shape.points.map((p) => ({ p, kind: "corner" as const, radius: 0 }));
  const n = verts.length;
  if (n < 2) return null;
  const closed = shape.closed;
  const minimum = closed ? 3 : 2;
  let index = shownVertex?.id === id ? Math.min(shownVertex.index, n - 1) : 0;
  const write = (label: string, next: readonly EditVertex[], nextClosed = closed): void => {
    const points = next.map((v) => v.p);
    apply(
      label,
      poly
        ? { kind: "polyline", points, closed: nextClosed, vertices: next.map((v) => v.kind), radii: next.map((v) => v.radius) }
        : { kind: "polygon", points, closed: nextClosed },
    );
  };
  const replace = (label: string, i: number, v: Partial<EditVertex>): void =>
    write(label, verts.map((w, k) => (k === i ? { ...w, ...v } : w)));

  const body = h("div", { cls: "vertex-body" });
  const render = (): void => {
    shownVertex = { id, index };
    store.editVertex = shownVertex;
    store.emit("view");
    const v = verts[index];
    const step = (by: number, label: string, glyph: string): HTMLButtonElement => {
      const b = h("button", { cls: "btn small vertex-step", text: glyph, attrs: { type: "button", "aria-label": label, title: label } });
      b.addEventListener("click", () => {
        index = (index + by + n) % n;
        render();
      });
      return b;
    };
    const fields: HTMLElement[] = [
      field("X",lengthInput(v.p.x, (x) => replace("Move vertex", index, { p: { x, y: v.p.y } }))),
      field("Y",lengthInput(v.p.y, (y) => replace("Move vertex", index, { p: { x: v.p.x, y } }))),
    ];
    if (poly) {
      fields.push(field("Type", selectInput(VERTEX_KINDS, v.kind, (k) => replace("Vertex type", index, { kind: k as VertexKind, radius: 0 }))));
      if (v.kind === "arc") {
        // 0 rounds the corner as much as fits
        fields.push(field("Radius", lengthInput(v.radius, (r) => replace("Vertex radius", index, { radius: Math.max(0, r) }))));
      }
    }
    const add = h("button", { cls: "btn small", text: "Add", attrs: { type: "button", title: "Add a vertex half way to the next" } });
    add.addEventListener("click", () => {
      // half way to the next vertex; after an open outline's last, half way back from it
      const last = !closed && index === n - 1;
      const at = last ? index - 1 : index;
      const a = verts[at].p;
      const b = verts[(at + 1) % n].p;
      const mid: EditVertex = { p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, kind: "corner", radius: 0 };
      shownVertex = { id, index: at + 1 };
      write("Add vertex", [...verts.slice(0, at + 1), mid, ...verts.slice(at + 1)]);
    });
    const del = h("button", { cls: "btn small", text: "Delete", attrs: { type: "button", title: "Delete this vertex" } });
    del.disabled = n <= minimum;
    del.addEventListener("click", () => {
      shownVertex = { id, index: Math.max(0, index - 1) };
      write("Delete vertex", verts.filter((_, k) => k !== index));
    });
    const closedBox = h("input", { attrs: { type: "checkbox", "aria-label": "Closed" } });
    closedBox.checked = closed;
    closedBox.disabled = !closed && n < 3;
    closedBox.addEventListener("change", () => write(closedBox.checked ? "Close outline" : "Open outline", verts, closedBox.checked));
    body.replaceChildren(
      h(
        "div",
        { cls: "vertex-nav" },
        step(-1, "Previous vertex", "◀"),
        h("span", { cls: "value", text: `Vertex ${index + 1} of ${n}` }),
        step(1, "Next vertex", "▶"),
      ),
      grid(...fields),
      h(
        "div",
        { cls: "vertex-actions" },
        h("label", { cls: "class-style-item" }, closedBox, "Closed"),
        h("span", { cls: "vertex-buttons" }, add, del),
      ),
    );
  };
  render();
  return section("Geometry", body, moveRow([id]));
}

function lineSection(shape: Shape, apply: (label: string, next: NewShape) => void): HTMLElement | null {
  if (shape.points.length < 2) return null;
  const a = shape.points[0];
  const b = shape.points[1];
  return section(
    "Geometry",
    grid(
      field("Start X",lengthInput(a.x, (v) => apply("Edit line", { kind: "line", a: { x: v, y: a.y }, b }))),
      field("Start Y",lengthInput(a.y, (v) => apply("Edit line", { kind: "line", a: { x: a.x, y: v }, b }))),
      field("End X",lengthInput(b.x, (v) => apply("Edit line", { kind: "line", a, b: { x: v, y: b.y } }))),
      field("End Y",lengthInput(b.y, (v) => apply("Edit line", { kind: "line", a, b: { x: b.x, y: v } }))),
    ),
  );
}

/** A 3D locus's X, Y and Z, its Z above the layer as a new one's is. */
function locus3dSection(o: ObjectInfo): HTMLElement | null {
  const s = store.session;
  const q = s?.curvePoints(o.id)?.points[0];
  if (!s || !q) return null;
  const base = s.doc.layers().find((l) => l.id === o.layerId)?.elevation ?? 0;
  const move = (dx: number, dy: number, dz: number): boolean => tryEdit("Edit 3D locus", (e) => e.moveObjects3D([o.id], dx, dy, dz));
  return section(
    "Geometry",
    grid(
      field("X",committedLength(q[0], (v) => move(v - q[0], 0, 0))),
      field("Y",committedLength(q[1], (v) => move(0, v - q[1], 0))),
      field("Z",committedLength(q[2] - base, (v) => move(0, 0, v + base - q[2]))),
    ),
  );
}

function locusSection(shape: Shape, apply: (label: string, next: NewShape) => void): HTMLElement | null {
  const p = shape.points[0];
  if (!p) return null;
  return section(
    "Geometry",
    grid(
      field("X",lengthInput(p.x, (v) => apply("Edit locus", { kind: "locus", at: { x: v, y: p.y } }))),
      field("Y",lengthInput(p.y, (v) => apply("Edit locus", { kind: "locus", at: { x: p.x, y: v } }))),
    ),
  );
}

function rectSection(id: string, shape: Shape, apply: (label: string, next: NewShape) => void): HTMLElement | null {
  const bb = shape.bbox ?? bboxOfPoints(shape.points);
  // a rounded rectangle's points are its outline, so its frame's corners come from roundRect
  const rr = shape.roundRect ?? null;
  const [p0, p1, , p3] = rr ? rr.corners : shape.points;
  if (!bb || !p0 || !p1 || !p3) return null;
  // the frame: corners run counter-clockwise from the rectangle's own origin
  const w = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const hgt = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const angle = (Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI;
  const turned = Math.abs(angle) > 1e-9;
  const centre = { x: (bb.x0 + bb.x1) / 2, y: (bb.y0 + bb.y1) / 2 };
  const set = (x0: number, y0: number, x1: number, y1: number): void => {
    if (!rr) {
      apply("Edit rectangle", { kind: "rect", x0, y0, x1, y1 });
      return;
    }
    // the new size takes the diameters its corner type gives it; the file keeps them as radii
    const d = diametersAfterResize(id, 2 * rr.rx, 2 * rr.ry, x1 - x0, y1 - y0);
    apply("Edit rectangle", { kind: "roundrect", x0, y0, x1, y1, rx: d.x / 2, ry: d.y / 2 });
  };
  const transform = (label: string, m: Affine): void => {
    attempt(label, (s) => s.transformObjects([id], m));
  };
  // turned rectangles are resized along their own axes, keeping the origin corner
  const stretch = (axis: Pt, k: number): Affine => {
    const t = k - 1;
    const a = 1 + t * axis.x * axis.x;
    const b = t * axis.x * axis.y;
    const d = 1 + t * axis.y * axis.y;
    return { a, b, c: b, d, e: p0.x - (a * p0.x + b * p0.y), f: p0.y - (b * p0.x + d * p0.y) };
  };
  const u = { x: (p1.x - p0.x) / w, y: (p1.y - p0.y) / w };
  const v = { x: (p3.x - p0.x) / hgt, y: (p3.y - p0.y) / hgt };
  const positive = (fn: (v: number) => void) => (v: number) => {
    if (v > 0) fn(v);
  };
  return section(
    "Geometry",
    grid(
      field("X",lengthInput(bb.x0, (x) => moveObjects([id], x - bb.x0, 0))),
      field("Y",lengthInput(bb.y0, (y) => moveObjects([id], 0, y - bb.y0))),
      field(
        "Width",
        lengthInput(
          w,
          positive((x) => (turned ? transform("Edit rectangle", stretch(u, x / w)) : set(bb.x0, bb.y0, bb.x0 + x, bb.y1))),
        ),
      ),
      field(
        "Height",
        lengthInput(
          hgt,
          positive((y) => (turned ? transform("Edit rectangle", stretch(v, y / hgt)) : set(bb.x0, bb.y0, bb.x1, bb.y0 + y))),
        ),
      ),
      field("Rotation °",numberInput(angle, (deg) => transform("Rotate rectangle", rotationAbout(centre, deg - angle)))),
      ...(rr ? cornerFields(id, rr, w, hgt) : []),
    ),
  );
}

/**
 * Corner Type, Diam X and Diam Y of a rounded rectangle, as Vectorworks shows them. Symmetrical
 * keeps the two diameters equal (Diam Y is then disabled), Proportional keeps them as fractions of the
 * sides, Unconstrained lets them differ. Each change is one undo step; the corner type itself is
 * kept for this session only (roundRectCorners.ts).
 */
function cornerFields(id: string, rr: { rx: number; ry: number }, w: number, h: number): HTMLElement[] {
  const dx = 2 * rr.rx;
  const dy = 2 * rr.ry;
  const type = cornerTypeOf(id, dx, dy);
  const write = (x: number, y: number): boolean => tryEdit("Change corner diameter", (s) => s.setRoundRectDiameters(id, x, y));
  const pick = (value: CornerType): void => {
    if (value === type) return;
    // Symmetrical makes the diameters one value, which the file keeps as it is; a choice of the other two is kept for this session only
    const symmetrical = value === "symmetrical";
    const needsWrite = symmetrical && !sameDiameters(dx, dy);
    chooseCornerType(id, value, dx, dy, w, h);
    if (needsWrite) {
      const d = clampDiameter(dx, Math.min(w, h));
      tryEdit("Change corner type", (s) => s.setRoundRectDiameters(id, d, d));
    }
    store.emit("attrs");
  };
  const xInput = committedLength(dx, (v) => {
    const d = diametersForEdit(id, "x", v, dx, dy, w, h);
    return write(d.x, d.y);
  });
  const yInput = committedLength(dy, (v) => {
    const d = diametersForEdit(id, "y", v, dx, dy, w, h);
    return write(d.x, d.y);
  });
  yInput.disabled = type === "symmetrical";
  const select = selectInput(CORNER_TYPES, type, (v) => pick(v as CornerType));
  return [wide(field("Corner Type", select)), field("Diam X", xInput), field("Diam Y", yInput)];
}

/** Counter-clockwise rotation by `deg` about `c`. */
function rotationAbout(c: Pt, deg: number): Affine {
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return { a: cos, b: sin, c: -sin, d: cos, e: c.x - cos * c.x + sin * c.y, f: c.y - sin * c.x - cos * c.y };
}

function arcSection(shape: Shape, apply: (label: string, next: NewShape) => void): HTMLElement | null {
  const c = shape.center;
  const r = shape.rx;
  if (!c || r === undefined) return null;
  const ry = shape.ry ?? r;
  const startAngle = shape.startAngle ?? 0;
  const sweepAngle = shape.sweepAngle ?? 360;
  // an ellipse or elliptical arc has an x and a y radius and keeps radiusY on every edit; a circle keeps its one radius
  const elliptic = ry !== r;
  const set = (center: Pt, radius: number, radiusY: number): void => {
    const next: NewShape = elliptic
      ? { kind: "arc", center, radius, radiusY, startAngle, sweepAngle }
      : { kind: "arc", center, radius, startAngle, sweepAngle };
    apply(elliptic ? "Edit ellipse" : "Edit arc", next);
  };
  const radii = elliptic
    ? [
        field(
          "Radius X",
          lengthInput(r, (v) => {
            if (v > 0) set(c, v, ry);
          }),
        ),
        field(
          "Radius Y",
          lengthInput(ry, (v) => {
            if (v > 0) set(c, r, v);
          }),
        ),
      ]
    : [
        field(
          "Radius",
          lengthInput(r, (v) => {
            if (v > 0) set(c, v, v);
          }),
        ),
      ];
  return section(
    "Geometry",
    grid(
      field("Centre X",lengthInput(c.x, (v) => set({ x: v, y: c.y }, r, ry))),
      field("Centre Y",lengthInput(c.y, (v) => set({ x: c.x, y: v }, r, ry))),
      ...radii,
    ),
  );
}

/**
 * Measurements of a single object, read-only: length of a line or open chain,
 * area and perimeter of a closed shape, length and radius of an arc. Shown in
 * the document's units.
 */
function measurementSection(doc: VwxDocument, o: ObjectInfo): HTMLElement | null {
  const m = o.shape ? measureShape(o.shape) : null;
  if (!m) return null;
  const units = doc.info.units;
  const row = (label: string, text: string): HTMLElement => field(label, h("span", { cls: "value", text }));
  const rows: HTMLElement[] = [];
  switch (m.kind) {
    case "length":
      rows.push(row("Length", formatLength(m.length, units)));
      break;
    case "closed":
      rows.push(row("Area", formatArea(m.area, units)), row("Perimeter", formatLength(m.perimeter, units)));
      break;
    case "arc":
      rows.push(row("Arc length", formatLength(m.length, units)));
      // an elliptical arc has two radii, so it shows none
      if (m.radius !== null) rows.push(row("Radius", formatLength(m.radius, units)));
      break;
  }
  return section("Measurements", grid(...rows));
}

/**
 * Totals over several selected objects: the area and perimeter of the closed ones, the length of
 * the open ones and arcs. A "Measured" row says how many counted when only some did; null when
 * none can be measured.
 */
function measurementTotals(doc: VwxDocument, objs: readonly ObjectInfo[]): HTMLElement | null {
  const f = factsFor(objs);
  const t = (f.totals ??= measureTotals(objs.map((o) => o.shape)));
  if (t.measured === 0) return null;
  const units = doc.info.units;
  const row = (label: string, text: string): HTMLElement => field(label, h("span", { cls: "value", text }));
  const rows: HTMLElement[] = [];
  if (t.area !== null && t.perimeter !== null) rows.push(row("Area", formatArea(t.area, units)), row("Perimeter", formatLength(t.perimeter, units)));
  if (t.length !== null) rows.push(row("Length", formatLength(t.length, units)));
  if (t.measured < t.total) rows.push(row("Measured", `${t.measured} of ${t.total}`));
  return section("Measurements", grid(...rows));
}

function textSection(o: ObjectInfo, shape: Shape): HTMLElement {
  const id = o.id;
  const original = shape.text ?? "";
  const content = h("textarea", {
    cls: "text-content",
    value: original,
    attrs: { rows: "3", "aria-label": "Text content" },
  });
  content.addEventListener("change", () => {
    if (content.value !== original) attempt("Edit text", (s) => s.setText(id, content.value));
  });
  content.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) content.blur();
  });
  // a linked text's string is its parameter's value (textFields.ts): it is shown, not typed
  const doc = store.session?.doc;
  const link = doc ? linkOf(doc, id) : null;
  if (link) content.disabled = true;
  // a text in a title block, or in the layout being edited, takes its data as Title Block Data (titleBlockLayout.ts)
  const editing = store.symbolEdit && store.symbolEdit.index >= 0 ? store.symbolEdit.index : null;
  const titleBlock = !!doc && inTitleBlock(doc, id, editing);
  const style = (label: string, next: TextStyle): void => {
    attempt(label, (s) => s.setTextStyle([id], next));
  };
  const scale = layerInfo(o.layerId)?.scale || 1;
  const size = shape.textSize;
  const at = shape.anchor;
  const angle = Math.round((shape.textAngle ?? 0) * 1e4) / 1e4;
  const font = fontOf(o);
  const { own, common } = fontChoices();
  const fonts = [
    ...(font ? [] : [{ value: "", label: "Unknown font", disabled: true }]),
    ...[...own, ...common].map((f) => ({ value: f, label: f })),
    ...installedFontOption(),
  ];
  const styles = textStyles();
  const byClass = followClassStyle(o);
  const styleOptions = [
    { value: "0", label: "Unstyled" },
    ...(byClass || shape.textStyle === TEXT_STYLE_BY_CLASS ? [{ value: String(TEXT_STYLE_BY_CLASS), label: "Class text style", disabled: !byClass }] : []),
    ...(shape.textStyle && shape.textStyle !== TEXT_STYLE_BY_CLASS && !styles.some((r) => r.index === shape.textStyle)
      ? [{ value: String(shape.textStyle), label: "Unknown style", disabled: true }]
      : []),
    ...styles.map((r) => ({ value: String(r.index), label: r.name })),
  ];
  const flag = (label: string, on: boolean, next: (v: boolean) => TextStyle): HTMLElement =>
    infoRow(label, checkBox(on, (v) => attempt(`${label} text`, (s) => s.setTextStyle([id], next(v))) !== null));
  const main = section(
    titleBlock ? "Text in Title Block" : "Text",
    field("Content", content),
    ...(titleBlock
      ? []
      : [
          wide(
            field(
              "Link",
              selectInput(
                [{ value: "none", label: "None" }, ...PARAMETERS.map((p) => ({ value: p.key, label: p.key }))],
                link ?? "none",
                (v) => {
                  attempt("Link text", (s) => s.batch(() => setTextLink(s, id, v === "none" ? null : v, linkPlace())));
                },
              ),
            ),
          ),
        ]),
    ...(size
      ? [
          ...(styles.length > 0 || shape.textStyle || byClass
            ? [
                wide(
                  field(
                    "Text style",
                    selectInput(styleOptions, String(shape.textStyle ?? 0), (v) =>
                      style("Text style", (Number(v) === TEXT_STYLE_BY_CLASS && byClass) || followStyle(styles.find((r) => r.index === Number(v)) ?? null, o.layerId)),
                    ),
                  ),
                ),
              ]
            : []),
          wide(field("Font", selectInput(fonts, font ?? "", (v) => (v === INSTALLED_FONT ? void chooseInstalledFonts() : style("Text font", { font: v }))))),
          grid(
            flag("Bold", !!shape.bold, (bold) => ({ bold })),
            flag("Italic", !!shape.italic, (italic) => ({ italic })),
          ),
          flag("Underline", !!shape.underline, (underline) => ({ underline })),
          grid(
            field(
              "Size pt",
              numberInput(size / (MM_PER_PT * scale), (v) => {
                if (v > 0) style("Text size", { size: v * MM_PER_PT * scale });
              }),
            ),
            field("Rotation °",numberInput(angle, (v) => style("Rotate text", { angle: v }))),
          ),
          grid(
            field("Align", selectInput(H_ALIGN, String(shape.hAlign ?? 1), (v) => style("Justify text", { hAlign: Number(v) }))),
            field("Vertical", selectInput(V_ALIGN, String(shape.vAlign ?? 1), (v) => style("Align text", { vAlign: Number(v) }))),
          ),
        ]
      : []),
    ...(at
      ? [
          grid(
            field("X",lengthInput(at.x, (v) => moveObjects([id], v - at.x, 0))),
            field("Y",lengthInput(at.y, (v) => moveObjects([id], 0, v - at.y))),
          ),
        ]
      : []),
  );
  return titleBlock ? h("div", {}, main, titleBlockData(id, link)) : main;
}

/** Where the text being linked is while a symbol or a viewport's annotations are being edited (textFields.ts). */
function linkPlace(): LinkPlace | undefined {
  const e = store.symbolEdit;
  if (!e) return undefined;
  return e.viewport ? { sheet: store.session?.doc.object(e.viewport)?.layerId ?? null } : "definition";
}

/** Title Block Data: a text in a title block is a link value, not linked, or the Drawing Stamp; a link value takes a parameter. */
function titleBlockData(id: string, link: string | null): HTMLElement {
  const type = link === null ? "none" : link === DRAWING_STAMP ? "stamp" : "link";
  const dataType = selectInput(
    [
      { value: "link", label: "Link Value" },
      { value: "none", label: "Not Link" },
      { value: "stamp", label: "Drawing Stamp" },
    ],
    type,
    (v) => {
      attempt("Title Block Data", (s) => s.batch(() => setTextLink(s, id, v === "none" ? null : v === "stamp" ? DRAWING_STAMP : PARAMETERS[0].key, linkPlace())));
    },
  );
  const rows: HTMLElement[] = [field("Data Type", dataType)];
  if (type === "link") {
    rows.push(
      wide(
        field(
          "Parameter",
          selectInput(
            PARAMETERS.map((p) => ({ value: p.key, label: p.key })),
            link ?? PARAMETERS[0].key,
            (v) => {
              attempt("Title Block Data", (s) => s.batch(() => setTextLink(s, id, v, linkPlace())));
            },
          ),
        ),
      ),
    );
  }
  return section("Title Block Data", ...rows);
}

function imageSection(id: string, shape: Shape): HTMLElement {
  const bb = shape.bbox;
  return section(
    "Image",
    field("Type", h("span", { cls: "value", text: shape.imageMime ?? "unknown" })),
    ...(bb
      ? [
          grid(
            field("X",lengthInput(bb.x0, (v) => moveObjects([id], v - bb.x0, 0))),
            field("Y",lengthInput(bb.y1, (v) => moveObjects([id], 0, v - bb.y1))),
          ),
        ]
      : []),
    ...(shape.image || shape.heldImage ? [imageEffectsButton(id)] : []),
  );
}

/** Image Effects…: the dialog for the selected images, this one among them. */
function imageEffectsButton(id: string): HTMLElement {
  const btn = h("button", { cls: "btn small", text: "Image Effects…", attrs: { type: "button", title: "Exposure, contrast, colour and blur" } });
  btn.addEventListener("click", () => void import("../imageEffects.ts").then((m) => m.editImageEffectsDialog(id)));
  return h("div", { cls: "row-end" }, btn);
}

// ---- viewports and records ------------------------------------------------

interface Choice {
  value: string;
  label: string;
  disabled?: boolean;
}

/** A list with more rows than this (not counting internal fields) gets a filter box. */
const FILTER_MIN = 15;
const VISIBILITY: readonly Choice[] = [
  { value: "visible", label: "Visible" },
  { value: "grayed", label: "Grayed" },
  { value: "hidden", label: "Hidden" },
];

/**
 * UI state kept across repaints, per object: which folds are open and what the filter and internal-field
 * boxes hold. Every edit repaints the panel, so without this a fold would close after each change.
 */
interface Kept {
  open?: boolean;
  filter?: string;
  internal?: boolean;
}
const kept = new Map<string, Kept>();
/** The session `kept` belongs to: a different file starts with no saved state. */
let keptSession = markOf(null);

function keptState(key: string): Kept {
  let state = kept.get(key);
  if (!state) {
    state = {};
    kept.set(key, state);
  }
  return state;
}

/** A row of a list: its name (what the filter matches), its element, and whether it is an internal field. */
interface ListRow {
  name: string;
  el: HTMLElement;
  internal: boolean;
}

/** What a record's field controls need: the object and format to edit, and the names a class or layer can take. */
interface RecordCtx {
  doc: VwxDocument;
  id: string;
  format: number;
  classNames: string[];
  layerNames: string[];
  /** the installed plug-in that draws the object, for its parameters' record */
  driver?: PluginDriver;
}

/** Runs an edit through attempt(). False when it failed; attempt() has shown the reason. */
function tryEdit(label: string, fn: (s: EditSession) => void): boolean {
  return attempt(label, fn) !== null;
}

/** A number input that goes back to `value` when `commit` refuses the new one (a bad value, or a failed edit). */
function committedNumber(value: number, commit: (v: number) => boolean): HTMLInputElement {
  const input = numberInput(value, (v) => {
    if (!commit(v)) input.value = fmt(value);
  });
  return input;
}

/** A length input that goes back to `mm` when `commit` refuses the new one. */
function committedLength(mm: number, commit: (mm: number) => boolean): HTMLInputElement {
  const input = lengthInput(mm, (v) => {
    if (!commit(v)) input.value = formatLength(mm, store.session?.doc.info.units);
  });
  return input;
}

/** A text input that commits on change and goes back to `value` when `commit` refuses. */
function committedText(value: string, commit: (v: string) => boolean): HTMLInputElement {
  const input = h("input", { cls: "info-text", value, attrs: { type: "text" } });
  input.addEventListener("change", () => {
    if (input.value !== value && !commit(input.value)) input.value = value;
  });
  return input;
}

let suggestionLists = 0;

/** A text field offering `suggestions` in a list it drops down (any other text is still typed): the field and its list in one wrapper. */
function withSuggestions(input: HTMLInputElement, suggestions: readonly (string | Choice)[]): HTMLElement {
  const id = `info-suggest-${++suggestionLists}`;
  input.setAttribute("list", id);
  const list = h("datalist", { attrs: { id } }, ...suggestions.map((s) => (typeof s === "string" ? h("option", { value: s }) : h("option", { value: s.value, attrs: { label: s.label } }))));
  return h("span", { cls: "info-suggest" }, input, list);
}

/** Shows what a field's value means beside it: its colour as a chip, or the word for none in place of a 0 (Rodeo's own layout). */
function showMeaning(row: HTMLElement, meaning: FieldMeaning | undefined): void {
  const input = row.querySelector("input");
  if (!meaning || !input || !ownLayout()) return;
  if (meaning.none) {
    input.value = "";
    input.placeholder = meaning.none;
  }
  if (meaning.colour) {
    const chip = h("span", { cls: "info-chip", attrs: { "aria-hidden": "true" } });
    chip.style.background = meaning.colour;
    row.classList.add("has-chip");
    row.append(chip);
    if (meaning.name) row.title = meaning.name;
  }
}

/** A select that goes back to `current` when `commit` refuses the new choice. */
function committedSelect(
  options: readonly Choice[],
  current: string,
  commit: (v: string) => boolean,
): HTMLSelectElement {
  const sel = selectInput(options, current, (v) => {
    if (!commit(v)) sel.value = current;
  });
  return sel;
}

/** A select of names. The current value is listed even when it is not one of them. */
function nameSelect(names: readonly string[], current: string, commit: (v: string) => boolean): HTMLSelectElement {
  const all = names.includes(current) ? names : [current, ...names];
  return committedSelect(
    all.map((n) => ({ value: n, label: n })),
    current,
    commit,
  );
}

function visibilitySelect(current: Visibility, commit: (v: Visibility) => boolean): HTMLSelectElement {
  return committedSelect(VISIBILITY, current, (v) => commit(v as Visibility));
}

function readOnly(text: string): HTMLElement {
  return h("span", { cls: "value", text });
}

/** "Layers (4 of 42 visible)", plus how many rows a filter leaves when it hides some. */
function countText(title: string, visible: number, total: number, listed: number): string {
  const filtered = listed === total ? "" : `, ${listed} listed`;
  return `${title} (${visible} of ${total} visible${filtered})`;
}

/**
 * Rows under a filter box and a "Show internal fields" box (when `internal` is set). Typing hides the rows
 * whose names lack the text, and internal rows stay hidden until their box is ticked. Rows are shown and
 * hidden, never rebuilt. `report` gets the number of rows still shown after each change.
 */
function filterableList(
  rows: readonly ListRow[],
  saved: Kept,
  opts: { internal?: boolean; report?: (shown: number) => void } = {},
): Node[] {
  const filter = h("input", {
    cls: "search info-filter",
    value: saved.filter ?? "",
    attrs: { type: "search", placeholder: "Filter by name", "aria-label": "Filter by name" },
  });
  const box = opts.internal ? h("input", { attrs: { type: "checkbox" }, checked: saved.internal === true }) : null;
  const apply = (): void => {
    const q = filter.value.trim().toLowerCase();
    const internal = box?.checked === true;
    let shown = 0;
    for (const r of rows) {
      const on = (internal || !r.internal) && r.name.toLowerCase().includes(q);
      r.el.hidden = !on;
      if (on) shown++;
    }
    saved.filter = filter.value;
    if (box) saved.internal = box.checked;
    opts.report?.(shown);
  };
  filter.addEventListener("input", apply);
  box?.addEventListener("change", apply);
  apply();
  const out: Node[] = [];
  if (rows.filter((r) => !r.internal).length > FILTER_MIN) out.push(filter);
  if (box) out.push(h("label", { cls: "info-check" }, box, h("span", { text: "Show internal fields" })));
  out.push(...rows.map((r) => r.el));
  return out;
}

/**
 * A collapsible block under `summary`, open state kept across repaints. `fill` runs the first time the block
 * is open, so a record's rows are only built once they are shown.
 */
function fold(key: string, summary: HTMLElement, fill: () => Node[]): HTMLElement {
  const saved = keptState(key);
  const body = h("div", { cls: "info-fold-body" });
  let filled = false;
  const fillOnce = (): void => {
    if (filled) return;
    filled = true;
    body.append(...fill());
  };
  const details = h("details", { cls: "info-fold" }, summary, body);
  details.open = saved.open === true;
  details.addEventListener("toggle", () => {
    saved.open = details.open;
    if (details.open) fillOnce();
  });
  if (details.open) fillOnce();
  return details;
}

function visibleCount(entries: readonly { visibility: Visibility }[]): number {
  return entries.filter((e) => e.visibility !== "hidden").length;
}

/**
 * A sheet viewport: its scale, its crop box on the sheet, and how it shows each design layer and class.
 * Edits go through the viewport setters; a value the core refuses goes back to what it was.
 */
function viewportSection(doc: VwxDocument, id: string, vp: ViewportInfo): HTMLElement {
  // the edges of its crop, which an edit stretches to; its box when it has none
  const box = vp.crop ? clipOf(vp.crop) : vp.box;
  const resize = (s: EditSession, to: BBox): void => {
    if (!vp.crop) return s.setViewportBox(id, to);
    if (!(to.x1 > to.x0 && to.y1 > to.y0)) throw new Error("the box must have a positive width and height");
    const across = (to.x1 - to.x0) / (box.x1 - box.x0);
    const up = (to.y1 - to.y0) / (box.y1 - box.y0);
    s.setViewportCrop(id, vp.crop.map((p) => ({ x: to.x0 + (p.x - box.x0) * across, y: to.y0 + (p.y - box.y0) * up })));
  };
  const edge = (label: string, mm: number, next: (v: number) => BBox): HTMLElement =>
    field(label, committedLength(mm, (v) => tryEdit("Set viewport box", (s) => resize(s, next(v)))));
  const scale = committedNumber(vp.scale, (v) => tryEdit("Set viewport scale", (s) => s.setViewportScale(id, v)));

  const layerRows: ListRow[] = vp.layers.map((l) => ({
    name: l.name,
    el: infoRow(
      l.name,
      visibilitySelect(l.visibility, (v) => tryEdit("Set layer visibility", (s) => s.setViewportLayer(id, l.id, v))),
      "info-row-vp",
    ),
    internal: false,
  }));
  const layerSummary = h("summary");
  const layerNodes = filterableList(layerRows, keptState(`${id}/layers`), {
    report: (shown) => {
      layerSummary.textContent = countText("Layers", visibleCount(vp.layers), layerRows.length, shown);
    },
  });

  // a viewport lists only the classes it overrides; the rest of the document's classes can be added
  const names = new Map(doc.classes().map((c): [number, string] => [c.index, c.name]));
  const graphics = graphicsOf(doc, id);
  const classRows: ListRow[] = vp.classes.map((c) => {
    const name = names.get(c.index) ?? `Class #${c.index}`;
    const graphic = graphics.get(c.index);
    const style = h("button", {
      cls: `btn small${graphic ? " vp-set" : ""}`,
      text: "Style",
      attrs: { type: "button", title: graphic ? `${name}: overridden in this viewport` : `${name}: colours, weight and opacity here` },
    });
    style.addEventListener("click", () => void import("../viewportGraphicsDialog.ts").then((m) => m.classGraphicsDialog(id, c.index, name)));
    return {
      name,
      el: infoRow(
        name,
        h(
          "span",
          { cls: "info-vis-pair" },
          visibilitySelect(c.visibility, (v) => tryEdit("Set class visibility", (s) => s.setViewportClass(id, c.index, v))),
          style,
        ),
        "info-row-vp",
      ),
      internal: false,
    };
  });
  const classSummary = h("summary");
  const classNodes = filterableList(classRows, keptState(`${id}/classes`), {
    report: (shown) => {
      classSummary.textContent = countText("Classes", visibleCount(vp.classes), classRows.length, shown);
    },
  });
  const listed = new Set(vp.classes.map((c) => c.index));
  const unlisted = classOptions(doc).filter((o) => !listed.has(Number(o.value)));
  const add: Node[] =
    unlisted.length === 0
      ? []
      : [
          field(
            "Add override",
            committedSelect(
              [{ value: "", label: "Choose a class…", disabled: true }, ...unlisted],
              "",
              (v) => tryEdit("Add class override", (s) => s.setViewportClass(id, Number(v), "visible")),
            ),
          ),
        ];

  return section(
    "Viewport",
    ...(vp.plan
      ? []
      : [
        ]),
    field("Scale", h("span", { cls: "scale-field" }, h("span", { text: "1:" }), scale)),
    grid(
      edge("Left", box.x0, (v) => ({ ...box, x0: v })),
      edge("Bottom", box.y0, (v) => ({ ...box, y0: v })),
      edge("Right", box.x1, (v) => ({ ...box, x1: v })),
      edge("Top", box.y1, (v) => ({ ...box, y1: v })),
    ),
    infoRow("Crop Visible", checkBox(cropVisible(doc, id), (on) => tryEdit("Crop Visible", (s) => s.batch(() => setCropVisible(s, id, on))))),
    fold(`${id}/layers`, layerSummary, () => layerNodes),
    fold(`${id}/classes`, classSummary, () => [...classNodes, ...add]),
  );
}

/**
 * A record of an object (a plug-in's parameters, or an attached record) as a section. The first parametric
 * record stays open; the others fold away under their title.
 */
function recordPanel(doc: VwxDocument, id: string, rec: ObjectRecord, primary: boolean): HTMLElement {
  const key = `${id}/${rec.format}`;
  const title = rec.parametric ? (ownLayout() ? "Parameters" : `Parameters: ${rec.name}`) : `Record: ${rec.name}`;
  const body = (): Node[] => recordBody(doc, id, rec, keptState(key));
  const driver = primary && rec.parametric ? pluginDriver(rec.name) : undefined;
  if (driver?.builtIn) {
    // Rodeo's own objects lay their parameters out in named groups (Preview, Keyframe): each group folds
    // by itself, so folding Parameters leaves the groups showing
    const host = h("div");
    const paint = (): Node[] =>
      groupedByDivider(
        title,
        recordRows(doc, id, rec, keptState(key), driver, () => {
          if (host.isConnected) host.replaceChildren(...paint());
        }),
      );
    host.append(...paint());
    return host;
  }
  if (primary) return section(title, ...body());
  return h("section", { cls: "info-section" }, fold(key, h("summary", { text: title }), body));
}

/** `nodes` as sections: those before the first divider under `title`, then each divider's, titled by it. */
function groupedByDivider(title: string, nodes: readonly Node[]): HTMLElement[] {
  const groups: { title: string; nodes: Node[] }[] = [{ title, nodes: [] }];
  for (const n of nodes) {
    if (n instanceof HTMLElement && n.classList.contains("info-divider") && n.style.getPropertyValue("--indent") === "") groups.push({ title: n.textContent ?? "", nodes: [] });
    else groups[groups.length - 1].nodes.push(n);
  }
  // the first keeps its title when there is nothing else to show
  const some = groups.some((g) => g.nodes.length);
  return groups.filter((g, i) => g.nodes.length || (i === 0 && !some)).map((g) => section(g.title, ...g.nodes));
}

/** Data > Attach: a choice of the document's data record formats the object has no record of yet; null when there are none. */
function attachRecordField(doc: VwxDocument, id: string, attached: readonly ObjectRecord[]): HTMLElement | null {
  const formats = doc.recordFormats().filter((f) => !isInternalRecord(f.name) && !attached.some((r) => r.format === f.format));
  if (!formats.length) return null;
  const select = h(
    "select",
    { cls: "select", attrs: { "aria-label": "Attach a record" } },
    h("option", { text: "Attach a record…", disabled: true, attrs: { value: "", selected: "" } }),
    ...formats.map((f) => h("option", { text: f.name, attrs: { translate: "no", value: String(f.format) } })),
  );
  select.addEventListener("change", () => {
    const format = Number(select.value);
    select.value = "";
    attempt("Attach Record", (s) => s.attachRecord([id], format));
  });
  return section("Attach", select);
}

/**
 * A record's contents. An installed plug-in's parameters are drawn again when its own layout is known
 * (its script sets it up the first time one is shown).
 */
function recordBody(doc: VwxDocument, id: string, rec: ObjectRecord, saved: Kept): Node[] {
  const driver = rec.parametric ? pluginDriver(rec.name) : undefined;
  if (!driver && rec.parametric && isLightingDevice(rec.name)) return deviceRows(doc, id, rec, saved);
  if (!driver) return recordRows(doc, id, rec, saved);
  const wrap = h("div");
  const fill = (): Node[] =>
    recordRows(doc, id, rec, saved, driver, () => {
      if (wrap.isConnected) wrap.replaceChildren(...fill());
    });
  wrap.append(...fill());
  return [wrap];
}

/**
 * A note for plug-in parameters, then the filter, the internal box and one row per field, or the rows of
 * the plug-in's own layout. `relayout` runs once that layout is known.
 */
function recordRows(doc: VwxDocument, id: string, rec: ObjectRecord, saved: Kept, driver?: PluginDriver, relayout: () => void = () => {}): Node[] {
  const ctx: RecordCtx = {
    doc,
    id,
    format: rec.format,
    classNames: doc.classes().map((c) => c.name),
    layerNames: doc.layers().filter((l) => l.kind === "design").map((l) => l.name),
    driver,
  };
  const layout = driver?.layout(relayout, rec);
  const rows = layout ? layoutRows(ctx, rec, layout) : rec.fields.map((f) => fieldRow(ctx, f));
  const out: Node[] = [];
  // what Rodeo draws itself needs no saying in its own layout
  if (rec.parametric && !(ctx.driver?.builtIn && ownLayout() && !ctx.driver.note && !ctx.driver.noteFor?.(doc, id))) {
    out.push(
      note(
        ctx.driver?.noteFor?.(doc, id) ??
        ctx.driver?.note ??
          (ctx.driver?.builtIn
          ? "Drawn by Rodeo: a change draws it again"
          : ctx.driver
            ? "Drawn by the installed plug-in: a change draws it again"
            : "Shown as saved; Vectorworks rebuilds it on reset"),
      ),
    );
  }
  out.push(...filterableList(rows, saved, { internal: rows.some((r) => r.internal) }));
  if (!rec.parametric) {
    const detach = h("button", { cls: "btn small", text: "Detach", title: `Take the ${rec.name} record off this object`, attrs: { type: "button" } });
    detach.addEventListener("click", () => attempt("Detach Record", (s) => s.detachRecord([id], rec.format)));
    out.push(h("div", { cls: "row-end" }, detach));
  }
  return out;
}

/**
 * A Spotlight lighting device's parameters as a lighting designer reads them, a group at a time; its light
 * (on, brightness, colour, field and beam) is the Light section's. Every one of its parameters (some 150)
 * is still there, folded away under All Parameters.
 */
const DEVICE_GROUPS: readonly { readonly title: string; readonly fields: readonly string[] }[] = [
  { title: "Instrument", fields: ["Inst Type", "Device Type", "Fixture Mode", "Position", "Unit Number", "Purpose", "Channel", "Color", "Template", "Template2", "Focus"] },
  { title: "Patch", fields: ["Universe", "DMX Address", "Num Channels", "Dimmer", "Circuit Number", "Circuit Name", "Breaker ID"] },
  { title: "Load", fields: ["Wattage", "Voltage", "Weight"] },
  { title: "Aim and Beam", fields: ["Pan", "Tilt", "Lit Fog", "Draw Beam", "Show Beam at", "Draw Beam as Solid", "Throw Distance"] },
];

/** what Spotlight's Object Info calls the parameters whose names say less */
const DEVICE_LABELS: Readonly<Record<string, string>> = { "inst type": "Instrument Type", color: "Colour (gel)", template: "Gobo 1", template2: "Gobo 2", "num channels": "Channels" };

function deviceRows(doc: VwxDocument, id: string, rec: ObjectRecord, saved: Kept): Node[] {
  const ctx: RecordCtx = { doc, id, format: rec.format, classNames: doc.classes().map((c) => c.name), layerNames: doc.layers().filter((l) => l.kind === "design").map((l) => l.name) };
  const byName = new Map(rec.fields.map((f): [string, RecordField] => [f.name.toLowerCase(), f]));
  const out: Node[] = ownLayout() ? [] : [note("Spotlight lighting device.")];
  for (const group of DEVICE_GROUPS) {
    const rows = group.fields.flatMap((name) => {
      const f = byName.get(name.toLowerCase());
      if (!f) return [];
      const row = fieldRow(ctx, f, DEVICE_LABELS[name.toLowerCase()]).el;
      showMeaning(row, name === "Color" ? gelMeaning(String(f.value)) : name === "Universe" || name === "DMX Address" ? patchMeaning(f.value) : undefined);
      return [row];
    });
    if (rows.length) out.push(h("div", { cls: "info-divider", text: group.title }), ...rows);
  }
  const all = (): Node[] => filterableList(rec.fields.map((f) => fieldRow(ctx, f)), saved, { internal: rec.fields.some((f) => f.name.startsWith("__")) });
  out.push(fold(`${id}/${rec.format}/all`, h("summary", { text: `All Parameters (${rec.fields.length})` }), all));
  return out;
}

/**
 * A plug-in's own layout of its parameters: its widgets in its order and indents, then its internal fields.
 * Parameters it leaves out aren't shown, as in Vectorworks. The widgets it greys or hides follow what its
 * script says for the object's values.
 */
function layoutRows(ctx: RecordCtx, rec: ObjectRecord, layout: readonly PluginWidget[]): ListRow[] {
  const byName = new Map(rec.fields.map((f): [string, RecordField] => [f.name.toLowerCase(), f]));
  const rows: ListRow[] = [];
  const els = new Map<number, HTMLElement[]>();
  for (const w of layout) {
    const row = widgetRow(ctx, w, byName);
    if (!row) continue;
    if (w.level > 0) row.el.style.setProperty("--indent", String(w.level));
    rows.push(row);
    els.set(w.id, [...(els.get(w.id) ?? []), row.el]);
  }
  const listed = new Set(layout.map((w) => w.field?.toLowerCase()));
  if (!ctx.driver?.ownWorkings) for (const f of rec.fields) if (f.name.startsWith("__") && !listed.has(f.name.toLowerCase())) rows.push(fieldRow(ctx, f));
  ctx.driver?.widgetStates(ctx.id, (states) => {
    for (const [id, list] of els) {
      const st = states.get(id);
      for (const el of list) {
        el.classList.toggle("info-off", st?.visible === false);
        el.classList.toggle("info-greyed", st?.enabled === false);
        for (const c of el.querySelectorAll<HTMLInputElement>("input, select, button")) c.disabled = st?.enabled === false;
      }
    }
  });
  return rows;
}

/** A widget of a plug-in's layout as a row; null for a parameter the object hasn't, or an empty line of text. */
function widgetRow(ctx: RecordCtx, w: PluginWidget, byName: ReadonlyMap<string, RecordField>): ListRow | null {
  switch (w.kind) {
    case "param": {
      const f = w.field === undefined ? undefined : byName.get(w.field.toLowerCase());
      return f ? fieldRow(ctx, f, w.label || undefined) : null;
    }
    case "button": {
      const button = h("button", { cls: "btn small", text: w.label || "Button", attrs: { type: "button" } });
      button.addEventListener("click", () => ctx.driver?.press(ctx.id, w.id));
      return { name: w.label, el: h("div", { cls: "info-widget" }, button), internal: false };
    }
    case "divider":
      return { name: w.label, el: h("div", { cls: "info-divider", text: w.label }), internal: false };
    case "text":
      return w.label ? { name: w.label, el: h("div", { cls: "info-widget muted", text: w.label }), internal: false } : null;
  }
}

/** One record field as a row, under `label` or its display name when its plug-in is installed. Fields named "__..." are internal. */
function fieldRow(ctx: RecordCtx, f: RecordField, label = ctx.driver?.label(f.name) ?? f.name): ListRow {
  const el = infoRow(f.kind === "angle" ? `${label} °` : label, fieldControl(ctx, f));
  const tip = ctx.driver?.tip?.(f.name);
  if (tip) el.title = tip;
  showMeaning(el, ctx.driver?.meaning?.(f.name, f.value));
  return { name: label, el, internal: f.name.startsWith("__") };
}

/** The control for a field, by its kind. Every edit goes through setRecordField, or to the installed plug-in that draws the object. */
function fieldControl(ctx: RecordCtx, f: RecordField): HTMLElement {
  const { doc, id, format, driver } = ctx;
  const edit = (value: RecordValue): boolean => {
    if (!driver) return tryEdit(`Set ${f.name}`, (s) => s.setRecordField(id, format, f.name, value));
    driver.edit(id, { [f.name]: value });
    return true;
  };
  // a length worked out is shown in the drawing's units
  if (driver?.readOnly(f.name)) return readOnly(driver.display?.(f.name, f.value, f.kind) ?? (f.kind === "dimension" && Number.isFinite(Number(f.value)) ? formatLength(Number(f.value), doc.info.units) : String(f.value)));
  const choices = driver?.choices(f.name);
  if (choices?.length) {
    const current = String(f.value);
    const all = choices.some((c) => c.value === current) ? choices : [{ value: current, label: current }, ...choices];
    return committedSelect(all, current, edit);
  }
  const n = Number(f.value);
  switch (f.kind) {
    case "boolean":
      return checkBox(f.value === true, edit);
    case "dimension":
      return committedLength(n, edit);
    case "number":
    case "angle":
      return committedNumber(n, edit);
    case "integer":
    case "color":
      // whole numbers only; anything else goes back to the old value
      return committedNumber(n, (v) => Number.isInteger(v) && edit(v));
    case "area":
      return readOnly(formatArea(n, doc.info.units));
    case "volume":
      return readOnly(fmt(n));
    case "text":
    case "choice": {
      const input = committedText(String(f.value), edit);
      const suggestions = driver?.suggestions?.(f.name);
      return suggestions?.length ? withSuggestions(input, suggestions) : input;
    }
    case "class":
      return nameSelect(ctx.classNames, String(f.value), edit);
    case "layer":
      return nameSelect(ctx.layerNames, String(f.value), edit);
    case "other":
      return readOnly("—");
  }
}

// ---- attributes -----------------------------------------------------------

type AttrKey ="lineStyle" | "lineWeight" | "penFore" | "penOpacity" | "fillPattern" | "fillBack" | "fillOpacity";
type AttrPatch = Partial<Record<AttrKey, number | undefined>>;

const ATTR_KEYS: readonly AttrKey[] = [
  "lineStyle",
  "lineWeight",
  "penFore",
  "penOpacity",
  "fillPattern",
  "fillBack",
  "fillOpacity",
];

/**
 * Where the attribute controls read and write: the selected objects, or the
 * attributes new objects are drawn with (store.drawAttrs).
 */
interface AttrTarget {
  /** true for the new-object defaults, where a field can go back to "From template" */
  readonly canClear: boolean;
  /** what a field shows where the targets differ (default: mixed) */
  readonly mixedLabel?: string;
  /**
   * The value across the targets: a number, null when they differ, undefined
   * when unset. `norm` maps each raw value first (e.g. every positive line style is Solid).
   */
  get(key: AttrKey, norm?: (v: number) => number): number | null | undefined;
  /** Applies a change. An undefined value clears the attribute (defaults only). */
  set(label: string, patch: AttrPatch): void;
  /** The selection only: whether a group comes from the class (null when it differs), and switching it. */
  readonly byClass?: {
    get(group: ByClassGroup): boolean | null;
    set(group: ByClassGroup, on: boolean): void;
  };
}

function attributeSection(doc: VwxDocument, objs: readonly ObjectInfo[]): HTMLElement | null {
  const f = factsFor(objs);
  if (f.attrs.length === 0) return null;
  return foldingSection("attributes", "Selection", attributeControls(doc, selectionTarget(f.attrIds, f.attrs, f.byClass, f.read)));
}

/** Attributes for new objects. Fields left at "From template" copy the template object. */
function newObjectSection(doc: VwxDocument): HTMLElement {
  const reset = h("button", {
    cls: "btn small",
    text: "Reset",
    title: "Clear the attributes for new objects",
    disabled: Object.keys(store.drawAttrs).length === 0 && Object.keys(store.drawEffects).length === 0,
  });
  reset.addEventListener("click", () => {
    store.drawAttrs = {};
    store.drawEffects = {};
    store.emit("attrs");
  });
  return foldingSection(
    "attributes",
    "New objects",
    h("p", { cls: "muted attr-hint", text: "From template copies the template object" }),
    attributeControls(doc, defaultsTarget()),
    newEffectsControls(doc),
    h("div", { cls: "row-end" }, reset),
  );
}

function selectionTarget(
  ids: string[],
  attrs: readonly Attributes[],
  byClass: readonly (readonly ByClassGroup[])[],
  read?: Map<string, unknown>,
): AttrTarget {
  // the values every control reads without a norm, all read in one pass over the selection the first time (sharedReads)
  if (read && read.size === 0) for (const [k, v] of sharedReads(attrs, byClass)) read.set(k, v);
  const once = <T>(key: string, value: () => T): T => (read?.has(key) ? (read.get(key) as T) : value());
  return {
    canClear: false,
    byClass: {
      get: (group) => once(`byClass/${group}`, () => shared(byClass.map((groups) => groups.includes(group)))),
      set: (group, on) => attempt(on ? "Use class style" : "Stop using class style", (s) => s.setAttributesByClass(ids, group, on)),
    },
    get: (key, norm) => (norm ? shared(attrs.map((a) => norm(a[key]))) : once(`get/${key}`, () => shared(attrs.map((a) => a[key])))),
    set: (label, patch) => {
      const clean: Partial<Attributes> = {};
      for (const key of ATTR_KEYS) {
        const v = patch[key];
        if (v !== undefined) clean[key] = v;
      }
      if (Object.keys(clean).length > 0) attempt(label, (s) => s.setAttributes(ids, clean));
    },
  };
}

/**
 * What shared() gives for each attribute and each class style of a selection, read in one pass over its objects: the value
 * they all have, or null where they differ (the keys are "get/<attribute>" and "byClass/<group>").
 */
function sharedReads(attrs: readonly Attributes[], byClass: readonly (readonly ByClassGroup[])[]): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (attrs.length === 0) return out;
  const groups = CLASS_STYLE_GROUPS.map((g) => g.group);
  const first = attrs[0];
  const sameKey = ATTR_KEYS.map(() => true);
  const sameGroup = groups.map(() => true);
  const hasFirst = groups.map((g) => byClass[0].includes(g));
  for (let i = 1; i < attrs.length; i++) {
    const a = attrs[i];
    for (let k = 0; k < ATTR_KEYS.length; k++) if (sameKey[k] && a[ATTR_KEYS[k]] !== first[ATTR_KEYS[k]]) sameKey[k] = false;
    const groupsOf = byClass[i];
    for (let g = 0; g < groups.length; g++) if (sameGroup[g] && groupsOf.includes(groups[g]) !== hasFirst[g]) sameGroup[g] = false;
  }
  ATTR_KEYS.forEach((key, k) => out.set(`get/${key}`, sameKey[k] ? first[key] : null));
  groups.forEach((group, g) => out.set(`byClass/${group}`, sameGroup[g] ? hasFirst[g] : null));
  return out;
}

function defaultsTarget(): AttrTarget {
  return {
    canClear: true,
    get: (key, norm) => {
      const v = store.drawAttrs[key];
      return v === undefined ? undefined : norm ? norm(v) : v;
    },
    set: (_label, patch) => {
      const next: Partial<Attributes> = { ...store.drawAttrs };
      for (const key of ATTR_KEYS) {
        if (!(key in patch)) continue;
        const v = patch[key];
        if (v === undefined) delete next[key];
        else next[key] = v;
      }
      store.drawAttrs = next;
      store.emit("attrs");
    },
  };
}

/** The controls shared by the selection and the new-object defaults. */
function attributeControls(doc: VwxDocument, t: AttrTarget): HTMLElement {
  const fields = [
    weightField(t),
    lineStyleField(doc, t),
    wide(colorField(doc, t, "penFore", "Pen colour")),
    wide(opacityField(t, "penOpacity", "Pen opacity")),
    fillStyleField(doc, t),
    colorField(doc, t, "fillBack", "Fill colour"),
    wide(opacityField(t, "fillOpacity", "Fill opacity")),
  ];
  if (t.byClass) fields.push(wide(classStyleField(t.byClass)));
  return grid(...fields);
}

/**
 * The attribute controls over classes' attributes, as Tools > Organization… and Edit Class edit
 * them: each of `values` changes in place as the controls do. Several classes show a value the
 * same in all of them, and "mixed" where they differ.
 */
export function classAttributeControls(doc: VwxDocument, values: readonly Attributes[]): HTMLElement {
  const host = h("div", { cls: "class-attrs" });
  const target: AttrTarget = {
    canClear: false,
    mixedLabel: "Varies",
    get: (key, norm) => {
      const shown = values.map((v) => (norm ? norm(v[key]) : v[key]));
      return shown.every((v) => v === shown[0]) ? shown[0] : null;
    },
    set: (_label, patch) => {
      for (const v of values)
        for (const key of ATTR_KEYS) {
          const x = patch[key];
          if (x !== undefined) v[key] = x;
        }
      host.replaceChildren(attributeControls(doc, target));
    },
  };
  host.append(attributeControls(doc, target));
  return host;
}

const CLASS_STYLE_GROUPS: readonly { group: ByClassGroup; label: string }[] = [
  { group: "lineWeight", label: "Weight" },
  { group: "lineStyle", label: "Line style" },
  { group: "penColor", label: "Pen colour" },
  { group: "fill", label: "Fill" },
  { group: "opacity", label: "Opacity" },
];

/**
 * Vectorworks' Class Style: the attributes the objects take from their class. Ticking one shows
 * the class's value above; unticking keeps that value as the objects' own.
 */
function classStyleField(b: NonNullable<AttrTarget["byClass"]>): HTMLElement {
  const items = CLASS_STYLE_GROUPS.map(({ group, label }) => {
    const v = b.get(group);
    const box = h("input", { attrs: { type: "checkbox" }, checked: v === true });
    box.indeterminate = v === null;
    box.addEventListener("change", () => b.set(group, box.checked));
    return h("label", { cls: "class-style-item" }, box, h("span", { text: label }));
  });
  return h("div", { cls: "field" }, h("span", { cls: "field-label", text: "From class" }), h("div", { cls: "class-style" }, ...items));
}

// ---- line markers and drop shadow ----------------------------------------

/** the types that carry line markers: lines, polygons, arcs and polylines */
const MARKED_TYPES: ReadonlySet<number> = new Set([2, 5, 6, 21]);
const MM_PER_INCH = 25.4;
const NO_MARKER = "none";
/** a marker the marker list doesn't have: its value in the menu starts so */
const OTHER_MARKER = "other:";

/** A shadow switched on where there was none: black at 75 %, falling below right. */
function newShadow(doc: VwxDocument): DropShadow {
  const black = doc.colors().find((c) => c.css === "#000000")?.index ?? 0;
  return { blur: 0.05, offset: 0.05, angle: 315, color: black, opacity: 75 };
}

/** The selection's line markers (lines, arcs, polygons and polylines) and drop shadow. */
function effectsSection(doc: VwxDocument, objs: readonly ObjectInfo[]): HTMLElement {
  const { drawn, marked } = factsFor(objs);
  const fields: HTMLElement[] = [];
  if (marked.length > 0) fields.push(...markerFields(selectionMarkers(marked)));
  fields.push(...shadowFields(doc, drawn));
  return section(marked.length > 0 ? "Markers and shadow" : "Shadow", grid(...fields));
}

/** Markers and drop shadow for new objects: markers go on lines, polygons, polylines and arcs. */
function newEffectsControls(doc: VwxDocument): HTMLElement {
  const fx = store.drawEffects;
  const change = (next: typeof fx): void => {
    store.drawEffects = next;
    store.emit("attrs");
  };
  const box = h("input", { attrs: { type: "checkbox", "aria-label": "Drop shadow for new objects" }, checked: fx.shadow !== undefined });
  box.addEventListener("change", () => {
    const { shadow: _old, ...rest } = fx;
    change(box.checked ? { ...rest, shadow: newShadow(doc) } : rest);
  });
  const shadow = wide(
    h("div", { cls: "field" }, h("span", { cls: "field-label", text: "Drop shadow" }), h("label", { cls: "class-style-item" }, box, h("span", { text: "Casts a shadow" }))),
  );
  const markers: MarkerTarget = {
    markers: [fx],
    setMarker: (end, marker) => {
      const { [end]: _old, ...rest } = fx;
      change(marker ? { ...rest, [end]: marker } : rest);
    },
    update: (_label, fn) => change({ ...fx, ...(fx.start ? { start: fn(fx.start) } : {}), ...(fx.end ? { end: fn(fx.end) } : {}) }),
  };
  return grid(...markerFields(markers), shadow);
}

/**
 * Where the marker controls read and write: the selected objects' markers, or the markers new
 * objects are drawn with (store.drawEffects).
 */
interface MarkerTarget {
  /** each target's markers */
  readonly markers: readonly (LineMarkers | undefined)[];
  /** Gives one end `marker` (none for null), where it doesn't have that marker already. */
  setMarker(end: "start" | "end", marker: LineMarker | null, label: string): void;
  /** Changes every marker shown. */
  update(label: string, fn: (m: LineMarker) => LineMarker): void;
}

function selectionMarkers(objs: readonly ObjectInfo[]): MarkerTarget {
  return {
    markers: objs.map((o) => o.markers),
    setMarker: (end, marker, label) => {
      // objects that have that marker there already keep it as it is
      const ids = objs
        .filter((o) => {
          const now = o.markers?.[end];
          return marker ? !now || !sameMarker(now, marker) : !!now;
        })
        .map((o) => o.id);
      attempt(label, (s) => s.setLineMarkers(ids, { [end]: marker }));
    },
    update: (label, fn) =>
      attempt(label, (s) =>
        s.batch(() => {
          for (const o of objs) {
            const start = o.markers?.start && fn(o.markers.start);
            const end = o.markers?.end && fn(o.markers.end);
            if (start || end) s.setLineMarkers([o.id], { ...(start ? { start } : {}), ...(end ? { end } : {}) });
          }
        }),
      ),
  };
}

/** Start and end markers; while there are any, their size, and their angle while any is an arrow or slash. */
function markerFields(t: MarkerTarget): HTMLElement[] {
  const all = t.markers.flatMap((m) => [m?.start, m?.end]).filter((m) => m !== undefined);
  const fields = [markerField(t, "start", "Start marker"), markerField(t, "end", "End marker")];
  if (all.length > 0) fields.push(markerSizeField(t, all));
  if (all.some((m) => m.style !== "dot")) fields.push(markerAngleField(t, all));
  return fields;
}

/**
 * The marker at one end: None or one of Tools > Options > Edit Marker List's markers. A marker the
 * list doesn't have is shown by its style, size and angle.
 */
function markerField(t: MarkerTarget, end: "start" | "end", label: string): HTMLElement {
  const list = markerList();
  const key = (m: LineMarker | undefined): string => {
    if (!m) return NO_MARKER;
    const i = list.findIndex((n) => sameMarker(n.marker, m));
    return i >= 0 ? `m${i}` : `${OTHER_MARKER}${markerText(m)}`;
  };
  const v = shared(t.markers.map((m) => key(m?.[end])));
  const options = [
    ...(v === null ? [{ value: "", label: MIXED }] : []),
    { value: NO_MARKER, label: "None" },
    ...list.map((n, i) => ({ value: `m${i}`, label: n.name })),
    ...(v?.startsWith(OTHER_MARKER) ? [{ value: v, label: v.slice(OTHER_MARKER.length) }] : []),
  ];
  return field(
    label,
    selectInput(options, v ?? "", (sel) => {
      if (sel.startsWith(OTHER_MARKER)) return;
      t.setMarker(end, sel === NO_MARKER ? null : list[Number(sel.slice(1))].marker, `Set ${label.toLowerCase()}`);
    }),
  );
}

/** The size of every marker shown, in millimetres on paper (to the thousandth: the file keeps
 *  sizes in 1/16384 inch, so 6 mm comes back as 5.999634). */
function markerSizeField(t: MarkerTarget, all: readonly LineMarker[]): HTMLElement {
  const v = shared(all.map((m) => m.size));
  const input = numberInput(v === null ? null : Math.round(v * MM_PER_INCH * 1000) / 1000, (mm) => {
    const size = clamp(mm, 0.01, 99) / MM_PER_INCH;
    t.update("Set marker size", (m) => ({ ...m, size, width: m.style === "dot" ? size : 0 }));
  });
  input.min = "0.01";
  return field("Marker size (mm)", input);
}

/** The angle of every arrow (each side's to the line, 1–89°) and slash (its turn from the line, 0–180°). */
function markerAngleField(t: MarkerTarget, all: readonly LineMarker[]): HTMLElement {
  const v = shared(all.filter((m) => m.style !== "dot").map((m) => m.angle));
  const input = numberInput(v, (deg) =>
    t.update("Set marker angle", (m) =>
      m.style === "dot" ? m : { ...m, angle: m.style === "arrow" ? clamp(deg, 1, 89) : clamp(deg, 0, 180) },
    ),
  );
  input.min = "0";
  input.max = "180";
  return field("Marker angle (°)", input);
}

/** Drop shadow on or off; while every object casts one, its offset, angle, blur, colour and opacity. */
function shadowFields(doc: VwxDocument, objs: readonly ObjectInfo[]): HTMLElement[] {
  const on = shared(objs.map((o) => o.shadow !== undefined));
  const box = h("input", { attrs: { type: "checkbox", "aria-label": "Drop shadow" }, checked: on === true });
  box.indeterminate = on === null;
  box.addEventListener("change", () => {
    if (box.checked) {
      // objects that cast one already keep theirs
      const ids = objs.filter((o) => !o.shadow).map((o) => o.id);
      attempt("Add drop shadow", (s) => s.setDropShadow(ids, newShadow(doc)));
    } else {
      attempt("Remove drop shadow", (s) => s.setDropShadow(objs.map((o) => o.id), null));
    }
  });
  const toggle = wide(
    h("div", { cls: "field" }, h("span", { cls: "field-label", text: "Drop shadow" }), h("label", { cls: "class-style-item" }, box, h("span", { text: "Casts a shadow" }))),
  );
  if (on !== true) return [toggle];
  const shadows = objs.map((o) => o.shadow!);
  const change = (label: string, patch: Partial<DropShadow>): void => {
    attempt(label, (s) =>
      s.batch(() => {
        for (const o of objs) s.setDropShadow([o.id], { ...o.shadow!, ...patch });
      }),
    );
  };
  const length = (key: "offset" | "blur", label: string): HTMLElement => {
    const v = shared(shadows.map((sh) => sh[key]));
    const input = numberInput(v === null ? null : v * MM_PER_INCH, (mm) =>
      change(`Set shadow ${label.toLowerCase()}`, { [key]: Math.max(0, mm) / MM_PER_INCH }),
    );
    input.min = "0";
    return field(`${label} (mm)`, input);
  };
  const angle = shared(shadows.map((sh) => sh.angle));
  const opacity = shared(shadows.map((sh) => sh.opacity));
  const opacityInput = numberInput(opacity, (v) => change("Set shadow opacity", { opacity: clamp(v, 0, 100) }));
  opacityInput.min = "0";
  opacityInput.max = "100";
  return [
    toggle,
    length("offset", "Offset"),
    field("Angle (°)", numberInput(angle, (v) => change("Set shadow angle", { angle: v }))),
    length("blur", "Blur"),
    field("Opacity (%)", opacityInput),
    wide(
      field(
        "Shadow colour",
        colorSwatch({
          doc,
          label: "Shadow colour",
          value: shared(shadows.map((sh) => sh.color)),
          onPick: (index) => change("Set shadow colour", { color: index }),
        }),
      ),
    ),
  ];
}

/** Select value for an attribute: its number, "" when mixed, TEMPLATE when unset. */
function selectValue(v: number | null | undefined): string {
  return v === null ? "" : v === undefined ? TEMPLATE : String(v);
}

/** Leading options for mixed values and for "From template". */
function placeholders(t: AttrTarget, v: number | null | undefined): { value: string; label: string }[] {
  if (v === null) return [{ value: "", label: t.mixedLabel ?? MIXED }];
  if (t.canClear) return [{ value: TEMPLATE, label: FROM_TEMPLATE }];
  return [];
}

/** Line weight: Tools > Options > Line Thickness's paper weights in mm; the stored value is in mils. */
function weightField(t: AttrTarget): HTMLElement {
  const v = t.get("lineWeight");
  const weights = thicknessList().map((mm) => ({ mils: mils(mm), label: `${mm.toFixed(2)} mm` }));
  if (typeof v === "number" && !weights.some((w) => w.mils === v)) {
    // a weight the list does not have stays visible
    // weight 0 draws no outline (see drawsPen)
    weights.push({ mils: v, label: v === 0 ? "None (0)" : `${(v * MM_PER_MIL).toFixed(2)} mm` });
    weights.sort((a, b) => a.mils - b.mils);
  }
  const options = [...placeholders(t, v), ...weights.map((w) => ({ value: String(w.mils), label: w.label }))];
  const control = selectInput(options, selectValue(v), (sel) => {
    if (sel === TEMPLATE) t.set("Set line weight", { lineWeight: undefined });
    else t.set("Set line weight", { lineWeight: Number(sel) });
  });
  return field("Line weight", control);
}

/** Dash styles offered in a drawing that has none: paper inches of dash, gap, dash, gap. */
const STARTER_DASHES: readonly { name: string; dashes: readonly number[] }[] = [
  { name: "Dashed", dashes: [0.15, 0.1] },
  { name: "Dotted", dashes: [0.02, 0.06] },
  { name: "Dash Dot", dashes: [0.15, 0.06, 0.02, 0.06] },
];

/** Line type select: None, Solid, then the document's line types in order. */
function lineStyleField(doc: VwxDocument, t: AttrTarget): HTMLElement {
  // 0 is the pen None; any other non-negative value shows as Solid.
  const v = t.get("lineStyle", (s) => (s < 0 || s === NO_PEN_STYLE ? s : SOLID_STYLE));
  const types = doc.lineTypes();
  const options: { value: string; label: string; disabled?: boolean }[] = [
    ...placeholders(t, v),
    { value: String(NO_PEN_STYLE), label: "None" },
    { value: String(SOLID_STYLE), label: "Solid" },
    ...types.map((lt) => ({ value: String(lt.style), label: lt.name })),
    // a drawing with no dash styles of its own still offers the common ones: choosing one adds it to the drawing
    ...STARTER_DASHES.filter((d) => !types.some((lt) => lt.name === d.name)).map((d) => ({ value: `new:${d.name}`, label: d.name })),
  ];
  if (typeof v === "number" && v < 0 && !types.some((lt) => lt.style === v)) {
    // A style the document does not define: keep it visible rather than showing nothing.
    options.push({ value: String(v), label: `Line type #${-v}`, disabled: true });
  }
  const control = selectInput(options, selectValue(v), (sel) => {
    if (sel === TEMPLATE) t.set("Set line style", { lineStyle: undefined });
    else if (sel.startsWith("new:")) {
      const d = STARTER_DASHES.find((x) => x.name === sel.slice(4));
      if (!d) return;
      const made = attempt("New line type", (s) => s.createLineType(d.name, d.dashes, lineTypePreviews(s.doc, d.dashes)));
      if (made) t.set("Set line style", { lineStyle: -made.value });
    } else t.set("Set line style", { lineStyle: Number(sel) });
  });
  return field("Line style", control);
}

/**
 * Fill style: None, Solid, then the document's hatches, tiles and gradients by name. A resource is
 * stored as the negative of its index. A pattern the document does not define stays visible as a
 * disabled "Pattern n".
 */
function fillStyleField(doc: VwxDocument, t: AttrTarget): HTMLElement {
  const v = t.get("fillPattern");
  const resources = doc
    .resources()
    .filter((r) => r.index > 0 && FILL_KINDS.includes(r.kind))
    .sort((a, b) => a.name.localeCompare(b.name));
  const options: { value: string; label: string; disabled?: boolean }[] = [
    ...placeholders(t, v),
    { value: String(NO_FILL), label: "None" },
    { value: String(SOLID_FILL), label: "Solid" },
    ...resources.map((r) => ({ value: String(-r.index), label: r.name })),
  ];
  if (typeof v === "number" && v !== NO_FILL && v !== SOLID_FILL && !resources.some((r) => -r.index === v)) {
    options.push({ value: String(v), label: `Pattern ${v}`, disabled: true });
  }
  const control = selectInput(options, selectValue(v), (sel) => {
    if (sel === TEMPLATE) t.set("Set fill style", { fillPattern: undefined });
    else t.set("Set fill style", { fillPattern: Number(sel) });
  });
  return field("Fill style", control);
}

/** Pen colour is the pen foreground; a solid fill paints the fill background colour. */
function colorField(doc: VwxDocument, t: AttrTarget, key: "penFore" | "fillBack", label: string): HTMLElement {
  const change = (v: number | undefined): void => {
    const patch: AttrPatch = {};
    patch[key] = v;
    t.set(`Set ${label.toLowerCase()}`, patch);
  };
  return field(
    label,
    colorSwatch({
      doc,
      label,
      value: t.get(key),
      onPick: (index) => change(index),
      onClear: t.canClear ? () => change(undefined) : undefined,
    }),
  );
}

/** Opacity 0..100: a slider with a number readout. Dragging previews; release commits. */
function opacityField(t: AttrTarget, key: "penOpacity" | "fillOpacity", label: string): HTMLElement {
  const slider = h("input", {
    cls: "attr-range",
    attrs: { type: "range", min: "0", max: "100", step: "1", "aria-label": label },
  });
  const readout = h("input", {
    cls: "num attr-num",
    attrs: { type: "number", min: "0", max: "100", step: "1", "aria-label": `${label} value` },
  });
  const show = (v: number | null | undefined): void => {
    slider.value = String(typeof v === "number" ? v : 100);
    readout.value = typeof v === "number" ? fmt(v) : "";
    readout.placeholder = v === null ? (t.mixedLabel ?? MIXED) : v === undefined ? FROM_TEMPLATE : "";
  };
  const v = t.get(key);
  show(v);
  const commit = (value: number | undefined): void => {
    const patch: AttrPatch = {};
    patch[key] = value;
    t.set(`Set ${label.toLowerCase()}`, patch);
    show(value);
  };
  slider.addEventListener("input", () => {
    readout.value = slider.value;
  });
  slider.addEventListener("change", () => commit(Number(slider.value)));
  readout.addEventListener("change", () => {
    const raw = readout.value.trim();
    if (raw === "") {
      if (t.canClear) commit(undefined);
      else show(v);
      return;
    }
    const n = Number(raw);
    if (Number.isFinite(n)) commit(clamp(n, 0, 100));
    else show(v);
  });
  return field(label, h("div", { cls: "attr-opacity" }, slider, readout));
}
