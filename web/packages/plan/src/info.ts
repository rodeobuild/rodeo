// What a Chief Architect .plan file is, without anything that reads it: its extension, the versions of the program whose
// save its first bytes name, and how its files are told apart. Rodeo does not read the model, so no version is read or
// written. Rodeo's format table and version ledger (web/src/convert/versions.ts) take it from here.

import { versionRow, type FormatSpec } from "@rodeo.build/format";

export const planSpec: FormatSpec = {
  id: "plan",
  name: "Chief Architect",
  long: "Chief Architect plan",
  extensions: ["plan"],
  mime: "application/octet-stream",
  versions: [
    versionRow("x7", "Chief Architect X7", 2015, "save 2347 at bytes 2 and 3 (0x092B), PNG preview at byte 10", "no", "no", "refused by name with its version (chiefPlanRefusal); the model is not read; header read from the Chic Cottage sample"),
    versionRow("x14", "Chief Architect X14", 2022, "save 3418 at bytes 2 and 3 (0x0D5A), PNG preview at byte 10", "no", "no", "refused by name with its version; the model is not read; header read from the Gardener House sample"),
    versionRow("x17", "Chief Architect X17", 2025, "save 3967 at bytes 2 and 3 (0x0F7F), PNG preview at byte 40", "no", "no", "refused by name with its version; the model is not read; header read from the Backcountry sample, and from the Austin and Tucson samples"),
  ],
  /**
   * Always false: a plan is refused by its name (chiefPlanRefusal, read.ts), and a file with no name keeps the converter's own
   * refusal. The bytes it starts with (0x01 0xCA, the save version, a PNG preview at byte 10 or 40: chiefPlanSave) would
   * route it to a format that has no reader, so they are not used to tell it.
   */
  detect: () => false,
};
