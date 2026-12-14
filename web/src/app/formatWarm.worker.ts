// Warms a format package's compiled module off the page's thread (formatWarm.ts): it makes an instance of the module it
// is sent and runs the package's warm-up calls on it, answers dropped. V8 compiles a module's functions as they first
// run and keeps the code with the compiled module, which the page's instance shares, so the page's first call finds the
// code compiled. The instance is let go when the worker ends.

import { wasmImports } from "@rodeo.build/format";

export interface WarmRequest {
  readonly module: WebAssembly.Module;
  /** [op, the input's bytes] for rodeo_call, as WasmSlot.warmCalls gives them */
  readonly calls: readonly (readonly [number, Uint8Array])[];
}

/** Whether every call ran (an error answer counts: its code ran; a trap does not). */
export type WarmReply = { readonly ran: boolean };

interface Exports {
  readonly memory: WebAssembly.Memory;
  rodeo_alloc(len: number): number;
  rodeo_call(op: number, p: number, len: number): number;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WarmRequest>) => void) | null;
  postMessage(message: WarmReply): void;
};

scope.onmessage = async ({ data }) => {
  let ran = true;
  try {
    const { exports } = await WebAssembly.instantiate(data.module, wasmImports());
    const x = exports as unknown as Exports;
    for (const [op, bytes] of data.calls) {
      const p = x.rodeo_alloc(bytes.length) >>> 0;
      new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
      x.rodeo_call(op, p, bytes.length);
    }
  } catch {
    ran = false;
  }
  scope.postMessage({ ran });
};
