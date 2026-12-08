// A see-through fill written with exportGlb comes back as a BLEND part with its opacity. Run from web/:
//   npx tsx src/import/gltfGlass.check.ts
// Built in code: a drawing with one extruded rectangle whose fill is 40% opaque, written to a GLB and read back.
// The same shape at full opacity must come back with no opacity, so the round trip is not just any alpha.
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportGlb } from "../export/model3d.ts";
import { parseGltf } from "@rodeo.build/gltf";
import { type MeshFile } from "@rodeo.build/vwx/meshFile";

// the exporter reads its blobs with a FileReader, which Node does not have
class Reader {
  result: ArrayBuffer | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob): void {
    void blob.arrayBuffer().then((r) => {
      this.result = r;
      this.onloadend?.();
    });
  }
}
(globalThis as { FileReader?: unknown }).FileReader = Reader;

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

/** The opacity of each part of a read file, in file order. */
const opacities = (f: MeshFile): (number | undefined)[] => f.parts.map((p) => p.opacity);

async function roundTrip(percent: number | undefined): Promise<MeshFile> {
  const s = openVwx(blankDrawing("mm"), "a.vwx");
  const layer = s.doc.layers()[0];
  const [c] = s.addColors(["#2a9d8f"]);
  const attrs: Record<string, unknown> = { fillPattern: 1, fillFore: c, fillBack: c };
  if (percent !== undefined) attrs.fillOpacity = percent;
  const id = s.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 }, undefined, attrs as never);
  s.extrudeObjects([id], 3000);
  return parseGltf(new Uint8Array(await exportGlb(s.doc, new Set([layer.id]))));
}

const glass = await roundTrip(40);
const glassOpacity = opacities(glass).find((o) => o !== undefined);
check(glassOpacity !== undefined && Math.abs(glassOpacity - 0.4) < 0.01, `a 40% fill is written and read back as opacity 0.4 (got ${glassOpacity})`);

const solid = await roundTrip(undefined);
check(opacities(solid).every((o) => o === undefined), "a fill with no see-through comes back with no opacity on any part");

console.log(failures ? `${failures} failed` : "all passed");
if (failures) process.exit(1);
