// What the text point clouds are, without their reader: PTX (Leica Cyclone, scans with a pose matrix), PTS (a count,
// then the points) and XYZ (the points, one a line). Their extensions, versions and how a file is told apart (detect)
// are here; Rodeo's format table and version ledger (web/src/convert/formats.ts, versions.ts) take them from here.

import { versionRow, type FormatSpec } from "@rodeo.build/format";

/** The first lines of a file as numbers, or undefined where a line is not numbers. */
function numbersOf(text: string, want: "int" | "any"): number[] | undefined {
  const fields = text.trim().split(/\s*[,;]\s*|\s+/).map(Number);
  if (fields.some((v) => !Number.isFinite(v))) return undefined;
  if (want === "int" && fields.some((v) => !Number.isInteger(v) || v < 0)) return undefined;
  return fields;
}

/** The first few lines of the file's start, decoded (the file is not read whole to tell it apart). */
function startLines(bytes: Uint8Array): string[] {
  return new TextDecoder().decode(bytes.subarray(0, 1024)).split("\n").slice(0, 12);
}

export const ptxSpec: FormatSpec = {
  id: "ptx",
  name: "PTX",
  long: "Leica Cyclone PTX point cloud",
  extensions: ["ptx"],
  mime: "text/plain",
  versions: [
    versionRow("PTX", "Leica Cyclone PTX", undefined, undefined, "yes", "no", "every scan's points, placed by its 4 x 4 matrix (metres); intensity 0 to 1 becomes 16 bits; colour when the file has it; points with no return (0 0 0) are left out"),
  ],
  // columns and rows (one whole number each), the scanner's position, its 3 axes and the 4 x 4 matrix (3 numbers a line)
  detect: (bytes) => {
    const [a, b, c] = startLines(bytes);
    const cols = a === undefined ? undefined : numbersOf(a, "int");
    const rows = b === undefined ? undefined : numbersOf(b, "int");
    const pos = c === undefined ? undefined : numbersOf(c, "any");
    return cols?.length === 1 && rows?.length === 1 && pos?.length === 3;
  },
};

export const ptsSpec: FormatSpec = {
  id: "pts",
  name: "PTS",
  long: "PTS point cloud (a count, then x y z intensity and colour)",
  extensions: ["pts"],
  mime: "text/plain",
  versions: [
    versionRow("PTS", "PTS text", undefined, undefined, "yes", "no", "x y z, intensity and colour when the lines have them; the file's own intensity range is stretched to 16 bits; metres assumed"),
  ],
  // a count on the first line, then points of at least three numbers
  detect: (bytes) => {
    const [a, b] = startLines(bytes);
    const count = a === undefined ? undefined : numbersOf(a, "int");
    const point = b === undefined ? undefined : numbersOf(b, "any");
    return count?.length === 1 && !!point && (point.length === 3 || point.length === 4 || point.length === 7);
  },
};

export const xyzSpec: FormatSpec = {
  id: "xyz",
  name: "XYZ",
  long: "XYZ point cloud (one point a line)",
  extensions: ["xyz", "asc"],
  mime: "text/plain",
  versions: [
    versionRow("XYZ", "XYZ text", undefined, undefined, "yes", "no", "x y z a line, split by spaces, commas or semicolons, with an intensity, a colour (0 to 255) or both; normals and other columns are left out; metres assumed"),
  ],
  // no signature: a text file is read as XYZ only by its extension
  detect: () => false,
};
