// The GLB an agent exports leaves out the objects hidden in the drawing it exports (as File > Export does), and
// keeps the rest. Run from web/: `node --expose-gc --import tsx src/app/hiddenGlb.check.ts`.
// A drawing with two boxes on its design layer, one of them hidden with changeHidden (the same call the menu makes),
// exported through withoutHiddenIn, as the agent's export does, and through exportGlb.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportGlb } from "@rodeo.build/gltf";
import { store } from "./state.ts";
import { changeHidden, withoutHiddenIn } from "./hiddenObjects.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}

/** A box's twelve triangles, mm. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[][] {
  const q = (...p: number[][]): number[] => p.flat();
  return [
    q([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]),
    q([x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1]),
    q([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0]),
    q([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]),
    q([x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [x0, y1, z0]),
    q([x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]),
  ];
}

const s = openVwx(blankDrawing("mm"));
const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
const [shown, hiddenId] = s.addMeshes(layer, [box(0, 0, 0, 1000, 1000, 1000), box(5000, 0, 0, 6000, 1000, 1000)], undefined, undefined, ["Shown", "Hidden"]);
store.session = s;
changeHidden([hiddenId!], null);
const hiddenDoc = withoutHiddenIn(s, s.doc);
const names = (bytes: Uint8Array): string[] => {
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len)));
  return (json.nodes ?? []).map((m: { name?: string }) => m.name ?? "");
};
const all = names(exportGlb(s.doc, new Set([layer])));
const kept = names(exportGlb(hiddenDoc, new Set([layer])));
const tag = (id: string | undefined): string => (id ?? "").slice(0, 8);
check(all.some((n) => n.endsWith(tag(hiddenId))), "the drawing's own GLB holds the hidden box (control)");
check(!kept.some((n) => n.endsWith(tag(hiddenId))), "the agent's GLB leaves the hidden box out");
check(kept.some((n) => n.endsWith(tag(shown))), "the agent's GLB keeps the shown box");
check(withoutHiddenIn({}, s.doc) === s.doc, "a drawing with nothing hidden is passed through as it is");
store.session = undefined as never;
if (failed) process.exit(1);
