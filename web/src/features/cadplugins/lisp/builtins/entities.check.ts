// Checks the entity family: each kind of object made with entmake and read back through the drawing,
// entget's groups, entmod (in place, and when GuestDoc draws the shape again), entdel, entlast, entnext
// (through an old-style polyline's vertices), handent, and the errors AutoCAD gives. Run from web/:
//   npx tsx src/features/cadplugins/lisp/builtins/entities.check.ts

import { done, kit, ok, same } from "../checkKit.ts";
import { enameFor, handleFor } from "../dxf.ts";

const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

// ---- entmake, each kind, read back through the drawing --------------------------------------------

{
  const k = kit();
  const lastObj = () => {
    const all = k.doc.all();
    const e = all[all.length - 1];
    if (!e) throw new Error("nothing in the drawing");
    return e;
  };

  // LINE, the way programs write it (group 100 subclass markers, 67, 8)
  await k.run('(setq e (entmakex (list (cons 0 "LINE") (cons 100 "AcDbEntity") (cons 67 0) (cons 8 "Walls") (cons 100 "AcDbLine") (list 10 0.0 0.0 0.0) (list 11 1000.0 0.0 0.0))))');
  let o = lastObj();
  ok(o.kind === "line" && o.layer === "Walls", "entmake LINE makes a line on the layer named");
  ok(o.kind === "line" && near(o.b?.[0] ?? 0, 1000), "a LINE's end point is in the drawing");
  same(await k.run("(if (eq e (entlast)) T nil)"), "T", "entlast is the object entmakex just made");
  same(await k.run('(cdr (assoc 8 (entget e)))'), '"Walls"', "entget gives the layer");
  same(await k.run("(equal (cdr (assoc 11 (entget e))) '(1000.0 0.0 0.0) 1e-6)"), "T", "entget gives the end point as a list of three reals");
  same(await k.run("(if (eq (cdr (assoc -1 (entget e))) e) T nil)"), "T", "entget's group -1 is the entity's name");
  same(await k.run('(cdr (assoc 0 (entget e)))'), '"LINE"', "entget's group 0 is the type");
  same(await k.run("(if (assoc 62 (entget e)) T nil)"), "nil", "a ByLayer colour gives no group 62");
  same(await k.run("(if (assoc 330 (entget e)) T nil)"), "nil", "a top-level object gives no owner group");
  same(await k.run('(if (listp (entget e (list "*"))) T nil)'), "T", "entget takes an application list and still gives the entity");

  // a line in 3D (z differs): a 3D object
  await k.run("(entmake (list (cons 0 \"LINE\") (list 10 0 0 500) (list 11 0 0 900)))");
  o = lastObj();
  ok(o.kind === "poly3d" && near(o.points?.[1]?.[2] ?? 0, 900), "a LINE whose z differs is drawn in 3D");

  // CIRCLE
  await k.run('(setq c (entmakex (list (cons 0 "CIRCLE") (cons 8 "Walls") (list 10 500.0 500.0 0.0) (cons 40 250.0))))');
  o = lastObj();
  ok(o.kind === "circle" && near(o.radius ?? 0, 250) && near(o.center?.[0] ?? 0, 500), "entmake CIRCLE makes a circle of that radius and centre");
  same(await k.run("(cdr (assoc 40 (entget c)))"), "250.0", "a circle's radius is group 40");

  // ARC: start 0, end a quarter turn
  await k.run('(entmake (list (cons 0 "ARC") (list 10 0.0 0.0 0.0) (cons 40 100.0) (cons 50 0.0) (cons 51 1.5707963)))');
  o = lastObj();
  ok(o.kind === "arc" && near(o.start ?? -1, 0, 1e-4) && near(o.sweep ?? -1, 90, 1e-4), "entmake ARC sweeps a quarter turn from its start angle");

  // ELLIPSE: wide, half of it
  await k.run('(entmake (list (cons 0 "ELLIPSE") (list 10 0.0 0.0 0.0) (list 11 200.0 0.0 0.0) (cons 40 0.5) (cons 41 0.0) (cons 42 3.14159265)))');
  o = lastObj();
  ok(o.kind === "ellipse" && near(o.radius ?? 0, 200) && near(o.radiusY ?? 0, 100) && near(o.sweep ?? 0, 180, 1e-4), "entmake ELLIPSE gives its axes and the half it sweeps");

  // LWPOLYLINE closed, with a bulge on the first edge
  await k.run('(entmake (list (cons 0 "LWPOLYLINE") (cons 90 4) (cons 70 1) (cons 43 0.0) (list 10 0.0 0.0) (cons 42 0.5) (list 10 100.0 0.0) (list 10 100.0 100.0) (list 10 0.0 100.0)))');
  o = lastObj();
  // GuestDoc reads a curved edge back as the points its curve was cut into, so the count is more than the four vertices
  ok(o.kind === "polyline" && o.closed === true && (o.points?.length ?? 0) > 4, "entmake LWPOLYLINE makes a closed polyline and the bulge cuts its edge into curve points");

  // POINT
  await k.run('(entmake (list (cons 0 "POINT") (list 10 7.0 8.0 0.0)))');
  o = lastObj();
  ok(o.kind === "point" && near(o.at?.[0] ?? 0, 7) && near(o.at?.[1] ?? 0, 8), "entmake POINT makes a point");

  // TEXT, centred on its point, with a rotation of a quarter turn
  await k.run('(setq t1 (entmakex (list (cons 0 "TEXT") (list 10 100.0 200.0 0.0) (cons 40 25.0) (cons 1 "Hello") (cons 50 1.5707963) (cons 72 1) (cons 73 2) (list 11 100.0 200.0 0.0))))');
  o = lastObj();
  ok(o.kind === "text" && o.text === "Hello" && near(o.height ?? 0, 25) && near(o.angle ?? 0, 90, 1e-4), "entmake TEXT makes text with its size and turn");
  ok(o.kind === "text" && o.hAlign === 2 && o.vAlign === 3, "a TEXT centred on both axes is centre and middle");

  // MTEXT: \P is a new line; formatting is dropped
  await k.run('(entmake (list (cons 0 "MTEXT") (list 10 0.0 0.0 0.0) (cons 40 10.0) (cons 1 "{\\\\fArial;Hi}\\\\PYou") (cons 71 5)))');
  o = lastObj();
  // Rodeo stores a line break in text as a carriage return (packages/vwx/src/encode.ts), so the new line is "\r" here
  ok(o.kind === "text" && o.text === "Hi\rYou", "entmake MTEXT drops the formatting and starts a new line at \\P");
  ok(o.kind === "text" && o.hAlign === 2 && o.vAlign === 3, "MTEXT attachment 5 is middle centre");

  // ATTRIB: text for now
  await k.run('(entmake (list (cons 0 "ATTRIB") (list 10 5.0 5.0 0.0) (cons 40 3.0) (cons 1 "VALUE")))');
  o = lastObj();
  ok(o.kind === "text" && o.text === "VALUE", "an ATTRIB is made as text");

  // SOLID: its third and fourth corners are swapped
  await k.run('(entmake (list (cons 0 "SOLID") (list 10 0.0 0.0 0.0) (list 11 100.0 0.0 0.0) (list 12 0.0 100.0 0.0) (list 13 100.0 100.0 0.0)))');
  o = lastObj();
  ok(o.kind === "polyline" && o.closed === true && (o.points?.length ?? 0) === 4 && near(o.points?.[2]?.[0] ?? 0, 100) && near(o.points?.[2]?.[1] ?? 0, 100), "entmake SOLID is a closed four-cornered shape with its corners swapped");

  // 3DFACE with its last corner repeated: a triangle
  await k.run('(entmake (list (cons 0 "3DFACE") (list 10 0.0 0.0 0.0) (list 11 100.0 0.0 0.0) (list 12 0.0 100.0 0.0) (list 13 0.0 100.0 0.0)))');
  o = lastObj();
  ok(o.kind === "polyline" && o.closed === true && (o.points?.length ?? 0) === 3, "a 3DFACE with its last corner repeated is a triangle");

  // TRACE
  await k.run('(entmake (list (cons 0 "TRACE") (list 10 0.0 0.0 0.0) (list 11 50.0 0.0 0.0) (list 12 0.0 50.0 0.0) (list 13 50.0 50.0 0.0)))');
  o = lastObj();
  ok(o.kind === "polyline" && (o.points?.length ?? 0) === 4, "entmake TRACE makes a four-cornered shape");

  // SPLINE through its fit points (partly: a polyline through them)
  await k.run('(entmake (list (cons 0 "SPLINE") (cons 70 0) (list 11 0.0 0.0 0.0) (list 11 50.0 50.0 0.0) (list 11 100.0 0.0 0.0)))');
  o = lastObj();
  ok(o.kind === "polyline" && (o.points?.length ?? 0) === 3, "a SPLINE is a polyline through its fit points");

  // INSERT of a block the drawing has
  const b = k.doc.add({ kind: "line", a: [0, 0, 0], b: [10, 0, 0] });
  k.doc.makeBlock([b], "BOLT");
  await k.run('(entmake (list (cons 0 "INSERT") (cons 2 "bolt") (list 10 50.0 60.0 0.0) (cons 41 1.0) (cons 42 1.0) (cons 43 1.0) (cons 50 0.5)))');
  o = lastObj();
  ok(o.kind === "insert" && (o.block ?? "").toLowerCase() === "bolt" && near(o.at?.[0] ?? 0, 50) && near(o.at?.[1] ?? 0, 60), "entmake INSERT places a block by name (any case)");
  ok(o.kind === "insert" && near(o.angle ?? 0, 0.5 * (180 / Math.PI), 1e-4), "an INSERT's turn is in radians on this side");
  same(await k.run('(entmake (list (cons 0 "INSERT") (cons 2 "NOPE") (list 10 0.0 0.0 0.0)))'), "ERROR: entmake: no block named NOPE", "an INSERT of a missing block is an error");

  // old-style POLYLINE: header, VERTEX entries, SEQEND
  same(await k.run('(listp (entmake (list (cons 0 "POLYLINE") (cons 66 1) (cons 70 8))))'), "T", "a POLYLINE header is accepted and entmake gives the list");
  await k.run('(entmake (list (cons 0 "VERTEX") (list 10 0.0 0.0 0.0)))');
  await k.run('(entmake (list (cons 0 "VERTEX") (list 10 100.0 0.0 0.0)))');
  await k.run('(entmake (list (cons 0 "VERTEX") (list 10 100.0 100.0 50.0)))');
  await k.run('(entmake (list (cons 0 "SEQEND")))');
  o = lastObj();
  ok(o.kind === "poly3d" && (o.points?.length ?? 0) === 3 && near(o.points?.[2]?.[2] ?? 0, 50), "a POLYLINE sequence makes one 3D polyline with its vertices");
  same(await k.run('(entmake (list (cons 0 "VERTEX") (list 10 1.0 1.0 0.0)))'), "ERROR: entmake: VERTEX without a POLYLINE", "a VERTEX with no POLYLINE is an error");

  // refused shapes, by name
  same(await k.run('(entmake (list (cons 0 "HATCH") (list 10 0.0 0.0 0.0)))'), "ERROR: entmake: HATCH isn't supported yet", "HATCH is refused by name");
  same(await k.run('(entmake (list (cons 0 "DIMENSION")))'), "ERROR: entmake: DIMENSION isn't supported yet", "DIMENSION is refused by name");
  same(await k.run('(entmake (list (cons 0 "LEADER")))'), "ERROR: entmake: LEADER isn't supported yet", "LEADER is refused by name");
  same(await k.run('(entmake (list (cons 0 "LINE") (list 10 0.0 0.0 0.0) (list 11 1.0 0.0 0.0) (list 210 0.0 0.0 -1.0)))'), "ERROR: entmake: extrusion directions aren't supported yet", "an extrusion direction other than up is refused");
}

