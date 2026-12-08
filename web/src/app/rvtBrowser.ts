// The Revit reader (rvt-rs) as a page or worker loads it, for the converter's readers (convert/libs.ts):
// the converter page's worker and the editor's own (app/convertLibraries.ts) share these loaders.
//
// Two instances can be had. The first is the opening build (vendor/rvt-rs). Once it traps (runs out
// of its 4 GB of memory, see readerTrapped) it is spent, and as a module can't be loaded twice, the
// second is the build with the slow last pass (vendor/rvt-rs-detail): the same reader, which reads a
// model as the first does when that pass isn't asked for. It reads the model again plain
// (readPlainWith), and every later read, since the first stays spent.

import type { RvtModule } from "../convert/libs.ts";

/** Loads once and hands back the same thing after; a failed load is tried again next time. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | null = null;
  return () => {
    loading ??= load().catch((err: unknown) => {
      loading = null;
      throw err;
    });
    return loading;
  };
}

/** How long to wait before each try after the first. */
const RETRY_WAITS_MS = [1000, 3000];

/**
 * `load`, tried again after a wait when it fails, up to three times in all. The reader is a 12.4 MB
 * download, and a report from the converter page stopped on one cut off partway ("Response body
 * loading was aborted"), which a second try usually gets past. The last failure is what throws.
 */
export async function withRetries<T>(load: () => Promise<T>, waits: readonly number[] = RETRY_WAITS_MS): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await load();
    } catch (err) {
      if (i >= waits.length) throw err;
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
}

const opening = once(() =>
  withRetries(async () => {
    const rvt = await import("../../vendor/rvt-rs/rvt.js");
    await rvt.default({ module_or_path: new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url) });
    return rvt as RvtModule;
  }),
);

const second = once(() =>
  withRetries(async () => {
    const rvt = await import("../../vendor/rvt-rs-detail/rvt.js");
    await rvt.default({ module_or_path: new URL("../../vendor/rvt-rs-detail/rvt_bg.wasm", import.meta.url) });
    return rvt as RvtModule;
  }),
);

/** set once the opening instance has trapped */
let spent = false;

/** The reader for a read: the opening build, or the second once the first is spent. */
export function browserRevit(): Promise<RvtModule> {
  return spent ? second() : opening();
}

/** The second instance, for the plain read after the opening one trapped; from now on it is the reader. */
export function browserRevitAgain(): Promise<RvtModule> {
  spent = true;
  return second();
}
