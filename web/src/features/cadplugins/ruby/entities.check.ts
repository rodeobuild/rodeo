// Checks the SketchUp model's geometry (Entities, Face, Edge, Vertex, Loop, Curve, Group, component
// instances and definitions, text, construction points and lines) under Node: Ruby runs the API in
// api/30..32 and every call that changes the drawing is read back through kit.doc (millimetres).
// Run from web/:
//   npx tsx src/features/cadplugins/ruby/entities.check.ts

import type { Ent } from "../guestDoc.ts";
import { done, ok, rubyKit, same } from "./rubyCheck.ts";

const k = await rubyKit({});
const doc = k.doc;
const MM = 25.4;

/** Rounds every number in a JSON-able value, so floats compare as written. */
const round = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v, (_key, x) => (typeof x === "number" ? Math.round(x * 1e6) / 1e6 : x)));

/** Ruby's value as text (k.run gives "ERROR: …" when Ruby raised; that fails the check). */
const T = async (code: string): Promise<string> => {
  const text = await k.run(code);
  if (text.startsWith("ERROR")) throw new Error(`${code}\n${text}`);
  return text;
};

/** Ruby's value, which must be JSON (the code ends with .to_json). */
const J = async (code: string): Promise<unknown> => JSON.parse(await T(code));

const eq = (got: unknown, want: unknown, what: string): void =>
  same(JSON.stringify(round(got)), JSON.stringify(round(want)), what);

/** What the Ruby code raised, as "Class: message", or "no error". */
const raised = (code: string): Promise<string> =>
  T(`begin; ${code}; "no error"; rescue => e; "#{e.class}: #{e.message}"; end`);

/** The top-level drawing objects, as the editor has them (points in mm). */
const top = (): Ent[] => doc.all();

const SQUARE = "[0,0,0],[1,0,0],[1,1,0],[0,1,0]";
const SQUARE_MM = [[0, 0, 0], [MM, 0, 0], [MM, MM, 0], [0, MM, 0]];

await T('require "json"');
await T("$bb = lambda { |b| b.respond_to?(:min) ? [b.min.to_a, b.max.to_a] : b }");
await T("$m = Sketchup.active_model; $e = $m.entities");
same(await T("$e.length.to_s"), "0", "a blank drawing has no objects");

// ---- add_face and what it reads back as -----------------------------------------------------------

await T(`$sq = $e.add_face(${SQUARE})`);
same(await T("$sq.class.name"), "Sketchup::Face", "add_face gives a Face");
let d = top();
same(d.length, 1, "one object in the drawing after a face");
same(d[0]!.kind, "poly3d", "a face is a closed 3D polygon");
ok(d[0]!.closed === true, "and it is closed");
eq(d[0]!.points, SQUARE_MM, "its points are the four corners in millimetres");
same(await T("$sq.normal.to_a.inspect"), "[0.0, 0.0, 1.0]", "normal is +z for a counter-clockwise square");
same(await T("$sq.area"), "1.0", "area is one square inch");
eq(await J("$sq.plane.to_json"), [0, 0, 1, 0], "plane is z = 0");
eq(await J("$bb.call($sq.bounds).to_json"), [[0, 0, 0], [1, 1, 0]], "bounds run from the lowest to the highest corner");
same(await T("$sq.vertices.length.to_s"), "4", "four vertices");
same(await T("$sq.edges.length.to_s"), "4", "four edges");
same(await T("$sq.loops.length.to_s"), "1", "one loop");
same(await T("$sq.outer_loop.outer?.to_s"), "true", "the loop is the outer one");
same(await T("$sq.outer_loop.face.equal?($sq).to_s"), "true", "a loop's face is the face");
same(await T("$sq.outer_loop.vertices.length.to_s"), "4", "the loop has the four vertices");
same(await T("$sq.outer_loop.convex?.to_s"), "true", "a square is convex");
same(await T("$sq.outer_loop.edges.length.to_s"), "4", "and four edges");
eq(await J("$sq.vertices.map { |v| v.position.to_a }.to_json"), [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], "vertex positions in inches");
eq(await J("$sq.edges.map { |e| e.length.round(6) }.to_json"), [1, 1, 1, 1], "each edge is one inch");
eq(await J("$sq.edges.map { |e| e.start.position.to_a }.to_json"), [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], "edges start at the corners in order");
same(await T("$sq.edges[0].end.equal?($sq.vertices[1]).to_s"), "true", "the end of an edge is the same Vertex object as the next vertex");
same(await T("$sq.vertices[0].edges.length.to_s"), "2", "a corner has two edges");
same(await T("$sq.vertices[0].faces[0].equal?($sq).to_s"), "true", "and the face at it");
same(await T("$sq.edges[0].faces.length.to_s"), "1", "an edge on a single face has one face");
same(await T("$sq.edges[0].used_by?($sq).to_s"), "true", "an edge is used by its face");
same(await T("$sq.edges[0].reversed_in?($sq).to_s"), "false", "not reversed in the face that runs the same way");
same(await T("$sq.edges[0].curve.inspect"), "nil", "a face's edge is no curve");
same(await T("$sq.classify_point([0.5,0.5,0]).to_s"), "1", "a point inside is PointInside");
same(await T("$sq.classify_point([2,2,0]).to_s"), "2", "a point outside is PointOutside");
same(await T("$sq.classify_point([0,0,0]).to_s"), "4", "a corner is PointOnVertex");
same(await T("$sq.classify_point([0.5,0,0]).to_s"), "8", "an edge point is PointOnEdge");
same(await T("$sq.classify_point([0.5,0.5,1]).to_s"), "2", "a point off the plane is outside");
same(await T("(Sketchup::Face::PointInside + Sketchup::Face::PointOnFace).to_s"), "17", "the classify constants are SketchUp's");
same(await T("$sq.valid?.to_s"), "true", "a face is valid");
same(await T("$sq.typename"), "Face", "typename is Face");
same(await T("$sq.model.equal?($m).to_s"), "true", "its model is the active model");
same(await T("$sq.parent.equal?($m).to_s"), "true", "a root face's parent is the model");
same(await T("$sq.material.inspect"), "nil", "no material set means nil");
same(await T("$sq.entityID.is_a?(Integer).to_s"), "true", "entityID is an integer");
same(await T("($sq.entityID == $sq.entityID).to_s"), "true", "entityID is stable");
same(await T("$sq.to_s.start_with?('#<Sketchup::Face').to_s"), "true", "to_s names the class");
same(await T("$e.to_a[0].equal?($sq).to_s"), "true", "the same drawing object gives the same Ruby object");
same(await T("h = {$sq => 7}; h[$e.to_a[0]].to_s"), "7", "a hash keyed by an entity finds it again");
same(await T("($e.count.to_s + $e.length.to_s + $e.size.to_s)"), "111", "count, length and size agree");
same(await T("$e[0].equal?($sq).to_s"), "true", "entities[0] is the face");
same(await T("$e.at(0).equal?($sq).to_s"), "true", "entities.at(0) too");
same(await T("$e.grep(Sketchup::Face).length.to_s"), "1", "grep finds the faces");
same(await T("n = 0; $e.each { |x| n += 1 }; n.to_s"), "1", "each goes over the objects");
same(await T("$e.each.class.name"), "Enumerator", "each without a block gives an enumerator");
same(await T("$e.model.equal?($m).to_s"), "true", "entities know their model");
same(await T("$e.parent.equal?($m).to_s"), "true", "the root's parent is the model");

