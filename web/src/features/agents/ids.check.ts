// Checks the agents' tools that take lists of ids (copy_objects, the editor's select and zoom_to) and numbers: a missing or
// wrongly typed id, or a text that is no number, is refused by name, never dropped or read as a default. Run from web/: npx tsx src/features/agents/ids.check.ts
// The harness is the one drawings.check.ts uses: the tools reach style sheets,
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

/** The message a promise rejects with, or null when it resolves. */
async function rejectionOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

const sessA = core.openVwx(blank.blankDrawing("mm"), "A.vwx");
const sessB = core.openVwx(blank.blankDrawing("mm"), "B.vwx");
const layerA = sessA.createLayer("Plan A", "design", 50);
const layerB = sessB.createLayer("Plan B", "design", 50);
const refA = fakeRef("A.vwx", sessA, layerA);
const refB = fakeRef("B.vwx", sessB, layerB);
const app = fakeApp([refA, refB]);
const copyTool = tools.toolsFor(false).find((t) => t.spec.function.name === "copy_objects") as any;
const rectA = sessA.addObjects(layerA, [{ kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 2000 }])[0];
const lineA = sessA.addObjects(layerA, [{ kind: "line", a: P(0, 0), b: P(1000, 500) }])[0];
const ctxInto = (into: DrawingRef): import("./tools.ts").ToolContext => ({
  app,
  drawing: () => into,
  find: (name) => tools.findDrawing(app, name, () => refA),
  follow: noop,
  signal: new AbortController().signal,
  attachments: new Map(),
  progress: noop,
});
const bBefore = sessB.doc.objects(layerB).length;
const bUndo = sessB.undoDepth;
// a null and a number among the ids: refused by its place, and nothing copied
const badNull = await rejectionOf(copyTool.run({ from: "A.vwx", ids: [rectA, null, lineA] }, ctxInto(refB)));
check(badNull !== null && /2/.test(badNull), `copy_objects: a null id in the list is refused naming its place (${badNull})`);
const badNum = await rejectionOf(copyTool.run({ from: "A.vwx", ids: [rectA, 42] }, ctxInto(refB)));
check(badNum !== null && /42|2/.test(badNum), `copy_objects: a number id is refused, not dropped (${badNum})`);
const badStr = await rejectionOf(copyTool.run({ from: "A.vwx", ids: "rect" }, ctxInto(refB)));
check(badStr !== null, `copy_objects: ids given as one string is refused (${badStr})`);
check(sessB.doc.objects(layerB).length === bBefore && sessB.undoDepth === bUndo, "copy_objects: the refused calls copied nothing");
// a number sent as text is that number, and any other text is refused, not read as the default
const docTool = tools.toolsFor(false).find((t) => t.spec.function.name === "doc") as any;
const [one, asText] = [await docTool.run({ method: "objects", args: [layerA], limit: 1 }, ctxInto(refA)), await docTool.run({ method: "objects", args: [layerA], limit: "1" }, ctxInto(refA))];
check(!asText.error && asText.text === one.text && asText.text.length > 0, "doc: a limit of \"1\" is a limit of 1");
const limitMsg = await rejectionOf(docTool.run({ method: "objects", args: [layerA], limit: "all" }, ctxInto(refA)));
check(limitMsg !== null && /number/.test(limitMsg), `doc: a limit that is no number is refused, not read as 200 (${limitMsg})`);
const offsetMsg = await rejectionOf(copyTool.run({ from: "A.vwx", ids: [rectA], offset: [true, 0] }, ctxInto(refB)));
check(offsetMsg !== null && /number/.test(offsetMsg), `copy_objects: an offset that is no number is refused, not read as 0 (${offsetMsg})`);
const outOk = await copyTool.run({ from: "A.vwx", ids: [rectA], offset: [500, 0] }, ctxInto(refB));
check(!outOk.error, "copy_objects: a numeric offset still copies");
// an export's layer list with a number in it is refused, not read as "all the layers"
const exportTool = tools.toolsFor(false).find((t) => t.spec.function.name === "export_file") as any;
const layerMsg = await rejectionOf(exportTool.run({ format: "svg", layerIds: [5] }, ctxInto(refA)));
check(layerMsg !== null && /ids must be text/.test(layerMsg), `export_file: a layer id that is a number is refused, not all layers (${layerMsg})`);
// the editor's select names an id that is no object, and selects nothing
const editorTool = tools.toolsFor(false).find((t) => t.spec.function.name === "editor") as any;
const selMsg = await rejectionOf(editorTool.run({ action: "select", ids: [rectA, "nope"] }, ctxInto(refA)));
check(selMsg !== null && /nope/.test(selMsg) && /nothing was selected/.test(selMsg), `editor select: an id that is no object is named and nothing selected (${selMsg})`);
// edit_batch: one undo step; a failing step applies none of them
const batchTool = tools.toolsFor(false).find((t) => t.spec.function.name === "edit_batch") as any;
const nBefore = sessA.doc.objects(layerA).length;
const uBefore = sessA.undoDepth;
const batchMsg = await rejectionOf(batchTool.run({ steps: [["addObjects", layerA, [{ kind: "rect", x0: 0, y0: 0, x1: 10, y1: 10 }]], ["setAttributes", "no-such-id", {}]] }, ctxInto(refA)));
check(batchMsg !== null || sessA.doc.objects(layerA).length === nBefore, `edit_batch: a failing step leaves the drawing as it was (${batchMsg})`);
check(sessA.doc.objects(layerA).length === nBefore && sessA.undoDepth === uBefore, `edit_batch: nothing of the failed bundle is left (objects ${nBefore} to ${sessA.doc.objects(layerA).length}, undo ${uBefore} to ${sessA.undoDepth})`);
const okBatch = await batchTool.run({ steps: [["addObjects", layerA, [{ kind: "rect", x0: 0, y0: 0, x1: 10, y1: 10 }]], ["addObjects", layerA, [{ kind: "line", a: P(0, 0), b: P(5, 5) }]]] }, ctxInto(refA));
check(!okBatch.error && sessA.doc.objects(layerA).length === nBefore + 2 && sessA.undoDepth === uBefore + 1, `edit_batch: two good steps are one undo step (undo ${uBefore} to ${sessA.undoDepth})`);
// an argument the schema does not declare is named, never ignored; a null is as good as left out
const extraMsg = tools.undeclaredArg(copyTool, { from: "A.vwx", ids: [rectA], bogus: 1 });
check(extraMsg !== null && /bogus/.test(extraMsg) && /ids/.test(extraMsg), `undeclaredArg: a misspelt argument is named with the ones it takes (${extraMsg})`);
check(tools.undeclaredArg(copyTool, { ids: [rectA], from: null, layerId: "" }) === null, "undeclaredArg: null and empty values are left out");
check(tools.toolsFor(false).every((t) => tools.undeclaredArg(t as any, Object.fromEntries(Object.keys((t.spec.function.parameters as any).properties ?? {}).map((k) => [k, null]))) === null), "undeclaredArg: every tool takes all its own arguments");
// a point with a missing coordinate is refused by its place, not filled with 0
const editTool = tools.toolsFor(false).find((t) => t.spec.function.name === "edit") as any;
const nBefore2 = sessA.doc.objects(layerA).length;
const ptMsg = await rejectionOf(editTool.run({ method: "addObjects", args: [layerA, [{ kind: "polyline", points: [{ x: 0, y: 0 }, { x: 5 }], closed: false }]] }, ctxInto(refA)));
const ptText = ptMsg ?? "no error";
const ptCount = sessA.doc.objects(layerA).length - nBefore2;
check(ptMsg !== null || ptCount === 0, `edit addObjects: a point missing y is refused, not made with 0 (${ptText}; made ${ptCount})`);
console.log(failures ? `${failures} failed` : "all ok");
process.exit(failures ? 1 : 0);
