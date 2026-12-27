// The paperwork files of Stage > Lighting Paperwork: a console's patch as USITT ASCII text or as a CSV list, and the
// MVR scene file written from the drawing's instruments. An MVR file read (@rodeo.build/mvr) is placed as a whole rig: one
// design layer per MVR layer, its lights as Rodeo Instruments, its other objects as meshes (meshImport.ts importMvrFile).
// The text is made in usitt.ts and mvr.ts; the downloads, the file picker and the placing are here.

import { baseOf } from "../../../app/saveFormats.ts";
import { attempt } from "../../../app/commands.ts";
import { h } from "../../../app/dom.ts";
import { downloadBlob } from "../../../app/fileio.ts";
import { store } from "../../../app/state.ts";
import { errorMessage, toast } from "../../../app/toast.ts";
import { toolPrefs } from "../../../app/toolPrefs.ts";
import { zipFiles } from "@rodeo.build/codecs";
import type { FixtureEdit } from "@rodeo.build/stage/fixture";
import { fixtures, placeInstrument } from "../instrument.ts";
import { stageFrame } from "../stageTool.ts";
import { downloadText, csvText } from "../ui.ts";
import { addressOf, counted, universeOf } from "./patch.ts";
import type { GdtfBeam, GdtfFixture, GdtfGeometry } from "@rodeo.build/gdtf";
import { gdtfDate } from "@rodeo.build/gdtf";
import { aimOf, modeOf, mvrFixtureOf, mvrMembers, mvrWarnings, typeKeyOf, type MvrFixture } from "./mvr.ts";
import { readMvr, type MvrObject, type MvrScene } from "@rodeo.build/mvr";
import { appContext } from "../../../app/ext.ts";
import { asciiPatch, PATCH_HEADINGS, patchRows, usittPatch, type Skipped } from "./usitt.ts";

/** The drawing's name without its extension, for the names of the files saved. */
function baseName(): string {
  return baseOf(store.fileName).trim() || "Untitled";
}

/** The instruments left out of a console file, as a toast's words: how many, and the first few with why. */
function skippedNote(skipped: readonly Skipped[]): string {
  if (skipped.length === 0) return "";
  const shown = skipped
    .slice(0, 3)
    .map((s) => `${s.label} (${s.reason})`)
    .join("; ");
  const more = skipped.length > 3 ? `, and ${skipped.length - 3} more` : "";
  return ` Left out ${counted(skipped.length, "instrument")}: ${shown}${more}.`;
}

/** Stage > Lighting Paperwork > Export to Console > USITT ASCII Patch: the channels and absolute addresses, as the console reads them. */
export function exportUsitt(): void {
  const list = fixtures();
  if (list.length === 0) {
    toast("There are no lighting instruments in this drawing to export.", "info");
    return;
  }
  const { text, patched, skipped } = usittPatch(list);
  if (patched === 0) {
    toast(`Nothing to export: no instrument has a whole-number channel and a DMX address.${skippedNote(skipped)}`, "info");
    return;
  }
  downloadText(`${baseName()} patch.asc`, text, "text/plain");
  toast(`Exported ${counted(patched, "patched instrument")} to ${baseName()} patch.asc.${skippedNote(skipped)}`, "info");
}

/** File > Export > Export ASCII Patch…: Vectorworks' question whether the console's patch is cleared, then the file. */
export async function exportAsciiPatch(): Promise<void> {
  const list = fixtures();
  if (list.length === 0) {
    toast("There are no lighting devices in this drawing to export.", "info");
    return;
  }
  const v = await toolPrefs(
    "Export ASCII Patch",
    [
      {
        kind: "choice",
        key: "clear",
        label: "Clear patch",
        value: "yes",
        options: [
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ],
      },
    ],
    "Clear the console's existing patch? Yes deletes all of it. No keeps it, but may overwrite some.",
  );
  if (!v) return;
  const { text, patched, skipped } = asciiPatch(list, v.choice("clear") === "yes");
  if (patched === 0) {
    toast(`Nothing to export: no lighting device has a whole-number channel and a dimmer or DMX address.${skippedNote(skipped)}`, "info");
    return;
  }
  downloadText(`${baseName()} patch.asc`, text, "text/plain");
  toast(`Exported ${counted(patched, "lighting device")} to ${baseName()} patch.asc.${skippedNote(skipped)}`, "info");
}

/** Stage > Lighting Paperwork > Export to Console > Patch CSV: every instrument's patch and details, as a spreadsheet reads them. */
export function exportPatchCsv(): void {
  const list = fixtures();
  if (list.length === 0) {
    toast("There are no lighting instruments in this drawing to export.", "info");
    return;
  }
  downloadText(`${baseName()} patch.csv`, csvText(PATCH_HEADINGS, patchRows(list)), "text/csv");
  toast(`Exported ${counted(list.length, "instrument")} to ${baseName()} patch.csv.`, "info");
}

