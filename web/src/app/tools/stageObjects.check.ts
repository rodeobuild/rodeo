// Checks Rodeo's stage objects (stageObjects.ts) on a blank drawing: every kind's parameters read back
// as the settings it was placed with, as they do after the drawing is saved and opened again as .vwx and
// .rodeo; it stands in 3D from the height it says, on a raised layer too; it draws again when Object
// Info changes a parameter, and shows only the ones it uses; it keeps its fill, class and texture when
// drawn again and follows them when they change; Create Stage's fewer legs stay left out until they are
// asked for; and a deck of an older drawing, with neither look nor legs kept, still draws; and Create
// Similar Object readies each one's tool with its parameters. From web/:
//   node --max-old-space-size=8000 --expose-gc --import tsx src/app/tools/stageObjects.check.ts
import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { whitePng } from "../../../packages/vwx/src/builtins.ts";
import { blobSource, openVwx, type EditSession, type Pt, type RecordValue } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { readEntry, readRodeoIndex, RODEO_MODEL_PATH } from "@rodeo.build/vwx/rodeoFile";
import { stageDeck, stagePlug, type StagePlan } from "@rodeo.build/stage/stageShapes";
import { minimizeLegs } from "@rodeo.build/stage/stageLayout";
import { paramsOf } from "@rodeo.build/site/landmarkRead";
import "../../../scripts/node-editor.ts";
import type { BlendSettings, DeckSettings, PlugSettings, RampSettings, ScreenSettings, StageLook, StepsSettings, TvSettings, WallSettings } from "./stageObjects.ts";

const { editMade, pluginDriver } = await import("../ext.ts");
const { rodeoBlob } = await import("../rodeoOut.ts");
const { store } = await import("../state.ts");
const {
  addBlendedScreen,
  addStageDeck,
  addStagePlug,
  addStageRamp,
  addStageSteps,
  addTelevision,
  addVideoScreen,
  addVideoWall,
  BLENDED_SCREEN,
  blendOf,
  deckFields,
  deckOf,
  deckValues,
  legsLeftOut,
  NO_LEGS,
  plugOf,
  rampOf,
  rampPitch,
  screenOf,
  STAGE_DECK,
  STAGE_PLUG,
  STAGE_RAMP,
  STAGE_STEPS,
  stepsOf,
  TELEVISION,
  tvOf,
  VIDEO_SCREEN,
  VIDEO_WALL,
  wallOf,
  wallValues,
  withoutLegs,
} = await import("./stageObjects.ts");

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

const checkLater = async (name: string, fn: () => Promise<void>): Promise<void> => {
  let threw: unknown = null;
  await fn().catch((e) => (threw = e));
  check(name, () => {
    if (threw) throw threw;
  });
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
  rail: 900,
} as const;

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
  const v = wallValues({ led, bottom: 1000, height: 2250 } as never);
  strictEqual(v["bottom height"], 1000);
  strictEqual(v["height"], 2250);
});

// ---- the objects in a drawing

