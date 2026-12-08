// A colour written to glTF comes back the same: glTF holds linear light, the drawing sRGB. Run from web/:
//   npx tsx src/export/glbColour.check.ts
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { parseGltf } from "@rodeo.build/gltf";
import { exportGlb } from "./model3d.ts";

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

const s = openVwx(blankDrawing("mm"), "a.vwx");
const layer = s.doc.layers()[0];
const [c] = s.addColors(["#e9c46a"]);
const id = s.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 }, undefined, { fillPattern: 1, fillFore: c, fillBack: c });
s.extrudeObjects([id], 3000);
const bytes = new Uint8Array(await exportGlb(s.doc, new Set([layer.id])));
const file = parseGltf(bytes);
const parts: { color?: { r: number; g: number; b: number } }[] = [];
const walk = (n: { parts?: typeof parts; children?: unknown[] }): void => {
  parts.push(...(n.parts ?? []));
  for (const k of (n.children ?? []) as (typeof n)[]) walk(k);
};
walk(file as never);
const col = parts.find((p) => p.color)?.color;
const hex = col ? [col.r, col.g, col.b].map((v) => Math.round(v * 255)) : [];
check(!!col && Math.abs(hex[0] - 0xe9) <= 1 && Math.abs(hex[1] - 0xc4) <= 1 && Math.abs(hex[2] - 0x6a) <= 1, `#e9c46a comes back as ${hex.join(",")}`);
if (failures) process.exit(1);
