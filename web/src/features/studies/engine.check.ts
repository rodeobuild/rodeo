// Checks the studies' engine under Node on a blank drawing. Run from web/:
//   npx tsx src/features/studies/engine.check.ts
// Every kind of study builds sound items in every look, by hand and in every palette, the same
// each time; the abstract look has no text; each is placed in a blank drawing as a plug-in object
// holding its drawing, reads back with its settings, is drawn again when one changes, undoes, and
// the drawing saves and reopens with it. Dashes, fills, colours and text sizes are written as
// asked. Nothing is drawn on screen.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { bounds, circle, fill, line, pen, polygon, pt, sound, text, type Item } from "@rodeo.build/site/draw";
import { studyTool } from "./agentTool.ts";
import { drawStudy, editStudy, fieldSpecs, placeStudy, renderStudy, studiesIn, studyKinds, studyOf, valuesProblem } from "./engine.ts";
import { allFields, parseDate, parseTime, valuesOf } from "@rodeo.build/site/kind";
import "./kinds/index.ts";
import { handDrawn } from "@rodeo.build/site/sketch";
import { LOOKS, PALETTES } from "@rodeo.build/site/style";
import { shapesOf, writeItems } from "@rodeo.build/site/write";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

check(parseDate("2026-06-21")?.month === 6 && parseDate("21/6/2026")?.day === 21 && parseDate("2026-02-30") === null && parseDate("soon") === null, "dates are read, and what isn't one is refused");
check(parseTime("13:30") === 13.5 && parseTime("1:30 pm") === 13.5 && parseTime("12 am") === 0 && parseTime("7.25") === 7.25 && parseTime("25:00") === null && parseTime("") === null, "times are read, and what isn't one is refused");

// the writer: what items become
{
  const items: Item[] = [
    line(pt(0, 0), pt(10, 0), pen("#112233", 0.25)),
    line(pt(0, 5), pt(10, 5), pen("#112233", 0.25, { dash: [2, 1] })),
    polygon([pt(0, 0), pt(10, 0), pt(10, 10)], { fill: fill("#ff0000", 0.5), pen: pen("#000000", 0.5) }),
    circle(pt(5, 5), 3, { fill: fill("#00ff00") }),
    text(pt(1, 1), "Hello", 2.5, "#333333", { align: "centre", valign: "middle", bold: true }),
  ];
  const { shapes } = shapesOf(items, 100);
  const [plain, dashedLine, tri, disc, label] = shapes;
  check(plain.shape.kind === "line" && plain.shape.b.x === 1000, "a line is written at the layer's scale");
  // 10 mm of 2 on, 1 off: four dashes (the last one cut short), so 8 points and 3 gaps
  check(dashedLine.shape.kind === "polyline" && dashedLine.shape.points.length === 8 && dashedLine.shape.hidden?.length === 3 && dashedLine.shape.points[1].x === 200 && dashedLine.shape.points[2].x === 300, `a dashed line is one polyline with hidden gaps: ${dashedLine.shape.kind === "polyline" ? `${dashedLine.shape.points.length} points, ${dashedLine.shape.hidden?.length} gaps` : dashedLine.shape.kind}`);
  check(tri.shape.kind === "polygon" && tri.fill?.opacity === 0.5 && tri.pen?.width === 0.5, "a filled outline keeps its fill and pen");
  check(disc.shape.kind === "arc" && disc.shape.sweepAngle === 360 && disc.shape.radius === 300 && disc.pen === null, "a disc is a whole arc with no pen");
  check(label.shape.kind === "text" && label.shape.height === 250 && label.shape.hAlign === 2 && label.shape.vAlign === 3 && label.bold, "text takes its size, alignment and weight");
  check(sound(items) === null && sound([line(pt(0, 0), pt(NaN, 0), pen("#000000", 0.1))]) !== null && sound([circle(pt(0, 0), 1, {})]) !== null, "sound() passes good items and catches bad ones");
  const hand = handDrawn(items);
  check(sound(hand) === null && hand.length === items.length && JSON.stringify(handDrawn(items)) === JSON.stringify(hand), "the hand-drawn turn keeps every item, sound, and is the same each time");
}