const DECK: DeckSettings = { ...deck, rails: ["none", "none", "none", "none"] };
const PLUG: PlugSettings = { structure: "legsBasic", height: 600, top: 20, diameter: 50, profile: "round", spacing: 1000 };
const STEPS: StepsSettings = { structure: "open", stageHeight: 600, width: 1200, steps: 3, topStep: false, depth: 280, stringerLength: 1200, stringerWidth: 40, stringerType: "inside", extraStringers: 1, indent: 50, left: true, right: false, extraRails: 0, rail: 1000, arrow: "up", arrowSize: 150 };
const RAMP: RampSettings = { structure: "legsBasic", top: 600, bottom: 0, width: 1220, basis: "ratio", value: 12, legs: { structure: "legsBasic", diameter: 50, profile: "square", spacing: 1220, hideDeck: false }, thick: 20, left: true, right: true, extraRails: 1, rail: 900, arrow: "down", arrowSize: 300 };
const ZONE = { show: true, reference: "height", maxAngle: 40, near: 2, far: 6 } as const;
const TV: TvSettings = { tv: { type: "flat", aspect: 16 / 9, diagonal: 1400, stand: true, coverage: ZONE }, bottom: 1200 };
const SCREEN: ScreenSettings = {
  screen: { type: "rear", width: 4000, height: 2250, frame: "border", borderLeft: 150, borderRight: 100, frameDepth: 75, support: "goalpost", feet: "front", caseDepth: 200, motor: "left", centreline: true, projector: true, cone: true, throwRatio: 1.5, coverage: ZONE },
  aspect: "1.7778",
  heights: { bottom: 1000, borderTop: 200, borderBottom: 50 },
};
const BLEND: BlendSettings = {
  blend: { screen: { ...SCREEN.screen, width: 12000, height: 3000, projector: false, cone: false }, projectorAspect: 1.6, overshoot: 5, areas: 4, throwRatio: 1.5, projectors: true, multiple: "stacked", horizSpace: 100, cones: true, centrelines: true },
  heights: SCREEN.heights,
};
const WALL: WallSettings = { led: { shape: "tileFlat", width: 500, capDepth: 30, tubeVertical: true, tubeLength: 1000, basis: "countsSpacing", arrayWidth: 4000, spacing: 0, count: 8, base: "frame" }, bottom: 1000, height: 2250 };
/** an L, clockwise, away from the origin */
const OUTLINE: Pt[] = [{ x: 5000, y: 1000 }, { x: 5000, y: 3500 }, { x: 6500, y: 3500 }, { x: 6500, y: 2200 }, { x: 8000, y: 2200 }, { x: 8000, y: 1000 }];
/** the None class, the same in every blank drawing */
const NONE = openVwx(blankDrawing("mm")).doc.classes().find((c) => c.name === "None")!.index;
const PLAIN: StageLook = { classIndex: NONE, attrs: { fillPattern: 1 }, byClass: false, texture: "" };

const open = (): { s: EditSession; layer: string } => {
  const s = openVwx(blankDrawing("mm"));
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  s.createLineType("Dash", [10, 5], new Map());
  store.session = s;
  store.activeLayerId = layer;
  return { s, layer };
};
const at = { x: 1000, y: 2000 };
let names = 0;
const named = (what: string): string => `${what} ${++names}`;
interface Placed {
  readonly plugin: string;
  readonly add: (s: EditSession, layer: string, look?: StageLook) => string;
  /** its settings as the object's parameters read back, without what they keep of its legs */
  readonly read: (s: EditSession, id: string) => unknown;
  readonly settings: unknown;
  /** its lowest and highest points above the layer */
  readonly z: readonly [number, number];
}
const bare = <T extends { fewer?: unknown }>({ fewer: _, ...d }: T): Omit<T, "fewer"> => d;
const params = (s: EditSession, id: string, plugin: string) => paramsOf(s.doc, id, plugin)!;
const KINDS: Record<string, Placed> = {
  "a deck": { plugin: STAGE_DECK, add: (s, l, look = PLAIN) => addStageDeck(s, l, at, 0.3, DECK, named("Deck"), look), read: (s, id) => bare(deckOf(params(s, id, STAGE_DECK))), settings: DECK, z: [0, 600] },
  "a plug": { plugin: STAGE_PLUG, add: (s, l, look = PLAIN) => addStagePlug(s, l, OUTLINE, PLUG, named("Plug"), look), read: (s, id) => bare(plugOf(params(s, id, STAGE_PLUG))), settings: PLUG, z: [0, 600] },
  steps: { plugin: STAGE_STEPS, add: (s, l, look = PLAIN) => addStageSteps(s, l, at, 0.3, STEPS, named("Steps"), look), read: (s, id) => stepsOf(params(s, id, STAGE_STEPS)), settings: STEPS, z: [0, 1600] },
  "a ramp": { plugin: STAGE_RAMP, add: (s, l, look = PLAIN) => addStageRamp(s, l, at, 0.3, RAMP, named("Ramp"), look), read: (s, id) => rampOf(params(s, id, STAGE_RAMP)), settings: RAMP, z: [0, 1500] },
  "a video wall": { plugin: VIDEO_WALL, add: (s, l, look = PLAIN) => addVideoWall(s, l, at, 0.3, WALL, named("Wall"), look), read: (s, id) => wallOf(params(s, id, VIDEO_WALL)), settings: WALL, z: [1000, 3250] },
  "a television": { plugin: TELEVISION, add: (s, l, look = PLAIN) => addTelevision(s, l, at, 0.3, TV, named("TV"), look), read: (s, id) => tvOf(params(s, id, TELEVISION)), settings: TV, z: [0, NaN] },
  "a video screen": { plugin: VIDEO_SCREEN, add: (s, l, look = PLAIN) => addVideoScreen(s, l, at, 0.3, SCREEN, named("Screen"), look), read: (s, id) => screenOf(params(s, id, VIDEO_SCREEN)), settings: SCREEN, z: [0, 3500] },
  "a blended screen": {
    plugin: BLENDED_SCREEN,
    add: (s, l, look = PLAIN) => addBlendedScreen(s, l, at, 0.3, BLEND, named("Blend"), look),
    read: (s, id) => blendOf(params(s, id, BLENDED_SCREEN)),
    settings: { ...BLEND, blend: { ...BLEND.blend, screen: { ...BLEND.blend.screen, throwRatio: 1.5 } } },
    z: [0, 4250],
  },
};

