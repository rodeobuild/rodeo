// Numbering doors and windows: Tools' AEC menu gets Number Doors and Windows… (one undo step, each door and window given its
// prefix, number and tag) and a toggle that gives a newly placed door or window its kind's prefix and a tag (its Mark, the next free number of its kind, comes from placeInWall). Doors and
// windows are numbered apart, each kind in its own sequence. The order and the labels are numbering.ts's.

import type { Row } from "../../app/menu.ts";
import { attempt } from "../../app/commands.ts";
import { edited, kindOf, onPlaced } from "../../app/doorWindow.ts";
import { registerMenu } from "../../app/ext.ts";
import { DOOR, WINDOW, type Kind } from "../../app/doorWindowDraw.ts";
import { NO_DRAWING } from "../../app/menuReasons.ts";
import { store } from "../../app/state.ts";
import { toast } from "../../app/toast.ts";
import { toolPrefs } from "../../app/toolPrefs.ts";
import { numberPlan, type NumberItem, type Order } from "./numbering.ts";

const AUTO_KEY = "rodeo.numberNewDoorsWindows";
/** the toggle's value for this session, kept when localStorage can't hold it */
let autoMemo: boolean | null = null;

function autoNumber(): boolean {
  if (autoMemo !== null) return autoMemo;
  try {
    return localStorage.getItem(AUTO_KEY) !== "off";
  } catch {
    return true;
  }
}

function setAutoNumber(on: boolean): void {
  autoMemo = on;
  try {
    localStorage.setItem(AUTO_KEY, on ? "on" : "off");
  } catch {
    // kept for this session only
  }
}

/**
 * A new door or window already has the next Mark of its kind (placeInWall's withMark); unless the toggle is off it also
 * takes its kind's prefix (D or W) and shows its tag in plan.
 */
onPlaced.push((s, id, kind) => {
  if (!autoNumber()) return;
  edited(s, id, { IDPrefix: kind === DOOR ? "D" : "W", ShowTagin2D: true });
});

/** the doors and windows the dialog numbers: those of the active layer, of every layer, or of the selection */
function candidatesOf(which: string): string[] {
  const s = store.session;
  if (!s) return [];
  if (which === "selection") return [...store.selection];
  const layers = which === "active" ? [store.activeLayerId].filter((l): l is string => !!l) : s.doc.layers().map((l) => l.id);
  return layers.flatMap((layer) => s.doc.objects(layer).map((o) => o.id));
}

async function numberCommand(): Promise<void> {
  const prefs = await toolPrefs("Number Doors and Windows", [
    { kind: "text", key: "doorPrefix", label: "Door Prefix", value: "D" },
    { kind: "text", key: "windowPrefix", label: "Window Prefix", value: "W" },
    { kind: "number", key: "start", label: "Start At", value: 1, min: 0, max: 99999, integer: true },
    { kind: "number", key: "digits", label: "Digits", value: 2, min: 1, max: 6, integer: true },
    {
      kind: "choice",
      key: "order",
      label: "Order",
      value: "lrtb",
      wide: true,
      options: [
        { value: "lrtb", label: "Left to Right, Top to Bottom" },
        { value: "drawn", label: "As Drawn" },
      ],
    },
    {
      kind: "choice",
      key: "which",
      label: "Which",
      value: "all",
      options: [
        { value: "all", label: "All Layers" },
        { value: "active", label: "Active Layer" },
        { value: "selection", label: "Selection" },
      ],
    },
    { kind: "check", key: "tags", label: "Show Tags", value: true },
  ]);
  if (!prefs) return;
  const order = prefs.choice("order") as Order;
  const start = prefs.num("start");
  const digits = prefs.num("digits");
  const tags = prefs.flag("tags");
  const prefixes: Record<Kind, string> = { Door: prefs.choice("doorPrefix"), Window: prefs.choice("windowPrefix") };
  const made = attempt("Number Doors and Windows", (s) =>
    s.batch(() => {
      const items: Record<Kind, NumberItem[]> = { Door: [], Window: [] };
      for (const id of candidatesOf(prefs.choice("which"))) {
        const kind = kindOf(s.doc, id);
        if (!kind) continue;
        const at = s.doc.object(id)?.insertion ?? { x: 0, y: 0 };
        items[kind].push({ id, x: at.x, y: at.y });
      }
      let count = 0;
      for (const kind of [DOOR, WINDOW] as const) {
        for (const { id, label } of numberPlan(items[kind], { start, digits, order })) {
          edited(s, id, { IDPrefix: prefixes[kind], IDLabel: label, ShowTagin2D: tags });
          count++;
        }
      }
      return count;
    }),
  );
  if (made && made.value === 0) toast("No doors or windows to number", "info");
}

function rows(): readonly Row[] {
  const hasDrawing = (): boolean => store.session !== null;
  return [
    { label: "Number Doors and Windows…", enabled: hasDrawing, why: () => (hasDrawing() ? null : NO_DRAWING), run: () => void numberCommand() },
    "-",
    { label: "Tag New Doors and Windows", checked: autoNumber, run: () => setAutoNumber(!autoNumber()) },
  ];
}

registerMenu("AEC", rows);
