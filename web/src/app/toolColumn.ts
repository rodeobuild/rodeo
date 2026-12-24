// The tool column, down the drawing's left edge in Rodeo's own layout: the tools of one kind of work
// (disciplines.ts), named, one press each. Its head says which and changes it; a button with more of
// its kind behind it (Wall: curved, curtain…) drops them from its chevron, a long press or a
// right-click, and keeps the one last used. The top bar keeps the tools every kind of work shares.

import "./toolColumn.css";
import { roving } from "./a11y.ts";
import { DISCIPLINES, isCommand, workOf, type ColumnCommand, type Discipline, type ToolFamily } from "./disciplines.ts";
import { byId, h } from "./dom.ts";
import { TOOL_ICON, UI_ICON } from "./icons.ts";
import { closeContextMenu, openContextMenu, rowEnabled, type Row } from "./menu.ts";
import { menuItemAt, runMenuCommand } from "./menubar.ts";
import { EASE_OUT, still } from "./motion.ts";
import { screenTip } from "./screenTips.ts";
import { store, type ToolId } from "./state.ts";
import { toolDef, toolScreenTip } from "./toolbar.ts";
import { COMMAND_ICON, WORK_ICON } from "./workIcons.ts";
import { columnNames, heldTool, holdTool, onToolColumn, setColumnNames, setDrawingWork, setToolColumnWanted, setWork, toolColumnOn, workChosen, workNow } from "./toolColumnState.ts";
import { onToolKeys, toolKeyLabel } from "./toolKeys.ts";

/** a press this long on a button drops its family (ms) */
const HOLD_MS = 380;

let root: HTMLElement;
let list: HTMLElement;
let head: HTMLButtonElement;
let foot: HTMLButtonElement;
let choose: (id: ToolId) => void = () => {};
/** what brings each button up to date, for the kind of work shown */
let syncTools: (() => void)[] = [];
let syncCommands: (() => void)[] = [];
let shown: Discipline | null = null;
let named: boolean | null = null;
let queued = 0;

const toolName = (id: ToolId): string => toolDef(id)?.label ?? id;

/** A menu beside a button, clear of the column. */
function dropBeside(btn: HTMLElement, rows: readonly Row[], keyboard: boolean): void {
  const r = btn.getBoundingClientRect();
  const edge = root.getBoundingClientRect().right;
  openContextMenu(rows, edge + 2, r.top - 4, undefined, undefined, keyboard);
}

function toolButton(family: ToolFamily): HTMLElement {
  const { tools } = family;
  const now = (): ToolId => heldTool(tools) as ToolId;
  const icon = h("span", { cls: "tc-icon" });
  const name = h("span", { cls: "tc-name" });
  const key = h("span", { cls: "tc-key" });
  const btn = h("button", { cls: "tc-tool", attrs: { type: "button" } }, icon, name, key);
  screenTip(btn, () => toolScreenTip(now()));
  const item = h("div", { cls: "tc-item" }, btn);
  const take = (id: ToolId): void => {
    holdTool(tools, id);
    choose(id);
    sync();
  };
  let held = false;
  btn.addEventListener("click", () => {
    if (held) {
      held = false;
      return;
    }
    // so Space keeps working for panning instead of re-pressing the button
    btn.blur();
    choose(now());
  });
  if (tools.length > 1) {
    const rows = (): Row[] => tools.map((id): Row => ({ label: toolName(id), icon: TOOL_ICON[id], keys: toolKeyLabel(id) || undefined, checked: () => store.tool === id, run: () => take(id) }));
    const more = h("button", { cls: "tc-more", html: UI_ICON.caret, attrs: { type: "button", "aria-haspopup": "menu" } });
    more.addEventListener("click", (e) => {
      if (e.detail !== 0) more.blur();
      dropBeside(item, rows(), e.detail === 0);
    });
    item.classList.add("has-more");
    item.append(more);
    btn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropBeside(item, rows(), false);
    });
    let timer = 0;
    const stop = (): void => window.clearTimeout(timer);
    btn.addEventListener("pointerdown", (e) => {
      held = false;
      if (e.button !== 0) return;
      timer = window.setTimeout(() => {
        held = true;
        dropBeside(item, rows(), false);
      }, HOLD_MS);
    });
    for (const type of ["pointerup", "pointerleave", "pointercancel"] as const) btn.addEventListener(type, stop);
  }
  const sync = (): void => {
    if (tools.includes(store.tool)) holdTool(tools, store.tool);
    const id = now();
    const on = store.tool === id;
    if (btn.dataset.tool !== id) {
      btn.dataset.tool = id;
      icon.innerHTML = TOOL_ICON[id];
      name.textContent = toolName(id);
      btn.setAttribute("aria-label", toolName(id));
      item.querySelector(".tc-more")?.setAttribute("aria-label", `More like ${toolName(tools[0])}`);
    }
    key.textContent = toolKeyLabel(id);
    btn.setAttribute("aria-pressed", String(on));
    item.classList.toggle("active", on);
  };
  syncTools.push(sync);
  sync();
  return item;
}