const near = (a: number, b: number, tol = 0.01): boolean => Math.abs(a - b) <= tol;
/** the object's 3D triangles' lowest and highest z */
function heights(s: EditSession, id: string): [number, number] {
  let [z0, z1] = [Infinity, -Infinity];
  for (const m of s.doc.model3d()) {
    if (m.objectId !== id) continue;
    for (let i = 2; i < m.triangles.length; i += 3) [z0, z1] = [Math.min(z0, m.triangles[i]), Math.max(z1, m.triangles[i])];
  }
  return [z0, z1];
}
const drawnIn = (s: EditSession, id: string) => s.doc.objects(s.doc.object(id)!.layerId).filter((o) => o.parentId === id);
/** what an object draws and stands as, to compare across a save */
const picture = (s: EditSession, id: string) => ({ children: drawnIn(s, id).map((o) => [o.type, o.shape, o.attrs, o.byClass]), meshes: s.doc.model3d().flatMap((m) => (m.objectId === id ? [[...m.triangles].map((v) => Math.round(v * 1000) / 1000)] : [])) });
const edit = (id: string, plugin: string, values: Record<string, RecordValue>): void => pluginDriver(plugin)!.edit!(id, values);
/** the parameters Object Info lists */
const shown = (s: EditSession, id: string, plugin: string): string[] => {
  const rec = s.doc.records(id).find((r) => r.parametric)!;
  return (pluginDriver(plugin)!.layout!(() => true, rec) ?? []).flatMap((w) => (w.kind === "param" && w.field ? [w.field] : []));
};
const text = (s: EditSession, id: string, field: string): RecordValue | undefined => s.doc.records(id).find((r) => r.parametric)?.fields.find((f) => f.name === field)?.value;

