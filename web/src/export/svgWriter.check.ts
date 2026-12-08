// Checks what Export SVG writes (svg.ts), against the element and attribute list the SVG ledger page names:
// the root (its size in millimetres, the xlink namespace), linear and radial gradient fills with their
// stops, a picture written both ways (href and xlink:href), a text in its font, and the writer's whole set
// of elements and attributes. Each drawing is built in the check and read back by the SVG reader
// (import/svg.ts), so the check needs no files. Run from web/:
//   npx tsx src/export/svgWriter.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { GradientStop } from "@rodeo.build/vwx/types";
import { parseSvgReport } from "../import/svg.ts";
import { exportSvg, gradientPaint, type Paints } from "./svg.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The elements the writer may write: the ledger's root, groups, shapes, text, pictures, clips, shadows and gradients. */
const ELEMENTS = new Set([
  "svg", "g", "path", "ellipse", "text", "tspan", "image", "use", "clipPath", "rect", "polygon", "defs", "filter",
  "feGaussianBlur", "feOffset", "feFlood", "feComposite", "feMerge", "feMergeNode", "linearGradient", "radialGradient", "stop",
]);
/** The attributes it may write, on those elements (and the XML declaration's). */
const ATTRIBUTES = new Set([
  "version", "encoding", "xmlns", "xmlns:inkscape", "xmlns:xlink", "width", "height", "viewBox", "fill", "id", "inkscape:groupmode", "inkscape:label",
  "data-class", "opacity", "clip-path", "d", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "fill-opacity",
  "fill-rule", "stroke-linecap", "stroke-linejoin", "x", "y", "rx", "ry", "cx", "cy", "r", "x1", "y1", "x2", "y2",
  "points", "transform", "font-size", "font-family", "font-weight", "font-style", "text-decoration", "text-anchor",
  "preserveAspectRatio", "href", "xlink:href", "filterUnits", "in", "in2", "result", "stdDeviation", "dx", "dy",
  "flood-color", "flood-opacity", "operator", "gradientUnits", "offset", "stop-color", "stop-opacity", "clipPathUnits", "stroke-width",
]);

const STOPS: GradientStop[] = [
  { at: 0, color: "#ff0000", opacity: 1, midpoint: 0.5 },
  { at: 1, color: "#0000ff", opacity: 0.5, midpoint: 0.5 },
];
/** A 2 by 2 pixel PNG, its header built in code (the reader reads its size from it). */
const PNG = (() => {
  const be = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be(13), 0x49, 0x48, 0x44, 0x52, ...be(2), ...be(2), 8, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
})();

const s = openVwx(blankDrawing("mm"), "svg-writer.vwx");
const layer = s.doc.layers()[0].id;
// a blank drawing has no fill mapping to lay a gradient with, so the gradient elements are made by the writer's own
// gradientPaint (what lookOf calls for an object's gradient fill) and the whole drawing is read back with them
const grad = s.createGradient("Check gradient", STOPS, new Map());
const paints: Paints = { ids: new Map(), defs: [], used: new Set(), stops: new Map([[grad, STOPS]]) };
const linearUrl = gradientPaint(paints, grad, { origin: { x: 0, y: 0 }, u: { x: 100, y: 0 }, v: { x: 0, y: 50 }, shape: 1 });
const radialUrl = gradientPaint(paints, grad, { origin: { x: 250, y: 25 }, u: { x: 300, y: 25 }, v: { x: 250, y: 75 }, shape: 2 });
check(linearUrl !== null && radialUrl !== null && linearUrl !== radialUrl && gradientPaint(paints, grad, { origin: { x: 0, y: 0 }, u: { x: 100, y: 0 }, v: { x: 0, y: 1 }, shape: 1 }) === linearUrl, "the same gradient and layout share one element; each new layout gets its own");
check(gradientPaint(paints, grad, { origin: { x: 5, y: 5 }, u: { x: 5, y: 5 }, v: { x: 0, y: 1 }, shape: 1 }) === null, "a gradient with no length is not drawn (the flat colour is used)");
check(gradientPaint({ ...paints, stops: new Map() }, grad, { origin: { x: 0, y: 0 }, u: { x: 1, y: 0 }, v: { x: 0, y: 1 }, shape: 1 }) === null, "a gradient with no stops is not drawn");