function commandButton(command: ColumnCommand): HTMLElement {
  const btn = h(
    "button",
    { cls: "tc-tool tc-command", attrs: { type: "button", "aria-label": command.label } },
    h("span", { cls: "tc-icon", html: COMMAND_ICON[command.icon] }),
    h("span", { cls: "tc-name", text: command.label }),
  );
  let why = "";
  screenTip(btn, () => ({ title: command.label, detail: why || undefined }));
  btn.addEventListener("click", () => {
    btn.blur();
    if (btn.getAttribute("aria-disabled") !== "true") runMenuCommand(command.run);
  });
  // whether it applies now is the menu row's own to say, and what is missing when it doesn't
  const sync = (): void => {
    const row = menuItemAt(command.run);
    const off = !row || !rowEnabled(row);
    why = off ? (row?.why?.() ?? "") : "";
    if (off) btn.setAttribute("aria-disabled", "true");
    else btn.removeAttribute("aria-disabled");
    btn.classList.toggle("on", row?.checked?.() === true);
  };
  syncCommands.push(sync);
  return h("div", { cls: "tc-item" }, btn);
}

/** The menu rows that choose the kind of work. */
export function workRows(): Row[] {
  return DISCIPLINES.map((d): Row => ({ label: d.label, i18n: d.i18n, icon: WORK_ICON[d.icon], checked: () => workNow().id === d.id, run: () => setWork(d.id) }));
}

/** The commands follow the selection and the view, once per frame however much changed. */
function queueCommands(): void {
  if (queued || syncCommands.length === 0) return;
  queued = requestAnimationFrame(() => {
    queued = 0;
    if (!root.hidden) for (const fn of syncCommands) fn();
  });
}

/** the objects of a drawing asked what they are, and the plug-in objects of them named */
const ASKED = 4000;
const NAMED = 300;

/** the drawing last read for its kind of work: it is read as it comes to the front, not as it is drawn on */
let read: WeakRef<NonNullable<typeof store.session>> | null = null;

/** Until a kind of work is chosen, a drawing that opens brings its own tools: a lighting plan the theatre's. */
function readDrawing(): void {
  // held weakly: a drawing that is asleep or closed gives its memory back
  if (workChosen() || store.session === (read?.deref() ?? null)) return;
  read = store.session && new WeakRef(store.session);
  const doc = store.session?.doc;
  const kinds: { type: string; plugin?: string }[] = [];
  let plugins = 0;
  for (const layer of doc?.layers() ?? []) {
    for (const o of doc!.objects(layer.id)) {
      if (kinds.length >= ASKED) break;
      if (o.typeName !== "plug-in-object") kinds.push({ type: o.typeName });
      else if (plugins++ < NAMED) kinds.push({ type: o.typeName, plugin: doc!.records(o.id).find((r) => r.parametric)?.name });
    }
  }
  setDrawingWork(workOf(kinds));
}