for (const [what, k] of Object.entries(KINDS)) {
  const { s, layer } = open();
  const id = s.batch(() => k.add(s, layer));
  check(`${what} reads back as it was set`, () => deepStrictEqual(k.read(s, id), k.settings));
  check(`${what} is drawn in plan and in 3D`, () => {
    const parts = drawnIn(s, id);
    ok(parts.some((o) => o.shape?.kind === "polygon"), `${parts.length} parts`);
    const [z0, z1] = heights(s, id);
    ok(near(z0, k.z[0]) && (Number.isNaN(k.z[1]) ? z1 > 1200 : near(z1, k.z[1])), `stands ${z0} to ${z1}`);
  });
  check(`${what} stands on a raised layer once, not twice`, () => {
    const up = s.createLayer("Up", "design", 50);
    s.setLayerElevation(up, 1500);
    const high = s.batch(() => k.add(s, up));
    const [a, b] = [heights(s, id), heights(s, high)];
    ok(near(b[0] - a[0], 1500) && near(b[1] - a[1], 1500), `${a} and ${b}`);
  });
  check(`${what} shows no parameter kept for Rodeo, and labels the rest`, () => {
    const fields = shown(s, id, k.plugin);
    ok(fields.length > 3 && !fields.some((f) => f.startsWith("__")), fields.join());
    ok(pluginDriver(k.plugin)!.ownWorkings, "Object Info would offer its kept fields as internal ones");
    for (const f of fields) ok(pluginDriver(k.plugin)!.label!(f), `${f} has no label`);
    ok(!(pluginDriver(k.plugin)!.layout!(() => true, s.doc.records(id).find((r) => r.parametric)!) ?? []).some((w) => w.kind === "divider" && w.label === "Other Parameters"), "nothing under Other Parameters");
  });
  check(`${what} drawn again with nothing changed is the same`, () => {
    const before = JSON.stringify(picture(s, id));
    void pluginDriver(k.plugin)!.reset!(id);
    strictEqual(JSON.stringify(picture(s, id)), before);
  });
}

for (const [what, k] of Object.entries(KINDS)) {
  const { s, layer } = open();
  const id = s.batch(() => k.add(s, layer));
  const before = JSON.stringify(picture(s, id));
  await checkLater(`${what} is the same saved and opened again`, async () => {
    const vwx = openVwx(s.doc.toBytes(), "check.vwx");
    deepStrictEqual(k.read(vwx, id), k.settings);
    strictEqual(JSON.stringify(picture(vwx, id)), before, "as .vwx");
    const blob = await rodeoBlob(s, "check.rodeo");
    const source = blobSource(blob);
    const index = await readRodeoIndex(source);
    const model = index.entries.get(RODEO_MODEL_PATH)!;
    const back = openVwx(await readEntry(source, model), "check.rodeo");
    deepStrictEqual(k.read(back, id), k.settings);
    strictEqual(JSON.stringify(picture(back, id)), before, "as .rodeo");
    // and it is still an object: a change in the opened drawing draws it
    store.session = back;
    const was = heights(back, id);
    const field = back.doc.records(id).find((r) => r.parametric)!.fields.find((f) => f.name === "stage height" || f.name === "top height" || f.name === "bottom height")!.name;
    edit(id, k.plugin, { [field]: Number(text(back, id, field)) + 100 });
    ok(!near(heights(back, id)[1], was[1]), `${field} moves its top from ${was[1]}`);
  });
}

{
  const { s, layer } = open();
  const dash = s.doc.lineTypes().find((l) => l.dashes.length)!.style;
  check("what is out of sight under a deck or steps is dashed and unfilled", () => {
    for (const [what, k, count] of [["a deck", KINDS["a deck"], 6], ["a plug", KINDS["a plug"], NaN], ["steps", KINDS.steps, 3]] as const) {
      const id = s.batch(() => k.add(s, layer));
      const hidden = drawnIn(s, id).filter((o) => o.attrs?.lineStyle === dash);
      ok(Number.isNaN(count) ? hidden.length > 3 : hidden.length === count, `${what}: ${hidden.length}`);
      ok(hidden.every((o) => o.attrs!.fillPattern === 0), `${what}: unfilled`);
    }
  });
}

