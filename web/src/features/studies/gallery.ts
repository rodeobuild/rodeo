// The Studies window. Opened from the Studies menu it is a gallery: every kind of study as a small
// picture, the one picked shown large beside its settings, and Place puts it on the drawing with a
// click. Opened on a study in the drawing (a double-click, or Edit Study…) it is that study's
// settings alone, and each change is drawn at once, as an undo step. The picture is painted from
// the same items the drawing gets (preview.ts), so it is what will be placed.

import { h } from "../../app/dom.ts";
import { screenTip } from "../../app/screenTips.ts";
import { NEEDS_INTERNET, online } from "../../app/online.ts";
import { store } from "../../app/state.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import type { RecordValue } from "@rodeo.build/vwx";
import { openPanel, type OpenPanel } from "../theatre/ui.ts";
import { applyStudy, drawingNorth, placeWithClick, startValues, studyWindow } from "./driver.ts";
import { envOf, renderStudy, studyKinds, studyOf, valuesProblem, type StudyEnv } from "./engine.ts";
import { layersOr, layersText, MATERIALS, PRESETS, type GroundLayer } from "@rodeo.build/site/ground";
import { allFields, FAMILIES, valuesOf, type Family, type FieldDef, type StudyKind } from "@rodeo.build/site/kind";
import { paintItems } from "./preview.ts";
import { ground, LOOKS, palette, PALETTES } from "@rodeo.build/site/style";
import "./studies.css";

type Vals = Record<string, RecordValue>;

/** The look settings the gallery carries from one kind to the next. */
const SHARED = ["Look", "Palette", "HandDrawn"] as const;
const NOMINATIM = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=";

/** What the gallery was last showing, kept while the page is open. */
const session: { kind: string | null; shared: Vals; edits: Map<string, Vals> } = { kind: null, shared: {}, edits: new Map() };

function paint(canvas: HTMLCanvasElement, kind: StudyKind, values: Vals, env?: StudyEnv): void {
  try {
    const items = renderStudy(kind, values, env ?? { scale: activeScale(), north: drawingNorth() });
    paintItems(canvas, items, { background: ground(palette(String(valuesOf(kind, values).pick("Palette")))), pad: 12 });
  } catch (err) {
    // a setting half typed: the picture stays as it was
    console.warn(err);
  }
}

function activeScale(): number {
  const s = store.session;
  return (s && s.doc.layers().find((l) => l.id === store.activeLayerId)?.scale) || 1;
}

/** A row: its name over or beside its control. */
function row(label: string, control: HTMLElement, wide = false): HTMLElement {
  return h("label", { cls: wide ? "st-row st-row-wide" : "st-row" }, h("span", { cls: "st-row-name", text: label }), control);
}

