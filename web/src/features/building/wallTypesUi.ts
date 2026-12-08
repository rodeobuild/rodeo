// Wall types in the editor (wallTypes.ts has what they are): the Wall tool and Object Info's Wall
// section offer them as styles (app/wallSources.ts), a wall of a type shows its layers in Object
// Info with buttons to edit them and to swap its sides, and AEC › Wall Types… keeps the drawing's
// list: new, renamed, duplicated and deleted types, and a type's layers changed, which every wall of
// it follows.

import { attempt, setSelection } from "../../app/commands.ts";
import { h } from "../../app/dom.ts";
import { registerContextRows, registerInfoSection, registerMenu } from "../../app/ext.ts";
import { showDialog } from "../../app/menubar.ts";
import { store } from "../../app/state.ts";
import { toast } from "../../app/toast.ts";
import { toolPrefs } from "../../app/toolPrefs.ts";
import { formatLength } from "@rodeo.build/vwx/units";
import { registerWallSource } from "../../app/wallSources.ts";
import { plainWallSize, type EditSession } from "@rodeo.build/vwx";
import { readShow, writeShowIn } from "../theatre/show.ts";
import "./building.css";
import { layersThickness, parseLayers } from "./layers.ts";
import { materialOf } from "./materials.ts";
import { CUSTOM, dressWall, faceOutward, flipWall, markWall, retypeWall, STARTING_TYPES, templateOf, unmarkWall, updateWallsOfType, wallsOfType, wallTemplateOf, wallTypeOf, type WallType } from "./wallTypes.ts";

const KEY = "wall types";
const WALL = 68;

/** The drawing's wall types: those it keeps, or the starting ones until its list is first changed. */
export function wallTypes(): WallType[] {
  const kept = readShow<unknown>(KEY, null);
  if (!Array.isArray(kept)) return [...STARTING_TYPES];
  const out: WallType[] = [];
  for (const t of kept as Partial<WallType>[]) {
    if (t && typeof t.name === "string" && typeof t.layers === "string" && parseLayers(t.layers).length && !out.some((x) => x.name === t.name)) out.push({ name: t.name, layers: t.layers });
  }
  return out;
}

function saveTypes(s: EditSession, types: readonly WallType[]): void {
  writeShowIn(s, KEY, types.map((t) => ({ name: t.name, layers: t.layers })));
}

/** the height new walls of a type take, mm; null until set, when it follows the drawing's units */
let newHeight: number | null = null;
function usualHeight(): number {
  if (newHeight !== null) return newHeight;
  return /feet|foot|inch|yard|mile/i.test(store.session?.doc.info.units ?? "") ? 2438.4 : 2700;
}

/** The type whose template `template` is, at `height`. */
function typeOfTemplate(template: string, height: number): WallType | null {
  return wallTypes().find((t) => templateOf(t.layers, height) === template) ?? null;
}

registerWallSource({
  templates: (height) => wallTypes().flatMap((t) => wallTemplateOf(t, height ?? usualHeight()) ?? []),
  height: usualHeight,
  setHeight: (mm) => {
    if (mm > 0) newHeight = mm;
  },
  owns: (template) => (plainWallSize(template)?.layers ?? null) !== null,
  templateOf(s, id) {
    const type = wallTypeOf(s, id);
    const w = s.doc.wall(id);
    // as the lists offer it: its first layer on the left, whichever side this wall has it on
    return type && w ? templateOf(type.layers, w.top - w.bottom) : null;
  },
  added(s, id, template) {
    const size = plainWallSize(template);
    const type = size ? typeOfTemplate(template, size.height) : null;
    if (type) {
      markWall(s, id, type);
      dressWall(s, id);
    }
  },
  restyle(s, id, template) {
    const w = s.doc.wall(id);
    const type = w ? typeOfTemplate(template, w.top - w.bottom) : null;
    if (!type) throw new Error("That wall type is no longer in the drawing's list.");
    return retypeWall(s, id, type);
  },
  cleared: (s, id) => unmarkWall(s, id),
  closed: (s, ids) => faceOutward(s, ids),
  reheighted(s, id) {
    const type = wallTypeOf(s, id);
    return type ? retypeWall(s, id, { name: type.name, layers: type.layers }) : id;
  },
});

async function editLayersOf(title: string, layers: string): Promise<string | null> {
  const m = await import("./layersDialog.ts");
  return m.editLayers(title, layers, { offsets: true, sideways: true });
}

/** Edits wall `id`'s own layers: it becomes a Custom wall, the drawing's types untouched. */
async function editWallLayers(id: string): Promise<void> {
  const s = store.session;
  const type = s ? wallTypeOf(s, id) : null;
  const w = s?.doc.wall(id);
  if (!s || !w) return;
  const start = type?.layers ?? `Wall | Concrete | ${Math.round(w.thickness * 100) / 100}`;
  const text = await editLayersOf("Wall Layers", start);
  if (text === null || text === start || store.session !== s) return;
  const kept = wallTypes().find((t) => t.layers === text);
  const made = attempt("Wall Layers", (session) => session.batch(() => retypeWall(session, id, { name: kept?.name ?? CUSTOM, layers: text })));
  if (made) setSelection([made.value]);
}