// ---- drawing units: a 12-unit line in feet and inches ----------------------------------------------

{
  const k = kit({ units: "ftin" });
  await k.run('(setq e (entmakex (list (cons 0 "LINE") (list 10 0.0 0.0 0.0) (list 11 12.0 0.0 0.0))))');
  const o = k.doc.all()[0];
  ok(o !== undefined && near(o.b?.[0] ?? 0, 304.8, 1e-6), "in feet and inches a 12-unit line is 304.8 mm long");
  same(await k.run("(cdr (assoc 11 (entget e)))"), "(12.0 0.0 0.0)", "entget gives it back in drawing units");
  await k.run("(setq x (entget e)) (entmod (subst (list 11 6.0 0.0 0.0) (assoc 11 x) x))");
  const after = k.doc.all()[0];
  ok(after !== undefined && near(after.b?.[0] ?? 0, 152.4, 1e-6), "entmod to 6 units is 152.4 mm");
}

// ---- entget groups: colour, true colour, weight, handle ------------------------------------------

{
  const k = kit();
  await k.run('(setq e (entmakex (list (cons 0 "LINE") (cons 62 1) (list 10 0.0 0.0 0.0) (list 11 5.0 0.0 0.0))))');
  same(await k.run("(cdr (assoc 62 (entget e)))"), "1", "an index colour is group 62");
  same(await k.run("(cdr (assoc 62 (entget e)))"), "1", "and reads back the same");
  const o = k.doc.all()[0];
  ok(o?.pen === "#ff0000", "colour 1 is red in the drawing");
  await k.run('(setq e2 (entmakex (list (cons 0 "LINE") (cons 420 1193046) (list 10 0.0 0.0 0.0) (list 11 5.0 0.0 0.0))))');
  same(await k.run("(cdr (assoc 420 (entget e2)))"), "1193046", "a true colour is group 420");
  same(k.doc.get(k.doc.all()[1]?.id ?? "")?.pen, "#123456", "a true colour is drawn in that colour");
  await k.run('(setq e3 (entmakex (list (cons 0 "LINE") (cons 370 50) (list 10 0.0 0.0 0.0) (list 11 5.0 0.0 0.0))))');
  // the drawing stores weights in thousandths of an inch: 0.5 mm is kept as 0.508 mm, which is 51 hundredths
  same(await k.run("(cdr (assoc 370 (entget e3)))"), "51", "a line weight is group 370 in hundredths of a millimetre");
  same(await k.run("(cdr (assoc 62 (entget e3)))"), "nil", "no colour given is ByLayer: no group 62");
  same(await k.run("(cdr (assoc 62 (entget e3)))"), "nil", "still no group 62");
  same(await k.run('(cdr (assoc 5 (entget e)))'), `"${handleFor(k.it, k.doc.all()[0]?.id ?? "")}"`, "group 5 is the object's handle");
  same(await k.run('(setq h (cdr (assoc 5 (entget e)))) (if (eq (handent h) e) T nil)'), "T", "handent finds the object from its handle");
  same(await k.run('(handent "ZZZ")'), "nil", "handent gives nil for an unknown handle");
  same(await k.run('(if (eq (entupd e) e) T nil)'), "T", "entupd gives the entity name back");
  same(await k.run('(regapp "RODEO")'), '"RODEO"', "regapp gives the application name back");
  same(await k.run("(if (listp (entmake (list (cons 0 \"POINT\") (list 10 1.0 1.0 0.0)))) T nil)"), "T", "entmake gives the list");
  ok(enameFor(k.it, k.doc.all()[0]?.id ?? "") === enameFor(k.it, k.doc.all()[0]?.id ?? ""), "one name per object");
}

