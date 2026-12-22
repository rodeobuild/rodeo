/**
 * The number pad over the drawing: the standard views as the pad lays them round the model, which stands on 5.
 * The sides are the elevations, the corners the isometrics from there, and 0 is the plan.
 */
const PAD_VIEWS = ["Top/Plan", "Left Isometric", "Front", "Right Isometric", "Left", "Top", "Right", "Left Rear Isometric", "Back", "Right Rear Isometric"] as const;

/** The View › Standard Views command of a number-pad digit, or null: another key, or the pad's arrows with Num Lock off. */
export function padView(e: Pick<KeyboardEvent, "code" | "key">): string | null {
  const digit = /^Numpad(\d)$/.exec(e.code)?.[1];
  return digit !== undefined && e.key === digit ? `View › Standard Views › ${PAD_VIEWS[Number(digit)]}` : null;
}
