// Checks the guest view of a drawing (guestDoc.ts) under Node. Run from web/:
//   npx tsx src/features/cadplugins/guestDoc.check.ts
// A blank millimetre drawing gets one of each kind a guest can add, and each reads back as its kind
// with its geometry; classes are made by name, a look is set and read, objects are moved, copied,
// reshaped in place, grouped and erased, and a run of changes is joined into one undo step.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { bulgedVertices, GuestDoc, type AppSide, type Ent } from "./guestDoc.ts";

let passed = 0;
function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
}
const near = (a: number | undefined, b: number, eps = 1e-6): boolean => a !== undefined && Math.abs(a - b) <= eps;

const s = openVwx(blankDrawing("mm"), "blank.vwx");
const space = s.doc.layers()[0]!.id;
let selected: string[] = [];
let active = s.doc.classes()[0]!.index;
const app: AppSide = {
  activeSpace: () => space,
  activeClass: () => active,
  setActiveClass: (i) => (active = i),
  selection: () => selected,
  select: (ids) => (selected = [...ids]),
  drawAttrs: () => null,
};
const g = new GuestDoc(s, app);
const one = (id: string): Ent => {
  const e = g.get(id);
  if (!e) throw new Error(`no object ${id}`);
  return e;
};

ok(g.units().mm === 1, "millimetre drawing");
ok(g.all().length === 0, "blank drawing is empty");
ok(g.spaces().length === 1 && g.spaces()[0]!.kind === "design", "one design layer");

const line = g.add({ kind: "line", a: [0, 0, 0], b: [100, 50, 0] });
ok(one(line).kind === "line" && near(one(line).b?.[0], 100) && near(one(line).b?.[1], 50), "line reads back");

const circle = g.add({ kind: "circle", center: [10, 20, 0], radius: 30 }, { layer: "Walls", pen: "#ff0000" });
ok(one(circle).kind === "circle" && near(one(circle).radius, 30) && near(one(circle).center?.[1], 20), "circle reads back");
ok(one(circle).layer === "Walls", "circle is in the class made for it");
ok(one(circle).pen?.toLowerCase() === "#ff0000", `circle pen is red, got ${one(circle).pen}`);
ok(g.layer("walls")?.name === "Walls", "class found whatever its case");

const arc = g.add({ kind: "arc", center: [0, 0, 0], radius: 10, start: 30, sweep: 90 });
ok(one(arc).kind === "arc" && near(one(arc).start, 30) && near(one(arc).sweep, 90), "arc reads back");

const ell = g.add({ kind: "ellipse", center: [0, 0, 0], radius: 40, radiusY: 10 });
ok(one(ell).kind === "ellipse" && near(one(ell).radius, 40) && near(one(ell).radiusY, 10), "ellipse reads back");

const poly = g.add({ kind: "polyline", points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], closed: true });
ok(one(poly).kind === "polyline" && one(poly).points?.length === 4 && one(poly).closed === true, "closed polygon reads back");

const bulged = g.add({ kind: "polyline", points: [[0, 0, 0], [20, 0, 0], [20, 20, 0]], closed: false, bulges: [1, 0, 0] });
ok(one(bulged).kind === "polyline" && (one(bulged).points?.length ?? 0) > 3, "bulged polyline is curved (more points than given)");
const bv = bulgedVertices([[0, 0, 0], [2, 0, 0]], [1, 0], false);
ok(bv.points.length === 3 && near(bv.points[1]!.x, 1) && near(bv.points[1]!.y, -1) && bv.vertices[1] === "through", "a bulge of 1 passes through the semicircle's middle, clockwise side for a counter-clockwise arc");

const text = g.add({ kind: "text", at: [5, 5, 0], text: "Hello", height: 250 });
ok(one(text).kind === "text" && one(text).text === "Hello" && near(one(text).height, 250, 1), `text reads back, height ${one(text).height}`);

const pt = g.add({ kind: "point", at: [7, 8, 0] });
ok(one(pt).kind === "point" && near(one(pt).at?.[0], 7), "point reads back");