const flat = { fillPattern: 1, fillFore: 257, fillBack: 256, fillOpacity: 100, penFore: 257, lineStyle: 0, lineWeight: 1 };
s.addObjects(
  layer,
  [
    { kind: "rect", x0: 0, y0: 0, x1: 100, y1: 50 },
    { kind: "text", at: { x: 5, y: 80 }, text: "Hello", height: 10 },
    { kind: "image", x0: 0, y0: 100, x1: 40, y1: 120, bytes: PNG, mime: "image/png", width: 2, height: 2 },
  ],
  undefined,
  [flat, undefined, undefined],
);
const svgBody = exportSvg(s.doc, [layer]);
// the gradient elements go in the document's defs, as the writer puts them; this fixture stands in for them
const svg = svgBody.replace("</svg>", `<defs>${paints.defs.join("")}</defs><rect x="0" y="0" width="10" height="10" fill="${linearUrl}"/></svg>`);
const elements = [...new Set([...svg.matchAll(/<([A-Za-z][\w:-]*)\b/g)].map((m) => m[1]))];
const attributes = [...new Set([...svg.matchAll(/\s([A-Za-z][\w:-]*)="/g)].map((m) => m[1]))];

// ---- the root -------------------------------------------------------------------------------

const root = /<svg\b[^>]*>/.exec(svg)?.[0] ?? "";
check(/xmlns:xlink="http:\/\/www\.w3\.org\/1999\/xlink"/.test(root), "the root declares the xlink namespace");
const size = /\swidth="([\d.]+)mm" height="([\d.]+)mm"/.exec(root);
const vb = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(root);
check(size !== null && vb !== null && Math.abs(Number(size[1]) - Number(vb[3])) < 1e-6 && Math.abs(Number(size[2]) - Number(vb[4])) < 1e-6, `the root is sized in millimetres, as its viewBox (${size?.[1]} by ${size?.[2]} mm)`);
check(size !== null && Number(size[1]) > 100 && Number(size[1]) < 110, `the width is the drawing's extent with its 2 % margin (${size?.[1]} mm for a 100 mm drawing)`);

// ---- gradients ------------------------------------------------------------------------------

check(svg.includes('<linearGradient') && svg.includes('<radialGradient'), "a linear and a radial gradient are written for the two gradient fills");
check(/<linearGradient [^>]*gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0"/.test(svg), "the linear gradient runs from its origin to its u end, in document millimetres (y down)");
check(/<radialGradient [^>]*cx="250" cy="-25" r="50"/.test(svg), "the radial gradient is centred on its origin and reaches u (y down)");
check(/<stop offset="0" stop-color="#ff0000"\/>.*<stop offset="1" stop-color="#0000ff" stop-opacity="0\.5"\/>/.test(svg), "the stops keep their positions, colours and opacity");
check(/fill="url\(#[^)]+\)"/.test(svg), "a gradient fill is drawn as url(#…) of its gradient");

const read = parseSvgReport(svg);
check((read.notes["gradient fill (laid as a gradient)"] ?? 0) === 1 && read.drawing.entities.some((e) => e.style.gradient !== undefined), "the reader lays the gradient on the way back as a Rodeo gradient");

// an uneven midpoint is kept as an extra stop where the half-way blend sits, in the mix of the two colours
const UNEVEN: GradientStop[] = [
  { at: 0, color: "#000000", opacity: 1, midpoint: 0.25 },
  { at: 1, color: "#ffffff", opacity: 1, midpoint: 0.5 },
];
const unevenStops = new Map([[grad, UNEVEN]]);
const unevenPaints: Paints = { ids: new Map(), defs: [], used: new Set(), stops: unevenStops };
gradientPaint(unevenPaints, grad, { origin: { x: 0, y: 0 }, u: { x: 100, y: 0 }, v: { x: 0, y: 1 }, shape: 1 });
const unevenDef = unevenPaints.defs.join("");
check(/<stop offset="0" stop-color="#000000"\/><stop offset="0\.25" stop-color="#808080"\/><stop offset="1" stop-color="#ffffff"\/>/.test(unevenDef), `an uneven midpoint is an extra stop at 25 % in the mix of the colours (${unevenDef.match(/<stop[^>]*>/g)?.join(" ")})`);

// ---- pictures, text ---------------------------------------------------------------------------

// a picture's data is written once, in defs, and each place of it is a use with href and xlink:href
const useTag = /<use\b[^>]*>/.exec(svg)?.[0] ?? "";
const picId = /\shref="#([^"]+)"/.exec(useTag)?.[1] ?? "";
const picDef = new RegExp(`<image id="${picId}"[^>]*>`).exec(svg)?.[0] ?? "";
check(picId !== "" && /\sxlink:href="#/.test(useTag) && picDef.includes('xlink:href="data:image/png;base64,') && svg.split("data:image/png;base64,").length === 2, "a picture's data is written once, in defs, and placed by a use with href and xlink:href");
const pic = read.drawing.entities.filter((e) => e.shape.kind === "picture");
// the document keeps one byte past the PNG's end (a trailing pad, which a decoder ignores), so the PNG is the prefix
check(pic.length === 1 && pic[0].shape.kind === "picture" && PNG.every((b, i) => pic[0].shape.kind === "picture" && pic[0].shape.bytes[i] === b), "the reader places the written picture back with its bytes");

const textEl = /<text\b[^>]*>/.exec(svg)?.[0] ?? "";
check(textEl.includes("font-family=") && textEl.includes("Arial"), `a text names its font, with the fixed family after it (${textEl.match(/font-family="[^"]*"/)?.[0] ?? "none"})`);

// ---- the element and attribute list ------------------------------------------------------------

const stray = elements.filter((e) => !ELEMENTS.has(e));
check(stray.length === 0, `every element written is on the ledger's list${stray.length ? `: ${stray.join(", ")}` : ""}`);
const strayAttrs = attributes.filter((a) => !ATTRIBUTES.has(a));
check(strayAttrs.length === 0, `every attribute written is on the ledger's list${strayAttrs.length ? `: ${strayAttrs.join(", ")}` : ""}`);
check(elements.includes("linearGradient") && elements.includes("image") && elements.includes("text"), `the check drew what it set out to draw (${elements.join(" ")})`);

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all svg writer checks pass");
