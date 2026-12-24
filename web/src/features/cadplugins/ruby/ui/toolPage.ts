// A SketchUp extension's own tool on the page (calls/tools.ts says what Ruby expects): while one is
// active the drawing's mouse and keys go to it, an event at a time through its "pump" proc, and what
// its draw method drew is painted over the drawing until its next frame. The plan view is the tool's
// view: pixels are from the canvas's top left, as SketchUp counts them. Esc cancels what the tool is
// doing; Esc again with nothing left (or choosing one of Rodeo's own tools) puts the tool away.

import { h } from "../../../../app/dom.ts";
import { appContext, registerOverlay, type AppContext } from "../../../../app/ext.ts";
import { pickAllObjects } from "../../../../app/hittest.ts";
import { store } from "../../../../app/state.ts";
import type { RubySide } from "../bridge.ts";
import "./tool.css";

type Call = (handler: number, args?: readonly unknown[]) => Promise<string>;

/** One thing a tool's draw method drew, as api/40_view_camera.rb records it. */
interface DrawItem {
  readonly kind: "lines" | "strip" | "loop" | "polygon" | "points" | "text";
  readonly space: "model" | "screen";
  readonly pts: readonly (readonly number[])[];
  readonly color?: string;
  readonly alpha?: number;
  readonly width?: number;
  readonly dash?: string;
  readonly text?: string;
  readonly size?: number;
}

interface PumpAnswer {
  readonly redraw?: boolean;
  readonly items?: readonly DrawItem[];
  readonly tooltip?: string;
  readonly done?: boolean;
}

/** SketchUp's flag bits for the buttons and modifiers held (api/41_tools.rb). */
const MK_LBUTTON = 1;
const MK_RBUTTON = 2;
const MK_SHIFT = 4;
const MK_CONTROL = 8;
const MK_MBUTTON = 16;
const MK_ALT = 32;
const MK_COMMAND = 64;

/** The key numbers SketchUp gives a tool, for the keys that aren't letters or digits. */
const KEYS: Readonly<Record<string, number>> = {
  Backspace: 0x08,
  Tab: 0x09,
  Enter: 0x0d,
  Shift: 0x10,
  Control: 0x11,
  Alt: 0x12,
  Escape: 0x1b,
  " ": 0x20,
  PageUp: 0x21,
  PageDown: 0x22,
  End: 0x23,
  Home: 0x24,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  Insert: 0x2d,
  Delete: 0x2e,
  Meta: 0x5b,
};

const DASHES: Readonly<Record<string, number[]>> = { "-": [6, 4], ".": [2, 3], _: [12, 5], "-.-": [8, 3, 2, 3] };

interface Active {
  readonly pump: number;
  readonly name: string;
  items: readonly DrawItem[];
  /** an event is with Ruby: the next waits, and only the latest mouse move is kept */
  busy: boolean;
  readonly queue: [string, Record<string, unknown>][];
  frameWanted: boolean;
  /** what is typed for the measurements box, sent to the tool on Enter */
  typed: string;
  /** Esc was pressed with nothing typed and nothing drawn since: the next one puts the tool away */
  idleEscapes: number;
}

let active: Active | null = null;
let badge: HTMLElement | null = null;
/** what the tool last put in SketchUp's status bar */
let statusText = "";

/** Shows the status text an extension set, beside its tool's name; false when no tool is at work to show it by. */
export function setToolStatus(text: string): boolean {
  if (!active) return false;
  statusText = text;
  showBadge();
  return true;
}

function flagsOf(e: MouseEvent | KeyboardEvent): number {
  let f = 0;
  if ("buttons" in e) {
    if (e.buttons & 1) f |= MK_LBUTTON;
    if (e.buttons & 2) f |= MK_RBUTTON;
    if (e.buttons & 4) f |= MK_MBUTTON;
  }
  if (e.shiftKey) f |= MK_SHIFT;
  if (e.ctrlKey) f |= MK_CONTROL;
  if (e.altKey) f |= MK_ALT;
  if (e.metaKey) f |= MK_COMMAND;
  return f;
}

function viewState(app: AppContext): { scale: number; originX: number; originY: number; width: number; height: number } {
  const o = app.view.toScreen({ x: 0, y: 0 });
  return { scale: app.view.scale, originX: o.x, originY: o.y, width: app.view.width, height: app.view.height };
}

function showBadge(): void {
  if (!active) {
    badge?.remove();
    badge = null;
    return;
  }
  if (!badge) {
    badge = h("div", { cls: "su-tool-badge", attrs: { role: "status", translate: "no" } });
    document.body.append(badge);
  }
  badge.textContent = active.typed ? `${active.name}: ${active.typed}` : statusText ? `${active.name}: ${statusText}` : `${active.name} (Esc ends it)`;
}