/** Shows the column, or not, for the kind of work chosen. */
function build(): void {
  const on = toolColumnOn() && store.session !== null;
  const names = columnNames();
  root.hidden = !on;
  root.classList.toggle("named", names);
  document.documentElement.dataset.toolColumn = on ? (names ? "named" : "icons") : "off";
  if (!on) return;
  readDrawing();
  const work = workNow();
  if (named !== names) {
    foot.title = names ? "Icons only" : "Show names";
    foot.setAttribute("aria-label", foot.title);
  }
  const fresh = shown !== work;
  // the first showing comes with the drawing; a change of work, or of names, arrives row by row
  const arrives = shown !== null && (fresh || named !== names);
  named = names;
  if (fresh) {
    shown = work;
    head.replaceChildren(h("span", { cls: "tc-icon", html: WORK_ICON[work.icon] }), h("span", { cls: "tc-name", text: work.label, attrs: { "data-i18n": work.i18n } }), h("span", { cls: "tc-caret", html: UI_ICON.caret }));
    head.setAttribute("aria-label", `${work.label} tools`);
    syncTools = [];
    syncCommands = [];
    list.replaceChildren(...work.parts.map((part) => h("div", { cls: "tc-part", attrs: { role: "group" } }, ...part.map((item) => (isCommand(item) ? commandButton(item) : toolButton(item))))));
    list.scrollTop = 0;
  }
  queueCommands();
  if (arrives && !still()) {
    [...list.querySelectorAll<HTMLElement>(".tc-item")].forEach((el, i) => {
      el.animate([{ opacity: 0, transform: "translateX(-8px)" }, { opacity: 1, transform: "none" }], { duration: 200, delay: i * 12, easing: EASE_OUT, fill: "backwards" });
    });
  }
}

/** Puts the column beside the drawing. */
export function mountToolColumn(setTool: (id: ToolId) => void): void {
  choose = setTool;
  head = h("button", { cls: "tc-head", attrs: { type: "button", "aria-haspopup": "menu" } });
  screenTip(head, () => ({ title: "Kind of work", detail: "Choose which tools are here" }));
  head.addEventListener("click", (e) => {
    if (e.detail !== 0) head.blur();
    closeContextMenu();
    dropBeside(head, workRows(), e.detail === 0);
  });
  list = h("div", { cls: "tc-list" });
  foot = h("button", { cls: "tc-foot", html: UI_ICON.caret, attrs: { type: "button" } });
  foot.addEventListener("click", () => {
    foot.blur();
    setColumnNames(!columnNames());
  });
  root = h("nav", { cls: "toolcol", hidden: true, attrs: { id: "toolcol", role: "toolbar", "aria-label": "Tools for this work", "aria-orientation": "vertical" } }, head, list, foot);
  root.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openContextMenu(
      [...workRows(), "-", { label: "Show Names", checked: columnNames, run: () => setColumnNames(!columnNames()) }, { label: "Hide Tool Column", run: () => setToolColumnWanted(false) }],
      e.clientX,
      e.clientY,
    );
  });
  // one stop in the Tab order; Up and Down move between the buttons
  roving(root, () => [...root.querySelectorAll<HTMLElement>("button")], { axis: "y" });
  byId("workspace").prepend(root);
  onToolColumn(build);
  store.on("session", build);
  store.on("tool", () => {
    for (const fn of syncTools) fn();
    root.querySelector(".tc-item.active")?.scrollIntoView({ block: "nearest" });
  });
  onToolKeys(() => {
    for (const fn of syncTools) fn();
  });
  store.on(["session", "selection", "view3d", "viz3d", "layer"], queueCommands);
  build();
}