// ---- add_face forms and refusals ------------------------------------------------------------------

await T("$e.clear!");
await T("$f2 = $e.add_face([[2,0,0],[3,0,0],[3,1,0],[2,1,0]])");
same(await T("$f2.vertices.length.to_s"), "4", "an array of points makes a face");
await T("$f3 = $e.add_face([4,0,0],[5,0,0],[5,1,0],[4,1,0],[4,0,0])");
same(await T("$f3.vertices.length.to_s"), "4", "a repeated first point at the end is dropped");
eq(await J("$f3.vertices.map { |v| v.position.to_a }.to_json"), [[4, 0, 0], [5, 0, 0], [5, 1, 0], [4, 1, 0]], "and the points are kept in order");
await T("$edges = $e.add_edges([0,2,0],[1,2,0],[1,3,0],[0,2,0])");
await T("$tri = $e.add_face($edges)");
same(await T("$tri.vertices.length.to_s"), "3", "a face made from a chain of edges takes their starts");
same(await T("$tri.class.name"), "Sketchup::Face", "and it is a Face");
same(await T("$e.add_face([0,0,0],[1,0,0]).inspect"), "nil", "two points make no face");
same(await T("$e.add_face([0,0,0],[1,0,0],[2,0,0]).inspect"), "nil", "three collinear points make no face");
eq(await raised("$e.add_face([0,0,0],[1,0,0],[1,1,0],[0,1,1])"), "ArgumentError: Points are not planar", "non-planar points raise ArgumentError");
same(await T("$e.add_face([0,0,0],[1,0,0],[1,1,0],[0,1,0.0005]).class.name"), "Sketchup::Face", "a point within 0.001 inch of the plane is planar");
same(await T("$e.to_a.length.to_s"), "7", "in Ruby: two faces, three edges of the chain, the triangle and the in-tolerance face");
same(top().length, 7, "in the drawing: the two faces, the chain's three lines, the triangle and the last face");
same(top().filter((x) => x.kind === "poly3d" && x.closed === true).length, 4, "four of them closed faces");
same(top().filter((x) => x.kind === "poly3d" && x.closed === false && x.points!.length === 2).length, 3, "a loop of edges is three separate two-point lines, not a face");

// reverse!
await T("$e.clear!");
await T("$rev = $e.add_face([10,0,0],[11,0,0],[11,1,0],[10,1,0])");
same(await T("$rev.reverse!.equal?($rev).to_s"), "true", "reverse! gives the face back");
same(await T("$rev.normal.to_a.inspect"), "[0.0, 0.0, -1.0]", "reversed, the normal is -z");
same(await T("$rev.valid?.to_s"), "true", "and the face is still valid after the reshape");
same(await T("$rev.vertices[0].position.to_a.inspect"), "[10.0, 1.0, 0.0]", "its point order is reversed");

// ---- edges, curves and vertices of an open poly ---------------------------------------------------

await T("$e.clear!");
await T("$pl = $e.add_edges([0,0,0],[1,0,0],[1,1,0])");
same(await T("$pl.length.to_s"), "2", "add_edges over three points makes two edges");
same(await T("$pl.map { |x| x.class.name }.uniq.inspect"), '["Sketchup::Edge"]', "they are Edges");
same(await T("$pl[0].curve.class.name"), "Sketchup::Curve", "they share a Curve");
same(await T("$pl[0].curve.equal?($pl[1].curve).to_s"), "true", "the same Curve object for both");
same(await T("$pl[0].curve.count_edges.to_s"), "2", "the curve has two edges");
same(await T("$pl[0].curve.first_edge.equal?($pl[0]).to_s"), "true", "its first edge is the first Edge");
same(await T("$pl[0].curve.last_edge.equal?($pl[1]).to_s"), "true", "its last edge is the second");
same(await T("$pl[0].curve.vertices.length.to_s"), "3", "three vertices");
same(await T("$pl[0].curve.length.round(6).to_s"), "2.0", "the curve is two inches long");
same(await T("$pl[0].curve.closed?.to_s"), "false", "an open curve is not closed");
same(await T("$pl[0].end.equal?($pl[1].start).to_s"), "true", "the end of one edge is the start of the next");
same(await T("$pl[0].other_vertex($pl[0].start).equal?($pl[0].end).to_s"), "true", "other_vertex gives the far end");
same(await T("$pl[0].explode_curve.length.to_s"), "2", "explode_curve gives the curve's edges");
same(await T("$pl[0].soft?.to_s"), "false", "an edge is not soft at first");
same(await T("$pl[0].soft = true; $pl[0].soft?.to_s"), "true", "soft can be set");
same(await T("$pl[0].smooth = true; $pl[0].smooth?.to_s"), "true", "smooth can be set");
same(await T("$pl[0].hidden = true; $pl[0].hidden?.to_s"), "true", "hidden can be set");
same(await T("$pl[0].find_faces.to_s"), "0", "find_faces finds none");
eq(await J("$pl[0].line.map { |x| x.to_a }.to_json"), [[0, 0, 0], [1, 0, 0]], "line gives the point and the direction");
same(await T("$pl[0].length.round(6).to_s"), "1.0", "an edge's length");
same(await T("$pl[1].valid?.to_s"), "true", "an edge is valid");
await T("$l = $e.add_line([0,0,0],[10,0,0])");
same(await T("$l.class.name"), "Sketchup::Edge", "add_line gives an Edge");
same(await T("$l.curve.inspect"), "nil", "a line by itself has no curve");
same(await T("$l.explode_curve.inspect"), "[]", "and explodes to nothing");
same(await T("$l.length.round(6).to_s"), "10.0", "ten inches long");
eq(await J("$l.start.position.to_a.to_json"), [0, 0, 0], "starts at the first point");
eq(await J("$l.end.position.to_a.to_json"), [10, 0, 0], "ends at the second");
same(await T("$l.faces.length.to_s"), "0", "no faces on it");
same(await T("$l.vertices.length.to_s"), "2", "two vertices");
const line = top().find((x) => x.kind === "poly3d" && x.closed === false && x.points?.length === 2)!;
eq(line.points, [[0, 0, 0], [MM * 10, 0, 0]], "the line is a 2-point open poly, 254 mm long");
same(doc.all().length, 2, "in the drawing: the open poly of two points and the line");

