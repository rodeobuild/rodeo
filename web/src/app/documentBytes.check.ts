// Checks documentBytes (writeOut.ts), which every autosave, cloud save and recovery copy is made with: the bytes toBytes()
// gives, for a small drawing and one written a slice at a time; the drawing as it was when asked, whatever is edited
// meanwhile; and written all the same when a worker stops partway.
//
//   npx tsx src/app/documentBytes.check.ts

import { openVwx, type EditSession } from "@rodeo.build/vwx";
import { deflateChunks } from "@rodeo.build/vwx/container";
import { blankDrawing } from "../../packages/vwx/src/blank.ts";

let failed = 0;
const check = (ok: boolean, what: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** what the workers do: compress, or stop at the job numbered `stopAt` */
let stopAt = Infinity;
let jobs = 0;
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { preventDefault(): void }) => void) | null = null;
  postMessage(r: { id: number; raw: Uint8Array }, give: ArrayBuffer[]): void {
    const raw = structuredClone(r.raw, { transfer: give });
    const n = jobs++;
    setTimeout(() => {
      if (n >= stopAt) this.onerror?.({ preventDefault() {} });
      else this.onmessage?.({ data: { id: r.id, bytes: deflateChunks(raw) } });
    }, 1);
  }
  terminate(): void {
    this.onmessage = this.onerror = null;
  }
}
(globalThis as { Worker?: unknown }).Worker = FakeWorker;
const { documentBytes } = await import("./writeOut.ts");

/** A drawing of `n` meshes of 200 faces each. */
function drawing(n: number): EditSession {
  const s = openVwx(blankDrawing("mm"), "made.vwx");
  const layer = s.doc.layers()[0]!.id;
  const part = (k: number): number[][] => Array.from({ length: 200 }, (_, i) => [i, k, 0, i + 1, k, 0, i, k + 1, (i * k) % 7]);
  s.addMeshes(layer, Array.from({ length: n }, (_, k) => part(k)));
  return s;
}

const small = drawing(2);
check(same(await documentBytes(small), small.doc.toBytes()) && jobs === 0, "a small drawing: toBytes()'s bytes, on the page");

const big = drawing(400);
const want = big.doc.toBytes();
check(same(await documentBytes(big), want) && jobs > 1, `a bigger one: the same bytes, by the workers (${jobs} runs)`);

const asked = documentBytes(big);
const layer = big.doc.layers()[0]!.id;
big.moveObjects(big.doc.objects(layer).slice(0, 50).map((o) => o.id), 100, 0);
await new Promise((r) => setTimeout(r, 2));
big.deleteObjects([big.doc.objects(layer)[60]!.id]);
check(same(await asked, want), "edited while it is written: the drawing as it was when asked");
check(!same(big.doc.toBytes(), want) && same(await documentBytes(big), big.doc.toBytes()), "and asked again, with the edits in it");

jobs = 0;
stopAt = 1;
check(same(await documentBytes(big), big.doc.toBytes()), "a worker that stops partway: written all the same");
check(same(await documentBytes(big), big.doc.toBytes()), "and the next time, with no workers left");

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
