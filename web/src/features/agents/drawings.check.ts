// Checks the agents' open-drawing names (findDrawing and openDrawings) and copy_objects between
// open drawings, under Node. Run from web/: npx tsx src/features/agents/drawings.check.ts
// The app's modules read the browser at load, and some import ?raw files and import.meta.glob,
// which only Vite loads, so they are loaded through Vite's SSR loader after the browser globals
// below are stubbed. Nothing is drawn: fake drawing handles wrap real sessions.

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type * as BlankModule from "@rodeo.build/vwx/blank";
import type * as CoreModule from "@rodeo.build/vwx";
import type * as ToolsModule from "./tools.ts";
import type { AppContext, DrawingRef } from "../../app/ext.ts";
import type { EditSession, Pt } from "@rodeo.build/vwx/types";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// browser globals for the modules' load-time code (the check never touches them)
const g = globalThis as Record<string, any>;
const noop = (): void => {};
const el = (): any => ({ style: {}, dataset: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false }, addEventListener: noop, removeEventListener: noop, appendChild: noop, setAttribute: noop, getContext: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }) });
g.window ??= Object.assign(g, { alert: noop, confirm: () => false, prompt: () => null, innerWidth: 1024, innerHeight: 768, devicePixelRatio: 1, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }), addEventListener: noop, removeEventListener: noop, requestAnimationFrame: noop });
g.document ??= Object.assign(el(), { createElement: el, body: el(), head: el(), documentElement: el(), fonts: { add: noop, ready: Promise.resolve() }, getElementById: () => null, querySelector: () => null });
g.navigator ??= { userAgent: "node", language: "en-GB", languages: ["en-GB"], platform: "MacIntel", maxTouchPoints: 0 };
g.localStorage ??= { getItem: () => null, setItem: noop, removeItem: noop };
g.sessionStorage ??= g.localStorage;
g.location ??= { href: "http://localhost/", origin: "http://localhost", search: "", hash: "", pathname: "/", protocol: "http:", host: "localhost" };

