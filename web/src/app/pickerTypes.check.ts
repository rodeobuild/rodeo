// Checks the file types handed to the browser's file picker, under Node. Run from web/:
//   npx tsx src/app/pickerTypes.check.ts
// showOpenFilePicker refuses the whole call when one extension breaks its rules (a dot, then up to
// 15 letters, digits, "+" or "."), which once stopped File > Open in Chromium for every format
// because Alibre's ".ad_prt" was in the list. pickerSafe leaves such extensions out; this checks
// the rule, that File > Open's own list passes it afterwards, and that nothing else is lost.

import "../../scripts/node-editor.ts";
import { pickerSafe, pickerTakes, type FilePickerType } from "./pickerTypes.ts";
import { SAVE_FORMATS } from "./saveFormats.ts";

// File > Open's list, from the editor's own module, which takes stylesheets with it
const { OPEN_TYPES } = await import("./fileio.ts");

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}

for (const good of [".vwx", ".3dm", ".x", ".tar.gz", ".c++", ".ifcjson", ".a23456789012345"]) check(`takes ${good}`, pickerTakes(good));
for (const bad of [".ad_prt", ".ad_smp", "vwx", ".", "", ".vwx.", ".a-b", ".a b", ".a234567890123456", ".é"]) check(`refuses ${JSON.stringify(bad)}`, !pickerTakes(bad));

const mixed: FilePickerType[] = [
  { description: "parts", accept: { "application/octet-stream": [".sldprt", ".ad_prt"], "model/x": [".ad_smp"] } },
  { description: "only bad", accept: { "application/octet-stream": [".ad_asm"] } },
  { description: "fine", accept: { "model/step": [".stp"] } },
];
const safe = pickerSafe(mixed);
check("a bad extension leaves its type's others", JSON.stringify(safe[0]) === JSON.stringify({ description: "parts", accept: { "application/octet-stream": [".sldprt"] } }), JSON.stringify(safe[0]));
check("a type left with nothing goes", safe.length === 2 && safe[1].description === "fine");
check("the list given is untouched", mixed[0].accept["application/octet-stream"].length === 2 && mixed.length === 3);

const extensions = (types: readonly FilePickerType[]): string[] => types.flatMap((t) => Object.values(t.accept).flat());
const raw = extensions(OPEN_TYPES);
const kept = extensions(pickerSafe(OPEN_TYPES));
const dropped = raw.filter((e) => !kept.includes(e));
check("File > Open's list has extensions", raw.length > 100, String(raw.length));
check("every extension handed to the open picker is one it takes", kept.every(pickerTakes));
check("only extensions the picker refuses are left out", dropped.every((e) => !pickerTakes(e)), dropped.join(" "));
check("no file type is lost whole", pickerSafe(OPEN_TYPES).length === OPEN_TYPES.length, `${pickerSafe(OPEN_TYPES).length} of ${OPEN_TYPES.length}`);
// the "All files Rodeo opens" entry lists them all under one MIME type
check("the all-files entry passes too", pickerSafe([{ accept: { "application/octet-stream": raw } }])[0].accept["application/octet-stream"].every(pickerTakes));

const saveTypes: FilePickerType[] = SAVE_FORMATS.map((f) => ({ description: f.label, accept: { [f.mime]: f.ext.map((e) => "." + e) } }));
check("every save format keeps its type", pickerSafe(saveTypes).length === saveTypes.length, `${pickerSafe(saveTypes).length} of ${saveTypes.length}`);
check("every save extension is one the picker takes", extensions(saveTypes).every(pickerTakes), extensions(saveTypes).filter((e) => !pickerTakes(e)).join(" "));

console.log(failed ? `${failed} failed` : `all passed (${dropped.length} extensions left out of the picker: ${dropped.join(" ")})`);
process.exit(failed ? 1 : 0);
