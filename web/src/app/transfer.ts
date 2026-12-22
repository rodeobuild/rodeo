// Handing a model from a worker to the page without copying its numbers.

/** The buffers `model`'s numbers and pictures sit in, each once, for handing it from one thread to another without a copy. */
export function buffersOf(model: unknown): ArrayBuffer[] {
  const found = new Set<ArrayBuffer>();
  const seen = new Set<object>();
  const todo: unknown[] = [model];
  while (todo.length) {
    const v = todo.pop();
    if (typeof v !== "object" || v === null || seen.has(v)) continue;
    seen.add(v);
    if (ArrayBuffer.isView(v)) {
      if (v.buffer instanceof ArrayBuffer) found.add(v.buffer);
    } else if (v instanceof ArrayBuffer) found.add(v);
    else if (Array.isArray(v)) {
      // a list of numbers or text holds no buffer: its first item says so
      if (typeof v[0] === "object" || v[0] === undefined) for (const x of v) todo.push(x);
    } else if (v instanceof Map) for (const x of v.values()) todo.push(x);
    else for (const x of Object.values(v)) todo.push(x);
  }
  return [...found];
}
