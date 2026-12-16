// A worker process of dwgFileWasm.check.ts: it judges one classes comparison at a time, the same way the check's both()
// does: the TypeScript's classesOf on the input against dwg.wasm's operation 13 on it, to the bit, or the same error. The
// check starts it as `node --import tsx dwgFileWasmWorker.check.ts`, writes one job per line on its stdin, and reads one
// result per line from its stdout. It is not run on its own.

import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { classesOf, type DwgFile, WINDOWS_1252 } from "./read.ts";
import { wasm } from "./wasm.ts";

/** One classes input: `kind` says which of the check's calls it is (their TypeScript sides differ in one map). */
export interface ClassesJob {
  id: number;
  kind: "made" | "sample" | "changed";
  v: number;
  maint: number;
  bytes: number[];
}
export type ClassesOutcome =
  | { status: "done"; d: string }
  | { status: "handed" }
  | { status: "trap"; message: string }
  | { status: "tsTrap"; message: string };

/** The TypeScript side of the check's call, as the check gives it: the pairs of classesOf, mapped for the made-up and sample sections. */
function tsValue(job: ClassesJob, sec: Uint8Array): unknown {
  const f: DwgFile = { bytes: sec, v: job.v, maint: job.maint, decoder: WINDOWS_1252 };
  const pairs = [...classesOf(f, sec).entries()];
  if (job.kind === "changed") return pairs;
  return pairs.map(([k, c]) => [k, { name: (c as { name: string }).name, entity: (c as { entity: boolean }).entity }]);
}

/** Mirrors the check's both(): the same outcome, the same message. */
function judge(job: ClassesJob): ClassesOutcome {
  const sec = new Uint8Array(job.bytes);
  let expected: { value: unknown } | { error: string };
  try {
    expected = { value: tsValue(job, sec) };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { status: "tsTrap", message: e.message };
    expected = { error: (e as Error).message };
  }
  let got: { value: unknown } | { error: string };
  try {
    got = { value: wasm.strict(13, [job.v, job.maint, sec]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { status: "handed" };
    if (e instanceof WebAssembly.RuntimeError) return { status: "trap", message: e.message };
    got = { error: (e as Error).message };
  }
  return { status: "done", d: differ(got, expected) };
}

await wasm.use(readFileSync(new URL("../dwg.wasm", import.meta.url)));
createInterface({ input: process.stdin }).on("line", (line) => {
  const job = JSON.parse(line) as ClassesJob;
  process.stdout.write(`${JSON.stringify({ id: job.id, out: judge(job) })}\n`);
});