// ---- what each object shows, and how one parameter sets another
{
  const { s, layer } = open();
  const id = s.batch(() => KINDS.steps.add(s, layer));
  check("steps show the stringer settings their structure uses", () => {
    ok(shown(s, id, STAGE_STEPS).includes("stringer type") && shown(s, id, STAGE_STEPS).includes("rail height"));
    edit(id, STAGE_STEPS, { structure: "Simple", "rail left": false });
    const now = shown(s, id, STAGE_STEPS);
    ok(!now.some((f) => f.startsWith("stringer") || f === "extra stringers" || f === "rail height"), now.join());
    ok(near(heights(s, id)[1], 450), `the railing is gone: ${heights(s, id)}`);
  });
  check("a value steps can't be drawn with is refused and leaves them as they were", () => {
    const was = JSON.stringify(picture(s, id));
    edit(id, STAGE_STEPS, { steps: 0 });
    strictEqual(text(s, id, "steps"), 3);
    strictEqual(JSON.stringify(picture(s, id)), was);
  });
}
{
  const { s, layer } = open();
  const id = s.batch(() => addStageRamp(s, layer, { x: 0, y: 0 }, 0, RAMP, "Ramp", PLAIN));
  const run = (): number => Math.max(...drawnIn(s, id).flatMap((o) => (o.shape?.kind === "polygon" ? o.shape.points.map((p) => p.x) : [])));
  check("a ramp stays as it is when its pitch is given another way", () => {
    const was = heights(s, id);
    deepStrictEqual(Object.keys(rampPitch(RAMP)).filter((f) => shown(s, id, STAGE_RAMP).includes(f)), ["pitch ratio"]);
    for (const [basis, field, value] of [["Floor Length", "floor length", 7200], ["Pitch Percent", "pitch percent", 100 / 12], ["Pitch Angle", "pitch angle", (Math.atan(1 / 12) * 180) / Math.PI], ["Ramp Length", "ramp length", Math.hypot(7200, 600)], ["Pitch Ratio", "pitch ratio", 12]] as const) {
      edit(id, STAGE_RAMP, { basis });
      deepStrictEqual(Object.keys(rampPitch(RAMP)).filter((f) => shown(s, id, STAGE_RAMP).includes(f)), [field]);
      ok(near(Number(text(s, id, field)), value, 1e-6), `${field} is ${text(s, id, field)}`);
      ok(near(run(), 7200) && near(heights(s, id)[1], was[1]), `${basis}: ${run()} long`);
    }
    edit(id, STAGE_RAMP, { "pitch ratio": 8 });
    ok(near(run(), 4800) && near(Number(text(s, id, "floor length")), 4800), `at 1:8 it is ${run()} long`);
  });
}
{
  const { s, layer } = open();
  const id = s.batch(() => KINDS["a video screen"].add(s, layer));
  check("a screen's height keeps to its aspect, and one typed is an aspect of its own", () => {
    edit(id, VIDEO_SCREEN, { width: 3200 });
    ok(near(Number(text(s, id, "height")), 1800), `16:9 at 3200 is ${text(s, id, "height")}`);
    edit(id, VIDEO_SCREEN, { aspect: "4:3" });
    ok(near(Number(text(s, id, "height")), 2400), `4:3 at 3200 is ${text(s, id, "height")}`);
    edit(id, VIDEO_SCREEN, { height: 1000 });
    strictEqual(text(s, id, "aspect"), "Custom");
    edit(id, VIDEO_SCREEN, { width: 5000 });
    strictEqual(text(s, id, "height"), 1000);
  });
  check("an LED screen shows no projector settings", () => {
    edit(id, VIDEO_SCREEN, { "screen type": "LED Screen" });
    const now = shown(s, id, VIDEO_SCREEN);
    ok(!["projector", "cone", "throw ratio"].some((f) => now.includes(f)), now.join());
  });
  const tv = s.batch(() => KINDS["a television"].add(s, layer));
  check("a curved CRT is 4:3 without a stand", () => {
    edit(tv, TELEVISION, { "tv type": "CRT Curved" });
    strictEqual(text(s, tv, "aspect"), "4:3 (Standard)");
    ok(!shown(s, tv, TELEVISION).includes("aspect") && !shown(s, tv, TELEVISION).includes("stand"));
    ok(near(heights(s, tv)[0], 1200), `its underside is at ${heights(s, tv)[0]}`);
  });
}
{
  const { s, layer } = open();
  const id = s.batch(() => KINDS["a plug"].add(s, layer));
  check("a plug is reshaped by its corners", () => {
    const driver = pluginDriver(STAGE_PLUG)!;
    const path = driver.path!(id)!;
    ok(path.closed && path.points.length === 6 && path.points.every((p) => OUTLINE.some((q) => near(p.x, q.x) && near(p.y, q.y))), JSON.stringify(path.points));
    s.batch(() => driver.setPath!(s, id, path.points.map((p) => (near(p.x, 8000) ? { x: 9000, y: p.y } : p))));
    const b = s.doc.model3d().filter((m) => m.objectId === id).flatMap((m) => [...m.triangles].filter((_, i) => i % 3 === 0));
    ok(near(Math.max(...b), 9000), `its deck reaches ${Math.max(...b)}`);
  });
}

