// Checks the OpenCascade worker's helper (occtRead.ts) on the logic it runs in Node: which buffers a model's transfer
// carries, and the page's fallback when no Worker exists (Node has none, so every read is made on the page, as the
// browser does when a worker can't start). The worker itself (occtRead.worker.ts) needs a browser: its models are
// compared with the page's in Chromium (the hash run, docs/port/formats.md), not here.
// Run from web/: npx tsx src/app/occtRead.check.ts
import { readOcc } from "./occtRead.ts";
import { buffersOf } from "./transfer.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// the buffers: each typed array's once, a shared buffer once, nested objects and arrays walked
const shared = new Float64Array(4);
const model = {
  parts: [{ xyz: new Float32Array(9), starts: new Uint32Array(2) }, { xyz: shared.subarray(0, 2) }],
  more: { again: shared, label: "x" },
  bare: new ArrayBuffer(8),
  count: 3,
};
const found = buffersOf(model);
check(found.length === 4, `buffersOf finds the four distinct buffers (${found.length})`);
check(found.every((b) => b instanceof ArrayBuffer), "buffersOf gives ArrayBuffers only");
check(new Set(found).size === found.length, "buffersOf gives each buffer once");
check(buffersOf(new Map([["a", new Uint8Array(3)]])).length === 1, "buffersOf looks into a Map");
check(buffersOf(null).length === 0 && buffersOf(5).length === 0 && buffersOf("text").length === 0, "buffersOf of a scalar is empty");

// no Worker here: the read is made on the page, and its own error comes through with its message
const bytes = new Uint8Array([1, 2, 3]);
(async () => {
  const onPage = async () => "page";
  check((await readOcc("step", bytes, onPage)) === "page", "readOcc reads on the page when there is no Worker");
  let message = "";
  try {
    await readOcc("iges", bytes, async () => {
      throw new Error("no shapes could be read from this IGES file");
    });
  } catch (err) {
    message = err instanceof Error ? err.message : String(err);
  }
  check(message === "no shapes could be read from this IGES file", "a reader's own error comes through with the same message");
  if (failures) {
    console.log(`${failures} failed`);
    process.exit(1);
  }
  console.log("all ok");
})();
