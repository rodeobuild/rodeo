// Chief Architect's .plan files (home design plans, from Chief Architect, Inc.). The format is closed and
// Rodeo does not read the model, but a .plan's first bytes say which version of the program saved it, so the
// refusal can name the version. Layout as seen in three public sample plans (docs/formats/plan.md):
//   bytes 0 and 1: 0x01 0xCA
//   bytes 2 and 3: the save version, little-endian (2347 in an X7 file, 3418 in X14, 3967 in X17)
//   a PNG preview: at byte 10 in the X7 and X14 files, at byte 40 in the X17 files
// A Unix plan file, or any text named .plan, has no such bytes and keeps the converter's own refusal.

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The program version that each save version number was seen with, from the file's own first-save text. */
const VERSION_OF_SAVE: Readonly<Record<number, string>> = { 2347: "X7", 3418: "X14", 3967: "X17" };

/** Whether the PNG signature starts at `at` in `bytes`. */
function pngAt(bytes: Uint8Array, at: number): boolean {
  return PNG_SIGNATURE.every((b, i) => bytes[at + i] === b);
}

/**
 * What a Chief Architect .plan's first bytes say: the save version, and the program version it is known
 * by (null for a save version not listed here). Null when the bytes are not that layout.
 */
export function chiefPlanSave(bytes: Uint8Array): { save: number; version: string | null } | null {
  if (bytes[0] !== 0x01 || bytes[1] !== 0xca) return null;
  if (!pngAt(bytes, 10) && !pngAt(bytes, 40)) return null;
  const save = bytes[2] | (bytes[3] << 8);
  return { save, version: VERSION_OF_SAVE[save] ?? null };
}

/**
 * The refusal for a Chief Architect .plan, which names the version that saved it and says what to export
 * instead. Null when the name is not a .plan or the bytes are not Chief Architect's layout, so the caller
 * keeps its own refusal.
 */
export function chiefPlanRefusal(name: string, bytes: Uint8Array): string | null {
  if (!/\.plan$/i.test(name)) return null;
  const chief = chiefPlanSave(bytes);
  if (!chief) return null;
  const what = chief.version ? `a Chief Architect ${chief.version} plan` : `a Chief Architect plan (save version ${chief.save})`;
  return `${what}: Rodeo can't read its model yet; export DWG or DXF from Chief Architect and open that.`;
}