const line3 = g.add({ kind: "line", a: [0, 0, 0], b: [0, 0, 500] });
ok(one(line3).kind === "poly3d" && one(line3).points?.length === 2 && near(one(line3).points?.[1]?.[2], 500), "a line off the layer is a 3D polygon");

const mesh = g.add({ kind: "mesh", faces: [[0, 0, 0, 100, 0, 0, 100, 100, 0], [0, 0, 0, 100, 100, 0, 0, 100, 50]] }, { name: "Roof" });
ok(one(mesh).kind === "solid", `mesh reads back as a solid, got ${one(mesh).kind}`);
ok(g.triangles(mesh).length === 18, `mesh shows two triangles, got ${g.triangles(mesh).length / 9}`);

ok(g.all().length === 10, `ten objects on the layer, got ${g.all().length}`);

// moving, copying, reshaping
g.move([line], 10, 0);
ok(near(one(line).a?.[0], 10) && near(one(line).b?.[0], 110), "line moved");
const [copy] = g.copy([circle], 100, 0);
ok(copy !== undefined && near(one(copy!).center?.[0], 110), "copy is moved");
ok(g.reshape(line, { kind: "line", a: [1, 2, 0], b: [3, 4, 0] }) === line && near(one(line).b?.[1], 4), "line reshaped in place");
ok(g.reshape(circle, { kind: "circle", center: [0, 0, 0], radius: 5 }) === circle && near(one(circle).radius, 5), "circle reshaped in place");
const redrawn = g.reshape(pt, { kind: "circle", center: [0, 0, 0], radius: 2 });
ok(redrawn !== pt && g.get(pt) === null && one(redrawn).kind === "circle", "a point reshaped as a circle is drawn again");

// look
g.setLook([line], { layer: "Notes", pen: "#00ff00", weight: 0.5 });
ok(one(line).layer === "Notes" && one(line).pen?.toLowerCase() === "#00ff00" && near(one(line).weight, 0.5, 0.02), "look set");
g.setLook([line], { pen: "bylayer" });
ok(one(line).penByLayer, "pen by its class");
g.setLayer("Notes", { pen: "#0000ff" });
ok(g.layer("Notes")?.pen?.toLowerCase() === "#0000ff", "class pen set");
g.setCurrentLayer("Notes");
ok(g.currentLayer() === "Notes", "current class set");
const inNotes = g.add({ kind: "line", a: [0, 0, 0], b: [1, 1, 0] });
ok(one(inNotes).layer === "Notes", "new objects go in the current class");

// groups
const group = g.group([line, arc]);
ok(one(group).kind === "group" && g.children(group).length === 2, "group holds its two objects");
ok(g.all().every((e) => e.id !== line), "grouped objects aren't listed on the layer");
g.ungroup([group]);
ok(g.get(line) !== null && one(line).parent === null, "ungrouped");

// selection
g.select([line, "gone"]);
ok(g.selection().length === 1 && g.selection()[0] === line, "selection keeps only objects that exist");

// one undo step for a run of changes
const before = g.all().length;
const mark = g.beginUndo();
for (let i = 0; i < 5; i++) g.add({ kind: "line", a: [i, 0, 0], b: [i, 10, 0] });
g.endUndo(mark);
ok(g.all().length === before + 5, "five lines added");
s.undo();
ok(g.all().length === before, "one undo takes all five back");
s.redo();
ok(g.all().length === before + 5, "one redo brings them back");

g.erase([line, "gone"]);
ok(g.get(line) === null, "erased");

// a name a class already has: the object takes the next free one
g.ensureLayer("Posts");
const post = g.add({ kind: "line", a: [0, 0, 0], b: [5, 5, 0] }, { name: "Posts" });
ok(one(post).name === "Posts 2", `an object named as a class is gets the next free name, got "${one(post).name}"`);
g.setLook([post], { name: "Posts" });
ok(one(post).name === "Posts 2", "and keeps it when named so again");

// the drawing still saves and opens
const again = openVwx(s.doc.toBytes(), "again.vwx");
ok(again.doc.objects(again.doc.layers()[0]!.id).length > 0, "saved drawing opens with its objects");

console.log(`guestDoc: ${passed} checks passed`);
