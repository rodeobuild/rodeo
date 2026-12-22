// What geom.wasm keeps between calls under keys (boundsIndex.ts's layers, meshPick.ts's groups) is let go once no call has asked
// for any of its kind for HELD_REST_MS. While the module keeps anything its memory can't go back, and memory a selection or
// a 3D build grew it by stays with it (336 MB for a home of 1.3 million records). A call that finds its key gone holds it
// again (about 20 ms on that home's next click, far less for a layer's boxes), so nothing but the time of that call changes.

import { wasm } from "./wasm.ts";

const HELD_REST_MS = 20_000;

/** The engine's timers, typed here: the package names no DOM or Node types. */
const timers = globalThis as unknown as { setTimeout(run: () => void, ms: number): unknown };

/** The keys of one kind the module keeps, dropped with `dropOp` ([key]) when they rest. */
export class RestingKeys {
  private readonly keys = new Set<number>();
  private readonly dropOp: number;
  private readonly onRest: () => void;
  private askedAt = 0;
  private waiting = false;

  constructor(dropOp: number, onRest: () => void = () => undefined) {
    this.dropOp = dropOp;
    this.onRest = onRest;
  }

  /** A call asks for keys of this kind now. */
  asked(): void {
    this.askedAt = Date.now();
  }

  /** The module keeps `key` now. */
  held(key: number): void {
    this.askedAt = Date.now();
    this.keys.add(key);
    if (!this.waiting) this.wait(HELD_REST_MS);
  }

  /** `key` is dropped by its owner. */
  gone(key: number): void {
    this.keys.delete(key);
  }

  private wait(ms: number): void {
    this.waiting = true;
    const timer = timers.setTimeout(() => {
      this.waiting = false;
      if (this.keys.size === 0) return;
      const left = this.askedAt + HELD_REST_MS - Date.now();
      if (left > 0) return this.wait(left);
      for (const key of this.keys) wasm.call(this.dropOp, [key]);
      this.keys.clear();
      this.onRest();
    }, ms);
    // never keeps a Node process alive
    (timer as { unref?: () => void }).unref?.();
  }
}
