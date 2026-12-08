// Rhino's Named Views panel (palette "rhNamedViews"): the drawing's saved views, the same list as the
// View bar's Saved Views and the Navigation palette (app/panels/views.ts), in Rhino's words. Save the
// view on screen, restore one (a double-click does too), rename it in place, delete, move it up or
// down the list, and the status line counts them. Views read from a Rhino file's named views come in
// here too (@rodeo.build/rhino/rhinoPages adds each through savedViews().addCamera).

import { editInline } from "../../../app/dom.ts";
import { registerPalette } from "../../../app/ext.ts";
import { t } from "../../../app/i18n.ts";
import type { Row } from "../../../app/menu.ts";
import { savedViews, type SavedViewEntry } from "../../../app/panels/views.ts";
import { countText, live, panelRoot, RH_ICON, rowList, searchField, statusLine, toolbar } from "./kit.ts";

interface ViewRow {
  /** its place in the drawing's list */
  readonly index: number;
  readonly entry: SavedViewEntry;
}

function namedViewsPanel(): HTMLElement {
  let filter = "";
  let rows: ViewRow[] = [];

  /** The list as it stands, with each view's place. */
  const all = (): ViewRow[] => (savedViews()?.entries() ?? []).map((entry, index) => ({ index, entry }));
  /** Keeps the views in `order` (indexes into the list), each keeping its name and box. */
  const rewrite = (order: readonly number[], rename?: { index: number; name: string }): void => {
    const sv = savedViews();
    if (!sv) return;
    const entries = sv.entries();
    sv.rewrite(
      order.map((index) => ({
        index,
        name: rename && rename.index === index ? rename.name : (entries[index]?.name ?? ""),
        restoreVisibility: entries[index]?.restoreVisibility ?? true,
      })),
    );
  };

  const save = (): void => {
    const sv = savedViews();
    if (!sv) return;
    sv.saveCurrent();
    draw();
    const last = all().at(-1);
    if (last) {
      list.pick([String(last.index)]);
      renameRow(last);
    }
  };
  const restore = (r: ViewRow): void => savedViews()?.open(r.index);
  const remove = (picked: readonly ViewRow[]): void => {
    const gone = new Set(picked.map((r) => r.index));
    rewrite(all().map((r) => r.index).filter((i) => !gone.has(i)));
  };
  const move = (picked: readonly ViewRow[], by: -1 | 1): void => {
    const order = all().map((r) => r.index);
    const moving = new Set(picked.map((r) => r.index));
    const walk = by < 0 ? order.map((_, i) => i) : order.map((_, i) => order.length - 1 - i);
    for (const i of walk) {
      const j = i + by;
      if (!moving.has(order[i]) || j < 0 || j >= order.length || moving.has(order[j])) continue;
      [order[i], order[j]] = [order[j], order[i]];
    }
    rewrite(order);
    // the moved views keep their pick at their new places
    list.pick(picked.map((r) => String(order.indexOf(r.index))));
  };
  const renameRow = (r: ViewRow): void => {
    const cell = list.el.querySelector<HTMLElement>(`.rh-row[data-key="${r.index}"] .rh-cell`);
    if (!cell) return;
    editInline(cell, [r.entry.name], (values) => {
      const name = values?.[0];
      if (name && name !== r.entry.name) rewrite(all().map((x) => x.index), { index: r.index, name });
      else draw();
    });
  };

  const one = (): ViewRow | undefined => (list.picked().length === 1 ? list.picked()[0] : undefined);
  const some = (): boolean => list.picked().length > 0;
  const tools = toolbar([
    { icon: RH_ICON.camera, label: "Save", run: save, enabled: () => savedViews() !== null },
    { icon: RH_ICON.restore, label: "Restore", run: () => void (one() && restore(one()!)), enabled: () => one() !== undefined },
    { icon: RH_ICON.rename, label: "Rename", run: () => void (one() && renameRow(one()!)), enabled: () => one() !== undefined },
    { icon: RH_ICON.delete, label: "Delete", run: () => remove(list.picked()), enabled: some },
    "-",
    { icon: RH_ICON.up, label: "Move Up", run: () => move(list.picked(), -1), enabled: some },
    { icon: RH_ICON.down, label: "Move Down", run: () => move(list.picked(), 1), enabled: some },
  ]);
  const rowMenu = (picked: ViewRow[]): Row[] => [
    { label: "Restore", enabled: () => picked.length === 1, run: () => restore(picked[0]) },
    { label: "Rename", enabled: () => picked.length === 1, run: () => renameRow(picked[0]) },
    { label: "Delete", run: () => remove(picked) },
    "-",
    { label: "Move Up", run: () => move(picked, -1) },
    { label: "Move Down", run: () => move(picked, 1) },
  ];
  const list = rowList<ViewRow>(
    [
      { title: "Name", width: "1fr", cell: (r) => r.entry.name },
      { title: "Visibility", width: "64px", align: "center", cell: (r) => (r.entry.restoreVisibility ? "✓" : "") },
    ],
    {
      key: (r) => String(r.index),
      open: restore,
      menu: rowMenu,
      blankMenu: () => [{ label: "Save", enabled: () => savedViews() !== null, run: save }],
      onPick: () => {
        tools.refresh();
        status.set(countText(rows.length, list.picked().length, "named view", "named views"));
      },
      empty: () => (savedViews() ? t("No named views. Save the view on screen to come back to it.") : t("Open a drawing to see its named views.")),
    },
  );
  const search = searchField((text) => {
    filter = text;
    draw();
  });
  const status = statusLine();

  function draw(): void {
    rows = all();
    list.set(filter ? rows.filter((r) => r.entry.name.toLowerCase().includes(filter)) : rows);
    tools.refresh();
    status.set(countText(rows.length, list.picked().length, "named view", "named views"));
  }

  // the list changes when a view is saved anywhere (View bar, Navigation palette, a command, a file read)
  let watching: (() => void) | null = null;
  const follow = (): void => {
    if (watching) return;
    const sv = savedViews();
    if (sv) watching = sv.onChange(draw);
  };
  live(["session", "file", "display"], () => {
    follow();
    draw();
  });

  const root = panelRoot("rh-named-views");
  root.append(tools.el, search, list.el, status.el);
  return root;
}

registerPalette({
  id: "rhNamedViews",
  title: "Named Views",
  side: "right",
  hidden: true,
  fill: true,
  icon: RH_ICON.camera,
  body: namedViewsPanel(),
});