/** The rows of a ground's layers: a name, a material and a thickness each, with a ready-made ground to start from. */
function layersControl(text: string, change: (text: string) => void): HTMLElement {
  let layers: GroundLayer[] = layersOr(text);
  const list = h("div", { cls: "st-layers" });
  const emit = (): void => change(layersText(layers));
  const draw = (): void => {
    list.replaceChildren(
      ...layers.map((layer, i) => {
        const name = h("input", { cls: "st-layer-name", value: layer.name, attrs: { type: "text", "aria-label": "Layer name", translate: "no" } });
        const mat = h("select", { cls: "st-layer-mat", attrs: { "aria-label": "Material" } }, ...MATERIALS.map((m) => h("option", { text: m.label, value: m.key })));
        mat.value = layer.material;
        const thick = h("input", { cls: "st-layer-thick", value: String(layer.thickness), title: "Thickness, metres", attrs: { type: "number", min: "0.01", step: "0.05", "aria-label": "Thickness in metres" } });
        const up = h("button", { cls: "btn small st-layer-btn", text: "↑", title: "Move up", disabled: i === 0, attrs: { type: "button", "aria-label": "Move layer up" } });
        const remove = h("button", { cls: "btn small st-layer-btn", text: "×", title: "Remove", disabled: layers.length <= 1, attrs: { type: "button", "aria-label": "Remove layer" } });
        const set = (patch: Partial<GroundLayer>): void => {
          layers = layers.map((l, k) => (k === i ? { ...l, ...patch } : l));
          emit();
        };
        name.addEventListener("change", () => set({ name: name.value.trim() || layer.name }));
        mat.addEventListener("change", () => set({ material: mat.value }));
        thick.addEventListener("change", () => {
          const n = Number(thick.value);
          if (n > 0 && Number.isFinite(n)) set({ thickness: n });
          else thick.value = String(layer.thickness);
        });
        up.addEventListener("click", () => {
          const next = [...layers];
          [next[i - 1], next[i]] = [next[i], next[i - 1]];
          layers = next;
          draw();
          emit();
        });
        remove.addEventListener("click", () => {
          layers = layers.filter((_, k) => k !== i);
          draw();
          emit();
        });
        return h("div", { cls: "st-layer" }, name, mat, thick, up, remove);
      }),
    );
  };
  const preset = h("select", { cls: "st-layer-preset", attrs: { "aria-label": "Ready-made ground" } }, h("option", { text: "Ready-made…", value: "" }), ...PRESETS.map((p) => h("option", { text: p.label, value: p.key })));
  preset.addEventListener("change", () => {
    const p = PRESETS.find((x) => x.key === preset.value);
    preset.value = "";
    if (!p) return;
    layers = [...p.layers];
    draw();
    emit();
  });
  const add = h("button", { cls: "btn small", text: "Add Layer", attrs: { type: "button" } });
  add.addEventListener("click", () => {
    layers = [...layers, { name: "New layer", material: "clay", thickness: 1 }];
    draw();
    emit();
  });
  draw();
  return h("div", { cls: "st-layers-box" }, list, h("div", { cls: "st-layers-foot" }, add, preset));
}

/** A search for a place by name (OpenStreetMap's Nominatim), which sets the place's settings. */
function placeSearch(pick: (place: { name: string; latitude: number; longitude: number }) => void): HTMLElement {
  const input = h("input", { cls: "st-search", placeholder: "Find a place", attrs: { type: "search", "aria-label": "Find a place" } });
  const results = h("div", { cls: "st-results", hidden: true });
  const run = async (): Promise<void> => {
    const text = input.value.trim();
    if (!text) return;
    if (!online()) {
      toast(NEEDS_INTERNET, "info");
      return;
    }
    try {
      const res = await fetch(NOMINATIM + encodeURIComponent(text), { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`the search service answered ${res.status}`);
      const rows = (await res.json()) as { lat?: string; lon?: string; display_name?: string }[];
      const found = rows.map((r) => ({ name: r.display_name ?? text, latitude: Number(r.lat), longitude: Number(r.lon) })).filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
      results.hidden = false;
      results.replaceChildren(
        ...(found.length
          ? found.map((p) => {
              const b = h("button", { cls: "st-result", text: p.name, attrs: { type: "button", translate: "no" } });
              b.addEventListener("click", () => {
                results.hidden = true;
                input.value = "";
                pick({ ...p, name: p.name.split(",")[0].trim() });
              });
              return b;
            })
          : [h("div", { cls: "st-result-none", text: "No place found" })]),
      );
    } catch (err) {
      toast(`Find a place: ${errorMessage(err)}`);
    }
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void run();
    }
  });
  input.addEventListener("search", () => void run());
  return h("div", { cls: "st-search-box" }, input, results);
}

interface Editor {
  readonly element: HTMLElement;
  /** the settings as they stand */
  values(): Vals;
  repaint(): void;
}

/**
 * A kind's picture, look pickers and settings. `changed` is told each change (the settings that
 * changed); `env` gives where the picture is drawn (a study in the drawing has its own).
 */