const { createServer } = await import("vite");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// the format packages by their npm names, from their sources, as vite.config.ts maps them
const packages = resolve(root, "packages");
const alias = [
  { find: /^@rodeo\.build\/([\w-]+)\/([\w/-]+)$/, replacement: `${packages}/$1/src/$2.ts` },
  { find: /^@rodeo\.build\/([\w-]+)$/, replacement: `${packages}/$1/src/index.ts` },
];
const server = await createServer({ configFile: false, root, resolve: { alias }, logLevel: "silent", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
const tools = (await server.ssrLoadModule("/src/features/agents/tools.ts")) as typeof ToolsModule;
const core = (await server.ssrLoadModule("/packages/vwx/src/index.ts")) as typeof CoreModule;
const blank = (await server.ssrLoadModule("/packages/vwx/src/blank.ts")) as typeof BlankModule;

const P = (x: number, y: number): Pt => ({ x, y });
const never = (what: string) => (): never => {
  throw new Error(`the check didn't expect ${what}`);
};

/** A drawing handle with only what the code under test reads; the rest throws. */
function fakeRef(name: string, session: EditSession | null, layer: string | null): DrawingRef {
  const state = { open: true, layer };
  return {
    session,
    source: null,
    name: () => name,
    isOpen: () => state.open,
    isShown: () => false,
    show: never("show"),
    activeLayerId: () => state.layer,
    setActiveLayer: never("setActiveLayer"),
    activeClassIndex: () => null,
    selection: () => new Set<string>(),
    setSelection: never("setSelection"),
    editGroupId: () => null,
    visibleRect: never("visibleRect"),
    zoomTo: never("zoomTo"),
    scene: never("scene"),
  } as unknown as DrawingRef;
}

const fakeApp = (drawings: DrawingRef[]): AppContext => ({ drawings: () => drawings, frontDrawing: () => drawings[0] ?? null }) as unknown as AppContext;

/** The message a call throws, or null when it doesn't throw. */
function errorOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}
/** The message a promise rejects with, or null when it resolves. */
async function rejectionOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

// ---- 1. names -------------------------------------------------------------------------

const HOME = fakeRef("Home.vwx", null, null);
const home = (): DrawingRef => HOME;

const twin1 = fakeRef("Plan.vwx", null, null);
const twin2 = fakeRef("Plan.vwx", null, null);
const twins = fakeApp([twin1, twin2]);
const names = tools.openDrawings(twins).map((x) => x.name);
check(JSON.stringify(names) === JSON.stringify(["Plan.vwx", "Plan.vwx (2)"]), `two "Plan.vwx" come out as ${JSON.stringify(names)}`);
check(tools.drawingName(twins, twin2) === "Plan.vwx (2)", "drawingName gives the second Plan.vwx its (2)");
check(tools.findDrawing(twins, "Plan.vwx", home) === twin1, "findDrawing: the exact name finds the first");
check(tools.findDrawing(twins, "Plan.vwx (2)", home) === twin2, "findDrawing: the exact name with (2) finds the second");
check(tools.findDrawing(twins, "plan.vwx (2)", home) === twin2, "findDrawing: the name without case finds the second");
check(tools.findDrawing(twins, " plan (2) ", home) === twin2, "findDrawing: \"plan (2)\", without the extension and padded, finds the second");
check(tools.findDrawing(twins, "PLAN", home) === twin1, "findDrawing: \"PLAN\" finds the first, the only one it matches without (2)");
check(tools.findDrawing(twins, undefined, home) === HOME, "findDrawing: undefined gives home()");
check(tools.findDrawing(twins, "", home) === HOME, "findDrawing: \"\" gives home()");
check(tools.findDrawing(twins, null, home) === HOME, "findDrawing: null gives home()");
const unknownMsg = errorOf(() => tools.findDrawing(twins, "Nope.vwx", home));
check(unknownMsg !== null && /no open drawing is called "Nope\.vwx"/.test(unknownMsg) && unknownMsg.includes('"Plan.vwx", "Plan.vwx (2)"'), `findDrawing: an unknown name throws and lists the open drawings (${unknownMsg})`);
check(errorOf(() => tools.findDrawing(twins, 7, home)) !== null, "findDrawing: a name that isn't a string throws");

const dwg = fakeRef("Plan.dwg", null, null);
const vwx = fakeRef("Plan.vwx", null, null);
const mixed = fakeApp([vwx, dwg]);
const looseMsg = errorOf(() => tools.findDrawing(mixed, "plan", home));
check(looseMsg !== null && /exactly/.test(looseMsg), `findDrawing: "plan" matching both Plan.vwx and Plan.dwg throws rather than guessing (${looseMsg})`);
check(tools.findDrawing(mixed, "Plan.dwg", home) === dwg, "findDrawing: the exact Plan.dwg still finds it");
check(tools.findDrawing(mixed, "plan.vwx", home) === vwx, "findDrawing: \"plan.vwx\" finds Plan.vwx by its exact name");

const unnamed = fakeRef("", null, null);
check(tools.openDrawings(fakeApp([unnamed])).map((x) => x.name)[0] === "Untitled", "openDrawings: a drawing with no name is Untitled");

// ---- 2. the tool schemas --------------------------------------------------------------

const NO_DRAWING = new Set(["api_docs", "help", "commands", "delegate"]);
const planner = tools.toolsFor(true);
const plain = tools.toolsFor(false);
const schemaOf = (t: (typeof plain)[number]) => t.spec.function.parameters as { properties: Record<string, unknown>; additionalProperties?: unknown };
const missingDrawing = plain.filter((t) => !NO_DRAWING.has(t.spec.function.name) && !schemaOf(t).properties.drawing).map((t) => t.spec.function.name);
check(missingDrawing.length === 0, `toolsFor(false): every drawing tool has a drawing property${missingDrawing.length ? ` (missing on ${missingDrawing.join(", ")})` : ""}`);
const wrongDrawing = plain.filter((t) => NO_DRAWING.has(t.spec.function.name) && schemaOf(t).properties.drawing).map((t) => t.spec.function.name);
check(wrongDrawing.length === 0, `toolsFor(false): api_docs, help and commands take no drawing${wrongDrawing.length ? ` (on ${wrongDrawing.join(", ")})` : ""}`);
check(plain.some((t) => t.spec.function.name === "copy_objects"), "toolsFor(false): copy_objects exists");
check(!plain.some((t) => t.spec.function.name === "delegate") && planner.some((t) => t.spec.function.name === "delegate"), "toolsFor: delegate is for the planner only");
const delegateTool = planner.find((t) => t.spec.function.name === "delegate");
check(!!delegateTool && !schemaOf(delegateTool).properties.drawing, "toolsFor(true): delegate takes no drawing");
const openSchemas = plain.filter((t) => schemaOf(t).additionalProperties !== false).map((t) => t.spec.function.name);
check(openSchemas.length === 0, `toolsFor(false): every schema keeps additionalProperties: false${openSchemas.length ? ` (open on ${openSchemas.join(", ")})` : ""}`);
const drawingArg = plain.find((t) => t.spec.function.name === "copy_objects");
check(!!drawingArg && schemaOf(drawingArg).properties.drawing !== undefined && schemaOf(drawingArg).additionalProperties === false, "copy_objects: its schema has drawing and rejects other keys");

// ---- 3 to 5. copy_objects between two real drawings ----------------------------------

const sessA = core.openVwx(blank.blankDrawing("mm"), "A.vwx");
const sessB = core.openVwx(blank.blankDrawing("mm"), "B.vwx");
const layerA = sessA.createLayer("Plan A", "design", 50);
const layerB = sessB.createLayer("Plan B", "design", 50);
const refA = fakeRef("A.vwx", sessA, layerA);
const refB = fakeRef("B.vwx", sessB, layerB);
const app = fakeApp([refA, refB]);
const copyTool = plain.find((t) => t.spec.function.name === "copy_objects");
if (!copyTool) throw new Error("copy_objects is missing");

const ctxInto = (into: DrawingRef): import("./tools.ts").ToolContext => ({
  app,
  drawing: () => into,
  find: (name) => tools.findDrawing(app, name, () => refA),
  follow: noop,
  signal: new AbortController().signal,
  attachments: new Map(),
  progress: noop,
});
const parse = (text: string): any => JSON.parse(text);

// the objects in A: a rectangle in a class B lacks, and a line
const WALLS = "Walls Test";
const wallsIndex = sessA.createClass(WALLS);
const rectA = sessA.addObjects(layerA, [{ kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 2000 }], wallsIndex)[0];
const lineA = sessA.addObjects(layerA, [{ kind: "line", a: P(0, 0), b: P(1000, 500) }])[0];
const idsA = [rectA, lineA];
const aSnapshot = JSON.stringify(sessA.doc.objects(layerA).map((o) => [o.id, o.shape?.points]));
const aDepth = sessA.undoDepth;
check(sessB.doc.classes().every((c) => c.name !== WALLS), `setup: B has no "${WALLS}" class before the copy`);

// copy without offset
const bCountBefore = sessB.doc.objects(layerB).length;
const bDepthBefore = sessB.undoDepth;
const first = await copyTool.run({ from: "A.vwx", ids: idsA }, ctxInto(refB));
check(!first.error, `copy_objects: runs without error (${first.error ? first.text : "ok"})`);
const outFirst = parse(first.text);
check(outFirst.copied === 2 && outFirst.into === "B.vwx", `copy_objects: copied 2 into B.vwx (${outFirst.copied} into ${outFirst.into})`);
const bCountAfter = sessB.doc.objects(layerB).length;
check(bCountAfter === bCountBefore + 2, `copy_objects: B gains exactly 2 objects on its target layer (${bCountBefore} to ${bCountAfter})`);
const newIds: string[] = outFirst.ids;
check(newIds.length === 2 && newIds.every((id) => !!sessB.doc.object(id)), "copy_objects: each returned id is an object in B");
check(newIds.every((id) => !idsA.includes(id) && !sessA.doc.object(id)), "copy_objects: the returned ids are B's copies, not A's objects");
const copiedRect = newIds.map((id) => sessB.doc.object(id)).find((o) => o?.kind === "rect");
const copiedLine = newIds.map((id) => sessB.doc.object(id)).find((o) => o?.kind === "line");
check(!!copiedRect && !!copiedLine, "copy_objects: the copies are a rect and a line, as the originals");
check(JSON.stringify(copiedRect?.shape?.points) === JSON.stringify(sessA.doc.object(rectA)?.shape?.points), "copy_objects: the rectangle keeps its coordinates");
check(JSON.stringify(copiedLine?.shape?.points) === JSON.stringify(sessA.doc.object(lineA)?.shape?.points), "copy_objects: the line keeps its coordinates");
check(sessB.doc.classes().some((c) => c.name === WALLS), `copy_objects: the "${WALLS}" class now exists in B by name`);
check(copiedRect?.className === WALLS, `copy_objects: the rectangle is in the "${WALLS}" class in B (${copiedRect?.className})`);
check(copiedRect?.layerId === layerB && copiedLine?.layerId === layerB, "copy_objects: both copies are on B's target layer");
check(sessB.undoDepth === bDepthBefore + 1, `copy_objects: one undo step (${sessB.undoDepth - bDepthBefore} steps added)`);
check(JSON.stringify(sessA.doc.objects(layerA).map((o) => [o.id, o.shape?.points])) === aSnapshot && sessA.undoDepth === aDepth, "copy_objects: A is unchanged");

sessB.undo();
check(sessB.doc.objects(layerB).length === bCountBefore, "copy_objects: one B.undo() removes both copies");
check(newIds.every((id) => !sessB.doc.object(id)), "copy_objects: the undone copies are gone from B");

// copy with an offset
const second = await copyTool.run({ from: "A.vwx", ids: idsA, layerId: layerB, offset: [1000, 500] }, ctxInto(refB));
const outSecond = parse(second.text);
const movedRect = outSecond.ids.map((id: string) => sessB.doc.object(id)).find((o: any) => o?.kind === "rect");
const origRect = sessA.doc.object(rectA)?.shape?.points ?? [];
const expected = origRect.map((p) => ({ x: p.x + 1000, y: p.y + 500 }));
check(JSON.stringify(movedRect?.shape?.points) === JSON.stringify(expected), "copy_objects: the offset moves the copies by [1000, 500]");
sessB.undo();
check(sessB.doc.objects(layerB).length === bCountBefore, "copy_objects: the offset copy also undoes in one step");

// symbols: a definition A has and B lacks comes with the copy
const SYMBOL = "Test Box";
const symIndex = sessA.importSymbol(SYMBOL, sessA.copyObjects([rectA]));
const instance = sessA.insertSymbol(layerA, symIndex, P(5000, 5000));
check(!sessB.doc.symbolDefs().some((d) => d.name === SYMBOL), `symbols: B lacks "${SYMBOL}" before the copy`);
const sym = await copyTool.run({ from: "A.vwx", ids: [instance] }, ctxInto(refB));
const outSym = parse(sym.text);
check(Array.isArray(outSym.symbolsBrought) && outSym.symbolsBrought.includes(SYMBOL), `symbols: the result says symbolsBrought "${SYMBOL}" (${JSON.stringify(outSym.symbolsBrought)})`);
const defB = sessB.doc.symbolDefs().find((d) => d.name === SYMBOL);
check(!!defB, `symbols: B now has a symbol definition called "${SYMBOL}"`);
const instB = outSym.ids.map((id: string) => sessB.doc.object(id)).find((o: any) => o?.kind === "symbol");
check(!!instB && !!defB && instB.symbol === defB.index, "symbols: the instance is in B and points at B's definition");
check(!!instB && JSON.stringify(instB.insertion) === JSON.stringify(P(5000, 5000)), "symbols: the instance keeps its insertion point");
sessB.undo();
check(sessB.doc.object(instB?.id ?? "") === null, "symbols: one B.undo() takes the instance away");
check(!sessB.doc.symbolDefs().some((d) => d.name === SYMBOL), `symbols: one B.undo() takes the "${SYMBOL}" definition away too`);

// errors
const beforeErrors = sessB.doc.objects(layerB).length;
const bogusMsg = await rejectionOf(copyTool.run({ from: "B.vwx", ids: [rectA] }, ctxInto(refB)));
check(bogusMsg !== null && bogusMsg.includes("B.vwx") && /aren't objects in B\.vwx/.test(bogusMsg), `errors: an id not in the from drawing names it (${bogusMsg})`);
const unknownFromMsg = await rejectionOf(copyTool.run({ from: "Nope.vwx", ids: idsA }, ctxInto(refB)));
check(unknownFromMsg !== null && unknownFromMsg.includes('"A.vwx"') && unknownFromMsg.includes('"B.vwx"'), `errors: an unknown from name lists the open drawings (${unknownFromMsg})`);
const badLayerMsg = await rejectionOf(copyTool.run({ from: "A.vwx", ids: idsA, layerId: "no-such-layer" }, ctxInto(refB)));
check(badLayerMsg !== null && /has no layer with the id no-such-layer/.test(badLayerMsg), `errors: a bad layerId is an error (${badLayerMsg})`);
check(sessB.doc.objects(layerB).length === beforeErrors, "errors: refused copies leave B as it was");

await server.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
