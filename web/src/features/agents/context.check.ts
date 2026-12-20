// What the agent is told of the selection, and how the chat names it (context.ts), against a
// small hand-made document: a rectangle with a name and a class, a group holding a line, and a
// 3D object that has only bounds. Run with: npx tsx src/features/agents/context.check.ts

import type { DrawingRef } from "../../app/ext.ts";
import type { VwxDocument } from "@rodeo.build/vwx";
import { SELECTION_LINES, objectLabel, objectLine, objectNote, planBounds, planBoundsOf, selectionKinds, selectionLabel, selectionNote } from "./context.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

interface Obj {
  id: string;
  typeName: string;
  kind: string;
  layerId: string;
  parentId: string | null;
  className: string;
  name?: string;
  shape: { bbox: { x0: number; y0: number; x1: number; y1: number } } | null;
  bounds?: { x0: number; y0: number; x1: number; y1: number };
}

const objs: Obj[] = [
  { id: id(1), typeName: "Rectangle", kind: "rect", layerId: "L", parentId: null, className: "Furniture", name: "Worktop", shape: { bbox: { x0: 0, y0: 0, x1: 2400, y1: 600 } } },
  { id: id(2), typeName: "Group", kind: "group", layerId: "L", parentId: null, className: "None", shape: null },
  { id: id(3), typeName: "Line", kind: "line", layerId: "L", parentId: id(2), className: "None", shape: { bbox: { x0: 1000, y0: 1000, x1: 3000, y1: 1000 } } },
  { id: id(4), typeName: "Mesh", kind: "other", layerId: "L", parentId: null, className: "None", shape: null, bounds: { x0: -500, y0: -500, x1: 500, y1: 1500 } },
  ...Array.from({ length: 20 }, (_, i): Obj => ({ id: id(100 + i), typeName: "Wall", kind: "other", layerId: "L", parentId: null, className: "None", shape: { bbox: { x0: i * 100, y0: 0, x1: i * 100 + 50, y1: 3000 } } })),
];
const doc = {
  object: (x: string) => objs.find((o) => o.id === x) ?? null,
  objects: (layer: string) => objs.filter((o) => o.layerId === layer),
  layers: () => [{ id: "L", name: "Ground Floor" }],
} as unknown as VwxDocument;
const drawing = (selection: string[]): DrawingRef => ({ session: { doc }, selection: () => new Set(selection) }) as unknown as DrawingRef;

// what an object is
const worktop = objectNote(doc, id(1));
check(worktop?.type === "Rectangle" && worktop.name === "Worktop" && worktop.class === "Furniture" && worktop.layer === "Ground Floor", "an object's kind, name, class and layer");
check(worktop?.size?.[0] === 2400 && worktop.size[1] === 600 && worktop.at?.[0] === 1200 && worktop.at[1] === 300, "its size and middle in plan");
check(objectNote(doc, id(2))?.class === undefined, "the class None is not said");
check(objectNote(doc, "nothing") === null, "nothing for an id the drawing has not");
check(objectLine(worktop!) === `${id(1)} Rectangle "Worktop", class "Furniture", layer "Ground Floor", 2400 × 600 mm at (1200, 300)`, "an object in a line, its id first");

// where it lies
check(JSON.stringify(planBounds(doc, id(2))) === JSON.stringify({ x0: 1000, y0: 1000, x1: 3000, y1: 1000 }), "a group lies where what it holds does");
check(planBounds(doc, id(4))?.y1 === 1500, "a 3D object lies where its bounds say");
check(JSON.stringify(planBoundsOf(doc, [id(1), id(4)])) === JSON.stringify({ x0: -500, y0: -500, x1: 2400, y1: 1500 }), "several objects' box is the box round them all");
check(planBoundsOf(doc, ["nothing"]) === null, "no box for no objects");

// what the chat calls things
check(objectLabel(doc, id(1)) === "Worktop" && objectLabel(doc, id(3)) === "Line" && objectLabel(doc, "nothing") === null, "an object is called by its name, else by its kind");
check(selectionLabel(doc, [id(1)]) === "Worktop" && selectionLabel(doc, [id(1), id(3)]) === "2 objects", "one selected object by its name, several by their count");
check(selectionKinds(doc, [id(100), id(101), id(1)]) === "2 × Wall, Rectangle", "the kinds selected, the most first");

// what the agent is told
check(selectionNote(drawing([])) === "Nothing is selected.", "an empty selection is said");
const one = selectionNote(drawing([id(1)]));
check(one.startsWith("The user has 1 object selected") && one.includes(`- ${id(1)} Rectangle "Worktop"`), "one object selected, in its line");
const many = selectionNote(drawing(objs.filter((o) => o.typeName === "Wall").map((o) => o.id)));
check(many.startsWith("The user has 20 objects selected") && many.split("\n- ").length - 1 === SELECTION_LINES + 1 && many.includes(`and ${20 - SELECTION_LINES} more`), "many selected: the first few said, the rest counted");
check(selectionNote(drawing([id(1)]), [id(3)]).includes(`${id(3)} Line`), "a message's own objects are said in place of the selection as it stands");

console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