registerOverlay((p) => {
  const a = active;
  if (!a || !a.items.length) return;
  const app = appContext();
  if (!app) return;
  const { ctx } = p;
  const at = (pt: readonly number[], space: string): { x: number; y: number } => (space === "screen" ? { x: pt[0] ?? 0, y: pt[1] ?? 0 } : p.toScreen({ x: pt[0] ?? 0, y: pt[1] ?? 0 }));
  ctx.save();
  for (const item of a.items) {
    const pts = item.pts.map((q) => at(q, item.space));
    if (!pts.length) continue;
    ctx.globalAlpha = item.alpha ?? 1;
    ctx.strokeStyle = item.color ?? "#000000";
    ctx.fillStyle = item.color ?? "#000000";
    ctx.lineWidth = item.width ?? 1;
    ctx.setLineDash(DASHES[item.dash ?? ""] ?? []);
    if (item.kind === "text") {
      ctx.font = `${Math.max(11, item.size ?? 12)}px system-ui, sans-serif`;
      ctx.fillText(item.text ?? "", (pts[0] as { x: number }).x, (pts[0] as { y: number }).y);
      continue;
    }
    if (item.kind === "points") {
      const s = item.size ?? 6;
      for (const q of pts) ctx.strokeRect(q.x - s / 2, q.y - s / 2, s, s);
      continue;
    }
    ctx.beginPath();
    if (item.kind === "lines") {
      for (let i = 0; i + 1 < pts.length; i += 2) {
        ctx.moveTo((pts[i] as { x: number }).x, (pts[i] as { y: number }).y);
        ctx.lineTo((pts[i + 1] as { x: number }).x, (pts[i + 1] as { y: number }).y);
      }
      ctx.stroke();
      continue;
    }
    pts.forEach((q, i) => (i === 0 ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y)));
    if (item.kind === "polygon") {
      ctx.closePath();
      ctx.fill();
    } else {
      if (item.kind === "loop") ctx.closePath();
      ctx.stroke();
    }
  }
  ctx.restore();
});

/**
 * The members of RubySide the tools family's calls use, for a Ruby whose kept procs `call` runs.
 * `endTool` asks Ruby to put its tool away (select_tool(nil)), which comes back here as deactivate.
 */