// ---- entmod ---------------------------------------------------------------------------------------

{
  const k = kit();
  // made with a colour, so that entget has a group 62 for the change below to replace (subst needs it there)
  await k.run('(setq ln (entmakex (list (cons 0 "LINE") (cons 62 1) (list 10 0.0 0.0 0.0) (list 11 1000.0 0.0 0.0))))');
  same(await k.run("(setq x (entget ln)) (entmod (subst (list 11 500.0 0.0 0.0) (assoc 11 x) x))"), "T", "entmod gives T");
  ok(near(k.doc.all()[0]?.b?.[0] ?? 0, 500), "entmod moves a line's end point");
  same(await k.run("(cdr (assoc 11 (entget ln)))"), "(500.0 0.0 0.0)", "entget shows the new end point");

  await k.run('(setq cc (entmakex (list (cons 0 "CIRCLE") (list 10 0.0 0.0 0.0) (cons 40 250.0))))');
  await k.run("(setq x (entget cc)) (entmod (subst (cons 40 300.0) (assoc 40 x) x))");
  ok(near(k.doc.all()[1]?.radius ?? 0, 300), "entmod changes a circle's radius");

  await k.run('(setq tx (entmakex (list (cons 0 "TEXT") (list 10 0.0 0.0 0.0) (cons 40 10.0) (cons 1 "Hi"))))');
  await k.run('(setq x (entget tx)) (entmod (subst (cons 1 "Bye") (assoc 1 x) x))');
  same(k.doc.all()[2]?.text, "Bye", "entmod changes a text's string");

  await k.run('(setq x (entget ln)) (entmod (subst (cons 8 "Other") (assoc 8 x) x))');
  same(k.doc.all()[0]?.layer, "Other", "entmod changes the layer");

  await k.run('(setq x (entget ln)) (entmod (subst (cons 62 3) (assoc 62 x) x))');
  ok(k.doc.all()[0]?.pen === "#00ff00", "entmod changes the colour");
  await k.run('(setq x (entget ln)) (entmod (subst (cons 62 256) (assoc 62 x) x))');
  ok(k.doc.all()[0]?.penByLayer === true, "entmod can put the colour back to ByLayer");

  // the line now gets a z: GuestDoc draws it again under a new id, and the Ename follows it
  const before = k.doc.all().length;
  await k.run('(setq x (entget ln)) (entmod (subst (list 11 500.0 0.0 300.0) (assoc 11 x) x))');
  same(k.doc.all().length, before, "a line drawn again in 3D replaces the old one");
  same(await k.run("(cdr (assoc 11 (entget ln)))"), "(500.0 0.0 300.0)", "the same Ename shows the 3D line");
  same(await k.run("(if (eq (cdr (assoc -1 (entget ln))) ln) T nil)"), "T", "the entity name still names its entity");

  same(await k.run('(entmod (list (cons 0 "CIRCLE") (cons 40 1.0)))'), "ERROR: entmod: the list has no entity name (group -1)", "entmod needs the entity name");
  same(await k.run('(setq x (entget cc)) (entmod (subst (cons 0 "ARC") (assoc 0 x) x))'), "ERROR: entmod: can't change the type of an entity", "entmod can't change the type of an entity");

  // erased: entmod refuses the list of an entity that is gone
  await k.run("(setq cx (entget cc)) (entdel cc)");
  same(await k.run("(entmod (subst (cons 40 9.0) (assoc 40 cx) cx))"), "ERROR: entmod: the entity is erased", "entmod of an erased entity is an error");
}