// ---- circles, arcs and ngons ----------------------------------------------------------------------

await T("$e.clear!");
await T("$c = $e.add_circle([0,0,0],[0,0,1],1)");
same(await T("$c.length.to_s"), "24", "a circle is 24 edges");
same(await T("$c[0].class.name"), "Sketchup::Edge", "each one is an Edge");
same(await T("$c[0].curve.class.name"), "Sketchup::ArcCurve", "flat on the plan, they share the circle's ArcCurve");
same(await T("$c.map { |x| x.start.position.to_a.map { |v| v.round(3) } }.first.inspect"), "[1.0, 0.0, 0.0]", "the first edge starts on the rim");
same(await T("$c.last.end.position.to_a.map { |v| v.round(6) }.inspect"), "[1.0, 0.0, 0.0]", "and the last edge ends back at the start");
const circ = top();
same(circ.length, 1, "in the drawing it is one circle");
same(circ[0]!.kind, "circle", "a flat circle is the drawing's circle");
same(circ[0]!.radius, MM, "its radius is one inch");
eq(circ[0]!.center, [0, 0, 0], "its centre is the origin");
await T("$c3 = $e.add_circle([0,0,0],[1,0,0],1)");
same(await T("$c3.length.to_s"), "24", "a circle on its side is still 24 edges");
same(await T("$c3[0].curve.inspect"), "nil", "drawn as separate lines, its edges share no curve");
same(await T("$c3.last.end.position.to_a.map { |v| v.round(6) }.inspect == $c3.first.start.position.to_a.map { |v| v.round(6) }.inspect"), "true", "and it closes on its first point");
same(top().filter((x) => x.kind === "poly3d" && x.closed === false && x.points!.length === 2).length >= 24 ? "true" : "false", "true", "as two-point lines in the drawing");
await T("$a = $e.add_arc([0,0,0],[1,0,0],[0,0,1],1,0,Math::PI/2,8)");
same(await T("$a.length.to_s"), "8", "a quarter arc in eight segments is eight edges");
eq(await J("$a.first.start.position.to_a.map { |v| v.round(6) }.to_json"), [1, 0, 0], "the arc starts on the x axis");
eq(await J("$a.last.end.position.to_a.map { |v| v.round(6) }.to_json"), [0, 1, 0], "and ends on the y axis");
await T("$n = $e.add_ngon([0,0,0],[0,0,1],1,6)");
same(await T("$n.length.to_s"), "6", "a hexagon is six edges");
same(await raised("$e.add_circle([0,0,0],[0,0,1],1,2)"), "ArgumentError: a circle needs at least three segments", "a circle needs three segments");
same(await raised("$e.add_ngon([0,0,0],[0,0,1],1,2)"), "ArgumentError: an ngon needs at least three sides", "an ngon needs three sides");

// ---- the drawing's own objects, read as SketchUp entities -----------------------------------------

await T("$e.clear!");
const circleId = doc.add({ kind: "circle", center: [0, 0, 0], radius: MM });
doc.add({ kind: "text", at: [0, 0, 0], text: "Hi", height: 2.5 });
doc.add({ kind: "point", at: [5 * MM, 5 * MM, 0] });
doc.add({ kind: "line", a: [0, 0, 0], b: [MM, 0, 0] });
doc.add({ kind: "polyline", points: [[0, 0, 0], [MM, 0, 0], [MM, MM, 0]], closed: false });
doc.add({ kind: "polyline", points: [[0, 0, 0], [MM, 0, 0], [MM, MM, 0], [0, MM, 0]], closed: true });
same(circleId.length > 0, true, "the drawing made the circle");
eq(await J("$e.to_a.map { |x| x.class.name }.tally.sort.to_h.to_json"), {
  "Sketchup::ConstructionPoint": 1,
  "Sketchup::Edge": 27,
  "Sketchup::Face": 1,
  "Sketchup::Text": 1,
}, "a circle reads as 24 edges, a line and an open polyline of three points as 3 edges, a closed rect as a face");
same(await T("$e.grep(Sketchup::Face).length.to_s"), "1", "the rectangle is the one face");
same(await T("$e.grep(Sketchup::Face)[0].area.round(6).to_s"), "1.0", "its area is one square inch");
same(await T("$e.grep(Sketchup::Edge).select { |x| x.curve.is_a?(Sketchup::ArcCurve) }.length.to_s"), "24", "the circle's 24 edges share an ArcCurve");
same(await T("$e.grep(Sketchup::Edge).find { |x| x.curve.is_a?(Sketchup::ArcCurve) }.curve.radius.round(6).to_s"), "1.0", "the ArcCurve has the circle's radius");
eq(await J("$e.grep(Sketchup::Edge).find { |x| x.curve.is_a?(Sketchup::ArcCurve) }.curve.center.to_a.to_json"), [0, 0, 0], "and its centre");
same(await T("$e.grep(Sketchup::Edge).find { |x| x.curve.is_a?(Sketchup::ArcCurve) }.curve.closed?.to_s"), "true", "a circle's curve is closed");
same(await T("$e.grep(Sketchup::Edge).find { |x| x.curve.is_a?(Sketchup::ArcCurve) }.curve.normal.to_a.inspect"), "[0.0, 0.0, 1.0]", "its normal is z");
same(await T("$e.grep(Sketchup::Text)[0].text"), "Hi", "the text reads back");
eq(await J("$e.grep(Sketchup::Text)[0].point.to_a.to_json"), [0, 0, 0], "its point");
same(await T("$e.grep(Sketchup::Text)[0].height.round(6).to_s"), (2.5 / MM).toFixed(6), "its height in inches");
await T('$e.grep(Sketchup::Text)[0].text = "Yo"');
same(doc.all().find((x) => x.kind === "text")!.text, "Yo", "changing the text changes the drawing");
await T("$e.grep(Sketchup::Text)[0].point = [1,1,0]");
eq(doc.all().find((x) => x.kind === "text")!.at, [MM, MM, 0], "moving the text moves it");
eq(await J("$e.grep(Sketchup::ConstructionPoint)[0].position.to_a.to_json"), [5, 5, 0], "a point reads its position");
same(await T("$e.grep(Sketchup::Edge).find { |x| x.curve.nil? }.length.round(6).to_s"), "1.0", "a single line is an edge without a curve");

