// What a module remembers of a drawing, without keeping it: a variable that names the last drawing by the session itself
// holds all of its records in memory after its tab has closed.

import type { EditSession } from "@rodeo.build/vwx";

/** `read` of a drawing, made once and kept until the drawing next changes or is let go. */
export function perDrawing<T>(read: (s: EditSession) => T): (s: EditSession) => T {
  const kept = new WeakMap<EditSession, { value: T }>();
  const watched = new WeakSet<EditSession>();
  return (s) => {
    const had = kept.get(s);
    if (had) return had.value;
    if (!watched.has(s)) {
      watched.add(s);
      s.onChange(() => kept.delete(s));
    }
    const value = read(s);
    kept.set(s, { value });
    return value;
  };
}

/** Which drawing (its session, or its document) something belongs to. */
export interface DrawingMark {
  is(drawing: object | null | undefined): boolean;
}

/** A mark of `drawing` that does not keep it in memory. */
export function markOf(drawing: object | null | undefined): DrawingMark {
  const ref = drawing ? new WeakRef(drawing) : null;
  return { is: (d) => (d ? ref?.deref() === d : ref === null) };
}
