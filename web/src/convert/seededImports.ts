// For checks only: makes an import's random bytes the same on every run, so two imports of one file give identical
// drawing bytes. Import checks that compare bytes (documentBytes, toBytes) call seedImportRandom before each import.
//
// What it seeds, and why each part is needed:
// - crypto.getRandomValues: the bytes behind every new GUID (a record's 16-byte GUID, the 0x38 field, drawn through
//   edit.ts's guidPool). Their values change the record stream, and a Snappy-compressed stream's length with it, so
//   the header's total size (the u32 BE at 0x54) moves too. Math.random alone leaves them real.
// - Math.random: any other random pick the readers or placers make.
// - setQuickPlacing(true): empties edit.ts's guidPool. The pool holds 64 KB of bytes drawn before the reseed, so
//   without this the next import would keep taking them from the last run and differ within one process.
// - Date.now: a fixed time for anything that stamps one (a DOS time, a held-copy stamp), as the checks always did.
//
// Only call this in a check: it replaces globals for the whole process.
import { setQuickPlacing } from "@rodeo.build/vwx/edit";

/** Replaces crypto.getRandomValues, Math.random and Date.now with seeded streams, and empties the GUID pool. */
export function seedImportRandom(seed = 1): void {
  let x = seed >>> 0 || 1;
  Object.defineProperty(globalThis.crypto, "getRandomValues", {
    configurable: true,
    writable: true,
    value: <T extends ArrayBufferView | null>(b: T): T => {
      const u = new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);
      for (let i = 0; i < u.length; i++) {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        u[i] = x & 0xff;
      }
      return b;
    },
  });
  let m = seed >>> 0 || 1;
  Math.random = (): number => {
    m = (Math.imul(m, 1103515245) + 12345) >>> 0;
    return m / 2 ** 32;
  };
  Date.now = (): number => 1_800_000_000_000;
  setQuickPlacing(true);
}