// ---- add_text, add_cpoint, add_cline ---------------------------------------------------------------

await T("$e.clear!");
await T('$tx = $e.add_text("Note", [2,3,0])');
same(await T("$tx.class.name"), "Sketchup::Text", "add_text gives a Text");
same(await T("$tx.text"), "Note", "its text");
eq(await J("$tx.point.to_a.to_json"), [2, 3, 0], "its point");
same(doc.all().find((x) => x.kind === "text")!.text, "Note", "the drawing has the text");
await T("$cp = $e.add_cpoint([1,2,0])");
same(await T("$cp.class.name"), "Sketchup::ConstructionPoint", "add_cpoint gives a ConstructionPoint");
eq(await J("$cp.position.to_a.to_json"), [1, 2, 0], "its position");
await T("$cl = $e.add_cline([0,0,0],[1,0,0])");
same(await T("$cl.class.name"), "Sketchup::ConstructionLine", "add_cline gives a ConstructionLine");
eq(await J("$cl.position.to_a.to_json"), [0, 0, 0], "its position");
eq(await J("$cl.direction.to_a.to_json"), [1, 0, 0], "its direction");
eq(await J("$cl.start.to_a.to_json"), [0, 0, 0], "its start");
eq(await J("$cl.end.to_a.to_json"), [1, 0, 0], "its end");
same(await raised("$e.add_cline([0,0,0],[0,0,0])"), "ArgumentError: the vector has no length", "a construction line needs a vector");

// ---- transformations --------------------------------------------------------------------------------

await T("$e.clear!");
await T(`$t1 = $e.add_face(${SQUARE})`);
const moveX10 = "[1,0,0,0, 0,1,0,0, 0,0,1,0, 10,0,0,1]";
await T(`$t1.transform!(${moveX10})`);
eq(await J("$t1.vertices.map { |v| v.position.to_a }.to_json"), [[10, 0, 0], [11, 0, 0], [11, 1, 0], [10, 1, 0]], "a move by ten inches in x moves every corner");
same(await T("$t1.valid?.to_s"), "true", "the face is still valid");
const turnZ90 = "[0,1,0,0, -1,0,0,0, 0,0,1,0, 0,0,0,1]";
await T(`$t4 = $e.add_face(${SQUARE})`);
await T(`$t4.transform!(${turnZ90})`);
eq(await J("$t4.vertices.map { |v| v.position.to_a.map { |x| x.round(6) } }.to_json"), [[0, 0, 0], [0, 1, 0], [-1, 1, 0], [-1, 0, 0]], "a turn of 90 degrees about z turns the corners");
same(await T("$t4.normal.to_a.map { |x| x.round(6) }.inspect"), "[0.0, 0.0, 1.0]", "the normal stays +z");
const turnX90 = "[1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,0,0,1]";
await T(`$t2 = $e.add_face(${SQUARE})`);
await T(`$t2.transform!(${turnX90})`);
eq(await J("$t2.vertices.map { |v| v.position.to_a.map { |x| x.round(6) } }.to_json"), [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], "a turn of 90 degrees about x stands the square up");
eq(await J("$t2.normal.to_a.map { |x| x.round(6) }.to_json"), [0, -1, 0], "and its normal goes with it");
eq(await J("$t2.area.round(6).to_json"), 1, "its area is unchanged");
await T(`$t3 = $e.add_face(${SQUARE})`);
await T(`$e.transform_entities(${moveX10}, [$t3])`);
eq(await J("$t3.vertices[2].position.to_a.to_json"), [11, 1, 0], "transform_entities moves the faces it is given");
await T("$ln = $e.add_line([0,0,0],[1,0,0])");
await T("$e.transform_by_vectors([$ln], [[0,1,0],[0,1,0]])");
eq(await J("$ln.start.position.to_a.to_json"), [0, 1, 0], "transform_by_vectors moves the ends of a line by their vectors");
eq(await J("$ln.end.position.to_a.to_json"), [1, 1, 0], "both ends");
same(await T("$t1.transform!([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]).inspect"), "#<Sketchup::Face:" + (await T("$t1.entityID")) + ">", "transform! with the identity keeps the face");

// ---- pushpull ---------------------------------------------------------------------------------------

await T("$e.clear!");
await T(`$b = $e.add_face(${SQUARE})`);
same(await T("$b.pushpull(1, true).inspect"), "nil", "pushpull gives nil");
same(await T("$e.to_a.length.to_s"), "6", "copy pushpull keeps the face and makes a box: six faces");
same(top().length, 6, "six objects in the drawing");
eq(await J("[$e.to_a.flat_map { |f| f.vertices.map { |v| v.position.to_a } }.transpose.map(&:min), $e.to_a.flat_map { |f| f.vertices.map { |v| v.position.to_a } }.transpose.map(&:max)].to_json"), [[0, 0, 0], [1, 1, 1]], "the box runs from 0 to 1 in each direction");
same(await T(`$e.to_a.all? { |f| n = f.normal.to_a; p = f.vertices.map { |v| v.position.to_a }; c = [0,1,2].map { |i| p.sum { |q| q[i] } / p.length.to_f }; n.each_with_index.sum { |x, i| x * (c[i] - 0.5) } > 0 }.to_s`), "true", "every normal of the box points out");
same(await T("$e.to_a.all? { |f| f.area.round(6) == 1.0 || f.area.round(6) == 1.0 }.to_s"), "true", "every face is a unit square");
same(top().every((x) => x.kind === "poly3d" && x.closed === true && x.points!.length === 4) ? "true" : "false", "true", "every object in the drawing is a closed quad");

