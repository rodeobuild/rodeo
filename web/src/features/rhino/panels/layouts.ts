// Rhino's Layouts panel (palette "rhLayouts"): the drawing's paper pages, which are its sheet layers,
// listed in their order with Layout, No. and Size. New Layout (layoutDialog.ts), Duplicate, Delete,
// Move Up and Move Down, Print (File > Publish…), and Properties: the picked layout's name, its width
// and height (typed in the drawing's units, changing its page through the session so it undoes) and
// Edit… (File > Page Setup…). Double-click makes a layout current, as the status bar's artboard
// buttons do. Import is greyed: Rodeo has no way to read sheet layers out of a file yet.

import type { LayerInfo, PageSize } from "../../../core/index.ts";
import { defaultSheetPage } from "../../../core/index.ts";
import { attempt, setActiveLayer } from "../../../app/commands.ts";
import { editInline, h } from "../../../app/dom.ts";
import { registerPalette } from "../../../app/ext.ts";
import { runCommand } from "../../../app/looks/commands.ts";
import { t } from "../../../app/i18n.ts";
import { confirmDialog } from "../../../app/menubar.ts";
import type { Row } from "../../../app/menu.ts";
import { publishPicking } from "../../../app/publish.ts";
import { store } from "../../../app/state.ts";
import { formatLengthValue, lengthSuffix, parseLength } from "../../../app/units.ts";
import { countText, live, panelRoot, propsGrid, RH_ICON, rowList, searchField, statusLine, toolbar } from "./kit.ts";
import { sizeName } from "./layoutDialog.ts";
import { newLayoutDialog } from "./layoutDialog.ts";
import { layoutName } from "../../../app/looks/layoutName.ts";
import "./layouts.css";

/** A layout as the list shows it: its sheet layer, its number (1-based) and its size. */
interface LayoutRow {
  readonly id: string;
  readonly name: string;
  readonly no: number;
  readonly page: PageSize;
  readonly size: string;
}

/** The drawing's sheet layers, in their order. */
function sheets(): LayerInfo[] {
  return store.session?.doc.layers().filter((l) => l.kind === "sheet") ?? [];
}

/** A sheet's page, or the drawing's default one when it has none yet (as Page Setup shows it). */
function pageOf(l: LayerInfo): PageSize {
  return l.page ?? defaultSheetPage(store.session?.doc.info.units);
}

/** A name not used by any layer: "Layout copy", then "Layout copy 2", … */
function copyName(base: string, taken: Set<string>): string {
  let name = `${base} copy`;
  for (let n = 2; taken.has(name); n++) name = `${base} copy ${n}`;
  return name;
}

