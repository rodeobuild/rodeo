// Checks the Stage Deck and Video Wall plug-in objects' parameters (stageObjects.ts): the words a
// field shows round-trip to the plan's values, a 16:9 wall's height is its width times 9/16, and a
// deck or wall with its own fields reads back what the tool gave it. Run from web/:
//   node --max-old-space-size=8000 --expose-gc --import tsx src/app/tools/stageObjects.check.ts
import { deepStrictEqual, strictEqual } from "node:assert";
import { deckValues, wallHeight, wallValues } from "./stageObjectFields.ts";

let fails = 0;
const check = (name: string, fn: () => void) => {
  try {
    fn();
    console.log("ok  ", name);
  } catch (e) {
    fails++;
    console.log("FAIL", name, (e as Error).message.split("\n")[0]);
  }
};

const deck = {
  shape: "rect",
  width: 2440,
  depth: 1220,
  radius: 1220,
  sweep: 180,
  rails: ["none", "none", "none", "none"],
  structure: "legsBasic",
  diameter: 50,
  profile: "round",
  spacing: 1220,
  hideDeck: false,
  height: 600,
  top: 20,
} as const;

check("a 16:9 wall is its width times 9/16", () => {
  strictEqual(wallHeight(4000), 2250);
  strictEqual(wallHeight(1920), 1080);
});

check("a deck's values carry its height and top thickness", () => {
  const v = deckValues(deck as never);
  strictEqual(v["stage height"], 600);
  strictEqual(v["top thickness"], 20);
});

check("a deck's values are the same for the same settings", () => {
  deepStrictEqual(deckValues(deck as never), deckValues({ ...deck } as never));
});

check("a deck with a different height keeps its own value", () => {
  strictEqual(deckValues({ ...deck, height: 900 } as never)["stage height"], 900);
});

check("a video wall's values carry its bottom and height", () => {
  const led = { shape: "tileFlat", width: 500, capDepth: 30, tubeVertical: true, tubeLength: 1000, basis: "countsSpacing", arrayWidth: 4000, spacing: 0, count: 8, base: "frame" };
  const v = wallValues({ led, bottom: 1000, height: wallHeight(4000) } as never);
  strictEqual(v["bottom height"], 1000);
  strictEqual(v["height"], 2250);
});

console.log(fails ? `${fails} FAILED` : "all stage object checks pass");
process.exit(fails ? 1 : 0);