await T("$e.clear!");
await T(`$b2 = $e.add_face(${SQUARE})`);
await T("$r2 = $b2.pushpull(1)");
same(await T("$r2.inspect"), "nil", "a pushpull without copy gives nil");
same(await T("$e.to_a.length.to_s"), "6", "without copy the face moves, a base is left and four sides make a closed box of six");
eq(await J("$b2.vertices.map { |v| v.position.to_a[2] }.to_json"), [1, 1, 1, 1], "the face itself is now at z = 1");
same(await T("$b2.valid?.to_s"), "true", "and is still valid after its id changed");

// a lone face pushed either way, without copy: a closed box; the held face is the top, at the offset
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
for (const [name, dist, zLo, zHi, label] of [
  ["$pd1", "-40.cm", -40 / 2.54, 0, "pushed down"],
  ["$pd2", "40.cm", 0, 40 / 2.54, "pushed up"],
] as const) {
  await T("$e.clear!");
  await T(`${name} = $e.add_face([0,0,0],[100.cm,0,0],[100.cm,60.cm,0],[0,60.cm,0])`);
  await T(`${name}.pushpull(${dist})`);
  const cx = 50 / 2.54, cy = 30 / 2.54, cz = (zLo + zHi) / 2;
  same(await T("$e.to_a.length.to_s"), "6", `${label}: a lone face makes a closed box of six faces`);
  eq(await J(`[$e.to_a.flat_map { |f| f.vertices.map { |v| v.position.to_a.map { |x| x.round(6) } } }.transpose.map(&:min), $e.to_a.flat_map { |f| f.vertices.map { |v| v.position.to_a.map { |x| x.round(6) } } }.transpose.map(&:max)].to_json`),
    [[0, 0, r6(zLo)], [r6(100 / 2.54), r6(60 / 2.54), r6(zHi)]], `${label}: the box's extents`);
  same(await T(`$e.to_a.all? { |f| n = f.normal.to_a; p = f.vertices.map { |v| v.position.to_a }; c = [0,1,2].map { |i| p.sum { |q| q[i] } / p.length.to_f }; ctr = [${cx}, ${cy}, ${cz}]; n.each_with_index.sum { |x, i| x * (c[i] - ctr[i]) } > 0 }.to_s`),
    "true", `${label}: every normal points away from the box's centre`);
  same(await T(`$e.to_a.count { |f| f.vertices.all? { |v| v.position.to_a[2].round(6) == 0.0 } }.to_s`), "1", `${label}: one face is left where it started`);
  eq(await J(`${name}.vertices.map { |v| v.position.to_a[2].round(6) }.to_json`), [r6(dist.startsWith("-") ? zLo : zHi), r6(dist.startsWith("-") ? zLo : zHi), r6(dist.startsWith("-") ? zLo : zHi), r6(dist.startsWith("-") ? zLo : zHi)], `${label}: the held face is the one at the offset`);
}

await T("$e.clear!");
await T(`$b3 = $e.add_face(${SQUARE})`);
await T("$b3.pushpull(-1, true)");
same(await T("$e.to_a.length.to_s"), "6", "a negative copy pushpull also makes six faces");
eq(await J("[$e.to_a.flat_map { |f| f.vertices.map { |v| v.position.to_a } }.transpose.map(&:min), $e.to_a.flat_map { |f| f.vertices.map { |v| v.position.to_a } }.transpose.map(&:max)].to_json"), [[0, 0, -1], [1, 1, 0]], "that box lies under the face");
same(await T(`$e.to_a.all? { |f| n = f.normal.to_a; p = f.vertices.map { |v| v.position.to_a }; c = [0,1,2].map { |i| p.sum { |q| q[i] } / p.length.to_f }; n.each_with_index.sum { |x, i| x * (c[i] - [0.5, 0.5, -0.5][i]) } > 0 }.to_s`), "true", "and its normals point out too");
same(await T("$e.add_face([5,0,0],[6,0,0],[6,1,0],[5,1,0]).pushpull(0).inspect"), "nil", "a zero pushpull changes nothing");
same(await T("$e.to_a.length.to_s"), "7", "and makes no faces");

// ---- groups --------------------------------------------------------------------------------------------

await T("$e.clear!");
await T("$g1 = $e.add_group");
same(await T("$g1.valid?.to_s"), "true", "an empty group made in Ruby is valid");
same(await T("$g1.entities.length.to_s"), "0", "and has no entities");
same(doc.all().length, 0, "an empty group is never made in the drawing");
await T("$g2 = $e.add_group");
await T(`$g2.entities.add_face(${SQUARE})`);
same(await T("$g2.entities.length.to_s"), "1", "a face added to the group is its one entity");
same(await T("$g2.class.name"), "Sketchup::Group", "the group is a Group");
same(top().length, 1, "the drawing has one object: the group");
same(top()[0]!.kind, "group", "that object is a group");
same(doc.children(top()[0]!.id).length, 1, "with one child");
same(doc.children(top()[0]!.id)[0]!.kind, "poly3d", "a closed poly");
same(await T("$g2.entities.to_a[0].equal?($g2.entities.to_a[0]).to_s"), "true", "group members keep their identity");
same(await T("$g2.name = 'Desk'; $g2.name"), "Desk", "a group takes a name");
same(doc.get(top()[0]!.id)!.name, "Desk", "and the drawing has it");
same(await T("$g2.locked = true; $g2.locked?.to_s"), "true", "a group can be locked (Ruby-side)");
same(await T("$g2.description = 'x'; $g2.description"), "x", "and described");
eq(await J("$bb.call($g2.bounds).to_json"), [[0, 0, 0], [1, 1, 0]], "its bounds");
same(await T("$g2.transformation.to_a.length.to_s"), "16", "its transformation is a matrix of 16");
same(await T("$g2.transformation.to_a.first.to_s"), "1.0", "and its first number is one: the identity");
same(await T("$g2.definition.class.name"), "Sketchup::ComponentDefinition", "a group has a definition");
await T("$cp = $g2.copy");
same(await T("$cp.class.name"), "Sketchup::Group", "a group copies to a group");
same(await T("$cp.equal?($g2).to_s"), "false", "a copy is a new group");
same(await T("$cp.entities.length.to_s"), "1", "with the same entities");
same(doc.all().length, 2, "the copy is in the drawing too");