const kinds = studyKinds();
check(kinds.length > 0, `${kinds.length} kinds of study`);

for (const kind of kinds) {
  const fields = allFields(kind);
  check(fields.every((f) => /^[A-Za-z][A-Za-z0-9]{0,19}$/.test(f.name)) && fields.every((f) => f.type !== "choice" || (f.choices?.some((c) => c.value === f.value) ?? false)), `${kind.label}: its settings are named and its choices hold their starting values`);
  check(valuesProblem(kind, valuesOf(kind).all()) === null, `${kind.label}: its starting settings are good`);
  let texts = -1;
  for (const look of LOOKS) {
    const items = renderStudy(kind, { Look: look.value });
    const problem = sound(items);
    const b = bounds(items);
    const again = JSON.stringify(renderStudy(kind, { Look: look.value })) === JSON.stringify(items);
    const count = items.filter((i) => i.kind === "text").length;
    check(problem === null && items.length > 0 && !!b && b.x1 - b.x0 > 10 && b.x1 - b.x0 < 5000 && again, `${kind.label}, ${look.label}: ${items.length} sound items${problem ? ` (${problem})` : ""}, ${count} texts, ${b ? `${Math.round(b.x1 - b.x0)} x ${Math.round(b.y1 - b.y0)} mm` : "no bounds"}`);
    if (look.value === "scientific") texts = count;
    if (look.value === "abstract") check(count === 0 && texts > 0, `${kind.label}: the abstract look has no text, the scientific look has ${texts}`);
  }
  check(PALETTES.every((p) => sound(renderStudy(kind, { Palette: p.key })) === null) && sound(renderStudy(kind, { HandDrawn: true })) === null, `${kind.label}: sound in every palette and by hand`);
  // twice the size is about twice as wide
  const w = (size: number): number => {
    const b = bounds(renderStudy(kind, { Size: size, Look: "abstract" }))!;
    return b.x1 - b.x0;
  };
  check(w(kind.size * 2) > w(kind.size) * 1.6, `${kind.label}: Size sets how large it is drawn (${Math.round(w(kind.size))} mm, ${Math.round(w(kind.size * 2))} mm at twice the size)`);
}

