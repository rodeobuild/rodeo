// Which chunks of a drawing's record list lie back to back in one buffer, so a module takes each in one copy and splits
// it into records by their size fields (HeldMirror.open): the readers that make the records (Model's split of a stream,
// RecordCarver, legacy.ts's converter) say where their runs start, and Model marks each chunk that sits within one run.
//
// A run's records are views of one buffer, each starting where the one before it ends, and each record's first eight
// bytes are its own length (u64le): a reader cuts records by that field, or writes it (legacy.ts). Chunks are never
// changed (chunked.ts), and an edit puts its records in new chunks, which are not marked.

/** each noted chunk's runs: the index in the chunk of each run's first record, ascending from 0 */
const noted = new WeakMap<readonly Uint8Array[], Int32Array>();

/** Notes the runs of each of `chunks` (a list's chunks in order), `starts` being the index of each run's first record in the list, ascending from 0. */
export function noteRuns(chunks: readonly (readonly Uint8Array[])[], starts: readonly number[]): void {
  if (starts[0] !== 0) return;
  let at = 0;
  let r = 0;
  for (const c of chunks) {
    const end = at + c.length;
    // the run holding the chunk's first record: the last that starts at or before it
    while (r + 1 < starts.length && starts[r + 1]! <= at) r++;
    const inChunk: number[] = [0];
    for (let k = r + 1; k < starts.length && starts[k]! < end; k++) inChunk.push(starts[k]! - at);
    if (c.length) noted.set(c, Int32Array.from(inChunk));
    at = end;
  }
}

/**
 * The runs of `chunk` (noteRuns): the index of each run's first record in it, or null when they are not known. A run of
 * records lies back to back in one buffer, each record's first eight bytes its length; a run of one record need not
 * (its length is its own).
 */
export function runsOf(chunk: readonly Uint8Array[]): Int32Array | null {
  return noted.get(chunk) ?? null;
}