await T("$g3 = $e.add_group");
await T("$in = $g3.entities.add_group");
await T("$in.entities.add_line([0,0,0],[1,0,0])");
await T(`$g3.entities.add_face([3,0,0],[4,0,0],[4,1,0],[3,1,0])`);
same(await T("$g3.entities.length.to_s"), "2", "a group holds a nested group and a face");
const g3 = doc.all().find((x) => x.name === "" && x.kind === "group" && doc.children(x.id).length === 2)!;
ok(g3 !== undefined, "the outer group is in the drawing with two children");
same(doc.children(g3.id).map((x) => x.kind).sort().join(","), "group,poly3d", "one child a group, one a poly");
same(await T("$in.entities.length.to_s"), "1", "the inner group has its line");
same(doc.children(doc.children(g3.id).find((x) => x.kind === "group")!.id).length, 1, "and the drawing agrees");

await T("$ex = $e.add_group");
await T(`$ex.entities.add_face([6,0,0],[7,0,0],[7,1,0],[6,1,0])`);
same(await T("$ex.entities.length.to_s"), "1", "a group to explode has one face");
same(await T("$parts = $ex.explode; $parts.length.to_s"), "1", "explode gives the entities back");
same(await T("$parts[0].class.name"), "Sketchup::Face", "which is a face");
same(await T("$ex.valid?.to_s"), "false", "the group is gone");
same(doc.all().filter((x) => x.kind === "group").length, 3, "the drawing has the three groups still: the desk, its copy and the nested one");

await T("$er = $e.add_group");
await T(`$er.entities.add_face([8,0,0],[9,0,0],[9,1,0],[8,1,0])`);
await T("$er.entities.length");
const before = doc.all().length;
await T("$er.erase!");
same(doc.all().length, before - 1, "erasing a group removes it from the drawing");
same(await T("$er.valid?.to_s"), "false", "and the group is no longer valid");

await T("$bx = $e.add_group");
await T(`$bx.entities.add_face(${SQUARE})`);
await T("$bx.entities.to_a[0].pushpull(1, true)");
same(await T("$bx.entities.length.to_s"), "6", "a box made inside a group has six faces");
same(await T("$bx.volume.round(6).to_s"), "1.0", "its volume is one cubic inch");
same(await T("$bx.manifold?.to_s"), "true", "and it is closed");
await T("$bo = $e.add_group");
await T(`$bo.entities.add_face(${SQUARE})`);
await T("$bo.entities.to_a[0].pushpull(1)");
same(await T("$bo.volume.round(6).to_s"), "1.0", "a face pushed without copy in a group makes a closed box");
same(await T("$bo.manifold?.to_s"), "true", "and it is closed");
same(await T("$bx.entities.to_a[0].reverse!.class.name"), "Sketchup::Face", "reversing a member of a group keeps it in the group");
same(await T("$bx.entities.length.to_s"), "6", "and the group still has six");

// a group's members move with the group
await T("$e.clear!");
await T("$mv = $e.add_group");
await T(`$mv.entities.add_face(${SQUARE})`);
await T(`$mv.transform!(${moveX10})`);
eq(await J("$mv.entities.to_a[0].vertices[2].position.to_a.to_json"), [11, 1, 0], "a group moves with its contents");
same(await T("$mv.entities.length.to_s"), "1", "and keeps its one member");
same(top().length, 1, "and is still one group in the drawing");
await T(`$mv.transform!(${turnX90})`);
eq(await J("$mv.entities.to_a[0].vertices.map { |v| v.position.to_a[2].round(6) }.to_json"), [0, 0, 1, 1], "a turn of the group turns the face in it");
same(await T("$mv.entities.length.to_s"), "1", "and it stays in the group");
same(top()[0]!.kind, "group", "the drawing still has a group");
same(doc.children(top()[0]!.id).length, 1, "with one child");

// ---- component definitions and instances ----------------------------------------------------------------

await T("$e.clear!");
await T('$chair = Sketchup::ComponentDefinition.new("Chair")');
await T(`$chair.entities.add_face(${SQUARE})`);
same(await T("$chair.entities.length.to_s"), "1", "a definition holds the shape it recorded");
same(await T("$chair.name"), "Chair", "it has a name");
eq(await J("$bb.call($chair.bounds).to_json"), [[0, 0, 0], [1, 1, 0]], "its bounds");
same(top().length, 0, "nothing is drawn by the definition");
await T("$inst = $e.add_instance($chair, [1,0,0,0, 0,1,0,0, 0,0,1,0, 5,0,0,1])");
await T("Rodeo.flush");
same(await T("$inst.class.name"), "Sketchup::ComponentInstance", "an instance is a ComponentInstance");
same(await T("$inst.definition.equal?($chair).to_s"), "true", "it knows its definition");
same(await T("$inst.name"), "Chair", "it is named after the definition");
same(await T("$chair.count_instances.to_s"), "1", "the definition counts it");
same(top().length, 1, "the instance is one group in the drawing");
same(top()[0]!.kind, "group", "as a group");
same(top()[0]!.name, "Chair", "named Chair");
eq(doc.children(top()[0]!.id)[0]!.points, [[MM * 5, 0, 0], [MM * 6, 0, 0], [MM * 6, MM, 0], [MM * 5, MM, 0]], "its shape is moved five inches");
same(await T("$inst.transformation.to_a.length.to_s"), "16", "the instance has its transformation");
await T("$inst2 = $inst.make_unique");
same(await T("$inst2.equal?($inst).to_s"), "true", "make_unique gives the instance back");
same(await T("$inst2.definition.equal?($chair).to_s"), "false", "with its own definition");
same(await T("$inst2.definition.entities.length.to_s"), "1", "that holds the same shape");
same(await T("$inst.explode.length.to_s"), "1", "explode gives the instance's entities");
same(await T("$inst.valid?.to_s"), "false", "and the instance is gone");
same(await T("$chair.count_instances.to_s"), "0", "the definition has no instances now");
same(await raised("$e.add_instance(42)"), "TypeError: add_instance needs a component definition", "add_instance needs a definition");

// ---- layers, colours, names and Ruby-side values --------------------------------------------------------