function buildEditor(kind: StudyKind, start: Vals, changed: (patch: Vals) => void, env?: () => StudyEnv): Editor {
  const fields = allFields(kind);
  let values: Vals = valuesOf(kind, start).all();
  const canvas = h("canvas", { cls: "st-preview", attrs: { role: "img", "aria-label": `${kind.label} preview` } });
  const form = h("div", { cls: "st-form" });
  const looks = h("div", { cls: "st-looks" });
  const repaint = (): void => paint(canvas, kind, values, env?.());
  const set = (patch: Vals, rebuild = false): void => {
    const next = { ...values, ...patch };
    const problem = valuesProblem(kind, patch);
    if (problem) {
      toast(problem, "info");
      return;
    }
    values = next;
    repaint();
    changed(patch);
    if (rebuild) drawForm();
    else syncShown();
  };

  // the look, the palette and the hand, as buttons and swatches
  const drawLooks = (): void => {
    const seg = h("div", { cls: "seg st-seg", attrs: { role: "group", "aria-label": "Look" } });
    for (const l of LOOKS) {
      const b = h("button", { cls: values.Look === l.value ? "seg-btn active" : "seg-btn", text: l.label, attrs: { type: "button", "aria-pressed": String(values.Look === l.value) } });
      b.addEventListener("click", () => {
        set({ Look: l.value });
        drawLooks();
      });
      seg.append(b);
    }
    const chips = h("div", { cls: "st-chips", attrs: { role: "group", "aria-label": "Palette" } });
    for (const p of PALETTES) {
      const b = h("button", { cls: values.Palette === p.key ? "st-chip on" : "st-chip", attrs: { type: "button", "aria-label": `${p.label} palette`, "aria-pressed": String(values.Palette === p.key) } });
      // a swatch has no words: its screen tip is its name
      screenTip(b, () => ({ title: p.label }));
      // the palette's own colours: its page, its ink and its accent
      b.style.background = `linear-gradient(135deg, ${ground(p)} 0 50%, ${p.accent} 50% 75%, ${p.ink} 75%)`;
      b.addEventListener("click", () => {
        set({ Palette: p.key });
        drawLooks();
      });
      chips.append(b);
    }
    const hand = h("input", { checked: values.HandDrawn === true, attrs: { type: "checkbox" } });
    hand.checked = values.HandDrawn === true;
    hand.addEventListener("change", () => set({ HandDrawn: hand.checked }));
    looks.replaceChildren(seg, chips, h("label", { cls: "st-hand" }, hand, h("span", { text: "Hand-drawn" })));
  };

  const rows = new Map<string, HTMLElement>();
  const syncShown = (): void => {
    const v = valuesOf(kind, values);
    for (const f of fields) {
      const el = rows.get(f.name);
      if (el) el.hidden = f.when ? !f.when(v) : false;
    }
  };
  const control = (f: FieldDef): HTMLElement => {
    const value = values[f.name];
    switch (f.type) {
      case "bool": {
        const box = h("input", { attrs: { type: "checkbox" } });
        box.checked = value === true;
        box.addEventListener("change", () => set({ [f.name]: box.checked }));
        return box;
      }
      case "choice": {
        const sel = h("select", {}, ...(f.choices ?? []).map((c) => h("option", { text: c.label, value: c.value })));
        sel.value = String(value);
        sel.addEventListener("change", () => set({ [f.name]: sel.value }));
        return sel;
      }
      case "number":
      case "integer": {
        const input = h("input", { value: String(value), attrs: { type: "number", step: String(f.step ?? (f.type === "integer" ? 1 : "any")), ...(f.min === undefined ? {} : { min: String(f.min) }), ...(f.max === undefined ? {} : { max: String(f.max) }) } });
        const commit = (): void => {
          const n = Number(input.value);
          if (input.value.trim() === "" || !Number.isFinite(n)) {
            input.value = String(values[f.name]);
            return;
          }
          const kept = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, f.type === "integer" ? Math.round(n) : n));
          if (kept !== n) input.value = String(kept);
          if (kept !== values[f.name]) set({ [f.name]: kept });
        };
        // the arrows and the wheel change it at once; typing waits for Enter or leaving the field
        input.addEventListener("input", (e) => {
          if (!(e instanceof InputEvent) || e.inputType === "") commit();
        });
        input.addEventListener("change", commit);
        return input;
      }
      case "date":
      case "time": {
        const input = h("input", { value: String(value), attrs: { type: f.type } });
        input.addEventListener("change", () => {
          if (input.value) set({ [f.name]: input.value });
          else input.value = String(values[f.name]);
        });
        return input;
      }
      case "layers":
        return layersControl(String(value), (text) => set({ [f.name]: text }));
      default: {
        const input = h("input", { value: String(value), attrs: { type: "text", translate: "no" } });
        input.addEventListener("change", () => set({ [f.name]: input.value }));
        return input;
      }
    }
  };
  const drawForm = (): void => {
    rows.clear();
    const out: HTMLElement[] = [];
    let group: string | undefined;
    for (const f of fields) {
      if ((SHARED as readonly string[]).includes(f.name)) continue;
      if (f.group !== group) {
        group = f.group;
        // the look's group holds only the size and the title here: the look itself has its own row above
        if (group) out.push(h("div", { cls: "st-group", text: group === "Look" ? "Size and title" : group }));
        if (f.name === "Place" || (group === "Place" && f.name === "Latitude")) {
          out.push(
            placeSearch((p) =>
              set({ ...(fields.some((x) => x.name === "Place") ? { Place: p.name } : {}), Latitude: Math.round(p.latitude * 1e4) / 1e4, Longitude: Math.round(p.longitude * 1e4) / 1e4, ...(fields.some((x) => x.name === "UtcOffset") ? { UtcOffset: Math.round(p.longitude / 15) } : {}) }, true),
            ),
          );
        }
      }
      const el = row(f.label, control(f), f.type === "layers");
      rows.set(f.name, el);
      out.push(el);
    }
    form.replaceChildren(...out);
    syncShown();
  };

  drawLooks();
  drawForm();
  const element = h("div", { cls: "st-editor" }, h("div", { cls: "st-preview-box" }, canvas), looks, form);
  // painted once it has a size, and again when the window is resized
  const watch = new ResizeObserver(() => repaint());
  watch.observe(canvas);
  return { element, values: () => values, repaint };
}

