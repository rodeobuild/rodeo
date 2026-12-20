// Warms a format package's compiled module off the page's thread (formatWarm.ts): it makes an instance of the module it
// is sent and runs the package's warm-up calls on it over and over for WARM_HOT_MS (format's warmModule), answers
// dropped. V8 compiles a module's functions as they first run, and optimises those that run a while, and keeps both with
// the compiled module, which the page's instance shares, so the page's first call finds the code compiled and its hot
// parts optimised. The instance is let go when the worker ends.

import { warmModule } from "@rodeo.build/format";

export interface WarmRequest {
  readonly module: WebAssembly.Module;
  /** [op, the input's bytes] for rodeo_call, as WasmSlot.warmCalls gives them */
  readonly calls: readonly (readonly [number, Uint8Array])[];
  /** how long the calls run hot (warmModule's ms); the default (format's WARM_HOT_MS) when absent */
  readonly ms?: number;
}

/** Whether every call ran (an error answer counts: its code ran; a trap does not). */
export type WarmReply = { readonly ran: boolean };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WarmRequest>) => void) | null;
  postMessage(message: WarmReply): void;
};

scope.onmessage = async ({ data }) => {
  scope.postMessage({ ran: await warmModule(data.module, data.calls, data.ms) });
};