await T("$e.clear!");
await T(`$m1 = $e.add_face(${SQUARE})`);
const m1id = top()[0]!.id;
await T('$m1.material = "#00ff00"');
same(await T("$m1.material"), "#00ff00", "a material keeps what was set");
same(doc.get(m1id)!.fill, "#00ff00", "and the fill is that colour in the drawing");
await T("$m1.material = [0,0,255]");
same(doc.get(m1id)!.fill, "#0000ff", "an array of three numbers is a colour");
eq(await J("$m1.material.to_json"), [0, 0, 255], "and the material is what was set");
await T("$m1.material = nil");
same(await T("$m1.material.inspect"), "nil", "nil clears the material");
// the stub gives no error for a name that is no material or colour: the material is left as it was
// (by class after nil: a new drawing's None class fills white, as Vectorworks' own blank does)
const byClass = doc.get(m1id)!.fill;
await T('$m1.material = "BDY"');
same(doc.get(m1id)!.fill, byClass, "an unknown material name is ignored (the fill stays as it was)");
same(await raised('$m1.material = [1, 2]'), "ArgumentError: [1, 2] is not a colour", "a short array is still refused");
await T('$m1.back_material = "#ff0000"');
same(await T("$m1.back_material"), "#ff0000", "back material is kept Ruby-side");
await T('$m1.layer = "Walls"');
same(doc.get(m1id)!.layer, "Walls", "the layer changes in the drawing");
same(await T("$m1.layer.name"), "Walls", "and reads back");
same(await T("$m1.layer.equal?(Sketchup.active_model.layers['Walls'])"), "true", "entity layer is the same Layer object as the model's");
same(await T("$m1.name"), "", "a face has no name");
await T("$m1.hidden = true");
same(await T("$m1.hidden?.to_s"), "true", "hidden is stored");
same(await T("$m1.visible?.to_s"), "true", "visible is separate");
await T("$m1.casts_shadows = false");
same(await T("$m1.casts_shadows?.to_s"), "false", "casts_shadows is stored");
same(await T("$m1.receives_shadows?.to_s"), "true", "receives_shadows starts true");
same(await T("$m1.set_attribute('dict', 'k', 5)"), "5", "set_attribute gives back the value");
same(await T("$m1.get_attribute('dict', 'k').to_s"), "5", "get_attribute reads it");
same(await T("$m1.get_attribute('dict', 'missing', 9).to_s"), "9", "a missing key gives the default");
same(await T("$m1.get_attribute('nope', 'k', 3).to_s"), "3", "a missing dictionary gives the default");
same(await T("$m1.attribute_dictionary('dict')['k'].to_s"), "5", "the dictionary reads the value");
same(await T("$m1.attribute_dictionary('dict').keys.inspect"), '["k"]', "its keys");
same(await T("$m1.attribute_dictionaries.length.to_s"), "1", "one dictionary");
same(await T("$m1.attribute_dictionary('nope').inspect"), "nil", "no dictionary is nil");
same(await T("$m1.delete_attribute('dict', 'k').to_s"), "5", "delete_attribute gives back the value");
same(await T("$m1.get_attribute('dict', 'k').inspect"), "nil", "and it is gone");
same(await T("$m1.attribute_dictionary('dict', true).class.name"), "Sketchup::AttributeDictionary", "a dictionary can be made");
same(await T("$m1.add_observer(Object.new).to_s"), "true", "observers can be added");
same(await T("ob = Object.new; $m1.add_observer(ob); $m1.remove_observer(ob).to_s"), "true", "and removed");
same(await T("$m1.remove_observer(Object.new).to_s"), "false", "removing a stranger gives false");
same(await T("$m1.persistent_id.is_a?(Integer).to_s"), "true", "persistent_id is an integer");
await T("$m1.erase!");
same(await T("$m1.valid?.to_s"), "false", "an erased face is not valid");
same(await T("$m1.deleted?.to_s"), "true", "and is deleted");
same(doc.all().length, 0, "and the drawing has nothing");

// ---- erase and clear --------------------------------------------------------------------------------------

await T("$e.clear!");
await T(`$x1 = $e.add_face(${SQUARE})`);
await T(`$x2 = $e.add_face([2,0,0],[3,0,0],[3,1,0],[2,1,0])`);
await T("$e.erase_entities([$x1])");
same(await T("$e.length.to_s"), "1", "erase_entities removes the given entities");
same(await T("$x2.valid?.to_s"), "true", "and leaves the others");
await T("$e.clear!");
same(await T("$e.length.to_s"), "0", "clear! empties the entities");

// ---- meshes ------------------------------------------------------------------------------------------------

await T(`class FakeMesh
  def initialize(points, polygons)
    @points = points
    @polygons = polygons
  end
  def point_at(i)
    @points[i - 1]
  end
  def polygons
    @polygons
  end
end
$fm = FakeMesh.new([[0,0,0],[1,0,0],[1,1,0],[0,1,0],[2,0,0],[3,0,0],[3,1,0],[2,1,0]], [[1,2,3,4],[5,6,7,8]])`);
same(await T("$e.add_faces_from_mesh($fm).to_s"), "true", "add_faces_from_mesh is true");
same(top().length, 1, "one mesh object in the drawing");
same(top()[0]!.kind, "solid", "a mesh is a solid to read");
same(doc.triangles(top()[0]!.id).length / 9, 4, "two quads make four triangles in the drawing");
same(await T("$e.to_a[0].class.name"), "Sketchup::Group", "a mesh reads as a group");
same(await T("$e.to_a[0].entities.to_a.length.to_s"), "4", "whose entities are its four triangles");
same(await T("$e.to_a[0].entities.to_a[0].class.name"), "Sketchup::Face", "each a face");
same(await raised("$e.to_a[0].entities.add_face([0,0,0],[1,0,0],[0,1,0])"), "ArgumentError: the faces of a mesh can't be changed", "a mesh's faces can't be changed");
same(await T("$e.fill_from_mesh($fm).to_s"), "true", "fill_from_mesh is true");
same(top().length, 2, "and makes a second mesh");
same(await T("$e.add_faces_from_mesh($fm, nil, '#ff0000').class.name"), "TrueClass", "a mesh with a material is still true");
same(top().filter((x) => x.kind === "solid").length, 3, "three meshes now");
same(top().filter((x) => x.kind === "solid" && x.fill === "#ff0000").length, 1, "and one of them is the colour");

// a face of a mesh made in this run can be pushed: the mesh is taken apart into faces, and its fill goes with them
await T("$e.clear!");
await T("$e.add_faces_from_mesh($fm, nil, '#ff0000')");
await T("$pf = $e.to_a[0].entities.to_a[0]");
await T("$pf.pushpull(1.inch)");
same(await T("$e.to_a.map { |x| x.class.name }.uniq.join(',')"), "Sketchup::Face", "a pushed mesh leaves only faces");
same(await T("$e.to_a.length.to_s"), "8", "three triangles, the pushed one, its base and three sides");
same(await T("$pf.valid?.to_s"), "true", "the pushed face is still there");
same(await T("$e.to_a.grep(Sketchup::Face).map { |x| x.material.to_s }.include?('#ff0000')"), "true", "the mesh's colour is kept");