export function pageToolSide(call: Call, endTool: () => void): Partial<RubySide> {
  const app = (): AppContext | null => appContext();

  const stop = (): void => {
    const ctx = app();
    if (!active) return;
    active = null;
    ctx?.controller.setPointerGate(null);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    showBadge();
    ctx?.requestDraw();
  };

  /** Sends the next waiting event to Ruby, and a frame when the tool asked for one. */
  const drain = async (): Promise<void> => {
    const a = active;
    const ctx = app();
    if (!a || !ctx || a.busy) return;
    const next = a.queue.shift() ?? (a.frameWanted ? (["draw", {}] as [string, Record<string, unknown>]) : null);
    if (!next) return;
    if (next[0] === "draw") a.frameWanted = false;
    a.busy = true;
    let answer: PumpAnswer = {};
    try {
      answer = (JSON.parse(await call(a.pump, [next[0], { ...next[1], view: viewState(ctx) }])) ?? {}) as PumpAnswer;
    } catch {
      answer = {};
    }
    a.busy = false;
    if (active !== a) return;
    if (answer.items) {
      a.items = answer.items;
      ctx.requestDraw();
    }
    if (answer.redraw) a.frameWanted = true;
    if (answer.done) {
      stop();
      return;
    }
    void drain();
  };

  const send = (event: string, payload: Record<string, unknown> = {}): void => {
    const a = active;
    if (!a) return;
    // only the latest move waits: a tool never needs the ones it missed
    if (event === "mouse_move") {
      const i = a.queue.findIndex((q) => q[0] === "mouse_move");
      if (i >= 0) a.queue.splice(i, 1);
    }
    a.queue.push([event, payload]);
    void drain();
  };

  function onKeyDown(e: KeyboardEvent): void {
    const a = active;
    if (!a || document.querySelector(".menu-dialog-backdrop:not([data-leaving]), dialog[open]") || (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]"))) return;
    if (e.metaKey || e.ctrlKey) return;
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      if (a.typed) a.typed = "";
      else {
        a.idleEscapes++;
        send("cancel", { reason: 0 });
        // a second Esc with nothing going on puts the tool away, as choosing another tool would
        if (a.idleEscapes >= 2) endTool();
      }
      showBadge();
      return;
    }
    a.idleEscapes = 0;
    if (e.key === "Enter") {
      e.preventDefault();
      if (a.typed) send("user_text", { text: a.typed });
      else send("return");
      a.typed = "";
    } else if (e.key === "Backspace" && a.typed) {
      e.preventDefault();
      a.typed = a.typed.slice(0, -1);
    } else if (e.key.length === 1 && /[0-9a-zA-Z.,'"\-+*/;:<>@ ]/.test(e.key) && (a.typed !== "" || /[0-9.\-]/.test(e.key))) {
      // a number starts what goes to the measurements box; letters follow it (units)
      e.preventDefault();
      a.typed += e.key;
    } else {
      const key = KEYS[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) : 0);
      if (key) send("key_down", { key, repeat: e.repeat ? 2 : 1, flags: flagsOf(e) });
    }
    showBadge();
  }

  function onKeyUp(e: KeyboardEvent): void {
    if (!active || (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]"))) return;
    const key = KEYS[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) : 0);
    if (key) send("key_up", { key, repeat: 1, flags: flagsOf(e) });
  }

  return {
    tools: {
      activate(pump, name) {
        const ctx = app();
        if (!ctx) return;
        if (active) stop();
        ctx.setTool("select");
        statusText = "";
        active = { pump, name: name.split("::").pop() ?? name, items: [], busy: false, queue: [], frameWanted: true, typed: "", idleEscapes: 0 };
        const a = active;
        let last = 0;
        ctx.controller.setPointerGate((e, phase) => {
          if (active !== a) return false;
          if (phase === "cancel") return false;
          const r = ctx.canvas.getBoundingClientRect();
          const x = e.clientX - r.left;
          const y = e.clientY - r.top;
          const flags = flagsOf(e);
          if (phase === "move") {
            // the middle button still pans the drawing
            if (e.buttons & 4) return false;
            send("mouse_move", { flags, x, y });
            return true;
          }
          a.idleEscapes = 0;
          const button = e.button === 0 ? "l" : e.button === 2 ? "r" : "m";
          if (button === "m") return false;
          if (phase === "down") {
            send(`${button}_down`, { flags, x, y });
            // two presses close together are a double click, sent after the second release
          } else {
            send(`${button}_up`, { flags, x, y });
            const now = performance.now();
            if (button === "l" && now - last < 350) send("l_double", { flags, x, y });
            last = now;
          }
          return true;
        });
        window.addEventListener("keydown", onKeyDown, true);
        window.addEventListener("keyup", onKeyUp, true);
        showBadge();
        void drain();
      },
      deactivate() {
        stop();
      },
    },
    viewState() {
      const ctx = app();
      return ctx ? viewState(ctx) : { scale: 1, originX: 0, originY: 0, width: 1, height: 1 };
    },
    snapPoint(x, y) {
      const ctx = app();
      if (!ctx) return { at: [0, 0, 0], kind: "" };
      const snapped = ctx.snap.snap(ctx.view.toWorld(x, y), ctx.view);
      const kind = snapped.kind === "end" || snapped.kind === "mid" || snapped.kind === "center" || snapped.kind === "intersection" ? snapped.kind : snapped.kind ? "edge" : "";
      return { at: [snapped.pos.x, snapped.pos.y, 0], kind };
    },
    pickAt(x, y) {
      const ctx = app();
      if (!ctx) return [];
      const layers = ctx.scene.pickableLayers(store.activeLayerId);
      const ids = pickAllObjects(ctx.scene, ctx.view, { x, y }, layers).map((o) => ctx.scene.unitOf(o, store.editGroupId) ?? o.id);
      return [...new Set(ids)];
    },
    pickWindow(x0, y0, x1, y1, mode) {
      const ctx = app();
      const doc = store.session?.doc;
      const layer = store.activeLayerId;
      if (!ctx || !doc || !layer) return [];
      const a = ctx.view.toWorld(Math.min(x0, x1), Math.max(y0, y1));
      const b = ctx.view.toWorld(Math.max(x0, x1), Math.min(y0, y1));
      const out: string[] = [];
      for (const o of doc.objects(layer)) {
        if (o.parentId !== store.editGroupId) continue;
        const box = o.shape?.bbox ?? o.bounds;
        if (!box) continue;
        const inside = box.x0 >= a.x && box.x1 <= b.x && box.y0 >= a.y && box.y1 <= b.y;
        const touches = box.x1 >= a.x && box.x0 <= b.x && box.y1 >= a.y && box.y0 <= b.y;
        if (mode === "inside" ? inside : touches) out.push(o.id);
      }
      return out;
    },
  };
}

/** Puts the extension's tool away (Ruby is stopping, or Rodeo's own tool was chosen). */
export function endRubyTool(): void {
  if (!active) return;
  const ctx = appContext();
  active = null;
  ctx?.controller.setPointerGate(null);
  showBadge();
  ctx?.requestDraw();
}

export function rubyToolActive(): boolean {
  return active !== null;
}