// ---- looks
const RED = { fillPattern: 1, fillFore: 40, fillBack: 40 };
const follow = async (s: EditSession, ids: string[]): Promise<void> => {
  editMade(s, { ids } as never, () => true);
  await new Promise((r) => setTimeout(r, 0));
};
for (const [what, k] of Object.entries(KINDS)) {
  const { s, layer } = open();
  const cls = s.createClass("Stage");
  const tex = s.addImageTexture("Ply", { image: whitePng(4, 4), mime: "image/png", width: 4, height: 4, size: 100, color: [255, 0, 0], previews: { large: whitePng(256, 256), small: whitePng(64, 64) } } as never);
  const id = s.batch(() => k.add(s, layer, { classIndex: NONE, attrs: { ...RED, lineWeight: 20 }, byClass: false, texture: "Ply" }));
  const field = s.doc.records(id).find((r) => r.parametric)!.fields.find((f) => f.name === "stage height" || f.name === "top height" || f.name === "bottom height")!.name;
  const outline = (): NonNullable<ReturnType<typeof s.doc.object>> => drawnIn(s, id).find((o) => o.shape?.kind === "polygon")!;
  const textured = (): boolean => s.doc.model3d().filter((m) => m.objectId === id && m.triangles.length > 0).every((m) => m.texture === tex);
  await checkLater(`${what} keeps its look when drawn again, and follows it when it changes`, async () => {
    ok(outline().attrs!.fillBack === 40 && outline().attrs!.lineWeight === 20, JSON.stringify(outline().attrs));
    edit(id, k.plugin, { [field]: Number(text(s, id, field)) + 50 });
    ok(outline().attrs!.fillBack === 40 && outline().attrs!.lineWeight === 20, `drawn again: ${JSON.stringify(outline().attrs)}`);
    ok(textured(), "its 3D is textured");
    s.setAttributes([id], { fillFore: 90, fillBack: 90 });
    await follow(s, [id]);
    strictEqual(outline().attrs!.fillBack, 90);
    s.setObjectClass([id], cls);
    await follow(s, [id]);
    strictEqual(outline().classIndex, cls);
    s.undo();
    strictEqual(outline().classIndex, NONE);
    strictEqual(outline().attrs!.fillBack, 90);
  });
  check(`${what} by class is by class in all it draws`, () => {
    const other = s.batch(() => k.add(s, layer, { classIndex: cls, attrs: {}, byClass: true, texture: "" }));
    for (const again of [false, true]) {
      if (again) edit(other, k.plugin, { [field]: Number(text(s, other, field)) + 50 });
      const parts = drawnIn(s, other);
      ok(parts.length > 0 && parts.every((o) => o.classIndex === cls), "in its class");
      const first = parts.find((o) => o.shape?.kind === "polygon")!;
      deepStrictEqual([...(first.byClass ?? [])].sort(), ["fill", "lineStyle", "lineWeight", "opacity", "penColor"]);
    }
  });
}

