// Puts a written IFC file's site where the drawing lies on its map: a model read in a map's coordinates stands at the
// drawing's origin (toMap), and IfcSite's placement is where the difference goes, so the file's elements have small
// numbers and the building is where it was. Done on the finished file's bytes, whichever writer made them.

/** How much of a file's start and end placeSite looks in: the site is among the first entities, the last entity by the end. */
export const SITE_LOOK = 65_536;

/** What to change in a file: the bytes `from` to `to` become `placement`, and `entities` goes in at `end`. */
export interface SiteEdit {
  readonly from: number;
  readonly to: number;
  readonly placement: string;
  readonly end: number;
  readonly entities: string;
}

/**
 * The change that places the site of an IFC file of Rodeo's at `at` (metres east and north), from its first and last bytes
 * and its size; null when they aren't those of a file it wrote.
 */
export function siteEdit(head: Uint8Array, tail: Uint8Array, size: number, at: readonly [number, number]): SiteEdit | null {
  // a character for every byte, so places in the text are places in the file
  const text = new TextDecoder("latin1");
  const first = text.decode(head);
  const last = text.decode(tail);
  const place = /IFCLOCALPLACEMENT\(\$,(#\d+)\);/.exec(first);
  const close = last.lastIndexOf("ENDSEC;");
  const ids = [...last.slice(0, Math.max(close, 0)).matchAll(/^#(\d+)=/gm)];
  if (!place || close < 0 || !ids.length) return null;
  const id = ids.reduce((n, m) => Math.max(n, Number(m[1])), 0);
  const from = place.index + "IFCLOCALPLACEMENT($,".length;
  // millimetres, as Rodeo writes them; a STEP real has its point
  const mm = (metres: number): string => {
    const v = String(Math.round(metres * 1e6) / 1e3);
    return v.includes(".") ? v : `${v}.`;
  };
  return {
    from,
    to: from + place[1].length,
    placement: `#${id + 2}`,
    end: size - tail.length + close,
    entities: `#${id + 1}=IFCCARTESIANPOINT((${mm(at[0])},${mm(at[1])},0.));\n#${id + 2}=IFCAXIS2PLACEMENT3D(#${id + 1},$,$);\n`,
  };
}

/** siteEdit done to a file held as bytes. */
export function placeSite(file: Uint8Array, at: readonly [number, number]): Uint8Array {
  const e = siteEdit(file.subarray(0, SITE_LOOK), file.subarray(-SITE_LOOK), file.length, at);
  if (!e) return file;
  const write = new TextEncoder();
  const pieces = [file.subarray(0, e.from), write.encode(e.placement), file.subarray(e.to, e.end), write.encode(e.entities), file.subarray(e.end)];
  const out = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let at0 = 0;
  for (const p of pieces) {
    out.set(p, at0);
    at0 += p.length;
  }
  return out;
}

/** siteEdit done to a file held as a Blob, which is not read whole. */
export async function placeSiteBlob(file: Blob, at: readonly [number, number]): Promise<Blob> {
  const bytes = async (b: Blob): Promise<Uint8Array> => new Uint8Array(await b.arrayBuffer());
  const e = siteEdit(await bytes(file.slice(0, SITE_LOOK)), await bytes(file.slice(-SITE_LOOK)), file.size, at);
  return e ? new Blob([file.slice(0, e.from), e.placement, file.slice(e.to, e.end), e.entities, file.slice(e.end)], { type: file.type }) : file;
}
