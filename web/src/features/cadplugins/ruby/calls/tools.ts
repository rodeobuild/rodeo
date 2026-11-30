// The host calls behind the tools family (api/40_view_camera.rb to api/50_observers.rb): the tool pump's
// activation, the view state, the input point snaps, the picks, and the observer pump. The page gives the
// real canvas (its tool pump, its pick and snap); a check gives stand-ins. Nothing here touches the DOM.
//
// What the page must provide (all OPTIONAL members of RubySide, read when a call needs them):
//   tools       activate(pump, name): route the page's mouse and key events to the kept proc `pump`
//               (dispatch it with [event, payload], see api/41_tools.rb); deactivate(): stop routing
//               (back to the editor's own selection tool). Without it, a tool cannot be selected.
//   viewState() the editor's current view: { scale, originX, originY, width, height } (scale = pixels per
//               millimetre; the model's 0,0 is at pixel originX, originY; model y grows upwards on screen).
//   snapPoint(x, y) the snapped point under a pixel: { at: [x, y, z] in millimetres, kind: "end" | "mid" |
//               "center" | "intersection" | "edge" | "", id? (the drawing object snapped to, or a part key such as
//               "id/e0"), vertex? (a part key of a vertex) }. Without it, the point under the pixel on the ground
//               plane is used (viewState is then needed).
//   pickAt(x, y, aperture) the drawing ids under a pixel, topmost first.
//   pickWindow(x0, y0, x1, y1, mode) the drawing ids inside ("inside") or crossing ("crossing") a pixel window.
//   observerPump  set by the host call observer_pump: the number of the kept proc the page dispatches with
//               ["model", {kind: "new" | "open"}] when the drawing was replaced or opened, and ["selection", {}]
//               when the selection changed in bulk.

import { registerRubyCall, type RubySide } from "../bridge.ts";

/** The editor's view, in the units the tool pump gets it in. */
export interface ViewState {
  /** pixels per millimetre */
  readonly scale: number;
  /** the screen pixel of the model's 0,0 (model +y is up the screen) */
  readonly originX: number;
  readonly originY: number;
  readonly width: number;
  readonly height: number;
}

/** A snapped point: millimetres, the kind of snap, and the object snapped to. */
export interface SnapAnswer {
  readonly at: readonly [number, number, number];
  readonly kind: string;
  readonly id?: string;
  readonly vertex?: string;
}

declare module "../bridge.ts" {
  interface RubySide {
    /** SketchUp's tool stack, through the page's tool pump (see the header) */
    tools?: {
      activate(pump: number, name: string): void;
      deactivate(): void;
    };
    /** the editor's current view (see the header) */
    viewState?(): ViewState;
    /** the snapped point under a pixel (see the header) */
    snapPoint?(x: number, y: number): SnapAnswer;
    /** the drawing objects under a pixel, topmost first */
    pickAt?(x: number, y: number, aperture: number): string[];
    /** the drawing objects inside or crossing a pixel window */
    pickWindow?(x0: number, y0: number, x1: number, y1: number, mode: "inside" | "crossing"): string[];
    /** the number of the kept proc the page dispatches for observer events (set by observer_pump) */
    observerPump?: number;
  }
}

const NO_WINDOW = "there is no drawing window for the tool";

function needView(side: RubySide): ViewState {
  if (!side.viewState) throw new Error("there is no drawing window to read the view from");
  return side.viewState();
}

registerRubyCall("tool_activate", (a, side) => {
  if (!side.tools) throw new Error(NO_WINDOW);
  side.tools.activate(Number(a[0]), String(a[1] ?? ""));
  return null;
});

registerRubyCall("tool_deactivate", (_a, side) => {
  if (!side.tools) throw new Error(NO_WINDOW);
  side.tools.deactivate();
  return null;
});

registerRubyCall("view_state", (_a, side) => needView(side));

/** The snapped point under a pixel: the page's snap, else the point under the pixel on the ground plane. */
registerRubyCall("snap_point", (a, side) => {
  const x = Number(a[0]);
  const y = Number(a[1]);
  if (side.snapPoint) return side.snapPoint(x, y);
  const v = needView(side);
  return { at: [(x - v.originX) / v.scale, (v.originY - y) / v.scale, 0], kind: "" } satisfies SnapAnswer;
});

registerRubyCall("pick_at", (a, side) => {
  if (!side.pickAt) throw new Error("there is no drawing window to pick in");
  return side.pickAt(Number(a[0]), Number(a[1]), Number(a[2] ?? 0));
});

registerRubyCall("pick_window", (a, side) => {
  if (!side.pickWindow) throw new Error("there is no drawing window to pick in");
  const mode = a[4] === "crossing" ? "crossing" : "inside";
  return side.pickWindow(Number(a[0]), Number(a[1]), Number(a[2]), Number(a[3]), mode);
});

registerRubyCall("observer_pump", (a, side) => {
  side.observerPump = Number(a[0]);
  return null;
});
