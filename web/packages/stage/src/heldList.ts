// A list kept in stage.wasm between calls (rust/src/held_lists.rs, module 66): the editor's list of numbers, sent once
// and asked about many times, so a query sends its point or its query only. A HeldList is made for one cached list (a
// memo replaced when the drawing's revision moves): its key is never reused, the module answers -2 to a query for a key it
// does not hold (the list was dropped, or the module is new), and then the list is held again and asked once more. A
// dropped or collected HeldList frees its copy in the module. The TypeScript bodies answer when the module is not in use.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const HOLD_OP = 6601;
const DROP_OP = 6602;

/** The answer a held query gives for a key it does not hold (no query's answer is -1 when it is held). */
export const NOT_HELD = -1;

let nextKey = 1;

/** Drops a collected list's copy in the module (a key dropped twice does nothing). */
const registry = new FinalizationRegistry<number>((key) => {
  wasm.call(DROP_OP, [key]);
});

export class HeldList {
  /** the key the module keeps the list under; the query's first number */
  readonly key: number;
  private held = false;
  private dropped = false;

  /** `numbers` is asked only when the list is first held (it is not built when the module is not in use). */
  constructor(private readonly numbers: () => Float64Array) {
    this.key = nextKey++;
    registry.register(this, this.key);
  }

  /** Holds the list in the module (again, when a query found it not held). False when the module cannot hold it. */
  hold(): boolean {
    if (this.dropped) return false;
    const got = wasm.call(HOLD_OP, [this.key, this.numbers()]);
    this.held = got !== NO_WASM;
    return this.held;
  }

  /** Lets the module drop the list (its owner replaced it). */
  drop(): void {
    if (this.dropped) return;
    this.dropped = true;
    if (this.held) wasm.call(DROP_OP, [this.key]);
    this.held = false;
    registry.unregister(this);
  }

  /**
   * Asks fast op `op` about the list: `input[0]` must be the key (set by the caller), the rest its query. Holds the list
   * and asks once more when the module does not hold it. NO_WASM when the module cannot answer (the caller's TypeScript).
   */
  ask(op: number, input: Float64Array): number | typeof NO_WASM {
    if (!wasm.inUse()) return NO_WASM; // the TypeScript body answers without the list being made
    input[0] = this.key;
    if (!this.held && !this.hold()) return NO_WASM;
    let got = wasm.fastNumber(op, input);
    if (got === NOT_HELD) {
      if (!this.hold()) return NO_WASM;
      got = wasm.fastNumber(op, input);
    }
    return got === NOT_HELD ? NO_WASM : got;
  }

  /**
   * As ask, for the general call (an answer of any length, as the module gives it): `rest` is the query (a Float64Array),
   * sent after the key. NO_WASM when the module cannot answer.
   */
  callWith(op: number, rest: Float64Array): unknown {
    if (!wasm.inUse()) return NO_WASM;
    if (!this.held && !this.hold()) return NO_WASM;
    let got = wasm.call(op, [Float64Array.of(this.key), rest]);
    if (got === NOT_HELD) {
      if (!this.hold()) return NO_WASM;
      got = wasm.call(op, [Float64Array.of(this.key), rest]);
    }
    return got === NOT_HELD ? NO_WASM : got;
  }

  /** As ask, for an answer of two or more numbers, written into `out` (the caller's, kept from call to call). NO_WASM, or the answer's count. */
  askInto(op: number, input: Float64Array, out: Float64Array): number | typeof NO_WASM {
    if (!wasm.inUse()) return NO_WASM;
    input[0] = this.key;
    if (!this.held && !this.hold()) return NO_WASM;
    let n = wasm.fastInto(op, input, out);
    if (n >= 0 && out[0] === NOT_HELD) {
      if (!this.hold()) return NO_WASM;
      n = wasm.fastInto(op, input, out);
    }
    return n < 0 || out[0] === NOT_HELD ? NO_WASM : n;
  }
}
