// Checks which colour a fill is seen in, and what Find and Modify sets to change it. Run from web/:
//   npx tsx packages/vwx/src/fillColor.check.ts
// A solid fill (pattern 1, "Solid Background" in Vectorworks) draws the fill background colour, so the
// patch that recolours it must set fillBack, as the Attributes palette's Fill colour does; setting only
// the foreground leaves the canvas as it was. Pattern 2 (Solid Foreground) draws the foreground.
import { shownFillColor, solidFillPatch } from "./attrs.ts";

let failed = 0;
function expect(name: string, got: unknown, want: unknown): void {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    failed++;
    console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}

expect("solid shows its background", shownFillColor({ fillPattern: 1, fillFore: 5, fillBack: 9 }), 9);
expect("solid foreground shows its foreground", shownFillColor({ fillPattern: 2, fillFore: 5, fillBack: 9 }), 5);
expect("a pattern's ground is the background", shownFillColor({ fillPattern: 20, fillFore: 5, fillBack: 9 }), 9);

// after a Find and Modify fill change, the colour that is drawn is the new one
const before = { fillPattern: 1, fillFore: 5, fillBack: 9 };
const after = { ...before, ...solidFillPatch(42) };
expect("changed fill is drawn", shownFillColor(after), 42);
expect("hatched object becomes solid", after.fillPattern, 1);

if (failed) process.exit(1);
console.log("fillColor ok");