// ---- entdel, entlast, entnext ------------------------------------------------------------------------

{
  const k = kit();
  same(await k.run("(entlast)"), "nil", "entlast on an empty drawing is nil");
  same(await k.run("(entnext)"), "nil", "entnext on an empty drawing is nil");
  await k.run('(setq a (entmakex (list (cons 0 "LINE") (list 10 0.0 0.0 0.0) (list 11 5.0 0.0 0.0))))');
  await k.run('(setq b (entmakex (list (cons 0 "LINE") (list 10 0.0 5.0 0.0) (list 11 5.0 5.0 0.0))))');
  same(await k.run("(if (eq (entnext) a) T nil)"), "T", "entnext with no argument gives the first object");
  same(await k.run("(if (eq (entnext a) b) T nil)"), "T", "entnext gives the next object in drawing order");
  same(await k.run("(entnext b)"), "nil", "entnext after the last object is nil");
  same(await k.run("(if (eq (entlast) b) T nil)"), "T", "entlast gives the last object");
  same(await k.run("(if (eq (entdel a) a) T nil)"), "T", "entdel gives the entity name back");
  same(await k.run("(entdel a)"), "nil", "a second entdel gives nil: no un-erase");
  same(await k.run("(entget a)"), "nil", "an erased entity has no list");
  same(await k.run("(if (eq (entnext) b) T nil)"), "T", "after the erase the first object is the next one");
}