let galleryPanel: OpenPanel | null = null;

/** Studies > Study Gallery…: every kind as a picture, the one picked beside its settings, and Place. */
export function openGallery(pick?: { family?: Family; kind?: string }): void {
  if (!store.session) return;
  const kinds = studyKinds();
  if (!kinds.length) return;
  galleryPanel?.close();
  const firstOf = pick?.family ? kinds.find((k) => k.family === pick.family) : undefined;
  let current = kinds.find((k) => k.name === (pick?.kind ?? firstOf?.name ?? session.kind)) ?? kinds[0];
  const side = h("div", { cls: "st-list" });
  const main = h("div", { cls: "st-main" });
  let editor: Editor | null = null;
  const thumbs = new Map<string, HTMLCanvasElement>();
  const valuesFor = (kind: StudyKind): Vals => ({ ...startValues(kind), ...session.edits.get(kind.name), ...session.shared });
  const paintThumb = (kind: StudyKind): void => {
    const c = thumbs.get(kind.name);
    // small pictures in the abstract look: shapes read at that size, text does not
    if (c) paint(c, kind, { ...valuesFor(kind), Look: "abstract", HandDrawn: false }, { scale: 1, north: 0 });
  };
  const show = (kind: StudyKind): void => {
    current = kind;
    session.kind = kind.name;
    for (const el of side.querySelectorAll<HTMLElement>(".st-card")) el.classList.toggle("on", el.dataset.kind === kind.name);
    editor = buildEditor(kind, valuesFor(kind), (patch) => {
      const shared = Object.fromEntries(Object.entries(patch).filter(([name]) => (SHARED as readonly string[]).includes(name)));
      const own = Object.fromEntries(Object.entries(patch).filter(([name]) => !(SHARED as readonly string[]).includes(name)));
      session.shared = { ...session.shared, ...shared };
      session.edits.set(kind.name, { ...session.edits.get(kind.name), ...own });
      if ("Palette" in shared) for (const k of kinds) paintThumb(k);
      else paintThumb(kind);
    });
    main.replaceChildren(h("div", { cls: "st-head" }, h("div", { cls: "st-title", text: kind.label }), h("div", { cls: "st-blurb", text: kind.blurb })), editor.element);
  };
  for (const family of FAMILIES) {
    const list = kinds.filter((k) => k.family === family.key);
    if (!list.length) continue;
    side.append(h("div", { cls: "st-family", text: family.label }));
    const grid = h("div", { cls: "st-cards" });
    for (const kind of list) {
      const canvas = h("canvas", { cls: "st-thumb", attrs: { "aria-hidden": "true" } });
      thumbs.set(kind.name, canvas);
      const card = h("button", { cls: "st-card", attrs: { type: "button" } }, canvas, h("span", { cls: "st-card-name", text: kind.label }));
      card.dataset.kind = kind.name;
      card.addEventListener("click", () => show(kind));
      card.addEventListener("dblclick", () => place());
      grid.append(card);
    }
    side.append(grid);
  }
  const place = (): void => {
    if (!editor) return;
    const kind = current;
    const values = editor.values();
    galleryPanel?.close();
    placeWithClick(kind, values);
  };
  const animate = (): void => {
    if (editor) animateStudy(current, editor.values(), { scale: activeScale(), north: drawingNorth() });
  };
  const body = h("div", { cls: "st-win" }, side, main);
  galleryPanel = openPanel({ key: "studies-gallery", title: "Studies", body, width: 980, height: 660, actions: [{ label: "Animate…", run: animate }, { label: "Place", primary: true, run: place }], onClose: () => (galleryPanel = null) });
  show(current);
  // the small pictures once their boxes have a size
  requestAnimationFrame(() => {
    for (const k of kinds) paintThumb(k);
    side.querySelector<HTMLElement>(".st-card.on")?.scrollIntoView({ block: "nearest" });
  });
}

