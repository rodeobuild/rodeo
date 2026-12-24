// npx tsx src/app/menuAim.check.ts
import assert from "node:assert/strict";
import { aimsAt } from "./menuAim.ts";

const menu = { left: 0, right: 200, top: 0, bottom: 400 };
const right = { left: 200, right: 400, top: 100, bottom: 300 };
const left = { left: -200, right: 0, top: 100, bottom: 300 };
const from = { x: 100, y: 110 };
assert.ok(aimsAt(from, { x: 120, y: 130 }, menu, right), "down and across, towards it");
assert.ok(!aimsAt(from, { x: 101, y: 140 }, menu, right), "straight down the menu");
assert.ok(!aimsAt(from, { x: 90, y: 112 }, menu, right), "away from it");
assert.ok(aimsAt(from, { x: 80, y: 130 }, menu, left), "a submenu on the other side");
assert.ok(!aimsAt(from, { x: 120, y: 60 }, menu, right), "up past its top");
assert.ok(!aimsAt(from, from, menu, right), "not moving");
console.log("menuAim: ok");
