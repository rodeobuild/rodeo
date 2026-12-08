// Writes docs/VERSIONS.md, the version ledger, from web/src/convert/versions.ts, or checks that the
// file on disk is the one the table gives. Run from web/:
//   npx tsx scripts/versions.ts write
//   npx tsx scripts/versions.ts check     exits 1 when docs/VERSIONS.md is out of date

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LEDGER, type FormatVersions, type Support, type VersionRow } from "../src/convert/versions.ts";

const FILE = join(dirname(fileURLToPath(import.meta.url)), "../../docs/VERSIONS.md");

const MARK: Record<Support, string> = { yes: "✅", part: "🟡", untested: "❔", no: "⬜" };

const GROUPS: readonly { id: FormatVersions["group"]; title: string; about: string }[] = [
  { id: "app", title: "Programs' own files", about: "The files a CAD program saves for itself. Their formats are not published, so each version is worked out from files." },
  { id: "exchange", title: "Exchange formats", about: "Published formats made for passing drawings and models between programs." },
  { id: "model", title: "3D model formats", about: "Meshes and scenes." },
  { id: "page", title: "Page formats", about: "Drawings as pages and pictures." },
];

/** Cell text safe inside a table. */
const cell = (s: string | undefined): string => (s ?? "").replace(/\|/g, "\\|");

function versionRow(f: FormatVersions, v: VersionRow): string {
  const written = v.write !== "no";
  const id = written ? `\`${v.id}\`${f.writes === v.id ? " (default)" : ""}` : "";
  return `| ${cell(v.name)} | ${cell(v.marker)} | ${v.year ?? ""} | ${MARK[v.read]} | ${MARK[v.write]} | ${id} | ${cell(v.note)} |`;
}

function formatSection(f: FormatVersions): string {
  const ext = f.extensions.map((e) => `.${e}`).join(", ");
  const lines = [`### ${f.name} (${ext})`, ""];
  if (f.check) lines.push(`Checked without the program by: ${f.check}.`, "");
  lines.push("| Version | In the file | Year | Import | Export | `--as` | Notes |", "|---|---|---|:-:|:-:|---|---|");
  for (const v of f.versions) lines.push(versionRow(f, v));
  lines.push("");
  return lines.join("\n");
}

/** How many of a format's versions are at each level, for the summary. */
function tally(f: FormatVersions, side: "read" | "write"): string {
  const n = (s: Support): number => f.versions.filter((v) => v[side] === s).length;
  const done = n("yes");
  const part = n("part") + n("untested");
  if (done + part === 0) return "⬜";
  return [done ? `${done} ✅` : "", part ? `${part} 🟡❔` : ""].filter(Boolean).join(" ");
}

function summary(): string {
  const lines = ["| Format | Versions listed | Import | Export |", "|---|:-:|---|---|"];
  for (const f of LEDGER) lines.push(`| [${f.name}](#${anchor(f)}) | ${f.versions.length} | ${tally(f, "read")} | ${tally(f, "write")} |`);
  return lines.join("\n");
}

/** The anchor GitHub gives a format's heading. */
function anchor(f: FormatVersions): string {
  const ext = f.extensions.map((e) => `.${e}`).join(", ");
  return `${f.name} (${ext})`
    .toLowerCase()
    .replace(/[^a-z0-9 _-]/g, "")
    .replace(/ /g, "-");
}