/** Stage > Lighting Paperwork > Export MVR: the scene as a .mvr file, a zip holding its GeneralSceneDescription.xml and a GDTF per instrument type. */
export function exportMvr(): void {
  const list = fixtures();
  if (list.length === 0) {
    toast("There are no lighting instruments in this drawing to export.", "info");
    return;
  }
  const classNames = new Map((store.session?.doc.classes() ?? []).map((c) => [c.index, c.name]));
  const bytes = zipFiles(mvrMembers(list, stageFrame(), baseName(), gdtfDate(new Date()), classNames));
  downloadBlob(`${baseName()}.mvr`, new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }));
  toast(`Exported ${counted(list.length, "instrument")} to ${baseName()}.mvr.`, "info");
}

/** The picked MVR file, or null when the picker is cancelled. */
function pickMvr(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h("input", { attrs: { type: "file", accept: ".mvr,application/zip" }, hidden: true });
    document.body.append(input);
    input.addEventListener("change", () => {
      const file = input.files?.[0] ?? null;
      input.remove();
      resolve(file);
    });
    input.addEventListener("cancel", () => {
      input.remove();
      resolve(null);
    });
    input.click();
  });
}

/** The first beam in a GDTF's geometry tree, depth first: the one an instrument's beam and field angles are taken from. */
function firstBeam(list: readonly GdtfGeometry[]): GdtfBeam | undefined {
  for (const g of list) {
    const found = g.beam ?? firstBeam(g.children);
    if (found) return found;
  }
  return undefined;
}

/** What an instrument's GDTF adds to it: its mode's footprint, its power and weight, and its first beam's angles and flux. */
function gdtfEdit(f: MvrFixture, g: GdtfFixture | undefined): FixtureEdit {
  if (!g) return {};
  const mode = modeOf(f, g);
  const beam = firstBeam(g.geometries);
  return {
    ...(mode && mode.footprint > 0 ? { footprint: mode.footprint } : {}),
    ...(g.powerW ? { watts: g.powerW } : {}),
    ...(g.weightKg ? { weightKg: g.weightKg } : {}),
    ...(beam && beam.beamAngle > 0 ? { beamDeg: beam.beamAngle } : {}),
    ...(beam && beam.fieldAngle > 0 ? { fieldDeg: beam.fieldAngle } : {}),
    ...(beam && beam.luminousFlux > 0 ? { lumens: beam.luminousFlux } : {}),
  };
}

/** The instrument an MVR fixture becomes: its layer is its position, its address split into universe and address, its beam aimed. */
function editOf(o: MvrObject, f: MvrFixture, g: GdtfFixture | undefined): FixtureEdit {
  const aim = aimOf(o.placement);
  // the mode it came in with, so its export names it again (the GDTF's first mode when the file names none)
  const mode = g ? (modeOf(f, g)?.name ?? f.mode) : f.mode;
  return {
    ...gdtfEdit(f, g),
    ...(mode ? { mode } : {}),
    position: f.layer,
    unit: f.unit,
    universe: f.address > 0 ? universeOf(f.address) : 0,
    address: f.address > 0 ? addressOf(f.address) : 0,
    heightMm: f.z,
    // the ids and the breaks past break 0 are kept as the file gives them, so an export writes them again
    fixtureTypeId: f.fixtureTypeId,
    customId: f.customId,
    breaks: f.breaks,
    ...(aim.aimDeg !== undefined ? { aimDeg: aim.aimDeg } : {}),
    ...(aim.focus ? { focus: aim.focus } : {}),
  };
}

/**
 * The design layer an MVR layer is placed on: the drawing's design layer of its name, else a new one of that name. A name the
 * document already uses (a class is one, "None" for one) takes " (2)", " (3)"… as the name the file gives is then taken.
 */
function designLayerFor(s: NonNullable<typeof store.session>, name: string): string {
  const same = s.doc.layers().find((l) => l.kind === "design" && l.name === name);
  if (same) return same.id;
  for (let n = 1; ; n++) {
    const want = n === 1 ? name : `${name} (${n})`;
    try {
      return s.createLayer(want, "design");
    } catch (err) {
      if (n > 1000 || !/already (used|a layer name)/.test(String(err))) throw err;
    }
  }
}

/** What a placed MVR scene came to, for the toast: its lights, its trusses, the other objects, and what was left out. */
export interface MvrPlaced {
  readonly lights: number;
  readonly trusses: number;
  readonly others: number;
  readonly warnings: readonly string[];
}

