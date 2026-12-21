// An entry for run.cjs: the physical sky (astro op 501), 512 columns, as the editor makes it. Bundle it from web/:
//   node_modules/.bin/esbuild scripts/wasm-browser-bench/example.ts --bundle --format=esm --platform=browser --outfile=<dir>/b.js
//   NODE_PATH=$(npm root -g) node scripts/wasm-browser-bench/run.cjs <dir>/b.js packages/astro/astro.wasm
import { wasm } from "@rodeo.build/astro/wasm";
import { skyPixelsArgs, skyPixelsTs, type SkyParams } from "@rodeo.build/astro/sky";

const TIMED: SkyParams = {
  width: 512, kind: "physical", intensity: 1, turbidity: 3, sunDir: [0.4, 0.6, 0.69], sunAltitude: 36, sunUp: true,
  sunColour: [1, 0.9, 0.8], sunLight: 3, zenith: [0.2, 0.4, 0.8], horizon: [0.8, 0.85, 0.9], ground: [0.4, 0.38, 0.35],
};

function best(f: () => unknown, runs = 9): number {
  let b = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}

export async function run(bytes: ArrayBuffer): Promise<string[]> {
  const before = best(() => skyPixelsTs(TIMED));
  await wasm.use(bytes);
  const want = skyPixelsTs(TIMED);
  const got = wasm.strict(501, skyPixelsArgs(TIMED)) as Float32Array;
  let differences = 0;
  for (let i = 0; i < want.length; i++) if (!Object.is(want[i], got[i])) differences++;
  const routed = best(() => wasm.strict(501, skyPixelsArgs(TIMED)));
  const after = best(() => skyPixelsTs(TIMED));
  return [`sky 512 physical: TypeScript ${before.toFixed(1)} and ${after.toFixed(1)} ms, module ${routed.toFixed(1)} ms, ${differences} differences of ${want.length}`];
}
