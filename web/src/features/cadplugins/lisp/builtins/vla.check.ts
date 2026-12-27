// Checks of the vla family (builtins/vla.ts with vla/objects.ts, vla/variants.ts and vla/curves.ts): the
// application, documents, drawing objects and their properties and methods, layers, selection sets,
// variants and safearrays, reactors, the registry, blocks and the scripted utility. Each entity added
// is read back from the drawing and the expected values are worked out by hand in the comments.
// Run from web/: npx tsx src/features/cadplugins/lisp/builtins/vla.check.ts

import { done, kit, ok, same } from "../checkKit.ts";
import { fireReactors } from "./vla.ts";
import { SafeArray, T, Variant, toArray, type Val } from "../types.ts";

const TOL = 1e-7;

function near(got: number, want: number, what: string): void {
  if (!(Math.abs(got - want) <= TOL)) throw new Error(`FAILED: ${what}\n  got:  ${got}\n  want: ${want}`);
}

/** The numbers of a value: a plain list, a variant array, or nothing (nil gives an empty list). */
function flatOf(v: Val): number[] {
  if (v === null) return [];
  if (v instanceof Variant) return (v.value as SafeArray).items.map((x) => Number(x));
  if (v instanceof SafeArray) return v.items.map((x) => Number(x));
  return toArray(v).map((x) => Number(x));
}