let editPanel: OpenPanel | null = null;

/** The window on a study in the drawing: its settings, each change drawn at once. */
export function openEditor(id: string): void {
  const s = store.session;
  const found = s ? studyOf(s, id) : null;
  if (!s || !found) return;
  editPanel?.close();
  galleryPanel?.close();
  let pending: Vals = {};
  let timer = 0;
  const flush = (): void => {
    window.clearTimeout(timer);
    timer = 0;
    const patch = pending;
    pending = {};
    if (!Object.keys(patch).length) return;
    const now = store.session;
    // closed, deleted or undone away meanwhile: nothing to change
    if (now !== s || !studyOf(now, id)) return;
    applyStudy(id, patch);
  };
  const editor = buildEditor(
    found.kind,
    found.values,
    (patch) => {
      pending = { ...pending, ...patch };
      window.clearTimeout(timer);
      // a moment for a run of arrow presses to become one change
      timer = window.setTimeout(flush, 220);
    },
    () => (store.session === s && studyOf(s, id) ? envOf(s, id, drawingNorth()) : { scale: 1, north: 0 }),
  );
  editPanel = openPanel({
    key: "studies-edit",
    title: found.kind.label,
    body: h("div", { cls: "st-win st-win-edit" }, h("div", { cls: "st-main" }, editor.element)),
    width: 460,
    height: 680,
    anchor: "side",
    actions: [
      {
        label: "Animate…",
        run: () => {
          flush();
          animateStudy(found.kind, editor.values(), store.session === s && studyOf(s, id) ? envOf(s, id, drawingNorth()) : { scale: 1, north: 0 });
        },
      },
    ],
    onClose: () => {
      flush();
      editPanel = null;
    },
  });
}

/** Opens the Animate window (animateWindow.ts, loaded when first asked for) on a study's settings. */
export function animateStudy(kind: StudyKind, values: Vals, env: StudyEnv): void {
  import("./animateWindow.ts").then((m) => m.openAnimate(kind, values, env)).catch((err) => toast(`Animate: ${errorMessage(err)}`));
}

/** Studies > Animate Study…: the Animate window on a study in the drawing. */
export function animateSelected(id: string): void {
  const s = store.session;
  const found = s ? studyOf(s, id) : null;
  if (s && found) animateStudy(found.kind, found.values, envOf(s, id, drawingNorth()));
}

studyWindow.open = openEditor;