// in a drawing
{
  const s = openVwx(blankDrawing("mm"), "studies.vwx");
  const layer = s.doc.layers()[0];
  const scale = layer.scale || 1;
  const started = Date.now();
  const placed: string[] = [];
  s.batch(() => {
    kinds.forEach((kind, i) => placed.push(placeStudy(s, layer.id, { x: i * 300 * scale, y: 0 }, kind, { Place: "Lisbon", Title: "Check" })));
  });
  const took = Date.now() - started;
  check(placed.length === kinds.length && took < 20_000, `every study is placed in a blank 1:${scale} drawing in ${took} ms`);
  check(studiesIn(s).length === kinds.length, "the drawing lists them all");
  for (const [i, id] of placed.entries()) {
    const kind = kinds[i];
    const obj = s.doc.object(id);
    const found = studyOf(s, id);
    const parts = s.doc.objects(layer.id).filter((o) => o.parentId === id);
    // a study that reads the model finds none in a blank drawing, and says so
    const want = shapesOf(renderStudy(kind, { Title: "Check" }, { scale, north: 0, model: kind.readsModel ? { solids: () => [] } : undefined }), scale);
    check(!!obj && found?.kind === kind && found.values.Title === "Check" && ("Place" in found.values ? found.values.Place === "Lisbon" : true), `${kind.label}: it is a plug-in object with its settings`);
    check(parts.length >= want.shapes.length && parts.length > 0, `${kind.label}: it holds its drawing (${parts.length} objects for ${want.shapes.length} shapes and ${want.solids.length} solids)`);
    const before = parts.length;
    s.batch(() => editStudy(s, id, { Look: "abstract" }));
    const after = s.doc.objects(layer.id).filter((o) => o.parentId === id);
    check(studyOf(s, id)?.values.Look === "abstract" && after.length > 0 && after.length <= before && after.every((o) => o.shape?.kind !== "text"), `${kind.label}: a changed setting draws it again (${before} objects, then ${after.length} with no text)`);
    s.undo();
    check(studyOf(s, id)?.values.Look === "scientific" && s.doc.objects(layer.id).filter((o) => o.parentId === id).length === before, `${kind.label}: undo puts it back`);
  }
  let refused = false;
  try {
    s.batch(() => editStudy(s, placed[0], { Date: "the day after tomorrow" }));
  } catch {
    refused = true;
  }
  const hasDate = allFields(kinds[0]).some((f) => f.name === "Date");
  check(!hasDate || refused, "a date that isn't one is refused");
  s.batch(() => drawStudy(s, placed[0], 30));
  check(studyOf(s, placed[0]) !== null, "a study is drawn again for another north");

  // colours as asked, and the right size on paper
  const ids = s.batch(() => writeItems(s, layer.id, [polygon([pt(0, 0), pt(10, 0), pt(10, 10)], { fill: fill("#12ab34", 0.4), pen: pen("#fe9801", 0.5) }), text(pt(0, 0), "Size", 3, "#123456")], scale));
  const tri = s.doc.object(ids[0]);
  const label = s.doc.object(ids[1]);
  check(!!tri?.attrs && s.doc.color(tri.attrs.fillBack).toLowerCase() === "#12ab34" && s.doc.color(tri.attrs.penFore).toLowerCase() === "#fe9801" && tri.attrs.fillOpacity === 40 && tri.attrs.lineWeight === 20, "a shape is written in its own colours, opacity and weight");
  check(label?.shape?.kind === "text" && Math.abs((label.shape.textSize ?? 0) - 3 * scale) < 1e-6, "text is written 3 mm high on paper");

  // saved and opened again
  const bytes = s.doc.toBytes();
  const again = openVwx(bytes, "studies.vwx");
  const back = studiesIn(again);
  check(back.length === kinds.length && back.every((b, i) => b.kind === kinds[i]), `the drawing saves and reopens with its ${back.length} studies`);
  const first = again.doc.objects(again.doc.layers()[0].id).filter((o) => o.parentId === back[0].id);
  check(first.length > 0, "and their drawings");
  check(fieldSpecs(kinds[0]).length === allFields(kinds[0]).length, "a kind's settings are its record's fields");
}

// as an agent uses them
{
  const s = openVwx(blankDrawing("mm"), "agent.vwx");
  const layer = s.doc.layers()[0];
  const list = studyTool(s, layer.id, 0, {}) as { kinds: { kind: string }[]; inDrawing: unknown[] };
  check(list.kinds.length === kinds.length && list.inDrawing.length === 0 && JSON.stringify(list).length < 12_000, `an agent's list names the ${list.kinds.length} kinds in ${JSON.stringify(list).length} characters`);
  const told = studyTool(s, layer.id, 0, { kind: "sun path", describe: true }) as { settings: Record<string, string> };
  check("Latitude" in told.settings && "Look" in told.settings && s.doc.objects(layer.id).length === 0, "describe lists a kind's settings and places nothing");
  const made = studyTool(s, layer.id, 0, { kind: "Sun Path", settings: { latitude: "-33.9", Look: "Abstract", Paths: "months", ShowSun: "false" }, at: [5000, 2000] }) as { id: string };
  const found = studyOf(s, made.id);
  check(found?.values.Latitude === -33.9 && found.values.Look === "abstract" && found.values.Paths === "months" && found.values.ShowSun === false && s.doc.object(made.id)?.insertion?.x === 5000, "an agent places one with settings given loosely (a number as text, a choice by its label)");
  studyTool(s, layer.id, 0, { id: made.id, settings: { Palette: "night" } });
  check(studyOf(s, made.id)?.values.Palette === "night" && (studyTool(s, layer.id, 0, {}) as { inDrawing: unknown[] }).inDrawing.length === 1, "and changes it by id");
  const errors: string[] = [];
  for (const call of [{ kind: "Sun Dial" }, { kind: "Sun Path", settings: { Colour: "red" } }, { kind: "Sun Path", settings: { Look: "fancy" } }, { id: "nope", settings: {} }]) {
    try {
      studyTool(s, layer.id, 0, call);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  check(errors.length === 4 && errors[0].includes("Sun Path") && errors[1].includes("Latitude") && errors[2].includes("scientific"), "a wrong kind, setting or choice is refused with what there is");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
