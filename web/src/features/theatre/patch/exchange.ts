// The paperwork files of Stage > Lighting Paperwork: a console's patch as USITT ASCII text or as a CSV list, and the
// MVR scene file written from the drawing's instruments and read back to place them on the active design layer. The
// text is made in usitt.ts and mvr.ts; the downloads, the file picker and the placing are here.

import { baseOf } from "../../../app/saveFormats.ts";
import { attempt } from "../../../app/commands.ts";
import { h } from "../../../app/dom.ts";
import { downloadBlob } from "../../../app/fileio.ts";
import { store } from "../../../app/state.ts";
import { errorMessage, toast } from "../../../app/toast.ts";
import { toolPrefs } from "../../../app/toolPrefs.ts";
import { zipFiles } from "../../../export/zip.ts";
import { unzip } from "../../../import/zip.ts";
import type { FixtureEdit } from "../fixture.ts";
import { fixtures, placeInstrument } from "../instrument.ts";
import { stageFrame } from "../stageTool.ts";
import { downloadText, csvText } from "../ui.ts";
import { addressOf, counted, universeOf } from "./patch.ts";
import type { GdtfBeam, GdtfFixture, GdtfGeometry } from "../../../import/gdtf.ts";
import { gdtfDate } from "../../../export/gdtf.ts";
import { gdtfOf, gdtfsOf, modeOf, mvrMembers, mvrWarnings, parseMvr, typeKeyOf, type MvrFixture } from "./mvr.ts";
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
    "Clear the console's existing patch when it imports this file? Yes deletes all of it first; No keeps it, though the new patch may overwrite some. A device of several channels is patched channel after channel, dimmer after dimmer.",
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
  const bytes = zipFiles(mvrMembers(list, stageFrame(), baseName(), gdtfDate(new Date())));
  downloadBlob(`${baseName()}.mvr`, new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }));
  toast(`Exported ${counted(list.length, "instrument")} to ${baseName()}.mvr.`, "info");
}

/** The picked file's name and bytes, or null when the picker is cancelled. */
function pickMvr(): Promise<{ readonly name: string; readonly bytes: Uint8Array } | null> {
  return new Promise((resolve) => {
    const input = h("input", { attrs: { type: "file", accept: ".mvr,.xml,application/zip,text/xml" }, hidden: true });
    document.body.append(input);
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) {
        resolve(null);
        return;
      }
      file.arrayBuffer().then(
        (buf) => resolve({ name: file.name, bytes: new Uint8Array(buf) }),
        () => resolve(null),
      );
    });
    input.addEventListener("cancel", () => {
      input.remove();
      resolve(null);
    });
    input.click();
  });
}

/** The scene's XML and the GDTF files beside it: from an MVR file (a zip holding GeneralSceneDescription.xml), or from the XML itself. */
function sceneOf(bytes: Uint8Array): { xml: string; gdtfs: ReadonlyMap<string, GdtfFixture>; warnings: string[] } {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return { xml: new TextDecoder().decode(bytes), gdtfs: new Map(), warnings: [] };
  const files = unzip(bytes);
  const name = [...files.keys()].find((n) => /(^|\/)GeneralSceneDescription\.xml$/i.test(n));
  const read = name === undefined ? undefined : files.get(name);
  if (!read) throw new Error("the archive has no GeneralSceneDescription.xml in it");
  const { gdtfs, warnings } = gdtfsOf(files);
  return { xml: new TextDecoder().decode(read()), gdtfs, warnings };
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

/** The instrument an MVR fixture becomes: its layer is its position, its address split into universe and address. */
function editOf(f: MvrFixture, g: GdtfFixture | undefined): FixtureEdit {
  return {
    ...gdtfEdit(f, g),
    position: f.layer,
    unit: f.unit,
    universe: f.address > 0 ? universeOf(f.address) : 0,
    address: f.address > 0 ? addressOf(f.address) : 0,
    heightMm: f.z,
  };
}

/** Places an MVR file's instruments on the active design layer, as one undo step, and says how many. */
function placeMvr(name: string, bytes: Uint8Array): void {
  const s = store.session;
  const layer = s?.doc.layers().find((l) => l.id === store.activeLayerId);
  if (!s || !layer || layer.kind !== "design") {
    toast("Make a design layer active, so the instruments can go on it.", "info");
    return;
  }
  let found: MvrFixture[];
  let scene: ReturnType<typeof sceneOf>;
  try {
    scene = sceneOf(bytes);
    found = parseMvr(scene.xml);
  } catch (err) {
    toast(`${name} couldn't be read: ${errorMessage(err)}`);
    return;
  }
  if (found.length === 0) {
    toast(`${name} has no instruments in it.`, "info");
    return;
  }
  const layerId = layer.id;
  const warnings = [...scene.warnings];
  const placed = attempt("Import MVR", (session) =>
    session.batch(() => {
      for (const f of found) {
        const g = gdtfOf(f.spec, scene.gdtfs);
        if (g) warnings.push(...mvrWarnings(f, g));
        placeInstrument(session, layerId, { x: f.x, y: f.y }, typeKeyOf(f.spec, g), editOf(f, g));
      }
      return found.length;
    }),
  );
  if (!placed) return;
  const note = warnings.length === 0 ? "" : ` ${warnings.slice(0, 2).join("; ")}${warnings.length > 2 ? `, and ${warnings.length - 2} more` : ""}.`;
  toast(`Placed ${counted(placed.value, "instrument")} from ${name} on ${layer.name}.${note}`, "info");
}

/** Stage > Lighting Paperwork > Import MVR: picks an MVR file and places its instruments on the active design layer. */
export function importMvr(): void {
  if (!store.session) {
    toast("Open a drawing first.", "info");
    return;
  }
  void pickMvr().then((file) => {
    if (file) placeMvr(file.name, file.bytes);
  });
}