// ---- a deck's railings, braces and Hide Deck
const facesOf = (s: EditSession, id: string): number => s.doc.model3d().filter((m) => m.objectId === id).reduce((n, m) => n + m.triangles.length, 0);
check("a deck's railings stand on it, as high as it says", () => {
  const { s, layer } = open();
  const id = s.batch(() => addStageDeck(s, layer, at, 0, { ...DECK, rails: ["straight", "none", "toe", "none"] }, "Deck", PLAIN));
  ok(near(heights(s, id)[1], 1500), `${heights(s, id)}`);
  ok(shown(s, id, STAGE_DECK).includes("rail height"));
  edit(id, STAGE_DECK, { "rail height": 1100 });
  ok(near(heights(s, id)[1], 1700), `${heights(s, id)}`);
  edit(id, STAGE_DECK, { "rail front": "None" });
  ok(near(heights(s, id)[1], 700), `its toe board alone: ${heights(s, id)}`);
  ok(!shown(s, id, STAGE_DECK).includes("rail height"), "no height for a toe board");
  edit(id, STAGE_DECK, { shape: "Round", "rail left": "Straight" });
  ok(!shown(s, id, STAGE_DECK).includes("rail height"), "nor for a round deck's side it hasn't");
});
check("a braced deck shows its braces, and hidden its legs and braces alone", () => {
  const { s, layer } = open();
  const id = s.batch(() => addStageDeck(s, layer, at, 0, DECK, "Deck", PLAIN));
  const basic = facesOf(s, id);
  edit(id, STAGE_DECK, { structure: "Legs-Braced" });
  const braced = facesOf(s, id);
  ok(braced > basic, `${braced} over ${basic}`);
  edit(id, STAGE_DECK, { "hide deck": true });
  ok(facesOf(s, id) < braced && near(heights(s, id)[0], 0) && near(heights(s, id)[1], 580), `${heights(s, id)}`);
  edit(id, STAGE_DECK, { structure: "Legs-Basic" });
  strictEqual(facesOf(s, id), basic, "Hide Deck is a braced deck's alone");
});
check("a hidden deck goes without the legs Create Stage left out, in plan and in 3D", () => {
  const { s, layer } = open();
  const braced = { ...DECK, structure: "legsBraced", hideDeck: true } as const;
  const legs = (stageDeck({ ...braced, hideDeck: false }) as StagePlan).count;
  const add = (on: boolean): string => s.batch(() => addStageDeck(s, layer, at, 0, { ...braced, fewer: { out: `${legs}:0,1`, on } }, named("Deck"), PLAIN));
  const [all, few] = [add(false), add(true)];
  const polygons = (id: string): number => drawnIn(s, id).filter((o) => o.shape?.kind === "polygon").length;
  strictEqual(polygons(all), legs);
  strictEqual(polygons(few), legs - 2);
  ok(facesOf(s, few) < facesOf(s, all));
});

// ---- Create Stage's legs
check("fewer legs are kept by which were left out, and come back when asked for", () => {
  const { s, layer } = open();
  const full = stageDeck(DECK) as Exclude<ReturnType<typeof stageDeck>, string>;
  // a neighbour whose legs stand on this one's right-hand ones
  const next = { ...full, hidden: full.hidden.map((pts) => pts.map((p) => ({ x: p.x - 2440 + 50, y: p.y }))) };
  const [, kept] = minimizeLegs([next, full], 50);
  const out = legsLeftOut(full, kept);
  ok(kept.count < full.count && out.startsWith(`${full.count}:`), out);
  deepStrictEqual(withoutLegs(full, out).hidden, kept.hidden);
  strictEqual(legsLeftOut(full, full), "");
  deepStrictEqual(withoutLegs(full, "99:1,2"), full, "legs of another count are left alone");
  const id = s.batch(() => addStageDeck(s, layer, at, 0, { ...DECK, fewer: { out, on: true } }, "Deck", PLAIN));
  const faces = (): number => s.doc.model3d().filter((m) => m.objectId === id).reduce((n, m) => n + m.triangles.length, 0);
  const few = faces();
  ok(shown(s, id, STAGE_DECK).includes("minimize legs"), "it can be turned off");
  edit(id, STAGE_DECK, { "stage height": 900 });
  strictEqual(faces(), few, "still without them at another height");
  edit(id, STAGE_DECK, { "minimize legs": false });
  ok(faces() > few, "all its legs again");
  const plain = s.batch(() => addStageDeck(s, layer, at, 0, DECK, "Plain", PLAIN));
  ok(!shown(s, plain, STAGE_DECK).includes("minimize legs"), "a deck with all its legs doesn't show it");
});
check("a piece too small for legs stands without them, and gets them when they fit", () => {
  const { s, layer } = open();
  const small: Pt[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }];
  strictEqual(typeof stagePlug(small, { ...PLUG, hideDeck: false }), "string");
  const id = s.batch(() => addStagePlug(s, layer, small, { ...PLUG, fewer: { out: NO_LEGS, on: false } }, "Plug", PLAIN));
  ok(near(heights(s, id)[0], 580) && near(heights(s, id)[1], 600), `its top alone: ${heights(s, id)}`);
  edit(id, STAGE_PLUG, { "leg diameter": 10 });
  ok(near(heights(s, id)[0], 0), `on legs: ${heights(s, id)}`);
});

