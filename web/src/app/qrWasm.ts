// Starts @rodeo.build/qr's WebAssembly (the QR encoder of the Hyperlink tool and the theatre focus cards) the first time a
// QR code is made, not at start-up. Until it is in, and if it never comes, the package's TypeScript does the work, to the
// same modules.

import { withWasm } from "./formatWasm.ts";

let started = false;

/** Starts qr.wasm, once: called where a QR code is first made. */
export function startQrWasm(): void {
  if (started) return;
  started = true;
  void withWasm(import("@rodeo.build/qr/wasm"), "qr").catch(() => undefined);
}
