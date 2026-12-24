// Navigation > Classes: filterable class list, as a tree when the hierarchy is on (a name with
// hyphens nests under its folders; a folder's visibility control sets every class under it), with
// visibility cycling (of every class picked, from the eye of any of them), inline rename, the
// active-class radio (used for new objects), Cmd/Ctrl and Shift multi-select, a context menu (Edit Class… for every class picked), and create, duplicate
// and delete.

import type { ClassInfo, Visibility } from "@rodeo.build/vwx";
import { attempt, setActiveClass } from "../commands.ts";
import { classRows, freeClassName, hierarchyOn, onClassHierarchy, rollupVisibility, setClassHierarchy, type ClassTreeRow } from "../classTree.ts";
import { changedAttrs, classPropertiesDialog } from "../classProperties.ts";
import { editInline, h } from "../dom.ts";
import { UI_ICON } from "../icons.ts";
import { openContextMenu, type Row } from "../menu.ts";
import { confirmDialog } from "../menubar.ts";
import { clickPicks, contextPicks, rowsActedOn, samePicks, type Picks } from "../rowSelection.ts";
import { store } from "../state.ts";
import { toast } from "../toast.ts";
import { settle } from "../motion.ts";
import { BIN_ICON, NEXT_VISIBILITY, PLUS_ICON, newDrawingSince, onLayoutChange, plainModeSelect, visibilityButton, visibilityLabel } from "./common.ts";
import { displayOptionsRow } from "./layers.ts";
import { ownLayout } from "../ownLayout.ts";
import "./classTree.css";

const NONE_CLASS = "None";
const VISIBILITIES: readonly Visibility[] = ["visible", "grayed", "hidden"];

/** a row's key in the list: its class, or its folder (which has no class of its own) */
const rowKey = (row: HTMLElement): string | undefined => (row.dataset.index !== undefined ? `c${row.dataset.index}` : row.dataset.folder !== undefined ? `f${row.dataset.folder}` : undefined);

