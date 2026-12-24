/**
 * The number pad over the drawing: the standard views as the pad lays them round the model, which stands on 5.
 * The sides are the elevations, the corners the isometrics from there, and 0 is the plan. With Ctrl, 5 and the
 * corners look up from below. Its other keys go with them: + and - zoom, the point fits the selection (or
 * everything), and * changes between perspective and orthogonal (shortcuts.ts).
 */
const PAD_VIEWS = ["Top/Plan", "Left Isometric", "Front", "Right Isometric", "Left", "Top", "Right", "Left Rear Isometric", "Back", "Right Rear Isometric"] as const;
const FROM_BELOW: Readonly<Record<string, string>> = {
  1: "Lower Left Isometric",
  3: "Lower Right Isometric",
  5: "Bottom",
  7: "Lower Left Rear Isometric",
  9: "Lower Right Rear Isometric",
};

type PadKey = Pick<KeyboardEvent, "code" | "key"> & Partial<Pick<KeyboardEvent, "ctrlKey">>;

/** The View › Standard Views command of a number-pad digit, or null: another key, or the pad's arrows with Num Lock off. */
export function padView(e: PadKey): string | null {
  const digit = /^Numpad(\d)$/.exec(e.code)?.[1];
  if (digit === undefined || e.key !== digit) return null;
  const view = e.ctrlKey ? FROM_BELOW[digit] : PAD_VIEWS[Number(digit)];
  return view ? `View › Standard Views › ${view}` : null;
}

/** The menu command of one of the pad's other keys, or null. */
export function padCommand(e: PadKey): string | null {
  switch (e.code) {
    case "NumpadAdd":
      return "View › Zoom In";
    case "NumpadSubtract":
      return "View › Zoom Out";
    case "NumpadDecimal":
      // with Num Lock off it is Delete
      return e.key === "Delete" ? null : "View › Fit to Objects";
    default:
      return null;
  }
}
