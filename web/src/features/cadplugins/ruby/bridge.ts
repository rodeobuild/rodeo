// The JavaScript side of the calls Ruby makes into Rodeo: a table of named calls, each given the
// arguments Ruby sent (already read from JSON) and what it may work on (the drawing through
// guestDoc.ts, and the user). Each family of the SketchUp API registers the calls its Ruby file needs,
// from its own file here, so the table is the whole of what a Ruby plug-in can reach. No DOM: the
// page and the checks each give their own `RubySide`.

import type { GuestDoc } from "../guestDoc.ts";
import type { RubyHostObject } from "./vm.ts";

/** What a call works on. Families add members by declaration merging, as they add calls. */
export interface RubySide {
  /** the drawing in front, or null when none is open */
  doc(): GuestDoc | null;
  /** an error a plug-in raised, for the user: its class, message and where */
  report(error: { readonly cls: string; readonly message: string; readonly trace: readonly string[] }): void;
}

export type RubyCall = (args: readonly unknown[], side: RubySide) => unknown;
export type RubyAsk = (args: readonly unknown[], side: RubySide) => Promise<unknown>;

const calls = new Map<string, RubyCall>();
const asks = new Map<string, RubyAsk>();

/** Adds a call Ruby makes with Rodeo::Host.call(name, …): answered at once. A name registered twice throws. */
export function registerRubyCall(name: string, fn: RubyCall): void {
  if (calls.has(name) || asks.has(name)) throw new Error(`Ruby host call ${name} is registered twice`);
  calls.set(name, fn);
}

/** Adds a call Ruby makes with Rodeo::Host.ask(name, …): Ruby waits for the promise. */
export function registerRubyAsk(name: string, fn: RubyAsk): void {
  if (calls.has(name) || asks.has(name)) throw new Error(`Ruby host call ${name} is registered twice`);
  asks.set(name, fn);
}

export function rubyCallNames(): string[] {
  return [...calls.keys(), ...asks.keys()].sort();
}

/** The drawing, or an error Ruby gets as an exception. */
export function needDoc(side: RubySide): GuestDoc {
  const doc = side.doc();
  if (!doc) throw new Error("no drawing is open");
  return doc;
}

const answer = (value: unknown): string => JSON.stringify({ ok: value === undefined ? null : value });
const failure = (err: unknown): string => JSON.stringify({ err: err instanceof Error ? err.message : String(err) });

/** The object Ruby is started with (vm.ts), answering from the table for `side`. */
export function rubyHost(side: RubySide): RubyHostObject {
  return {
    call(name, json) {
      const fn = calls.get(name);
      if (!fn) return failure(asks.has(name) ? `${name} must be asked for with Rodeo::Host.ask` : `Rodeo has no host call named ${name}`);
      try {
        return answer(fn(JSON.parse(json) as unknown[], side));
      } catch (err) {
        return failure(err);
      }
    },
    async ask(name, json) {
      const fn = asks.get(name);
      if (!fn) return failure(`Rodeo has no host call to wait on named ${name}`);
      try {
        return answer(await fn(JSON.parse(json) as unknown[], side));
      } catch (err) {
        return failure(err);
      }
    },
  };
}

// ---- the calls every family uses -------------------------------------------------------------------

registerRubyCall("report", (a, side) => {
  side.report({ cls: String(a[0]), message: String(a[1]), trace: Array.isArray(a[2]) ? a[2].map(String) : [] });
  return null;
});

registerRubyCall("undo_begin", (_a, side) => needDoc(side).beginUndo());
registerRubyCall("undo_end", (a, side) => {
  needDoc(side).endUndo(Number(a[0]));
  return null;
});
/** Takes back every change since the mark (abort_operation). */
registerRubyCall("undo_abort", (a, side) => {
  const doc = needDoc(side);
  const mark = Number(a[0]);
  doc.endUndo(mark);
  if (doc.s.undoDepth > mark) doc.s.undo();
  return null;
});