function document(): string {
  const total = LEDGER.reduce((n, f) => n + f.versions.length, 0);
  const out: string[] = [
    "# Version ledger",
    "",
    "<!-- Written by web/scripts/versions.ts from web/src/convert/versions.ts. Change the table there, then run `npx tsx scripts/versions.ts write` in web/. -->",
    "",
    `Every version of every file format Rodeo reads or writes, or means to: ${total} versions of ${LEDGER.length} formats. A row is ticked when Rodeo opens (Import) or saves (Export) that version. Rows that aren't ticked are the work left, and each one is a good first contribution.`,
    "",
    "| Mark | Meaning |",
    "|:-:|---|",
    "| ✅ | Works. Import: checked with a real file of that version. Export: a reader that is not Rodeo's own accepted the file as that version. |",
    "| 🟡 | Works with the gaps the note names, or was checked only against Rodeo's own reader. |",
    "| ❔ | Should work, as its neighbours do, but no file of that version has been tried. A test file is all it needs. |",
    "| ⬜ | Not supported yet. |",
    "",
    "The `--as` column is what picks a version when exporting: the Version menu in the editor's export dialogs, and `rodeo convert in.vwx out.dxf --as 2000` on the command line.",
    "",
    "## Summary",
    "",
    summary(),
    "",
  ];
  for (const g of GROUPS) {
    out.push(`## ${g.title}`, "", g.about, "");
    for (const f of LEDGER.filter((x) => x.group === g.id)) out.push(formatSection(f));
  }
  out.push(CONTRIBUTING);
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

const CONTRIBUTING = `## Ticking a row

1. **Find a file of that version.** Use a file anyone may download: a reader's own test files, a standards body's samples, or one you made. [Where to find test files](#where-to-find-test-files) lists sources by format. Don't commit files you have no right to share; a check can take a path instead.
2. **Make it work.** Readers are in \`web/src/import/\` and \`web/packages/vwx/src/\` (Vectorworks), writers in \`web/src/export/\`. A writer takes its version as an option and exports the list it writes (\`DXF_VERSIONS\`, \`IFC_VERSIONS\`); a new version is a real file of that version, with only what that version allows, not the newest file with another number on it.
3. **Add a check.** A \`*.check.ts\` beside the code, run with \`npx tsx\`. For an export, write a small model in that version, read it back, and say in the pull request which outside reader accepted the file (the table under each format names one).
4. **Change the row** in \`web/src/convert/versions.ts\`, then run \`npx tsx scripts/versions.ts write\` in \`web/\` to write this page again. \`npx tsx scripts/versions.ts check\` fails when the two disagree.

A format or a program that isn't listed yet goes in the same table: add its versions first, all unticked, so the work can be seen.

## Where to find test files

| Format | Files of known versions |
|---|---|
| Vectorworks | [lkraider/vwx-rosetta](https://github.com/lkraider/vwx-rosetta): small drawings made in Vectorworks 2027, each also saved by Vectorworks for 2022 to 2026, with Vectorworks' own DXF, DWG, IFC, PDF and 3D exports of them |
| DWG, DXF | [LibreDWG's test data](https://github.com/LibreDWG/libredwg/tree/master/test/test-data), one folder per AutoCAD release; [ezdxf](https://github.com/mozman/ezdxf) writes a valid DXF of any version to compare with |
| IFC | [buildingSMART sample files](https://github.com/buildingSMART/Sample-Test-Files), [IfcOpenShell's test files](https://github.com/IfcOpenShell/IfcOpenShell) |
| STEP | the [CAx-IF test files](https://www.mbx-if.org/cax/cax_stepLib.php), OpenCascade's sample data |
| SketchUp | the test files of [openskp](https://www.npmjs.com/package/openskp) |
| Rhino | [mcneel/opennurbs](https://github.com/mcneel/opennurbs) example files; rhino3dm writes any version from 2 to 8 |
| FBX, Collada, 3DS, PLY, STL | [assimp's test models](https://github.com/assimp/assimp/tree/master/test/models) |
| Revit | Autodesk's sample projects, one per year |
| Blender | Blender's own test files; any Blender saves its own version |
| glTF, USD, 3MF | the Khronos, Pixar and 3MF Consortium sample repositories |

## Checking an export without the program

Nobody needs AutoCAD or Vectorworks to check a file. What has worked here:

- **DXF**: \`python -m ezdxf audit file.dxf\` must find no errors, and \`ezdxf.readfile\` must report the version asked for.
- **IFC**: \`ifcopenshell.validate\` checks every entity and attribute against the schema the file names.
- **STEP, IGES**: OpenCascade (through occt-import-js, or FreeCAD) reads the file back and must give the same solids.
- **FBX, Collada, PLY, STL, USD**: Blender imports it from the command line (\`blender -b --python\`), and its log says which FBX version it found.
- **Collada**: \`xmllint --schema\` with the Khronos schema of that version.
- **PDF**: \`qpdf --check\` and \`pdfinfo\`.
- **Rhino**: rhino3dm reads the file back and gives its archive version.
- **Vectorworks**: there is no outside reader. An older-year export is compared record by record with Vectorworks' own save of the same drawing for that year, from the rosetta files above.
`;

const mode = process.argv[2];
const text = document();
if (mode === "write") {
  writeFileSync(FILE, text);
  console.log(`wrote ${FILE}`);
} else if (mode === "check") {
  let onDisk = "";
  try {
    onDisk = readFileSync(FILE, "utf8");
  } catch {
    // no file yet: out of date
  }
  if (onDisk !== text) {
    console.log("docs/VERSIONS.md is out of date: run `npx tsx scripts/versions.ts write` in web/");
    process.exit(1);
  }
  console.log("ok docs/VERSIONS.md matches web/src/convert/versions.ts");
} else {
  console.log("usage: npx tsx scripts/versions.ts write | check");
  process.exit(2);
}
