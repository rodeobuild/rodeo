// What BCF (BIM Collaboration Format, buildingSMART's issues: a .bcf or .bcfzip, a zip of topic folders with their
// markup and viewpoints) is, without its reader: its extensions, its versions with how far this package reads each,
// and how its files are told apart. Rodeo's version ledger (web/src/convert/versions.ts) takes it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** Whether a zip archive names a BCF file (a topic's markup.bcf, or the root's bcf.version) in its first or last 64 KB (its local or central directory). */
function zipWithBcf(bytes: Uint8Array): boolean {
  if (head(bytes, 4) !== "PK\x03\x04") return false;
  const near = (at: number): boolean => /markup\.bcf|bcf\.version/i.test(head(bytes, 65536, at));
  return near(0) || (bytes.length > 65536 && near(bytes.length - 65536));
}

export const bcfSpec: FormatSpec = {
  id: "bcf",
  name: "BCF",
  long: "BIM Collaboration Format (issues, viewpoints and cameras)",
  extensions: ["bcf", "bcfzip"],
  mime: "application/octet-stream",
  // 2.1 is the one most BCF programs read; 3.0 is offered beside it
  writes: "2.1",
  versions: [
    versionRow("1.0", "BCF 1.0", undefined, undefined, "untested", "no", "no 1.0 file found"),
    versionRow("2.0", "BCF 2.0", undefined, 'VersionId="2.0"', "part", "no", "33 public files: topics, comments and cameras as saved views and a worksheet; components' selection, visibility and colours counted"),
    versionRow("2.1", "BCF 2.1", undefined, 'VersionId="2.1"', "part", "part", "20 public files, as 2.0; written from the model with topics, comments, viewpoints, cameras, components and snapshots (the models' and documents' own files are not written)"),
    versionRow("3.0", "BCF 3.0", undefined, 'VersionId="3.0"', "part", "part", "19 public files, as 2.0, with the aspect ratio; a perspective view matches its snapshot on the test model; written as 2.1 is, with comments and viewpoints inside the Topic"),
   ],
  detect: (bytes) => zipWithBcf(bytes),
};