{
  // the drawing walked from its first object: two lines, then an old-style polyline with three vertices
  const k = kit();
  await k.run('(entmake (list (cons 0 "LINE") (list 10 0.0 0.0 0.0) (list 11 5.0 0.0 0.0)))');
  await k.run('(entmake (list (cons 0 "LINE") (list 10 0.0 5.0 0.0) (list 11 5.0 5.0 0.0)))');
  await k.run('(entmake (list (cons 0 "POLYLINE") (cons 66 1) (cons 70 8)))');
  await k.run('(entmake (list (cons 0 "VERTEX") (list 10 0.0 0.0 0.0)))');
  await k.run('(entmake (list (cons 0 "VERTEX") (list 10 1.0 0.0 0.0)))');
  await k.run('(entmake (list (cons 0 "VERTEX") (list 10 1.0 1.0 1.0)))');
  await k.run('(entmake (list (cons 0 "SEQEND")))');
  same(await k.run("(setq n 0 e (entnext)) (while e (setq n (1+ n) e (entnext e))) n"), "7", "walking the drawing visits the lines, the polyline, its three vertices and its SEQEND");
  same(await k.run("(setq h (entlast)) (cdr (assoc 0 (entget h)))"), '"POLYLINE"', "entlast gives an old-style polyline's header");
  same(await k.run("(cdr (assoc 0 (entget (entnext h))))"), '"VERTEX"', "entnext steps from the header into its first vertex");
  same(await k.run("(cdr (assoc 10 (entget (entnext (entnext h)))))"), "(1.0 0.0 0.0)", "the next vertex has its own point");
  same(await k.run("(cdr (assoc 0 (entget (entnext (entnext (entnext (entnext h)))))))"), '"SEQEND"', "after three vertices comes the SEQEND");
  same(await k.run("(entnext (entnext (entnext (entnext (entnext h)))))"), "nil", "after the SEQEND the drawing ends");
  same(await k.run("(cdr (assoc 66 (entget h)))"), "1", "the header says vertices follow");
  same(await k.run("(cdr (assoc 70 (entget h)))"), "8", "a 3D open polyline is flag 8");
  same(await k.run("(entdel (entnext h))"), "ERROR: entdel: a polyline's vertices can't be erased one at a time", "a vertex can't be erased on its own");
  same(await k.run("(if (eq (entdel h) h) T nil)"), "T", "the polyline itself can be erased");
  same(await k.run("(entget h)"), "nil", "and then it is gone");
}

