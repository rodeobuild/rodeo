// Checks that the grids read in their own worker (revitGrids.worker.ts, started beside the model's worker by revitFile.ts)
// give the same drawing as the serial read they replaced. Run from web/, under 120 s:
//   node --import tsx src/app/revitGrids.check.ts
// The serial path reads the model in one instance of rvt-rs, then the grids in that same instance (as the model's worker
// did). The worker path reads the grids first, in an instance of their own, passes them on as a structured clone (as
// postMessage does), then reads the model. Each path runs in a child process, so each gets a fresh instance as a worker
// does. The drawings' bytes and the grids must match to the byte. The files: the rst and dosymep public samples
// (RVT_SAMPLES overrides the folder), the 2023 Einhoven one, and a file with no grids if the folder holds one.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as rvt from "../../vendor/rvt-rs/rvt.js";
import { readWith } from "@rodeo.build/rvt/rvtModel";
import { revitDrawing, revitGrids, revitLevels } from "./revitImport.ts";

const self = new URL(import.meta.url).pathname;
const sha = (u: Uint8Array | string): string => createHash("sha256").update(u).digest("hex").slice(0, 16);

// ---- a child: one path, one file, one JSON line -----------------------------------------------------

if (process.argv[2] === "child") {
  // the random ids the drawing makes are seeded, so the two paths' bytes can be compared (as dump.ts seeds them)
  let seed = 1;
  let spread = 7;
  Math.random = () => (spread = (Math.imul(spread, 1103515245) + 12345) >>> 0) / 2 ** 32;
  const nextByte = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24;
  const fill = <T extends ArrayBufferView | null>(a: T): T => {
    const b = a as unknown as Uint8Array;
    for (let i = 0; i < b.length; i++) b[i] = nextByte();
    return a;
  };
  Object.defineProperty(globalThis, "crypto", { value: { getRandomValues: fill, randomUUID: () => [...fill(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join(""), subtle: globalThis.crypto.subtle }, configurable: true });
  const mode = process.argv[3];
  const file = process.argv[4];
  rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });
  const bytes = new Uint8Array(readFileSync(file));
  const name = file.split("/").pop() ?? file;
  let grids;
  let read;
  if (mode === "serial") {
    read = readWith(rvt, bytes);
    grids = revitGrids(rvt, bytes);
  } else {
    // the grids worker: its own instance, nothing read before them, and the answer cloned as postMessage gives it
    grids = structuredClone(revitGrids(rvt, bytes));
    read = readWith(rvt, bytes);
  }
  const levels = read.model.building_storeys.length ? undefined : revitLevels(rvt, bytes);
  const model = read.model;
  const drawing = revitDrawing(read, name, undefined, grids, levels, () => rvt.modelToIfcStep(model));
  console.log("RESULT " + JSON.stringify({
    sha: sha(drawing.bytes),
    bytes: drawing.bytes.length,
    grids: grids ? sha(JSON.stringify(grids)) : "none",
    ids: grids?.ids.length ?? 0,
    lines: grids?.lines.length ?? 0,
    complete: grids?.complete ?? false,
  }));
} else {
  // ---- the parent: both paths of each file, compared ------------------------------------------------

  let failures = 0;
  const check = (ok: boolean, what: string): void => {
    console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
    if (!ok) failures++;
  };
  const folder = process.env.RVT_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/rvt");
  const files = [
    "2025/dosymep_rac_basic_sample_project.rvt",
    "2023/magnetar_Revit_IFC5_Einhoven.rvt",
    ...(process.env.RVT_NO_GRIDS ? [process.env.RVT_NO_GRIDS] : []),
  ];
  const run = (mode: string, file: string): Record<string, unknown> => {
    const out = execFileSync(process.execPath, ["--import", "tsx", self, "child", mode, file], { encoding: "utf8", maxBuffer: 1 << 24 });
    const line = out.split("\n").find((l) => l.startsWith("RESULT "));
    if (!line) throw new Error(`${mode} printed no result for ${file}`);
    return JSON.parse(line.slice("RESULT ".length));
  };
  for (const rel of files) {
    const file = join(folder, rel);
    if (!existsSync(file)) {
      check(false, `${rel} is in the samples folder`);
      continue;
    }
    const t0 = performance.now();
    const serial = run("serial", file);
    const worker = run("worker", file);
    const ms = Math.round(performance.now() - t0);
    const same = serial.sha === worker.sha && serial.bytes === worker.bytes && serial.grids === worker.grids;
    check(
      same,
      `${rel}: the grids read in their own instance give the serial drawing (${serial.bytes} bytes, ${serial.sha}; ` +
        `${serial.ids} grid records, ${serial.lines} lines, ${serial.complete ? "complete" : "incomplete"}; grids ${serial.grids}; ${ms} ms)`,
    );
    if (!same) console.log(`     serial ${JSON.stringify(serial)}\n     worker ${JSON.stringify(worker)}`);
  }
  console.log(failures ? `\n${failures} failed` : "\nall ok");
  if (failures) process.exitCode = 1;
}
