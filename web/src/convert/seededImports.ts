// For checks only: makes an import's random bytes the same on every run, so two imports of one file give identical
// drawing bytes. Import checks that compare bytes (documentBytes, toBytes) call seedImportRandom before each import.
//
// What it seeds, and why each part is needed:
// - crypto.getRandomValues: the bytes behind every new GUID (a record's 16-byte GUID, the 0x38 field, drawn through
//   edit.ts's guidPool). Their values change the record stream, and a Snappy-compressed stream's length with it, so
//   the header's total size (the u32 BE at 0x54) moves too. Math.random alone leaves them real.
// - crypto.randomUUID: the id a Space object takes (space/make.ts's uniqueId, used for every room an import makes).
//   It is a version 4 UUID built from the same seeded bytes, so the rooms' ids repeat from run to run.
// - Math.random: any other random pick the readers or placers make.
// - setQuickPlacing(true): empties edit.ts's guidPool. The pool holds 64 KB of bytes drawn before the reseed, so
//   without this the next import would keep taking them from the last run and differ within one process.
// - Date.now: a fixed time for anything that stamps one (a DOS time, a held-copy stamp), as the checks always did.
//
// Returns a restore function that puts back each global it replaced and turns the guid pool off again. The checks
// that call this keep the seed for their whole run (as they always did); the restore is for one that wants the real
// sources back. Only call this in a check: it replaces globals.
import { setQuickPlacing } from "@rodeo.build/vwx/edit";

/** Replaces crypto.getRandomValues, crypto.randomUUID, Math.random and Date.now with seeded streams, and empties the GUID pool. */
export function seedImportRandom(seed = 1): () => void {
  const cryptoObj = globalThis.crypto as unknown as Record<string, unknown>;
  const savedCrypto = (["getRandomValues", "randomUUID"] as const).map((name) => [name, Object.getOwnPropertyDescriptor(cryptoObj, name)] as const);
  const savedRandom = Math.random;
  const savedNow = Date.now;
  let x = seed >>> 0 || 1;
  // the next n seeded bytes, from the one stream every seeded source shares (so a UUID and a GUID draw in turn)
  const next = (n: number): Uint8Array => {
    const u = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      u[i] = x & 0xff;
    }
    return u;
  };
  Object.defineProperty(cryptoObj, "getRandomValues", {
    configurable: true,
    writable: true,
    value: <T extends ArrayBufferView | null>(b: T): T => {
      const v = b as unknown as ArrayBufferView;
      new Uint8Array(v.buffer, v.byteOffset, v.byteLength).set(next(v.byteLength));
      return b;
    },
  });
  Object.defineProperty(cryptoObj, "randomUUID", {
    configurable: true,
    writable: true,
    value: (): string => {
      const b = next(16);
      b[6] = (b[6]! & 0x0f) | 0x40;
      b[8] = (b[8]! & 0x3f) | 0x80;
      const h = [...b].map((v) => v.toString(16).padStart(2, "0")).join("");
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    },
  });
  let m = seed >>> 0 || 1;
  Math.random = (): number => {
    m = (Math.imul(m, 1103515245) + 12345) >>> 0;
    return m / 2 ** 32;
  };
  Date.now = (): number => 1_800_000_000_000;
  setQuickPlacing(true);
  return (): void => {
    for (const [name, d] of savedCrypto) {
      if (d) Object.defineProperty(cryptoObj, name, d);
      else delete cryptoObj[name];
    }
    Math.random = savedRandom;
    Date.now = savedNow;
    setQuickPlacing(false);
  };
}
