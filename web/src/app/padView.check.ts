// Checks the number pad's views: each digit against the pad's own layout round the model (padView.ts), and
// that the menu it runs still lists each name (viewbar.ts). Run with: npx tsx src/app/padView.check.ts

import { readFileSync } from "node:fs";
import { padCommand, padView } from "./padView.ts";

let failed = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const on = (digit: number): string | undefined => padView({ code: `Numpad${digit}`, key: String(digit) })?.replace("View › Standard Views › ", "");

// the pad as it lies on the desk, the model on 5: north is up
const PAD: readonly (readonly [number, string])[] = [
  [7, "Left Rear Isometric"], [8, "Back"], [9, "Right Rear Isometric"],
  [4, "Left"], [5, "Top"], [6, "Right"],
  [1, "Left Isometric"], [2, "Front"], [3, "Right Isometric"],
  [0, "Top/Plan"],
];
const menu = readFileSync(new URL("./viewbar.ts", import.meta.url), "utf8");
for (const [digit, name] of PAD) check(on(digit) === name && menu.includes(`"${name}"`), `${digit} is ${name}, a row of View › Standard Views`);
check(padView({ code: "Digit5", key: "5" }) === null, "the number row's 5 is not the pad's");
check(padView({ code: "Numpad1", key: "End" }) === null, "with Num Lock off the pad's 1 is End");
check(padView({ code: "NumpadEnter", key: "Enter" }) === null, "the pad's Enter is no view");
const below = (digit: number): string | null => padView({ code: `Numpad${digit}`, key: String(digit), ctrlKey: true });
for (const [digit, name] of [[5, "Bottom"], [1, "Lower Left Isometric"], [3, "Lower Right Isometric"], [7, "Lower Left Rear Isometric"], [9, "Lower Right Rear Isometric"]] as const)
  check(below(digit) === `View › Standard Views › ${name}` && menu.includes(`"${name}"`), `Ctrl+${digit} is ${name}, a row of View › Standard Views`);
check(below(2) === null, "Ctrl and a side of the pad is no view");
const rows = readFileSync(new URL("./menubar.ts", import.meta.url), "utf8");
for (const [code, key, name] of [["NumpadAdd", "+", "Zoom In"], ["NumpadSubtract", "-", "Zoom Out"], ["NumpadDecimal", ".", "Fit to Objects"]] as const)
  check(padCommand({ code, key }) === `View › ${name}` && rows.includes(`label: "${name}"`), `${key} is View › ${name}`);
check(padCommand({ code: "NumpadDecimal", key: "Delete" }) === null, "with Num Lock off the pad's point is Delete");
check(padCommand({ code: "Minus", key: "-" }) === null, "the main - is not the pad's");
process.exit(failed ? 1 : 0);