// a component definition keeps faces, points and text; pushpull works in it; an instance draws them
await T("$dd = Sketchup.active_model.definitions.add('MeshDef')");
await T("$dd.entities.add_faces_from_mesh($fm)");
same(await T("$dd.entities.to_a.length.to_s"), "2", "a mesh goes in a definition as faces");
await T("$dd.entities.add_face([0,0,5],[1,0,5],[1,1,5],[0,1,5]).pushpull(1.inch)");
same(await T("$dd.entities.to_a.length.to_s"), "8", "a face pushed in a definition gives its base and sides");
await T("$dp = Sketchup.active_model.definitions.add('Pts')");
await T("$dp.entities.add_cpoint([1,1,1]); $dp.entities.add_text('Hi', [0,0,0])");
same(await T("$dp.entities.to_a.map { |x| x.class.name }.join(',')"), "Sketchup::ConstructionPoint,Sketchup::Text", "a definition keeps points and text");
same(await T("$e.clear!; $e.add_instance($dp, Geom::Transformation.new([5,0,0])).entities.to_a.map { |x| x.class.name }.join(',')"), "Sketchup::ConstructionPoint,Sketchup::Text", "an instance draws them");
same(await T("begin; $dp.entities.add_group; 'no error'; rescue Exception => e; \"#{e.class}: #{e.message}\"; end"), "Rodeo::NotSupportedError: a group or an instance can't be put inside a component definition yet (faces, edges, points and text can)", "a group in a definition says why it is refused");
same(await T("begin; $dp.entities.add_cline([0,0,0],[1,0,0]); 'no error'; rescue Exception => e; \"#{e.class}: #{e.message}\"; end"), "Rodeo::NotSupportedError: a construction line can't go in a component definition yet", "a construction line says why it is refused");

// ---- face helpers --------------------------------------------------------------------------------------------

await T("$e.clear!");
await T(`$p1 = $e.add_face(${SQUARE})`);
await T("$p2 = $e.add_face([1,0,0],[2,0,0],[2,1,0],[1,1,0])");
await T("$p3 = $e.add_face([5,5,0],[6,5,0],[6,6,0],[5,6,0])");
same(await T("$p1.all_connected.length.to_s"), "2", "two squares sharing an edge are connected");
same(await T("$p3.all_connected.length.to_s"), "1", "a far square is not");
same(await T("$p1.mesh.class.to_s"), "Geom::PolygonMesh", "mesh is a Geom::PolygonMesh");
same(await T("$p1.mesh.count_polygons.to_s"), "2", "a square's mesh has two triangles");
same(await T("$p1.mesh.count_points.to_s"), "4", "a square's mesh has its four corners");
same(await T("$p1.edges[0].common_face($p1.edges[0]).equal?($p1).to_s"), "true", "common_face of an edge with itself is the face");
same(await T("$p1.edges[1].faces.length.to_s"), "2", "an edge shared with the next square has two faces");
same(await T("$p1.edges[0].faces.length.to_s"), "1", "an edge on one face has one");
same(await T("$p1.vertices[0].common_edge($p1.vertices[1]).equal?($p1.edges[0]).to_s"), "true", "common_edge of two corners is their edge");
same(await T("$p1.vertices[0].used_by?($p1.edges[0]).to_s"), "true", "a vertex is used by its edge");
same(await T("$p1.outer_loop.face.equal?($p1).to_s"), "true", "loop face");
same(await T("$e.build { |b| b.add_face([9,0,0],[10,0,0],[9,1,0]) }.equal?($e).to_s"), "true", "build gives the entities back");
same(await T("$e.length.to_s"), "4", "and adds the face its builder made");
same(await T("$e.to_a.grep(Sketchup::Face).length.to_s"), "4", "all four are faces");
same(await T("$p1.bounds.class.name"), "Geom::BoundingBox", "bounds is a BoundingBox");

// ---- a pending group keeps its layer, name and selection when it is sealed, and after each re-seal ----

await T("$e.clear!");
await T('$pl = $m.layers.add("Posts")');
await T('$pg = $e.add_group');
await T('$pg.name = "Posts"');
await T('$pg.layer = $pl');
await T(`$pg.entities.add_face(${SQUARE})`);
await T("$m.selection.clear");
await T("$m.selection.add($pg)");
const pgId = await T("$pg.drawing_id");
same(pgId !== "" ? "yes" : "no", "yes", "selecting a pending group gives it a drawing id (it is sealed first)");
same(doc.get(pgId)!.layer, "Posts", "the sealed group is in the class Posts in the drawing");
same(doc.get(pgId)!.name, "Posts 2", "the drawing shows Posts 2, since the class has the name");
same(await T("$pg.name"), "Posts", "the Ruby group keeps the name the extension set");
same(String(doc.selection().includes(pgId)), "true", "and it is selected in the drawing");
same(await T("$pg.layer.name"), "Posts", "and the Ruby group reads its layer");

await T("$pg.entities.to_a[0].reverse!");
const pgId2 = await T("$pg.drawing_id");
same(doc.get(pgId2)!.layer, "Posts", "after a re-seal the group keeps its class");
// the host does not free a name when a group is ungrouped, so the regrouped drawing name moves on (Posts 3)
same(doc.get(pgId2)!.name.startsWith("Posts ") && doc.get(pgId2)!.name !== "Posts" ? "yes" : "no", "yes", "and the drawing shows a Posts name of its own");
same(String(doc.selection().includes(pgId2)), "true", "and stays selected under its new id");
same(await T("$pg.name"), "Posts", "and the Ruby name is still the one set");

await T("$e.clear!");
await T('$pg2 = $e.add_group');
await T('$pg2.name = "Solo"');
await T(`$pg2.entities.add_face(${SQUARE})`);
await T('$pg2.layer = $pl');
await T("$m.selection.clear");
await T("$m.selection.add($pg2)");
const pg2Id = await T("$pg2.drawing_id");
same(doc.get(pg2Id)!.layer, "Posts", "a layer set after the members is applied when sealed");
same(String(doc.selection().includes(pg2Id)), "true", "and a group added to the selection is selected");

done("entities");
