// The sniff before a part's module is loaded: a file of the format's own bytes, told by the parts of it each format's
// writer always puts there. Kept apart from the reader so the format specs (info.ts) can tell their files without loading it.

import { isCompoundFile, readCompoundFile, unzip } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import type { CadFormat } from "./read.ts";
import { wasm } from "./wasm.ts";

/** Why a file's bytes are not the format's, or null when they may be: sniffed in mcad.wasm once it has the module, else here. */
export function sniffOf(format: CadFormat, bytes: Uint8Array): string | null {
  const out = wasm.call(0, [format, bytes]);
  return out === NO_WASM ? sniffOfTs(format, bytes) : (out as string | null);
}

/**
 * Why a file's bytes are not the format's, or null when they may be (the sniff before its module is loaded).
 * Compound files (Solid Edge, IronCAD, Alibre) must hold the stream names their format writes, read from the
 * directory only (readCompoundFile: no stream is read). CATIA's V5 container opens with its `V5_CFV2` magic.
 * ZIP packages (eDrawings, Creo View) must hold their structure member (eModel, a .pvs). A Shapr3D file is a ZIP with
 * its workspace database, or that database on its own; a Plasticity file opens with its name. The other formats
 * are told apart by their readers, which is what they were before, so they always pass here.
 */
export function sniffOfTs(format: CadFormat, bytes: Uint8Array): string | null {
  switch (format) {
    case "solidedge":
    case "ironcad":
    case "alibre": {
      if (!isCompoundFile(bytes)) return "it is not a compound file";
      let names: Set<string>;
      try {
        names = new Set([...readCompoundFile(bytes).keys()].flatMap((path) => path.split("/")).map((part) => part.toLowerCase()));
      } catch {
        return "its compound file directory is damaged";
      }
      const has = (...parts: string[]): boolean => parts.every((part) => names.has(part));
      if (format === "solidedge") {
        return has("jsiteslist", "psmroots") || has("familyinfo", "fopublishdata") ? null : "no Solid Edge streams (JSitesList and PSMroots) are in it";
      }
      if (format === "ironcad") {
        return has("brep data", "shape data", "document data") ? null : "no IronCAD scene streams (Brep Data, Shape Data, Document Data) are in it";
      }
      return has("step_data") && (has("sab_data") || has("constituents")) ? null : "no Alibre streams (STEP_DATA with SAB_DATA or CONSTITUENTS) are in it";
    }
    case "catia": {
      const magic = [0x56, 0x35, 0x5f, 0x43, 0x46, 0x56, 0x32, 0x00];
      return magic.every((b, i) => bytes[i] === b) ? null : "it does not open with the V5_CFV2 container magic";
    }
    case "edrawings":
    case "pvz": {
      let members: Map<string, unknown>;
      try {
        members = unzip(bytes);
      } catch {
        return "it is not a ZIP package";
      }
      const ok = format === "edrawings" ? members.has("eModel") : [...members.keys()].some((path) => /\.pvs$/i.test(path));
      return ok ? null : format === "edrawings" ? "it has no eModel member" : "it has no .pvs structure member";
    }
    case "shapr3d": {
      if (startsWithText(bytes, "SQLite format 3\0")) return null;
      try {
        return unzip(bytes).has("workspace") ? null : "it has no workspace member";
      } catch {
        return "it is neither a ZIP package nor a workspace database";
      }
    }
    case "plasticity":
      return startsWithText(bytes, "plasticity") ? null : "it does not open with Plasticity's signature";
    default:
      return null;
  }
}

/** Whether `bytes` open with `text` (ASCII). */
function startsWithText(bytes: Uint8Array, text: string): boolean {
  return [...text].every((c, i) => bytes[i] === c.charCodeAt(0));
}