// ---- an older drawing's deck: no look, no legs kept
await checkLater("a deck placed before its look was kept still draws, in the look it had", async () => {
  const { s, layer } = open();
  const fields = deckFields(DECK).map((f) => ({ ...f }));
  const id = s.batch(() => {
    const made = s.addPluginObject(layer, STAGE_DECK, fields, deckValues(DECK), at, 0, NONE);
    const part = s.addObject(layer, { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], closed: true }, NONE, RED);
    s.setPluginDrawing(made, [part]);
    return made;
  });
  edit(id, STAGE_DECK, { "stage height": 700 });
  ok(near(heights(s, id)[1], 700), `${heights(s, id)}`);
  const outline = drawnIn(s, id).find((o) => o.shape?.kind === "polygon")!;
  strictEqual(outline.attrs!.fillBack, 40);
  // its railings, which it had in plan alone
  strictEqual(text(s, id, "rail height"), 1000);
  edit(id, STAGE_DECK, { "rail front": "Straight" });
  ok(near(heights(s, id)[1], 1700), `${heights(s, id)}`);
  // beside a deck of this version
  const next = s.batch(() => addStageDeck(s, layer, at, 0, { ...DECK, fewer: { out: "4:1", on: true } }, "Deck", PLAIN));
  strictEqual(text(s, id, "__legs"), "");
  strictEqual(text(s, next, "__legs"), "4:1");
});

// ---- Create Similar Object
const { toolFor } = await import("../createSimilar.ts");
const stage = await import("./stage.ts");
const screens = await import("./screens.ts");
const TOOLS = [stage.StageDeckTool, stage.StagePlugTool, stage.StageStepsTool, stage.StageRampTool, screens.TelevisionTool, screens.VideoScreenTool, screens.BlendedScreenTool, screens.LedScreenTool];
/** a setting other than each kind's tool starts with, where KINDS' settings don't already differ */
const OTHER: Record<string, Record<string, RecordValue>> = { "a video wall": { "bottom height": 2000, height: 3000, "horizontal count": 6 } };
for (const [what, k] of Object.entries(KINDS)) {
  check(`Create Similar Object on ${what} readies its own tool, set as it is`, () => {
    const { s, layer } = open();
    store.activeClassIndex = NONE;
    const from = s.batch(() => k.add(s, layer));
    if (OTHER[what]) edit(from, k.plugin, OTHER[what]);
    const env = { scene: { layer: (id: string) => s.doc.layers().find((l) => l.id === id) }, requestDraw: () => {}, view: { rotation: 0 } };
    const id = toolFor(s.doc, s.doc.object(from)!);
    const tool = TOOLS.map((T) => new T(env as never)).find((t) => t.id === id);
    ok(tool, `no stage tool: ${id}`);
    strictEqual(tool.takeFrom(s.doc.object(from)!), true);
    const before = new Set(s.doc.objects(layer).map((o) => o.id));
    if (tool instanceof stage.StagePlugTool) tool["finish"](OUTLINE);
    else {
      const click = { pos: at, raw: at, screen: { x: 0, y: 0 }, shift: false };
      tool.down(click as never);
      tool.up(click as never);
    }
    const made = s.doc.objects(layer).find((o) => !before.has(o.id) && o.type === 86);
    ok(made, "nothing was placed");
    deepStrictEqual(k.read(s, made.id), k.read(s, from));
  });
}

console.log(fails ? `${fails} FAILED` : "all stage object checks pass");
process.exit(fails ? 1 : 0);
