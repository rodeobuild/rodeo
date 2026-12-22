// The converter's WebAssembly (the packages' Rust). The editor starts vwx.wasm with the page and each format's module as it
// is chosen; the converter has no such moments, so it starts them here: the modules every flow runs on (the drawing's
// records, its saves and its reads, and the solids' cuts) as soon as a file comes, and a writer's as it is asked for.
// Until a module is in, and if it never comes, the package's TypeScript does the work, to the same bytes.

import { letGoOfIdleMemory } from "@rodeo.build/format";
import { loadCsgWasm } from "../app/csgWasm.ts";
import { withWasm } from "../app/formatWasm.ts";

/** How long a read waits for the drawing's modules where they come over a network (ms), and as much again for each 10 MB of the file. */
const WAIT_MS = 400;

let starting: Promise<unknown> | null = null;
let started = false;
let reading: Promise<unknown> | null = null;

/** Starts the modules every flow runs on, once; settles when they are in, or have failed. Never throws. */
export function startDrawingModules(): Promise<unknown> {
  starting ??= Promise.allSettled([readingModules(), withWasm(import("@rodeo.build/vwx/wasm"), "vwx"), withWasm(import("@rodeo.build/geom/wasm"), "geom"), loadCsgWasm()]).then(() => {
    started = true;
  });
  return starting;
}

/** Starts the module most readers unpack their file with (zlib, gzip, PNG, XML; a small one), once. Never throws. */
export function readingModules(): Promise<unknown> {
  reading ??= Promise.allSettled([withWasm(import("@rodeo.build/codecs"), "codecs")]);
  return reading;
}

/**
 * Waits for the modules every flow runs on. Under Node they are beside the program, a few milliseconds away. In a browser
 * they come over the network, so a small file on a slow line doesn't wait for them: its TypeScript is done sooner.
 * A reader that has given its answer gives its memory back here too, before the drawing takes its own.
 */
export async function drawingModules(bytes: number): Promise<void> {
  await letGoOfIdleMemory();
  const start = startDrawingModules();
  if (started) return;
  if (typeof (globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node === "string") await start;
  else await Promise.race([start, new Promise((done) => setTimeout(done, WAIT_MS * (1 + bytes / 10_000_000)))]);
}
