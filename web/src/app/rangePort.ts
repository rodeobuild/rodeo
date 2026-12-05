// A Blob a worker reads by ranges. Most Blobs go to the worker as they are, and it slices them itself.
// In the desktop app a file the user chose stays on disk and the shell reads it for the page
// (shellFiles.ts): its File is the page's own object, which arrives empty when posted to a worker.
// Such a Blob is read through a MessagePort instead: the worker asks for a range, the page slices
// the Blob and answers with the bytes. No module here imports the shell, so a worker can take this one.

/** What a worker is sent to read a Blob: the Blob itself, or a port the page answers its reads on. */
export type RangeSource = { readonly blob: Blob } | { readonly port: MessagePort; readonly size: number };

type Ask = { id: number; start: number; end: number };
type Answer = { id: number; bytes: ArrayBuffer } | { id: number; error: string };

/**
 * The page's side: what to send a worker for `blob`. With `viaPort` its reads come back to the page
 * on a port (`transfer` holds it); `close` stops answering, once the worker is done.
 */
export function rangeSource(blob: Blob, viaPort: boolean): { source: RangeSource; transfer: Transferable[]; close: () => void } {
  if (!viaPort) return { source: { blob }, transfer: [], close: () => undefined };
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = async (e: MessageEvent<Ask>) => {
    const { id, start, end } = e.data;
    let answer: Answer;
    try {
      answer = { id, bytes: await blob.slice(start, end).arrayBuffer() };
    } catch (err) {
      answer = { id, error: err instanceof Error ? err.message : String(err) };
    }
    port1.postMessage(answer, "bytes" in answer ? [answer.bytes] : []);
  };
  return { source: { port: port2, size: blob.size }, transfer: [port2], close: () => port1.close() };
}

/** The worker's side: the source's size, and a reader of its bytes offset..offset+length. */
export function rangeReader(source: RangeSource): { size: number; read: (offset: number, length: number) => Promise<Uint8Array> } {
  if ("blob" in source) {
    const { blob } = source;
    return { size: blob.size, read: async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()) };
  }
  const { port, size } = source;
  const waiting = new Map<number, { resolve: (b: Uint8Array) => void; reject: (err: Error) => void }>();
  let next = 0;
  port.onmessage = (e: MessageEvent<Answer>) => {
    const m = e.data;
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if ("bytes" in m) w.resolve(new Uint8Array(m.bytes));
    else w.reject(new Error(m.error));
  };
  const read = (offset: number, length: number): Promise<Uint8Array> =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      port.postMessage({ id, start: offset, end: Math.min(size, offset + length) } satisfies Ask);
    });
  return { size, read };
}
