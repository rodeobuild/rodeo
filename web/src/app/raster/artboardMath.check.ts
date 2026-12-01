// node check: npx tsx src/app/raster/artboardMath.check.ts
import assert from "node:assert/strict";
import { BOARD_GAP, beside, boardAt, boardName, boardSize, dragBoard, nextBoardNumber, oriented, rightOf, sidePixels, BOARD_PRESETS } from "./artboardMath.ts";

assert.equal(BOARD_GAP, 100);
assert.equal(boardName(3), "Artboard 3");

// the presets are Photoshop's sizes
const preset = (id: string) => BOARD_PRESETS.find((p) => p.id === id);
assert.deepEqual([preset("iphone15")?.w, preset("iphone15")?.h], [393, 852]);
assert.deepEqual([preset("ipad")?.w, preset("ipad")?.h], [820, 1180]);
assert.deepEqual([preset("web")?.w, preset("web")?.h], [1920, 1080]);
assert.deepEqual([preset("a4")?.w, preset("a4")?.h], [2480, 3508]);
assert.deepEqual([preset("letter")?.w, preset("letter")?.h], [2550, 3300]);
assert.equal(preset("custom")?.w, undefined);

// names: the next number after the highest, never a repeat
assert.equal(nextBoardNumber([]), 1);
assert.equal(nextBoardNumber(["Artboard 1", "Artboard 2"]), 3);
assert.equal(nextBoardNumber(["Artboard 1", "Artboard 7", "Layer 9"]), 8);
assert.equal(nextBoardNumber(["Artboard 2"]), 3, "a gap is not filled from below");

// a board added beside another: the same size, 100 px away, aligned to its edge
const a = boardAt(0, 0, 393, 852);
assert.deepEqual(beside(a, "right"), { x0: 493, y0: 0, x1: 886, y1: 852 });
assert.deepEqual(beside(a, "left"), { x0: -493, y0: 0, x1: -100, y1: 852 });
assert.deepEqual(beside(a, "bottom"), { x0: 0, y0: 952, x1: 393, y1: 1804 });
assert.deepEqual(beside(a, "top"), { x0: 0, y0: -952, x1: 393, y1: -100 });
assert.deepEqual(boardSize(beside(a, "right")), { w: 393, h: 852 });
assert.deepEqual(rightOf(boardAt(100, 50, 200, 100), 300, 150), { x0: 400, y0: 50, x1: 700, y1: 200 });

// a drag: whole pixels, and no area is no board
assert.deepEqual(dragBoard(10.4, 5.2, 110.1, 55.9), { x0: 10, y0: 5, x1: 111, y1: 56 });
assert.deepEqual(dragBoard(50, 50, 10, 10), { x0: 10, y0: 10, x1: 50, y1: 50 }, "dragged backwards");
assert.equal(dragBoard(5, 5, 5, 20), null);

// portrait and landscape keep the same two sides
assert.deepEqual(oriented(1920, 1080, true), { w: 1080, h: 1920 });
assert.deepEqual(oriented(1080, 1920, false), { w: 1920, h: 1080 });
assert.deepEqual(oriented(500, 500, true), { w: 500, h: 500 });

// typed sizes: whole and at least one
assert.equal(sidePixels(0), 1);
assert.equal(sidePixels(393.6), 394);

console.log("artboardMath.check: all passed");