function layoutPanel(): HTMLElement {
  let filter = "";
  let rows: LayoutRow[] = [];
  let propsSig = "";
  const grid = propsGrid();

  const all = (): LayoutRow[] =>
    sheets().map((l, i) => {
      const page = pageOf(l);
      return { id: l.id, name: layoutName(l), no: i + 1, page, size: sizeName(page) ?? `${Math.round(page.width)} × ${Math.round(page.height)} mm` };
    });
  const picked = (): LayoutRow[] => list.picked();
  const one = (): LayoutRow | undefined => (picked().length === 1 ? picked()[0] : undefined);
  const some = (): boolean => picked().length > 0;

  /** New Layout: the dialog makes it and makes it current. */
  const newLayout = (): void => void newLayoutDialog();

  /** Duplicate Layout: a copy of each picked layer with its page and objects, made current. */
  const duplicate = (ids: readonly string[]): void => {
    const s = store.session;
    if (!s || ids.length === 0) return;
    const taken = new Set(s.doc.layers().map((l) => l.name));
    const r = attempt("Duplicate Layout", (x) =>
      x.batch(() =>
        ids.map((id) => {
          const from = s.doc.layers().find((l) => l.id === id);
          const name = copyName(from ? layoutName(from) : "Layout", taken);
          taken.add(name);
          return x.duplicateLayer(id, name);
        }),
      ),
    );
    if (r && r.value.length) setActiveLayer(r.value[r.value.length - 1]);
  };

  /** Delete: the picked layouts and everything on them, after Rodeo's layer delete confirmation. */
  const remove = async (ids: readonly string[]): Promise<void> => {
    const s = store.session;
    if (!s || ids.length === 0) return;
    const names = ids.map((id) => {
      const l = s.doc.layers().find((x) => x.id === id);
      return l ? layoutName(l) : "";
    });
    const message = names.length === 1 ? `Delete layout "${names[0]}" and everything on it?` : `Delete ${names.length} layouts and everything on them?`;
    if (!(await confirmDialog("Delete Layout", message, "Delete"))) return;
    attempt("Delete Layout", (x) =>
      x.batch(() => {
        for (const id of ids) x.deleteLayer(id);
      }),
    );
  };

  /** Move Up / Down: the picked layouts swap places with their neighbours in the list; design layers keep their places. */
  const move = (ids: readonly string[], by: -1 | 1): void => {
    const s = store.session;
    if (!s) return;
    const layers = s.doc.layers();
    const order = layers.map((l) => l.id);
    const slots = layers.flatMap((l, i) => (l.kind === "sheet" ? [i] : []));
    const sheetIds = slots.map((i) => order[i]);
    const moving = new Set(ids);
    const next = [...sheetIds];
    const walk = by < 0 ? next.map((_, i) => i) : next.map((_, i) => next.length - 1 - i);
    for (const i of walk) {
      const j = i + by;
      if (!moving.has(next[i]) || j < 0 || j >= next.length || moving.has(next[j])) continue;
      [next[i], next[j]] = [next[j], next[i]];
    }
    if (next.every((id, i) => id === sheetIds[i])) return;
    const out = [...order];
    slots.forEach((slot, k) => {
      out[slot] = next[k];
    });
    attempt("Move Layout", (x) => x.reorderLayers(out));
  };

  /**
   * Print, as Rhino prints: the layouts picked in the list, else the current one, through File > Publish…
   * with just those ticked (several go out as one PDF of several pages).
   */
  const print = (): void => {
    const picked = list.picked().map((r) => r.id);
    const current = sheets().find((l) => l.id === store.activeLayerId)?.id;
    publishPicking(picked.length ? picked : current ? [current] : []);
    void runCommand({ menu: "File › Publish…" });
  };

  /** Makes a layout's name editable in its row (double-click or Rename). */
  const renameRow = (r: LayoutRow): void => {
    const cell = list.el.querySelector<HTMLElement>(`.rh-row[data-key="${r.id}"] .rh-cell`);
    if (!cell) return;
    editInline(cell, [r.name], (values) => {
      const name = values?.[0]?.trim();
      // a refused name (another layer has it) leaves the row as it was
      if (!(name && name !== r.name && renameTo(r.id, name))) draw();
    });
  };
  const renameTo = (id: string, name: string): boolean => {
    const r = attempt("Rename Layout", (x) => x.renameLayer(id, name));
    return r !== null;
  };

  const tools = toolbar([
    { icon: RH_ICON.add, label: "New Layout", run: newLayout, enabled: () => store.session !== null },
    { icon: RH_ICON.copy, label: "Duplicate Layout", run: () => duplicate(picked().map((r) => r.id)), enabled: some },
    { icon: RH_ICON.delete, label: "Delete", run: () => void remove(picked().map((r) => r.id)), enabled: some },
    "-",
    { icon: RH_ICON.up, label: "Move Up", run: () => move(picked().map((r) => r.id), -1), enabled: some },
    { icon: RH_ICON.down, label: "Move Down", run: () => move(picked().map((r) => r.id), 1), enabled: some },
    "-",
    { icon: RH_ICON.properties, label: "Properties", run: () => grid.el.querySelector<HTMLInputElement>("input")?.focus(), enabled: () => one() !== undefined },
    { icon: RH_ICON.print, label: "Print", run: print, enabled: () => sheets().length > 0 },
    "-",
    { icon: RH_ICON.open, label: "Import (Rodeo has no layout import from a file)", run: () => undefined, enabled: () => false },
  ]);

  const rowMenu = (pick: LayoutRow[]): Row[] => {
    const r = pick[0];
    return [
      { label: "Set Current", enabled: () => pick.length === 1, run: () => setActiveLayer(r.id) },
      { label: "New Layout", run: newLayout },
      { label: "Duplicate Layout", run: () => duplicate(pick.map((p) => p.id)) },
      { label: "Delete", run: () => void remove(pick.map((p) => p.id)) },
      "-",
      { label: "Rename", enabled: () => pick.length === 1, run: () => renameRow(r) },
      {
        // a detail goes on the current layout, so the layout is made current first
        label: "New Detail",
        enabled: () => pick.length === 1,
        run: () => {
          setActiveLayer(r.id);
          void runCommand({ menu: "View › Create Viewport…" });
        },
      },
      { label: "Print", run: print },
      "-",
      { label: "Properties…", enabled: () => pick.length === 1, run: () => grid.el.querySelector<HTMLInputElement>("input")?.focus() },
    ];
  };

  const list = rowList<LayoutRow>(
    [
      { title: "Layout", width: "1fr", cell: (r) => r.name },
      { title: "No.", width: "40px", align: "center", cell: (r) => String(r.no) },
      { title: "Size", width: "96px", cell: (r) => r.size },
    ],
    {
      key: (r) => r.id,
      open: (r) => setActiveLayer(r.id),
      menu: rowMenu,
      blankMenu: () => [{ label: "New Layout", run: newLayout }],
      onPick: () => {
        tools.refresh();
        drawProps();
        status.set(countText(rows.length, picked().length, "layout", "layouts"));
      },
      current: (r) => store.activeLayerId === r.id,
      empty: () => (store.session ? t("No layouts. Make one with New Layout.") : t("Open a drawing to see its layouts.")),
    },
  );

  const search = searchField((text) => {
    filter = text;
    draw();
  });
  const status = statusLine();

  /** The properties of the one picked layout; rebuilt only when what it shows changes, so typing is not lost. */
  function drawProps(): void {
    const r = one();
    const units = store.session?.doc.info.units;
    const sig = r ? `${r.id}|${r.name}|${r.page.width}|${r.page.height}|${units ?? ""}` : "";
    if (sig === propsSig) return;
    propsSig = sig;
    grid.clear();
    if (!r) return;
    grid.heading(t("Layout"));

    const nameBox = h("input", { cls: "rh-layouts-input", attrs: { type: "text", "aria-label": t("Name"), spellcheck: "false" }, value: r.name });
    nameBox.addEventListener("change", () => {
      const name = nameBox.value.trim();
      if (!name || name === r.name) {
        nameBox.value = r.name;
        return;
      }
      if (!renameTo(r.id, name)) nameBox.value = r.name;
    });
    grid.row("Name", nameBox);

    const lengthBox = (mm: number, label: string, set: (mm: number) => void): HTMLElement => {
      const box = h("input", { cls: "rh-layouts-input", attrs: { type: "text", "aria-label": t(label), spellcheck: "false", inputmode: "decimal" }, value: formatLengthValue(mm, units) });
      box.addEventListener("change", () => {
        const v = parseLength(box.value, units);
        if (v === null || v <= 0) {
          box.value = formatLengthValue(mm, units);
          return;
        }
        set(v);
      });
      const suffix = lengthSuffix(units);
      return h("div", { cls: "rh-layouts-field" }, box, suffix ? h("span", { cls: "rh-layouts-unit", text: suffix }) : h("span", {}));
    };
    const setPage = (page: PageSize): void => {
      attempt("Layout Size", (x) => x.setSheetPage(r.id, page));
    };
    grid.row("Width", lengthBox(r.page.width, "Width", (w) => setPage({ width: w, height: r.page.height })));
    grid.row("Height", lengthBox(r.page.height, "Height", (hg) => setPage({ width: r.page.width, height: hg })));

    const edit = h("button", { cls: "btn rh-layouts-edit", text: t("Edit…"), attrs: { type: "button" } });
    edit.addEventListener("click", () => {
      // Page Setup sets the active sheet layer, so this layout is made current first
      setActiveLayer(r.id);
      void runCommand({ menu: "File › Page Setup…" });
    });
    grid.row("Page", edit);
  }

  function draw(): void {
    rows = all();
    const shown = filter ? rows.filter((r) => r.name.toLowerCase().includes(filter)) : rows;
    list.set(shown);
    tools.refresh();
    drawProps();
    status.set(countText(rows.length, picked().length, "layout", "layouts"));
  }

  live(["session", "file", "layer"], draw);

  const root = panelRoot("rh-layouts");
  root.append(tools.el, search, list.el, grid.el, status.el);
  return root;
}

registerPalette({
  id: "rhLayouts",
  title: "Layouts",
  side: "right",
  hidden: true,
  fill: true,
  icon: RH_ICON.layouts,
  body: layoutPanel(),
});