// ---- errors ----------------------------------------------------------------------------------------

{
  const k = kit();
  same(await k.run("(entget nil)"), "ERROR: bad argument type: enamep: nil", "entget of nil is an error");
  same(await k.run('(entmake (list (cons 0 "BLOCK") (cons 2 "X")))'), "ERROR: entmake: BLOCK isn't supported yet", "a BLOCK definition is refused by name");
  same(await k.run('(entmake)'), "ERROR: entmake: starting a block definition isn't supported yet", "entmake with no list is refused");
  same(await k.run('(entmakex (list (cons 0 "CIRCLE") (list 10 0.0 0.0 0.0) (cons 40 -5.0)))'), "ERROR: entmake: CIRCLE radius must be positive", "a circle with a negative radius is an error");
  same(await k.run('(entmakex (list (list 10 0.0 0.0 0.0)))'), "ERROR: entmake: the list has no entity type (group 0)", "a list with no type is an error");
  same(await k.run("(entnext 5)"), "ERROR: bad argument type: enamep: 5", "entnext takes an entity name");
  same(await k.run('(if (listp (entmake (list (cons 0 "LINE") (list 10 0.0 0.0 0.0) (list 11 5.0 0.0 0.0)))) T nil)'), "T", "entmake returns the list it was given");
}

// ---- colours through entmake: the nearest index colour and a colour's own -------------------------

{
  const k = kit();
  await k.run("(setq e (entmakex (list (cons 0 \"POINT\") (cons 62 8) (list 10 0.0 0.0 0.0))))");
  ok(k.doc.all()[0]?.pen === "#414141", "entmake colour 8 is #414141");
  same(await k.run("(cdr (assoc 62 (entget e)))"), "8", "entget gives colour 8 back");
  same(await k.run("(if (listp (entmake (list (cons 0 \"POINT\") (cons 62 7) (list 10 0.0 0.0 0.0)))) T nil)"), "T", "entmake accepts colour 7");
  same(k.doc.all()[1]?.pen, "#000000", "colour 7 is black on a light background");
}

// ---- drawing a whole list and walking it again -------------------------------------------------------

{
  const k = kit();
  for (let i = 0; i < 5; i++) await k.run(`(entmake (list (cons 0 "LINE") (list 10 ${i}.0 0.0 0.0) (list 11 ${i + 1}.0 0.0 0.0)))`);
  same(await k.run("(setq n 0 e (entnext)) (while e (setq n (1+ n) e (entnext e))) n"), "5", "five lines walk as five");
  same(await k.run("(setq found nil e (entnext)) (while e (if (equal (cdr (assoc 10 (entget e))) '(3.0 0.0 0.0) 1e-6) (setq found e)) (setq e (entnext e))) (cdr (assoc 11 (entget found)))"), "(4.0 0.0 0.0)", "a program can walk the drawing and find the object at a point");
  ok(k.doc.all().length === 5, "five lines are in the drawing");
}

done("entities");
