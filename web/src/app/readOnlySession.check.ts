// Checks the view-only session (readOnlySession.ts): every public method of the drawing's session is sorted into
// READS or EDITS, no method is in both or names one that doesn't exist, the reads change nothing in the drawing,
// and through the wrapper a read answers as the session does (no refusal, no note) while an edit is refused and
// changes nothing. Run: npx tsx src/app/readOnlySession.check.ts
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { Session } from "@rodeo.build/vwx/edit";
import { EDITS, READS, readOnlySession } from "./readOnlySession.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// 1. every public method is sorted, once
const source = readFileSync(new URL("../../packages/vwx/src/edit.ts", import.meta.url), "utf8");
const privateNames = new Set([...source.matchAll(/^  (?:private|protected) (?:get |set )?(\w+)/gm)].map((m) => m[1]));
const publicNames = Object.getOwnPropertyNames(Session.prototype).filter((n) => n !== "constructor" && !privateNames.has(n));
const unsorted = publicNames.filter((n) => !READS.has(n) && !EDITS.has(n));
check(unsorted.length === 0, `every public method of the session is in READS or EDITS${unsorted.length ? `: not sorted: ${unsorted.join(", ")}` : ` (${publicNames.length} methods)`}`);
const both = [...READS].filter((n) => EDITS.has(n));
check(both.length === 0, `no method is in both lists${both.length ? `: ${both.join(", ")}` : ""}`);
const missing = [...READS, ...EDITS].filter((n) => !publicNames.includes(n));
check(missing.length === 0, `every listed method exists on the session${missing.length ? `: ${missing.join(", ")}` : ""}`);

// 2. a drawing with objects in it: a rectangle, a mesh, a wall-free plan
const s = openVwx(blankDrawing("mm"), "readonly.vwx");
const design = s.doc.layers().find((l) => l.kind === "design")!.id;
const rect = s.addObject(design, { kind: "rect", x0: 0, y0: 0, x1: 1_000, y1: 1_000 });
s.addMeshes(design, [[[0, 0, 0, 1000, 0, 0, 0, 1000, 0], [0, 0, 0, 1000, 0, 0, 1000, 1000, 500, 0, 1000, 0]]]);
const mesh = s.doc.objects(design).at(-1)!.id;

function digest(): string {
  const h = createHash("sha256");
  const recs = s.records();
  h.update(String(recs.length));
  for (const r of recs) h.update(r);
  return h.digest("hex");
}

// arguments for the reads that take some; a read given a bad argument must still change nothing
const ARGS: Record<string, unknown[]> = {
  canAdd: ["rect"],
  copyObjects: [[rect]],
  copySymbol: [0],
  copyTexture: [0],
  curvePoints: [rect],
  faceTriangles: [mesh],
  meshTriangles: [[mesh]],
  solidTriangles: [mesh],
  sectionCuts: [[mesh], { x: 0, y: -5 }, { x: 10, y: 5 }],
  validate3DData: [[mesh]],
  wallFootprints: [[rect]],
  wallOpenings: [rect],
  wallJoinAt: [design, { x: 0, y: 0 }, 100],
  wallSpot: [rect, { x: 0, y: 0 }],
  wallInsertPlace: [rect],
  pluginAngle: [rect],
  templateAttributes: ["rect"],
  linearDimension: [rect],
  textureImportProblem: [{}],
  previewWorksheetEntries: [0, new Map()],
  remoteBatch: [() => undefined],
  setLayerGuard: [null],
  onChange: [() => undefined],
  onStep: [() => undefined],
};

// 3. the reads change nothing in the drawing (applyRemote takes a collaborator's step, so it is run only with one)
const readsThatChange: string[] = [];
for (const name of READS) {
  if (name === "applyRemote") continue;
  const before = digest();
  try {
    (s as unknown as Record<string, (...a: unknown[]) => unknown>)[name]!.apply(s, ARGS[name] ?? []);
  } catch {
    // a read may refuse a bad argument; what matters is that it changed nothing
  }
  if (digest() !== before) readsThatChange.push(name);
}
check(readsThatChange.length === 0, `the reads change nothing in the drawing${readsThatChange.length ? `: ${readsThatChange.join(", ")}` : ` (${READS.size} methods)`}`);

// 4. through the wrapper
let refusals = 0;
const view = readOnlySession(s, () => refusals++);
const before = digest();
const stepNames = view.stepNames();
check(refusals === 0 && Array.isArray(stepNames.undo) && Array.isArray(stepNames.redo), "stepNames() answers through a view-only session with no refusal (the History palette reads it on open)");
check(view.undoDepth === s.undoDepth && view.dirty === s.dirty && view.canUndo() === s.canUndo(), "getters and step queries answer as the session does");
check(view.doc === s.doc, "the drawing itself is passed through");
const answered = view.copyObjects([rect]);
check(refusals === 0 && typeof answered === "object" && answered !== null && !Array.isArray(answered), "copyObjects answers through the wrapper with its clipboard, not the refusal value");
check(digest() === before, "reads through the wrapper change nothing");

for (const [name, args] of [
  ["addObject", [design, { kind: "rect", x0: 0, y0: 0, x1: 5, y1: 5 }]],
  ["moveObjects", [[rect], 10, 10]],
  ["deleteObjects", [[rect]]],
  ["setUnits", ["ftin"]],
  ["undo", []],
  ["nameSteps", [0, "x"]],
] as const) {
  const n = refusals;
  const r = (view as unknown as Record<string, (...a: unknown[]) => unknown>)[name]!.apply(view, [...args]);
  check(refusals === n + 1 && digest() === before, `${name} through the wrapper is refused, changes nothing${typeof r === "string" || Array.isArray(r) ? "" : " (returns no value)"}`);
}

console.log(failures ? `${failures} failures` : "all checks ok");
if (failures) process.exit(1);