function selectedWalls(): string[] {
  const s = store.session;
  return s ? [...store.selection].filter((id) => s.doc.object(id)?.type === WALL && s.doc.wall(id)) : [];
}

/** Makes the selected walls walls of `type`, one undo step. */
function applyType(type: WallType): void {
  const ids = selectedWalls();
  if (!ids.length) return;
  const made = attempt("Wall Type", (s) => s.batch(() => ids.map((id) => retypeWall(s, id, type))));
  if (made) setSelection(made.value);
}

/** AEC › Wall Types…: the drawing's list, each type's layers drawn beside it. */
async function wallTypesDialog(): Promise<void> {
  const session = store.session;
  if (!session) return;
  let types = wallTypes();
  /** the name each type had when the dialog opened, to find its walls by */
  const was = new Map<WallType, string>(types.map((t) => [t, t.name]));
  let current = types[0] ?? null;
  const units = session.doc.info.units;
  const list = h("div", { cls: "bd-types", attrs: { role: "listbox", "aria-label": "Wall Types" } });
  const swatches = (t: WallType): HTMLElement => {
    const layers = parseLayers(t.layers);
    const total = layersThickness(layers) || 1;
    return h("span", { cls: "bd-type-bands" }, ...layers.map((l) => {
      const band = h("span", { cls: "bd-type-band", title: `${l.name} · ${formatLength(l.thickness, units)}` });
      band.style.flexGrow = String(l.thickness / total);
      band.style.background = materialOf(l.material).color;
      return band;
    }));
  };
  const draw = (): void => {
    list.replaceChildren(
      ...types.map((t) => {
        const row = h(
          "button",
          { cls: `bd-type${t === current ? " on" : ""}`, attrs: { type: "button", role: "option", "aria-selected": String(t === current) } },
          swatches(t),
          h("span", { cls: "bd-type-name", text: t.name }),
          h("span", { cls: "bd-type-size", text: formatLength(layersThickness(parseLayers(t.layers)), units) }),
        );
        row.addEventListener("click", () => {
          current = t;
          draw();
        });
        row.addEventListener("dblclick", () => void editCurrent());
        return row;
      }),
    );
    for (const b of [edit, rename, duplicate, remove]) b.disabled = current === null;
  };
  const replace = (old: WallType, next: WallType): void => {
    was.set(next, was.get(old) ?? next.name);
    was.delete(old);
    types = types.map((t) => (t === old ? next : t));
    current = next;
  };
  const unique = (name: string, but?: WallType): string => {
    let out = name.trim() || "Wall Type";
    for (let n = 2; types.some((t) => t !== but && t.name === out); n++) out = `${name.trim() || "Wall Type"} ${n}`;
    return out;
  };
  const editCurrent = async (): Promise<void> => {
    const t = current;
    if (!t) return;
    const text = await editLayersOf(t.name, t.layers);
    if (text === null) return;
    replace(t, { name: t.name, layers: text });
    draw();
  };
  const askName = async (title: string, start: string): Promise<string | null> => {
    const v = await toolPrefs(title, [{ kind: "text", key: "name", label: "Name", value: start }]);
    const name = v?.choice("name").trim();
    return name ? name : null;
  };
  const button = (label: string, run: () => void | Promise<void>): HTMLButtonElement => {
    const b = h("button", { cls: "btn", text: label, attrs: { type: "button" } });
    b.addEventListener("click", (e) => {
      e.preventDefault();
      void run();
    });
    return b;
  };
  const add = button("New…", async () => {
    const name = await askName("New Wall Type", "Wall Type");
    if (!name) return;
    const t: WallType = { name: unique(name), layers: "Finish | Plaster | 13; Core | Blockwork | 100; Finish | Plaster | 13" };
    types = [...types, t];
    current = t;
    draw();
    await editCurrent();
  });
  const edit = button("Edit Layers…", editCurrent);
  const rename = button("Rename…", async () => {
    const t = current;
    if (!t) return;
    const name = await askName("Rename Wall Type", t.name);
    if (!name || name === t.name) return;
    replace(t, { name: unique(name, t), layers: t.layers });
    draw();
  });
  const duplicate = button("Duplicate", () => {
    const t = current;
    if (!t) return;
    const copy: WallType = { name: unique(`${t.name} Copy`), layers: t.layers };
    types = [...types.slice(0, types.indexOf(t) + 1), copy, ...types.slice(types.indexOf(t) + 1)];
    current = copy;
    draw();
  });
  const remove = button("Delete", () => {
    const t = current;
    if (!t) return;
    const at = types.indexOf(t);
    types = types.filter((x) => x !== t);
    was.delete(t);
    current = types[Math.min(at, types.length - 1)] ?? null;
    draw();
  });
  draw();
  const selected = selectedWalls().length;
  const applyBox = h("input", { checked: selected > 0, attrs: { type: "checkbox" } });
  const body: HTMLElement[] = [h("div", { cls: "bd-types-wrap" }, list, h("div", { cls: "bd-types-buttons" }, add, edit, rename, duplicate, remove))];
  if (selected) body.push(h("label", { cls: "menu-dialog-check" }, applyBox, selected === 1 ? "Use for the selected wall" : `Use for the ${selected} selected walls`));
  const ok = await showDialog<true>({ title: "Wall Types", okLabel: "OK", cls: "bd-types-dialog", body, check: () => ({ value: true }) });
  if (!ok || store.session !== session) return;
  const before = wallTypes();
  const unchanged = before.length === types.length && before.every((t, i) => t.name === types[i].name && t.layers === types[i].layers);
  const apply = selected > 0 && applyBox.checked && current !== null;
  if (unchanged && !apply) return;
  let failed = 0;
  const done = attempt("Wall Types", (s) =>
    s.batch(() => {
      if (!unchanged) {
        saveTypes(s, types);
        // the walls of a type whose layers or name changed follow it; those of a deleted type keep what they have
        for (const t of types) {
          const old = was.get(t);
          const had = old === undefined ? undefined : before.find((x) => x.name === old);
          if (old !== undefined && had && (had.layers !== t.layers || had.name !== t.name)) failed += updateWallsOfType(s, old, t).failed;
        }
      }
      return apply && current ? selectedWalls().map((id) => retypeWall(s, id, current!)) : null;
    }),
  );
  if (done?.value) setSelection(done.value);
  if (failed) toast(failed === 1 ? "1 wall couldn't follow its type's new layers and stays as it was." : `${failed} walls couldn't follow their type's new layers and stay as they were.`, "info");
}