async function main(): Promise<void> {
  const k = kit();
  const ev = (code: string): Promise<Val> =>
    k.it.evalText(code).catch((e: unknown) => {
      throw new Error(`${code}\n  ${e instanceof Error ? e.message : String(e)}`);
    });

  /** A program whose value is the text `want`. */
  const txt = async (code: string, want: string, what: string): Promise<void> => same(await ev(code), want, what);
  /** A program whose value is the integer `want`. */
  const int = async (code: string, want: number, what: string): Promise<void> => same(Number(await ev(code)), want, what);
  /** A program whose value is the real `want` (tolerance 1e-7). */
  const real = async (code: string, want: number, what: string): Promise<void> => near(Number(await ev(code)), want, what);
  /** A program whose value is true (T). */
  const isT = async (code: string, what: string): Promise<void> => same(await ev(code), T, what);
  /** A program whose value is nil. */
  const isNil = async (code: string, what: string): Promise<void> => same(await ev(code), null, what);
  /** A program whose numbers (plain list, variant array, or nested row list flattened) are `want`. */
  const nums = async (code: string, want: number[], what: string): Promise<void> => {
    const got = flatOf(await ev(code));
    same(got.length, want.length, `${what}: count`);
    want.forEach((w, i) => near(got[i] ?? NaN, w, `${what} (item ${i})`));
    ok(true, what);
  };
  /** A program that must fail with a message containing `part`. */
  const errs = async (code: string, part: string, what: string): Promise<void> => {
    const r = await k.run(code);
    ok(r.startsWith("ERROR:") && r.includes(part), `${what}: got ${r}`);
  };

  // ---- the application and the document ----
  await ev("(setq app (vlax-get-acad-object) doc (vla-get-activedocument app) ms (vla-get-modelspace doc))");
  await int("(if (vlax-get-acad-object) 1 0)", 1, "the Acad object exists");
  await txt("(vla-get-name app)", "Rodeo", "the application is named Rodeo");
  await txt("(vla-get-version app)", "24.3", "the application version is 24.3");
  await int("(vla-get-count (vla-get-documents app))", 1, "one document is open");
  await txt("(vla-get-name (vla-item (vla-get-documents app) 0))", await k.run("(vla-get-name doc)").then((r) => JSON.parse(r) as string), "the first document is the active one");
  await txt("(vla-get-name (vla-get-activelayout doc))", "Model", "the active layout is Model");
  await isT("(> (strlen (vla-get-name doc)) 0)", "the document has a name");
  await isT("(if (vla-get-modelspace doc) T nil)", "the document has a model space");
  await isT("(if (vla-get-paperspace doc) T nil)", "the document has a paper space");
  await isT("(if (vla-get-utility doc) T nil)", "the document has a utility");
  await isT("(if (vla-get-database doc) T nil)", "the document has a database");
  await isT("(if (vla-get-selectionsets doc) T nil)", "the document has selection sets");
  await isT("(if (vla-get-preferences app) T nil)", "the application has preferences");
  await isT("(> (vla-getvariable doc \"TEXTSIZE\") 0)", "a system variable reads as a number");
  await real("(progn (vla-setvariable doc \"TEXTSIZE\" 5.0) (vla-getvariable doc \"TEXTSIZE\"))", 5, "a system variable set then read");
  await int("(vla-eval app \"(+ 1 2)\")", 3, "Eval runs a program");
  await txt("(vla-get-fullname app)", "Rodeo", "the application full name");
  await isT("(equal (vlax-get-property app 'Name) \"Rodeo\")", "vlax-get-property reads the application name");
  await int("acRed", 1, "acRed is 1");
  await int("acByLayer", 256, "acByLayer is 256");
  await int("acByBlock", 0, "acByBlock is 0");
  await int("acModelSpace", 1, "acModelSpace is 1");
  await int("acPaperSpace", 0, "acPaperSpace is 0");
  await int("acDecimal", 2, "acDecimal is 2");
  await int("acLnWtByLayer", -1, "acLnWtByLayer is -1");
  await int("vlax-vbarray", 8192, "vlax-vbarray is 8192");
  await int("vlax-vbdouble", 5, "vlax-vbdouble is 5");

  // ---- drawing objects: each Add method draws the object and the drawing counts it ----
  const count = async (): Promise<number> => Number(await ev("(vla-get-count ms)"));
  let c = await count();

  await ev("(setq l1 (vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 30 40 0)))");
  same(await count(), c + 1, "AddLine adds one object");
  await txt("(vla-get-objectname l1)", "AcDbLine", "a line is an AcDbLine");
  await real("(vla-get-length l1)", 50, "line length is 50");
  await real("(vla-get-angle l1)", Math.atan2(40, 30), "line angle is atan 40/30");
  await nums("(vla-get-startpoint l1)", [0, 0, 0], "line start point");
  await nums("(vla-get-endpoint l1)", [30, 40, 0], "line end point");
  await nums("(vla-get-delta l1)", [30, 40, 0], "line delta is the end minus the start");
  await isT("(> (vla-get-objectid l1) 0)", "an object id is a positive number");
  await isT("(> (strlen (vla-get-handle l1)) 0)", "an object has a handle");
  same(await ev("(vla-get-layer l1)"), await ev("(vla-get-name (vla-get-activelayer doc))"), "a new line is on the active layer");

  c = await count();
  await ev("(setq c1 (vla-addcircle ms (vlax-3d-point 0 0 0) 10))");
  same(await count(), c + 1, "AddCircle adds one object");
  await txt("(vla-get-objectname c1)", "AcDbCircle", "a circle is an AcDbCircle");
  await real("(vla-get-radius c1)", 10, "circle radius is 10");
  await real("(vla-get-diameter c1)", 20, "circle diameter is 20");
  await real("(vla-get-circumference c1)", 2 * Math.PI * 10, "circle circumference is 2 pi r");
  await real("(vla-get-area c1)", 100 * Math.PI, "circle area is pi r^2");
  await nums("(vla-get-center c1)", [0, 0, 0], "circle centre");

  c = await count();
  await ev("(setq a1 (vla-addarc ms (vlax-3d-point 0 0 0) 10 0 (atan 1 0)))");
  same(await count(), c + 1, "AddArc adds one object");
  await txt("(vla-get-objectname a1)", "AcDbArc", "an arc is an AcDbArc");
  await real("(vla-get-startangle a1)", 0, "arc start angle is 0");
  await real("(vla-get-endangle a1)", Math.PI / 2, "arc end angle is pi/2");
  await real("(vla-get-arclength a1)", 5 * Math.PI, "arc length is 10 times pi/2");
  await real("(vla-get-totalangle a1)", Math.PI / 2, "arc total angle is pi/2");
  await real("(vla-get-radius a1)", 10, "arc radius is 10");
  await nums("(vla-get-startpoint a1)", [10, 0, 0], "arc start point");
  await nums("(vla-get-endpoint a1)", [0, 10, 0], "arc end point");

  c = await count();
  await ev("(setq e1 (vla-addellipse ms (vlax-3d-point 0 0 0) (vlax-3d-point 20 0 0) 0.5))");
  same(await count(), c + 1, "AddEllipse adds one object");
  await txt("(vla-get-objectname e1)", "AcDbEllipse", "an ellipse is an AcDbEllipse");
  await real("(vla-get-majorradius e1)", 20, "ellipse major radius is 20");
  await real("(vla-get-minorradius e1)", 10, "ellipse minor radius is 10");
  await real("(vla-get-radiusratio e1)", 0.5, "ellipse radius ratio is 0.5");

  c = await count();
  await ev("(setq p1 (vla-addlightweightpolyline ms (list 0 0 10 0 10 10 20 10)))");
  same(await count(), c + 1, "AddLightWeightPolyline adds one object");
  await txt("(vla-get-objectname p1)", "AcDbPolyline", "a light polyline is an AcDbPolyline");
  await int("(vla-get-numberofvertices p1)", 4, "the polyline has 4 vertices");
  await int("(length (vla-get-coordinates p1))", 8, "the polyline gives 8 coordinates");
  await isNil("(vla-get-closed p1)", "an open polyline is not closed");
  await real("(vla-get-length p1)", 30, "the polyline length is 30");
  await real("(vla-get-constantwidth p1)", 0, "constant width is 0 by default");

  c = await count();
  await ev("(setq p2 (vla-addpolyline ms (vlax-make-variant (list 0 0 0 10 0 0 10 10 0))))");
  same(await count(), c + 1, "AddPolyline adds one object");
  await int("(vla-get-numberofvertices p2)", 3, "AddPolyline in the plane has three vertices");

  c = await count();
  await ev("(setq p3 (vla-add3dpoly ms (vlax-make-variant (list 0 0 0 0 10 5 10 10 5))))");
  same(await count(), c + 1, "Add3DPoly adds one object");
  await txt("(vla-get-objectname p3)", "AcDb3dPolyline", "a 3D polyline is an AcDb3dPolyline");

  c = await count();
  await ev("(setq t1 (vla-addtext ms \"Hello\" (vlax-3d-point 5 5 0) 2.5))");
  same(await count(), c + 1, "AddText adds one object");
  await txt("(vla-get-objectname t1)", "AcDbText", "a text is an AcDbText");
  await txt("(vla-get-textstring t1)", "Hello", "the text reads back");
  await real("(vla-get-height t1)", 2.5, "the text height is 2.5");
  await nums("(vla-get-insertionpoint t1)", [5, 5, 0], "the text insertion point");

  c = await count();
  await ev("(setq m1 (vla-addmtext ms (vlax-3d-point 0 20 0) 50 \"Multi\"))");
  same(await count(), c + 1, "AddMText adds one object");
  await txt("(vla-get-objectname m1)", "AcDbMText", "a multiline text is an AcDbMText");
  await txt("(vla-get-textstring m1)", "Multi", "the multiline text reads back");

  c = await count();
  await ev("(setq pt1 (vla-addpoint ms (vlax-3d-point 7 8 0)))");
  same(await count(), c + 1, "AddPoint adds one object");
  await txt("(vla-get-objectname pt1)", "AcDbPoint", "a point is an AcDbPoint");
  await nums("(vla-get-coordinates pt1)", [7, 8, 0], "the point coordinates");

  c = await count();
  await ev("(setq so1 (vla-addsolid ms (vlax-3d-point 0 0 0) (vlax-3d-point 10 0 0) (vlax-3d-point 0 10 0) (vlax-3d-point 10 10 0)))");
  same(await count(), c + 1, "AddSolid adds one object");

  c = await count();
  await ev("(setq f1 (vla-add3dface ms (vlax-3d-point 0 0 0) (vlax-3d-point 10 0 0) (vlax-3d-point 10 10 5) (vlax-3d-point 0 10 5)))");
  same(await count(), c + 1, "Add3DFace adds one object");

  c = await count();
  await ev("(setq bx (vla-addbox ms (vlax-3d-point 0 0 0) 10 20 30))");
  same(await count(), c + 1, "AddBox adds one object");
  await txt("(vla-get-objectname bx)", "AcDb3dSolid", "a box is an AcDb3dSolid");

  c = await count();
  await ev("(setq cy (vla-addcylinder ms (vlax-3d-point 0 0 0) 5 20))");
  same(await count(), c + 1, "AddCylinder adds one object");
  c = await count();
  await ev("(setq cn (vla-addcone ms (vlax-3d-point 0 0 0) 5 20))");
  same(await count(), c + 1, "AddCone adds one object");
  c = await count();
  await ev("(setq sp (vla-addsphere ms (vlax-3d-point 0 0 0) 5))");
  same(await count(), c + 1, "AddSphere adds one object");

  c = await count();
  await ev("(setq lb (vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 30 40 0)))");
  same(await count(), c + 1, "a second line for the bounding box");
  await ev("(setq lg (vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 30 40 0)))");
  await ev("(setq ln (vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 30 40 0)))");

  // unsupported Add methods say so, and draw nothing
  const before = await count();
  await errs("(vla-addray ms (vlax-3d-point 0 0 0) (vlax-3d-point 1 0 0))", "", "AddRay is not supported");
  await errs("(vla-addhatch ms 1 \"ANSI31\" :vlax-true)", "", "AddHatch is not supported");
  await errs("(vla-adddimaligned ms (vlax-3d-point 0 0 0) (vlax-3d-point 10 0 0) (vlax-3d-point 5 5 0))", "", "AddDimAligned is not supported");
  await errs("(vla-addxline ms (vlax-3d-point 0 0 0) (vlax-3d-point 1 0 0))", "", "AddXline is not supported");
  same(await count(), before, "unsupported adds draw nothing");


  // ---- properties: each put changes the drawing, the get reads it back ----
  const countAll = k.doc.all().length;
  await ev("(vla-put-layer l1 \"Walls\")");
  await txt("(vla-get-layer l1)", "Walls", "a put of Layer moves the line");
  await ev("(vla-put-color l1 1)");
  await int("(vla-get-color l1)", 1, "a put of Color sets the colour");
  await isT("(if (vla-get-truecolor l1) T nil)", "the true colour is an object");
  await ev("(vla-put-lineweight l1 50)");
  await isT("(< (abs (- (vla-get-lineweight l1) 50)) 2)", "a put of LineWeight sets the weight to the nearest step of the drawing");
  await ev("(vla-put-linetype l1 \"DASHED\")");
  await txt("(vla-get-linetype l1)", "DASHED", "a put of Linetype is read back");
  await ev("(vla-put-linetypescale l1 2.0)");
  await real("(vla-get-linetypescale l1)", 2, "a put of LinetypeScale is read back");
  await ev("(vla-put-startpoint l1 (vlax-3d-point 1 1 0))");
  await nums("(vla-get-startpoint l1)", [1, 1, 0], "a put of StartPoint moves the start");
  await real("(vla-get-length l1)", Math.sqrt(29 * 29 + 39 * 39), "the line length follows its new start");
  await ev("(vla-put-endpoint l1 (vlax-3d-point 31 41 0))");
  await real("(vla-get-length l1)", 50, "a put of EndPoint moves the end");
  await ev("(vla-put-endpoint l1 (vlax-3d-point 30 40 0))");
  await ev("(vla-put-radius c1 20)");
  await real("(vla-get-diameter c1)", 40, "a put of Radius changes the diameter");
  await ev("(vla-put-center c1 (vlax-3d-point 5 5 0))");
  await nums("(vla-get-center c1)", [5, 5, 0], "a put of Center moves the circle");
  await ev("(vla-put-center c1 (vlax-3d-point 0 0 0))");
  await ev("(vla-put-radius c1 10)");
  await ev("(vla-put-endangle a1 pi)");
  await real("(vla-get-endangle a1)", Math.PI, "a put of EndAngle changes the arc");
  await ev("(vla-put-endangle a1 (atan 1 0))");
  await ev("(vla-put-textstring t1 \"Bye\")");
  await txt("(vla-get-textstring t1)", "Bye", "a put of TextString changes the text");
  await ev("(vla-put-insertionpoint t1 (vlax-3d-point 9 9 0))");
  await nums("(vla-get-insertionpoint t1)", [9, 9, 0], "a put of InsertionPoint moves the text");
  await errs("(vla-put-height t1 3.0)", "not supported", "a put of Height is refused, not dropped");
  await ev("(vla-put-rotation t1 0.5)");
  await real("(vla-get-rotation t1)", 0.5, "a put of Rotation is read back");
  await ev("(vla-put-coordinates p1 (vlax-make-variant (list 0 0 10 0 10 10)))");
  await int("(vla-get-numberofvertices p1)", 3, "a put of Coordinates changes the vertex count");
  await ev("(vla-put-closed p1 :vlax-true)");
  await isT("(vla-get-closed p1)", "a put of Closed closes the polyline");
  await ev("(vla-put-coordinates pt1 (vlax-3d-point 1 2 3))");
  await nums("(vla-get-coordinates pt1)", [1, 2, 0], "a put of Coordinates moves the point in plan (the drawing keeps points in two dimensions)");
  same(k.doc.all().length, countAll, "puts change properties, not the number of objects");

  // ---- methods on drawing objects ----
  c = await count();
  await ev("(setq cpy (vla-copy lb))");
  same(await count(), c + 1, "Copy adds one object");
  await nums("(vla-get-startpoint cpy)", [0, 0, 0], "a copy has the same start point");
  await ev("(vla-move cpy (vlax-3d-point 0 0 0) (vlax-3d-point 100 0 0))");
  await nums("(vla-get-startpoint cpy)", [100, 0, 0], "Move shifts the copy");
  await nums("(vla-get-startpoint lb)", [0, 0, 0], "Move leaves the original in place");
  await ev("(vla-rotate lg (vlax-3d-point 0 0 0) (atan 1 0))");
  await nums("(vla-get-endpoint lg)", [-40, 30, 0], "Rotate turns the end point by 90 degrees");
  await ev("(setq cc (vla-copy c1))");
  await ev("(vla-scaleentity cc (vlax-3d-point 0 0 0) 2)");
  await real("(vla-get-radius cc)", 20, "ScaleEntity doubles the radius");
  await real("(vla-get-radius c1)", 10, "ScaleEntity leaves the original radius");
  c = await count();
  await ev("(setq mir (vla-mirror lb (vlax-3d-point 0 0 0) (vlax-3d-point 1 0 0)))");
  same(await count(), c + 1, "Mirror adds the mirrored copy");
  await txt("(vla-get-objectname mir)", "AcDbLine", "a mirrored line is still a line");
  c = await count();
  await ev("(vla-delete cpy)");
  same(await count(), c - 1, "Delete removes one object");
  await errs("(vla-get-startpoint cpy)", "erased", "a deleted object reports that it is erased");
  await ev("(vla-getboundingbox lb 'bmin 'bmax)");
  await nums("(vlax-variant-value bmin)", [0, 0, 0], "the bounding box minimum is the start");
  await nums("(vlax-variant-value bmax)", [30, 40, 0], "the bounding box maximum is the end");
  await isT("(= (vlax-safearray-get-dim (vlax-variant-value bmin)) 1)", "the bounding box corners are one-dimensional arrays");

  // intersections: two crossing lines cross at (5 5); a line that misses gives none
  await ev("(setq ia (vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 10 10 0)))");
  await ev("(setq ib (vla-addline ms (vlax-3d-point 0 10 0) (vlax-3d-point 10 0 0)))");
  await ev("(setq ic (vla-addline ms (vlax-3d-point 20 15 0) (vlax-3d-point 20 25 0)))");
  await nums("(vla-intersectwith ia ib 0)", [5, 5, 0], "two crossing lines meet at (5 5)");
  await nums("(vla-intersectwith ib ia 0)", [5, 5, 0], "the meeting point does not depend on the order");
  await nums("(vla-intersectwith ia ic 0)", [], "lines that miss in their extents do not meet");
  await nums("(vla-intersectwith ia ic 1)", [20, 20, 0], "extending this line meets the other at (20 20)");
  await nums("(vla-intersectwith ic ia 2)", [20, 20, 0], "extending the other line meets at (20 20)");
  await nums("(vla-intersectwith ic ia 1)", [], "extending only the first line misses the second");
  same(flatOf(await ev("(vla-intersectwith c1 ib 0)")).length, 6, "a circle meets a line at its two ends");
  await nums("(vla-intersectwith c1 ia 0)", [7.0710678118654755, 7.0710678118654755, 0], "a circle meets a line at the 45 degree point");

  // offset: a positive distance is to the left of the line (for a line, toward its left normal)
  c = await count();
  await ev("(setq lo (vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 30 40 0)))");
  await ev("(setq offs (vla-offset lo 5))");
  same(await count(), c + 2, "Offset adds the new object");
  await real("(vla-get-length (vla-item ms (- (vla-get-count ms) 1)))", 50, "the offset line has the same length");
  // the new line lies 5 to the left: its start is the start plus 5 times (-0.8, 0.6)
  await nums("(vla-get-startpoint (vla-item ms (- (vla-get-count ms) 1)))", [-4, 3, 0], "the offset line starts 5 to the left");

  // ---- entity names: look up by handle and by object id ----
  await ev("(setq hd (vla-get-handle l1))");
  await txt("(vla-get-objectname (vla-handletoobject doc hd))", "AcDbLine", "HandleToObject finds the line");
  await txt("(vla-get-objectname (vla-objectidtoobject doc (vla-get-objectid l1)))", "AcDbLine", "ObjectIdToObject finds the line");

  // ---- collections and vlax-for ----
  await isT("(progn (setq cnt 0) (vlax-for e ms (setq cnt (1+ cnt))) (= cnt (vla-get-count ms)))", "vlax-for visits every object of the model space");
  await isNil("(vlax-map-collection ms '(lambda (x) x))", "vlax-map-collection gives nil");

  // ---- variants and safearrays ----
  await int("(vlax-variant-type (vlax-make-variant 5))", 3, "an integer makes a long variant");
  await int("(vlax-variant-type (vlax-make-variant 5.0))", 5, "a real makes a double variant");
  await int("(vlax-variant-type (vlax-make-variant \"x\"))", 8, "a string makes a string variant");
  await int("(vlax-variant-type (vlax-make-variant nil))", 1, "nil makes a null variant");
  await int("(vlax-variant-type (vlax-make-variant '(1 2 3)))", 8197, "a list of numbers makes a double array");
  await int("(vlax-variant-type (vlax-make-variant 5 2))", 2, "a given type is used");
  await int("(vlax-variant-type (vlax-make-variant ms))", 9, "an object makes a dispatch variant");
  await int("(vlax-variant-type (vlax-make-variant (vlax-make-variant 5)))", 3, "a variant made again stays a variant");
  await int("(vlax-variant-value (vlax-make-variant 5))", 5, "the value of a variant");
  await txt("(vlax-variant-value (vlax-make-variant \"x\"))", "x", "the text of a variant");
  await int("(vlax-variant-type (vlax-variant-change-type (vlax-make-variant 3) 5))", 5, "change type to a double");
  await real("(vlax-variant-value (vlax-variant-change-type (vlax-make-variant 3) 5))", 3, "a changed type keeps the value");
  await int("(vlax-variant-type (vlax-variant-change-type (vlax-make-variant 3) 8))", 8, "change type to a string");
  await txt("(vlax-variant-value (vlax-variant-change-type (vlax-make-variant 3) 8))", "3", "the changed string reads 3");
  await errs("(vlax-variant-change-type (vlax-make-variant \"abc\") 3)", "Type mismatch", "a text does not change to a long");
  await errs("(vlax-variant-value 5)", "bad argument type", "a plain number is not a variant");
  await errs("(vlax-variant-type 5)", "bad argument type", "a plain number has no variant type");

  await int("(vlax-safearray-get-dim (vlax-make-safearray 5 '(0 . 2)))", 1, "a one-dimensional array has one dimension");
  await int("(vlax-safearray-get-dim (vlax-make-safearray 5 '(0 . 1) '(0 . 2)))", 2, "a two-dimensional array has two");
  await int("(vlax-safearray-get-l-bound (vlax-make-safearray 5 '(1 . 3)) 1)", 1, "the lower bound");
  await int("(vlax-safearray-get-u-bound (vlax-make-safearray 5 '(1 . 3)) 1)", 3, "the upper bound");
  await int("(vlax-safearray-type (vlax-make-safearray 5 '(0 . 2)))", 5, "the element type");
  await real("(vlax-safearray-get-element (vlax-make-safearray 5 '(0 . 2)) 1)", 0, "a new double array holds zeros");
  await ev("(setq sa1 (vlax-make-safearray 5 '(0 . 2)))");
  await real("(vlax-safearray-put-element sa1 1 7.5)", 7.5, "put element gives the value back");
  await real("(vlax-safearray-get-element sa1 1)", 7.5, "get element reads it back");
  await nums("(vlax-safearray->list sa1)", [0, 7.5, 0], "the array as a list");
  await ev("(setq sa2 (vlax-make-safearray 5 '(0 . 2)))");
  await ev("(vlax-safearray-fill sa2 '(1 2 3))");
  await nums("(vlax-safearray->list sa2)", [1, 2, 3], "fill sets every item");
  await errs("(vlax-safearray-fill (vlax-make-safearray 5 '(0 . 1)) '(1 2 3))", "Invalid argument", "fill with the wrong count fails");
  await errs("(vlax-safearray-get-element sa1 5)", "Invalid argument", "an index past the upper bound fails");
  await errs("(vlax-make-safearray 5 '(3 . 1))", "Invalid argument", "an upper bound below the lower fails");
  await errs("(vlax-safearray-get-element 5 0)", "bad argument type", "an element of a number is refused");
  await ev("(setq sa3 (vlax-make-safearray 5 '(0 . 1) '(0 . 2)))");
  await ev("(vlax-safearray-put-element sa3 0 2 9.0)");
  await real("(vlax-safearray-get-element sa3 0 2)", 9, "a two-dimensional item reads back");
  await real("(vlax-safearray-get-element sa3 1 0)", 0, "an item not set is zero");
  await int("(vlax-safearray-get-u-bound sa3 2)", 2, "the upper bound of the second dimension");
  await int("(vlax-safearray-get-l-bound sa3 1)", 0, "the lower bound of the first dimension");
  await int("(length (vlax-safearray->list sa3))", 2, "two rows");
  await int("(length (car (vlax-safearray->list sa3)))", 3, "three columns");
  await real("(nth 2 (car (vlax-safearray->list sa3)))", 9, "the row list holds the item");
  await ev("(vlax-safearray-fill sa3 '((1 2 3) (4 5 6)))");
  await real("(vlax-safearray-get-element sa3 1 2)", 6, "fill fills two dimensions row by row");

  await nums("(vlax-safearray->list (vlax-3d-point 1 2 3))", [1, 2, 3], "a 3D point from three numbers");
  await nums("(vlax-safearray->list (vlax-3d-point '(4 5 6)))", [4, 5, 6], "a 3D point from a list");
  await nums("(vlax-safearray->list (vlax-3d-point 1 2))", [1, 2, 0], "a 3D point from two numbers has z of 0");
  await nums("(vlax-safearray->list (vlax-3d-point '(1 2)))", [1, 2, 0], "a 3D point from a short list");
  await errs("(vlax-3d-point)", "too few arguments", "a 3D point with no numbers");

  await ev("(setq tm (vlax-tmatrix '((1 0 0 0) (0 1 0 0) (0 0 1 0) (0 0 0 1))))");
  await int("(vlax-safearray-get-dim tm)", 2, "a transformation matrix is two-dimensional");
  await real("(vlax-safearray-get-element tm 2 2)", 1, "the diagonal of the identity is 1");
  await real("(vlax-safearray-get-element tm 0 3)", 0, "off the diagonal of the identity is 0");
  await ev("(setq tm2 (vlax-tmatrix '((1 0 0 5) (0 1 0 6) (0 0 1 7) (0 0 0 1))))");
  await real("(vlax-safearray-get-element tm2 1 3)", 6, "a translation is in the last column");
  await errs("(vlax-tmatrix '((1 0) (0 1)))", "bad argument type", "a matrix must be four by four");

  // ---- vlax-get, vlax-put, vlax-invoke-method and member names ----
  await nums("(vlax-safearray->list (vlax-get-property lg 'StartPoint))", [0, 0, 0], "vlax-get-property reads a point as a variant");
  await nums("(vlax-safearray->list (vlax-get lg 'EndPoint))", [-40, 30, 0], "vlax-get reads the same member");
  await real("(vlax-get-property lg 'Length)", 50, "vlax-get-property reads a length");
  await ev("(vlax-put-property lg 'Color 2)");
  await int("(vla-get-color lg)", 2, "vlax-put-property sets a colour");
  await ev("(vlax-put lg 'Color 3)");
  await int("(vla-get-color lg)", 3, "vlax-put sets a colour");
  await txt("(vla-get-objectname (vlax-invoke-method ms 'AddCircle (vlax-3d-point 0 0 0) 4.0))", "AcDbCircle", "vlax-invoke-method calls AddCircle");
  await errs("(vlax-get lg 'NoSuchThing)", "unknown name", "an unknown property is an error");
  await errs("(vla-foo lg)", "unknown name", "an unknown method is an error");
  await errs("(vla-get-length 5)", "bad argument type: vla-object", "a number is not an object");

  // ---- layers ----
  await ev("(setq lys (vla-get-layers doc))");
  const lc0 = Number(await ev("(vla-get-count lys)"));
  await ev("(setq lay (vla-add lys \"Plans\"))");
  same(Number(await ev("(vla-get-count lys)")), lc0 + 1, "Layers Add makes one layer");
  await txt("(vla-get-name lay)", "Plans", "the new layer has the name");
  await txt("(vla-get-name (vla-item lys \"Plans\"))", "Plans", "a layer is found by name");
  await isT("(> (strlen (vla-get-name (vla-item lys 0))) 0)", "a layer is found by index");
  await errs("(vla-add lys \"Plans\")", "Key already exists", "a second layer with the same name is refused");
  await errs("(vla-item lys \"Nope\")", "Key not found", "an unknown layer is not found");
  await ev("(vla-put-color lay 3)");
  await int("(vla-get-color lay)", 3, "a layer colour is set");
  await isT("(if (vla-get-truecolor lay) T nil)", "a layer has a true colour");
  await ev("(vla-put-lock lay 1)");
  await isT("(vla-get-lock lay)", "a layer lock is read back");
  await ev("(vla-put-freeze lay 1)");
  await isT("(vla-get-freeze lay)", "a layer freeze is read back");
  await ev("(vla-put-layeron lay nil)");
  isNil("(vla-get-layeron lay)", "a layer turned off reads nil");
  await ev("(vla-put-layeron lay 1)");
  await ev("(vla-put-plottable lay nil)");
  await isNil("(vla-get-plottable lay)", "a layer plottable flag is read back");
  await ev("(vla-put-description lay \"wall layer\")");
  await txt("(vla-get-description lay)", "wall layer", "a layer description is read back");
  await txt("(vla-get-linetype lay)", "Continuous", "a new layer has the continuous line type");
  await ev("(vla-put-name lay \"Halls\")");
  await txt("(vla-get-name (vla-item lys \"Halls\"))", "Halls", "renaming a layer keeps it");
  await errs("(vla-delete lay)", "", "a layer cannot be deleted here");
  await ev("(setq lc 0)");
  await isT("(progn (vlax-for ly lys (setq lc (1+ lc))) (= lc (vla-get-count lys)))", "vlax-for visits every layer");
  await ev("(vla-put-layer l1 \"Halls\")");
  await txt("(vla-get-layer l1)", "Halls", "a line moves to a renamed layer");

  // ---- blocks ----
  await ev("(setq blks (vla-get-blocks doc))");
  const bc0 = Number(await ev("(vla-get-count blks)"));
  await ev("(setq blk (vla-add blks (vlax-3d-point 0 0 0) \"MyBlk\"))");
  await ev("(vla-addline blk (vlax-3d-point 0 0 0) (vlax-3d-point 10 0 0))");
  same(Number(await ev("(vla-get-count blks)")), bc0 + 1, "Blocks Add makes one block");
  await txt("(vla-get-name blk)", "MyBlk", "the new block has its name");
  await txt("(vla-get-name (vla-item blks \"MyBlk\"))", "MyBlk", "a block is found by name");
  await ev("(setq br (vla-insertblock ms (vlax-3d-point 100 0 0) \"MyBlk\" 1.0 1.0 1.0 0.0))");
  await txt("(vla-get-objectname br)", "AcDbBlockReference", "InsertBlock makes a block reference");
  await txt("(vla-get-name br)", "MyBlk", "the reference names its block");
  await nums("(vla-get-insertionpoint br)", [100, 0, 0], "the reference is at its insertion point");
  await real("(vla-get-xscalefactor br)", 1, "the reference is not scaled");
  await errs("(vla-insertblock ms (vlax-3d-point 0 0 0) \"MyBlk\" 2.0 2.0 2.0 0.0)", "", "a scaled block insert is refused");
  await errs("(vla-insertblock ms (vlax-3d-point 0 0 0) \"Nope\" 1.0 1.0 1.0 0.0)", "", "an unknown block cannot be inserted");

  // ---- selection sets in their own drawing: two lines and a circle ----
  const k2 = kit();
  const ev2 = (code: string): Promise<Val> => k2.it.evalText(code);
  await ev2("(setq doc (vla-get-activedocument (vlax-get-acad-object)) ms (vla-get-modelspace doc))");
  await ev2("(vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 10 0 0))");
  await ev2("(vla-addline ms (vlax-3d-point 0 5 0) (vlax-3d-point 10 5 0))");
  await ev2("(vla-addcircle ms (vlax-3d-point 50 50 0) 3)");
  await ev2("(setq sset (vla-add (vla-get-selectionsets doc) \"S1\"))");
  same(Number(await ev2("(vla-get-count sset)")), 0, "a new selection set is empty");
  same(await ev2("(vla-get-name sset)"), "S1", "the selection set has its name");
  await ev2("(vla-clear sset)");
  await ev2("(vla-select sset 5 '(0) '(\"LINE\"))");
  same(Number(await ev2("(vla-get-count sset)")), 2, "selecting by filter takes the two lines");
  await ev2("(vla-clear sset)");
  await ev2("(vla-select sset 0 (vlax-3d-point -1 -1 0) (vlax-3d-point 100 100 0))");
  same(Number(await ev2("(vla-get-count sset)")), 3, "a window selects everything inside it");
  await ev2("(vla-removeitems sset (list (vla-item ms 0)))");
  same(Number(await ev2("(vla-get-count sset)")), 2, "RemoveItems takes one object out");
  await ev2("(vla-clear sset)");
  same(Number(await ev2("(vla-get-count sset)")), 0, "Clear empties the set");
  await ev2("(vla-delete sset)");
  same(Number(await ev2("(vla-get-count (vla-get-selectionsets doc))")), 0, "Delete removes the set");

  // ---- undo marks: the steps between a start and an end mark are one undo step ----
  const d0 = k.s.undoDepth;
  await ev("(vla-startundomark doc)");
  await ev("(vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 5 0 0))");
  await ev("(vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 6 0 0))");
  await ev("(vla-endundomark doc)");
  same(k.s.undoDepth - d0, 1, "two adds between undo marks are one undo step");
  const d1 = k.s.undoDepth;
  await ev("(vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 7 0 0))");
  same(k.s.undoDepth - d1, 1, "a single add is one undo step");

  // ---- reactors, the registry and the blackboard ----
  await ev("(setq got nil)");
  await ev("(defun cbk (rr args) (setq got args))");
  await ev("(setq rc (vlr-command-reactor nil '((:vlr-commandWillStart . cbk))))");
  await isT("(vlr-add rc)", "vlr-add makes the reactor take effect");
  await isT("(vlr-added-p rc)", "the added reactor is listed as added");
  await fireReactors(k.it, "vlr-command-reactor", "vlr-commandWillStart", ["LINE"]);
  await txt("(car got)", "LINE", "a command reactor is called with the command name");
  await isT("(vlr-remove rc)", "vlr-remove says it was added");
  await isNil("(vlr-added-p rc)", "a removed reactor is not added");
  await ev("(setq got nil)");
  await fireReactors(k.it, "vlr-command-reactor", "vlr-commandWillStart", ["LINE"]);
  await isNil("got", "a removed reactor is not called");
  await ev("(setq ro (vlr-object-reactor (list lg) \"dat\" '((:vlr-modified . cbk))))");
  await txt("(vlr-data ro)", "dat", "a reactor keeps its data");
  await ev("(vlr-data-set ro \"new\")");
  await txt("(vlr-data ro)", "new", "vlr-data-set changes the data");
  await int("(length (vlr-owners ro))", 1, "a reactor has its owner");
  await isT("(> (length (vlr-types)) 5)", "the reactor types are listed");
  await isNil("(vlr-pers-p ro)", "a new reactor is not persistent");
  await isNil("(vlr-current-reaction-name)", "no reaction is running");
  await isNil("(vlr-beep-reaction)", "beep reaction does nothing");
  await isNil("(vlr-trace-reaction)", "trace reaction does nothing");
  await isNil("(vlr-remove-all)", "vlr-remove-all gives nil");
  await isNil("(vlr-added-p ro)", "vlr-remove-all removed the object reactor");
  await ev("(vl-registry-write \"K\" \"v\")");
  await txt("(vl-registry-read \"K\")", "v", "the registry keeps a value");
  await ev("(vl-registry-write \"K\" \"name\" \"w\")");
  await txt("(vl-registry-read \"K\" \"name\")", "w", "the registry keeps a named value");
  await isT("(vl-registry-delete \"K\")", "the registry deletes a key");
  await isNil("(vl-registry-read \"K\")", "a deleted key is gone");
  await ev("(vl-bb-set 'bbk 5)");
  await int("(vl-bb-ref 'bbk)", 5, "the blackboard keeps a value");
  await ev("(vl-doc-set 'dv 7)");
  await int("(vl-doc-ref 'dv)", 7, "a document variable keeps a value");
  await errs("(vl-exit-with-error \"boom\")", "quit / exit abort", "vl-exit-with-error stops the program");
  // vl-exit-with-value ends the program with its value: no error, and a local *error* is not called
  {
    const kx = kit();
    const got = await kx.it.run('(defun *error* (m) (princ "[handler]")) (vl-exit-with-value 3)');
    ok(String(got) === "3" && kx.printed() === "", `vl-exit-with-value gives its value without *error*: got ${String(got)}`);
  }

  // ---- the utility, with answers the drawing gives ----
  const k3 = kit({ answers: [[10, 20, 0], "abc"] });
  await k3.it.evalText("(setq util (vla-get-utility (vla-get-activedocument (vlax-get-acad-object))))");
  const picked = flatOf(await k3.it.evalText("(vlax-safearray->list (vlax-3d-point (vla-getpoint util \"Pick\")))"));
  same(picked.length, 3, "GetPoint gives a point");
  near(picked[0] ?? NaN, 10, "GetPoint x");
  near(picked[1] ?? NaN, 20, "GetPoint y");
  same(await k3.it.evalText("(vla-getstring util 0 \"Name:\")"), "abc", "GetString gives the typed text");

  done("lisp vla");
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