/** The kinds that are drawn as meshes (groups hold no geometry of their own, focus points are not drawn). */
function isMeshKind(o: MvrObject): boolean {
  return o.kind !== "fixture" && o.kind !== "group" && o.kind !== "focusPoint" && o.parts.length > 0;
}

/**
 * Places a read MVR scene on the drawing's design layers, one per MVR layer, named as the file names it (an unnamed one takes
 * `base`, the file's name without its ending). Lights come in as Rodeo Instruments in one step; each layer's objects go to
 * `placeMeshes` (importMvrFile's path, which returns the ids it made). Every step after the first joins it (`join`), so the
 * whole rig is one undo step. Returns what came in, and every id placed, for the framing.
 */
export async function placeMvrScene(
  base: string,
  scene: MvrScene,
  placeMeshes: (layerId: string, layerName: string, objects: readonly MvrObject[], join: boolean) => Promise<string[]>,
): Promise<{ placed: MvrPlaced; layers: { layerId: string; ids: string[] }[] } | null> {
  const s = store.session;
  if (!s) return null;
  const warnings = [...scene.warnings];
  const start = s.recordedSteps;
  const lightsOf = scene.layers.map((l) => ({ layer: l, lights: l.objects.filter((o) => o.kind === "fixture") }));
  const kinds = scene.layers.flatMap((l) => l.objects);
  const trusses = kinds.filter((o) => o.kind === "truss").length;
  const others = kinds.filter((o) => isMeshKind(o) && o.kind !== "truss").length;
  const layerIds = new Map<string, string>();
  // the ids placed on each design layer, for the framing
  const onLayer = new Map<string, string[]>();
  const add = (layerId: string, id: string): void => {
    onLayer.set(layerId, [...(onLayer.get(layerId) ?? []), id]);
  };
  let lights = 0;
  if (scene.layers.some((l) => l.objects.length > 0)) {
    const done = attempt("Import MVR", (session) =>
      session.batch(() => {
        for (const l of scene.layers) {
          if (l.objects.length === 0) continue;
          layerIds.set(l.name, designLayerFor(session, l.name || base));
        }
        let n = 0;
        for (const { layer, lights: list } of lightsOf) {
          const layerId = layerIds.get(layer.name);
          if (layerId === undefined) continue;
          for (const o of list) {
            const f = mvrFixtureOf(o, layer.name);
            const g = o.fixture?.gdtf;
            if (g) warnings.push(...mvrWarnings(f, g));
            add(layerId, placeInstrument(session, layerId, { x: f.x, y: f.y }, typeKeyOf(f.spec, g), editOf(o, f, g)));
            n++;
          }
        }
        return n;
      }),
    );
    if (!done) return null;
    lights = done.value;
  }
  for (const l of scene.layers) {
    const meshes = l.objects.filter(isMeshKind);
    const layerId = layerIds.get(l.name);
    if (meshes.length === 0 || layerId === undefined) continue;
    // a step after the first joins it: the first step is the lights, or the first layer's objects
    for (const id of await placeMeshes(layerId, l.name || base, meshes, s.recordedSteps > start)) add(layerId, id);
  }
  return { placed: { lights, trusses, others, warnings }, layers: [...onLayer].map(([layerId, ids]) => ({ layerId, ids })) };
}

/** The phrase for the toast: "76 lights, 13 trusses and 2,078 other objects" (a zero count is left out, the last two joined by "and"). */
export function mvrSummary(placed: MvrPlaced): string {
  const words: string[] = [];
  if (placed.lights > 0) words.push(`${placed.lights.toLocaleString("en")} ${placed.lights === 1 ? "light" : "lights"}`);
  if (placed.trusses > 0) words.push(`${placed.trusses.toLocaleString("en")} ${placed.trusses === 1 ? "truss" : "trusses"}`);
  if (placed.others > 0) words.push(`${placed.others.toLocaleString("en")} other ${placed.others === 1 ? "object" : "objects"}`);
  if (words.length <= 1) return words[0] ?? "nothing";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** Stage > Lighting Paperwork > Import MVR: picks an MVR file and brings it into the open drawing. */
export function importMvr(): void {
  if (!store.session) {
    toast("Open a drawing first.", "info");
    return;
  }
  void pickMvr().then((file) => {
    if (file) void appContext()?.openFile(file);
  });
}

/** Reads an MVR file's bytes into its scene. Never throws: a file that can't be read is said, in a sentence, and gives null. */
export function readMvrFile(name: string, bytes: Uint8Array): MvrScene | null {
  try {
    return readMvr(bytes);
  } catch (err) {
    toast(`${name} can't be read as an MVR file: ${errorMessage(err)}.`);
    return null;
  }
}