// Object Info: a wall of a type lists its layers, with what can be done to them
registerInfoSection((doc, o) => {
  const s = store.session;
  if (!s || s.doc !== doc || o.type !== WALL || !doc.wall(o.id)) return null;
  const type = wallTypeOf(s, o.id);
  const units = doc.info.units;
  const rows: HTMLElement[] = [];
  if (type) {
    for (const l of parseLayers(type.layers)) {
      const swatch = h("span", { cls: "bd-swatch" });
      swatch.style.background = materialOf(l.material).color;
      rows.push(h("div", { cls: "bd-info-layer" }, swatch, h("span", { cls: "bd-info-layer-name", text: l.name, title: l.material }), h("span", { cls: "bd-info-layer-size", text: formatLength(l.thickness, units) })));
    }
  }
  const button = (label: string, run: () => void): HTMLButtonElement => {
    const b = h("button", { cls: "btn", text: label, attrs: { type: "button" } });
    b.addEventListener("click", run);
    return b;
  };
  const id = o.id;
  const buttons = h(
    "div",
    { cls: "bd-info-buttons" },
    button("Edit Layers…", () => void editWallLayers(id)),
    button("Flip Sides", () => {
      const made = attempt("Flip Wall Sides", (session) => session.batch(() => flipWall(session, id)));
      if (made) setSelection([made.value]);
    }),
    button("Wall Types…", () => void wallTypesDialog()),
  );
  return h("section", { cls: "bd-info" }, h("div", { cls: "bd-info-title", text: type ? type.name : "Layers" }), ...rows, buttons);
});

registerMenu("AEC", () => [
  { label: "Wall Types…", enabled: () => store.session !== null, run: () => void wallTypesDialog() },
  {
    label: "Wall Type",
    enabled: () => selectedWalls().length > 0,
    why: () => (selectedWalls().length ? null : "Select a straight wall first"),
    items: () => wallTypes().map((t) => ({ label: t.name, checked: () => selectedWalls().every((id) => store.session !== null && wallTypeOf(store.session, id)?.name === t.name), run: () => applyType(t) })),
  },
]);

registerContextRows((under) => {
  const s = store.session;
  if (!s || !under || s.doc.object(under)?.type !== WALL || !s.doc.wall(under)) return [];
  return [
    { label: "Edit Wall Layers…", run: () => void editWallLayers(under) },
    { label: "Flip Wall Sides", run: () => void attempt("Flip Wall Sides", (session) => session.batch(() => flipWall(session, under))) },
    { label: "Wall Type", items: () => wallTypes().map((t) => ({ label: t.name, run: () => void attempt("Wall Type", (session) => session.batch(() => retypeWall(session, under, t))) })) },
  ];
});

export { wallsOfType };
