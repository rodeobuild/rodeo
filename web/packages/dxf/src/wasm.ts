// The DXF reader's Rust (../rust, built to ../dxf.wasm): the functions routed in index.ts run there once a program hands
// this slot the module, and in read.ts until then or if it ever traps; the results are the same either way.

import { wasmSlot, type WarmCalls, type WasmSlot } from "@rodeo.build/format";

/**
 * Where dxf.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/dxf/dxf.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = wasmSlot();

/**
 * The slot's warm-up, in parts: the reader's (index.ts) and the writer's (write.ts, operation 151), each module adding its
 * own, so whichever of them a program loads (the package, or only `@rodeo.build/dxf/write`) warms what it loaded, and both
 * when both are. The slot holds one warm-up (WasmSlot.warmWith); this gives it every part's calls, and runs every part's
 * own warm-up here, in the order they were added.
 */
const parts: { name: string; calls: WarmCalls; here: () => void }[] = [];
export function addWarmUp(name: string, calls: WarmCalls, here: () => void): void {
  if (parts.some((p) => p.name === name)) return;
  parts.push({ name, calls, here });
  wasm.warmWith(
    () => parts.flatMap((p) => p.calls()),
    () => {
      for (const p of parts) {
        try {
          p.here();
        } catch {
          // a part's error is no matter: its code ran
        }
      }
    },
  );
}