export function mountClasses(root: HTMLElement): void {
  let filter = "";
  /** the folders and parent classes collapsed, by their row keys */
  const collapsed = new Set<string>();
  /** the classes picked, and the one last clicked (which Delete and a Shift range go from) */
  let picks: Picks<number> = { picked: new Set(), anchor: null };
  /** the classes in the order the list shows them, for a Shift range */
  let order: number[] = [];
  /** the classes each class's eye sets: itself, and every class under it in the tree */
  let below: ReadonlyMap<number, readonly number[]> = new Map();

  const search = h("input", {
    cls: "search",
    attrs: { type: "search", placeholder: "Filter classes", "aria-label": "Filter classes" },
  });
  const list = h("div", { cls: "list" });
  // the buttons, the options row and the hierarchy switch differ in Rodeo's own layout (see arrange)
  let btnNew: HTMLButtonElement;
  let btnDelete: HTMLButtonElement;
  let hierarchyBox: HTMLInputElement | null = null;
  /** whether the controls are Rodeo's own (null: not built yet) */
  let own: boolean | null = null;
  /** the rows are built again, not settled, after the layout changed */
  let rebuild = false;

  /**
   * The controls for the layout. Rodeo's own layout puts the list first, the other classes' option pinned
   * under it, and the hierarchy switch in a "…" menu; a Work Like layout keeps the options row above.
   */
  const arrange = (): void => {
    const now = ownLayout();
    if (now === own) return;
    own = now;
    rebuild = true;
    root.classList.toggle("nav-list", now);
    if (now) {
      btnNew = h("button", { cls: "btn", title: "New class" }, h("span", { html: PLUS_ICON }), "New Class");
      btnDelete = h("button", { cls: "icon-btn del", html: BIN_ICON, title: "Delete class", attrs: { "aria-label": "Delete class" } });
      const more = h("button", { cls: "icon-btn", html: UI_ICON.more, title: "More options", attrs: { type: "button", "aria-label": "More options" } });
      more.addEventListener("click", () => {
        const r = more.getBoundingClientRect();
        openContextMenu([{ label: "Hierarchy", checked: () => hierarchyOn(), run: () => setClassHierarchy(!hierarchyOn()) }], r.left, r.bottom);
      });
      hierarchyBox = null;
      const foot = h("div", { cls: "layer-foot" }, h("div", { cls: "toolbar sub layer-other" }, h("span", { cls: "muted", text: "Other classes" }), plainModeSelect("classMode", "Other classes")));
      root.replaceChildren(h("div", { cls: "toolbar layer-top" }, btnNew, search, more, btnDelete), list, foot);
    } else {
      btnNew = h("button", { cls: "btn", text: "+ Class", title: "New class" });
      btnDelete = h("button", { cls: "btn danger", text: "Delete", title: "Delete class" });
      // the hierarchy switch sits on the display options row, which is the list's options
      const box = h("input", { checked: hierarchyOn(), attrs: { type: "checkbox", "aria-label": "Show the class hierarchy" } });
      box.addEventListener("change", () => setClassHierarchy(box.checked));
      hierarchyBox = box;
      const options = displayOptionsRow("classMode", "class");
      options.append(h("label", { cls: "class-style-item", attrs: { title: "Names with hyphens as folders" } }, box, h("span", { text: "Hierarchy" })));
      root.replaceChildren(options, h("div", { cls: "toolbar" }, search, btnNew, btnDelete), list);
    }
    btnNew.addEventListener("click", newClass);
    btnDelete.addEventListener("click", () => {
      const c = anchorClass();
      if (c) void deleteClass(c);
    });
  };

  /** the class Delete and the menus' single-class rows act on: the one last clicked */
  const anchorClass = (): ClassInfo | undefined => {
    const doc = store.session?.doc;
    return doc?.classes().find((c) => c.index === picks.anchor);
  };

  const pick = (index: number, e: MouseEvent): void => {
    const next = clickPicks(order, picks, index, { toggle: e.metaKey || e.ctrlKey, range: e.shiftKey });
    // the second click of a double-click changes nothing: its row stays, for the double-click to land on
    if (samePicks(next, picks)) return;
    picks = next;
    render();
  };

  const toggleFolder = (key: string): void => {
    if (collapsed.has(key)) collapsed.delete(key);
    else collapsed.add(key);
    render();
  };

  /** Sets the visibility of the classes at `indexes`, in one undo step; ones already so are left alone. */
  const setVisibility = (indexes: readonly number[], v: Visibility): void => {
    const doc = store.session?.doc;
    const todo = indexes.filter((i) => doc?.classes().find((c) => c.index === i)?.visibility !== v);
    if (todo.length === 0) return;
    attempt("Change visibility", (s) =>
      s.batch(() => {
        for (const i of todo) s.setClassVisibility(i, v);
      }),
    );
  };

  /** Visibility rows for several classes: the common state checked, none when they differ. */
  const visibilityItems = (current: Visibility | null, indexes: readonly number[]): Row[] =>
    VISIBILITIES.map((v) => ({
      label: visibilityLabel(v),
      checked: () => current === v,
      run: () => setVisibility(indexes, v),
    }));

  const classRow = (r: ClassTreeRow, c: ClassInfo): HTMLElement => {
    const radio = h("input", {
      checked: c.index === store.activeClassIndex,
      attrs: { type: "radio", name: "active-class", title: "Use for new objects", "aria-label": `Use ${c.name} for new objects` },
    });
    radio.addEventListener("click", (e) => e.stopPropagation());
    radio.addEventListener("change", () => setActiveClass(c.index));

    const twist = r.hasChildren ? twistButton(r) : gap();
    // a parent class's control sets it and every class under it; one of several picked sets them all
    const vis = visibilityButton(
      c.visibility,
      () => {
        const indexes = new Set(rowsActedOn(picks, c.index).flatMap((i) => below.get(i) ?? [i]));
        setVisibility([...indexes], NEXT_VISIBILITY[c.visibility]);
      },
      `c${c.index}`,
    );
    const names = h("div", { cls: "names", title: "Double-click to rename" }, h("div", { cls: "name", text: r.label, attrs: { translate: "no" } }));
    // Rodeo's own layout: the object count in the tooltip, and a "…" for the menu (a right click does the same)
    const bare = ownLayout();
    const count = bare ? null : h("span", { cls: "count", text: String(c.objectCount), title: "Objects in this class" });
    const more = bare ? h("button", { cls: "icon-btn row-more", html: UI_ICON.more, attrs: { type: "button", "aria-label": "More options", title: "More options" } }) : null;
    const classes = ["row", "class-row"];
    if (picks.picked.has(c.index)) classes.push("selected");
    if (c.index === store.activeClassIndex) classes.push("active");
    const row = h(
      "div",
      { cls: classes.join(" "), attrs: { "data-index": String(c.index) }, title: bare ? `Objects in this class: ${c.objectCount}` : undefined },
      twist,
      radio,
      vis,
      names,
      count,
      more,
    );
    indent(row, r.depth);

    row.addEventListener("click", (e) => pick(c.index, e));
    const openMenu = (x: number, y: number, byKey = false): void => {
      picks = contextPicks(picks, c.index);
      render();
      // the rows are new: the keyboard goes back to this one's button
      if (byKey) root.querySelector<HTMLElement>(`[data-index="${c.index}"] .row-more`)?.focus();
      openContextMenu(classMenu(pickedClasses()), x, y, undefined, undefined, byKey);
    };
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openMenu(e.clientX, e.clientY);
    });
    if (more) {
      more.addEventListener("click", (e) => {
        e.stopPropagation();
        const r = more.getBoundingClientRect();
        openMenu(r.left, r.bottom, e.detail === 0);
      });
    }
    names.addEventListener("dblclick", () => rename(c.index));
    return row;
  };

  /** A folder: a level that is no class of its own. Its control shows the classes under it, mixed when they differ. */
  const folderRow = (r: ClassTreeRow, byIndex: ReadonlyMap<number, ClassInfo>): HTMLElement => {
    const under = r.below.map((i) => byIndex.get(i)).filter((c): c is ClassInfo => c !== undefined);
    const state = rollupVisibility(under.map((c) => c.visibility));
    const vis = visibilityButton(state ?? "visible", () => setVisibility(r.below, state === null ? "visible" : NEXT_VISIBILITY[state]), `f${r.key}`);
    if (state === null) {
      vis.classList.add("mixed");
      vis.title = "Some classes differ. Click to set all";
    }
    const total = under.reduce((n, c) => n + c.objectCount, 0);
    const bare = ownLayout();
    const count = bare ? null : h("span", { cls: "count", text: String(total), title: "Objects in these classes" });
    const more = bare ? h("button", { cls: "icon-btn row-more", html: UI_ICON.more, attrs: { type: "button", "aria-label": "More options", title: "More options" } }) : null;
    const row = h(
      "div",
      { cls: "row class-row folder-row", attrs: { "data-folder": r.key }, title: bare ? `Objects in these classes: ${total}` : undefined },
      twistButton(r),
      // where a class's radio is
      h("span", { cls: "tree-gap radio-gap" }),
      vis,
      h("div", { cls: "names" }, h("div", { cls: "name folder-name", text: r.label, attrs: { translate: "no" } })),
      count,
      more,
    );
    indent(row, r.depth);
    row.addEventListener("click", () => toggleFolder(r.key));
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openContextMenu(visibilityItems(state, r.below), e.clientX, e.clientY);
    });
    if (more) {
      more.addEventListener("click", (e) => {
        e.stopPropagation();
        const m = more.getBoundingClientRect();
        openContextMenu(visibilityItems(state, r.below), m.left, m.bottom);
      });
    }
    return row;
  };

  /** The disclosure triangle of a folder or a parent class: it opens and closes what is under it. */
  const twistButton = (r: ClassTreeRow): HTMLElement => {
    const btn = h("button", {
      cls: "tree-twist",
      html: UI_ICON.caret,
      attrs: { type: "button", "aria-expanded": String(r.expanded), "aria-label": r.expanded ? "Collapse" : "Expand" },
    });
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFolder(r.key);
    });
    return btn;
  };

  const gap = (): HTMLElement => h("span", { cls: "tree-gap" });

  /** Each level of the tree is indented by the same step, on the row's first part, whatever the row's own padding is in the look. */
  const indent = (row: HTMLElement, depth: number): void => {
    const first = row.firstElementChild as HTMLElement | null;
    if (depth > 0 && first) first.style.marginLeft = `${depth * 14}px`;
  };

  const pickedClasses = (): ClassInfo[] => {
    const doc = store.session?.doc;
    return (doc?.classes() ?? []).filter((c) => picks.picked.has(c.index));
  };

  /** Starts renaming a class, in the row the list shows for it now. */
  const rename = (index: number): void => {
    const c = store.session?.doc.classes().find((x) => x.index === index);
    const host = list.querySelector<HTMLElement>(`[data-index="${index}"] .names`);
    if (!c || !host) return;
    host.scrollIntoView({ block: "nearest" });
    editInline(host, [c.name], (vals) => {
      if (vals) {
        const name = vals[0] ?? "";
        if (!name) toast("A class needs a name.", "info");
        else attempt("Rename class", (s) => s.renameClass(index, name));
      }
      render();
    });
  };

  /** Every name a class or layer has, so a new one gets a free one. */
  const takenNames = (): Set<string> => {
    const doc = store.session?.doc;
    return new Set([...(doc?.classes().map((c) => c.name) ?? []), ...(doc?.layers().map((l) => l.name) ?? [])]);
  };

  const newClass = (): void => {
    const r = attempt("Create class", (s) => s.createClass(freeClassName("Class", takenNames())));
    if (!r) return;
    picks = { picked: new Set([r.value]), anchor: r.value };
    filter = "";
    search.value = "";
    setActiveClass(r.value);
    render();
    rename(r.value);
  };

  /** A class with all of `c`'s settings, made active, with its name to edit as a new class's is. */
  const duplicateClass = (c: ClassInfo): void => {
    const r = attempt("Duplicate class", (s) => s.duplicateClass(c.index, freeClassName(c.name, takenNames())));
    if (!r) return;
    picks = { picked: new Set([r.value]), anchor: r.value };
    filter = "";
    search.value = "";
    setActiveClass(r.value);
    render();
    rename(r.value);
  };

  const deleteClass = async (c: ClassInfo): Promise<void> => {
    if (c.name === NONE_CLASS) {
      toast('The "None" class cannot be deleted.', "info");
      return;
    }
    const message = `Delete class "${c.name}"? Its objects move to "${NONE_CLASS}".`;
    if (!(await confirmDialog("Delete class", message, "Delete"))) return;
    if (attempt("Delete class", (s) => s.deleteClass(c.index)) && picks.anchor === c.index) picks = { picked: new Set(), anchor: null };
    render();
  };

  /** Edit Class…: the picked classes' properties in one dialog (a field they differ in shows "Varies"); one undo step. */
  const editClasses = async (cs: readonly ClassInfo[]): Promise<void> => {
    const withAttrs = cs.filter((c) => c.attrs);
    const doc = store.session?.doc;
    if (!doc || withAttrs.length === 0) {
      toast("This class has no attributes to edit.", "info");
      return;
    }
    const edits = await classPropertiesDialog(
      doc,
      withAttrs.map((c) => ({ name: c.name, attrs: c.attrs, texture: c.texture, textStyle: c.textStyle })),
    );
    if (!edits) return;
    attempt("Edit Class", (s) =>
      s.batch(() => {
        withAttrs.forEach((c, i) => {
          const changed = changedAttrs(c.attrs, edits.attrs[i] ?? c.attrs);
          if (changed) s.setClassAttributes(c.index, changed);
          if (edits.texture !== null && edits.texture !== c.texture) s.setClassTexture(c.index, edits.texture);
          if (edits.textStyle !== null && edits.textStyle !== c.textStyle) s.setClassTextStyle(c.index, edits.textStyle);
        });
      }),
    );
  };

  /** A right-click on a class's row, for the classes picked (one, or several). */
  const classMenu = (cs: readonly ClassInfo[]): Row[] => {
    const c = cs[0];
    if (!c) return [];
    const many = cs.length > 1;
    const indexes = cs.map((x) => x.index);
    const current = rollupVisibility(cs.map((x) => x.visibility));
    const head: Row[] = many ? [] : [{ label: "Make Active", checked: () => store.activeClassIndex === c.index, run: () => setActiveClass(c.index) }, "-"];
    const tail: Row[] = many
      ? []
      : [
          "-",
          { label: "Rename", run: () => rename(c.index) },
          { label: "New Class", enabled: () => store.session !== null, run: newClass },
          { label: "Duplicate", run: () => duplicateClass(c) },
          { label: "Delete", enabled: () => c.name !== NONE_CLASS, run: () => void deleteClass(c) },
        ];
    return [...head, ...visibilityItems(current, indexes), "-", { label: "Edit Class…", enabled: () => cs.some((x) => x.attrs), run: () => void editClasses(cs) }, ...tail];
  };

  /**
   * Builds the list again. A filter typed is not animated (its rows change on every key), and nor is
   * a list whose rows are not the same rows as before.
   */
  const newDrawing = newDrawingSince();
  function render(animate = true): void {
    const fresh = newDrawing();
    const s = store.session;
    const all = s ? s.doc.classes() : [];
    const byIndex = new Map(all.map((c) => [c.index, c]));
    // a class gone (undone, deleted) is no longer picked
    picks = {
      picked: new Set([...picks.picked].filter((i) => byIndex.has(i))),
      anchor: picks.anchor !== null && byIndex.has(picks.anchor) ? picks.anchor : null,
    };
    // while a filter is typed the matches are a flat list: their folders would hide them
    const tree = hierarchyOn() && filter === "";
    const shown = all.filter((c) => filter === "" || c.name.toLowerCase().includes(filter));
    const rows = classRows(shown, { tree, collapsed });
    order = rows.flatMap((r) => (r.index === null ? [] : [r.index]));
    below = new Map(rows.flatMap((r) => (r.index === null ? [] : [[r.index, r.below] as const])));
    const build = (): void => {
      list.replaceChildren(...rows.map((r) => (r.index === null ? folderRow(r, byIndex) : classRow(r, byIndex.get(r.index)!))));
      if (rows.length === 0) {
        list.append(h("div", { cls: "empty", text: all.length > 0 ? "No matching classes" : "No classes" }));
      }
    };
    if (animate && !fresh && !rebuild) settle(list, build, rowKey);
    else build();
    rebuild = false;
    btnNew.disabled = !s;
    const sel = anchorClass();
    btnDelete.disabled = !sel || sel.name === NONE_CLASS;
  }

  search.addEventListener("input", () => {
    filter = search.value.trim().toLowerCase();
    render(false);
  });

  store.on(["session", "class"], render);
  onClassHierarchy(() => {
    if (hierarchyBox) hierarchyBox.checked = hierarchyOn();
    render();
  });
  onLayoutChange(() => {
    arrange();
    render(false);
  });
  arrange();
  render();
}
