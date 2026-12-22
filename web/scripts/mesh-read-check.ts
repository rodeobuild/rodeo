// The reading worker (src/app/meshRead.ts) against the page, in a real browser: each file read both ways, and the two
// models compared to the bit (NaN and -0 told apart, missing keys too); then the same with the file's second half gone,
// where both must give the same model or the same error.
//
//   npx tsx scripts/mesh-read-check.ts <file>...      (from web/; the files' folder-mates are offered as beside them)
//
// Needs Playwright installed globally, as view-bench.ts does.

import { execSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { createServer } from "vite";

const FORMAT: Record<string, string> = { las: "las", laz: "las", glb: "gltf", gml: "citygml", usdz: "usd", usda: "usd", usdc: "usd", x3d: "wrl", xml: "landxml", att: "", nwc: "nwd", ma: "maya", mb: "maya", kmz: "dae", bgeo: "houdini", geo: "houdini" };
const files = process.argv.slice(2);
if (!files.length) throw new Error("npx tsx scripts/mesh-read-check.ts <file>...");
const pw = createRequire(execSync("npm root -g").toString().trim() + "/")("playwright") as { chromium: { launch(o: object): Promise<any> } };
const mates = files.map((f) => readdirSync(dirname(f)).map((n) => join(dirname(f), n)).filter((p) => p !== f && statSync(p).isFile() && statSync(p).size < 20e6).slice(0, 40));
const serve = {
  name: "check-files",
  configureServer(s: { middlewares: { use(path: string, f: (q: { url?: string }, r: { statusCode: number; end(b?: unknown): void }) => void): void } }) {
    s.middlewares.use("/api/", (_q, r) => {
      r.statusCode = 404;
      r.end();
    });
    s.middlewares.use("/__check/", (q, r) => {
      const [i, k] = q.url!.slice(1).split("/").map(Number) as [number, number];
      r.end(readFileSync(k < 0 ? files[i]! : mates[i]![k]!));
    });
  },
};
const server = await createServer({ logLevel: "silent", server: { port: 5474, hmr: false, watch: null }, plugins: [serve as never] });
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await pw.chromium.launch({ headless: true });

const compare = (i: number, format: string, name: string, beside: string[]): string => `(async () => {
  const { meshReader, readMesh } = await import("/src/app/meshReaders.ts");
  const { readMeshAside, ASIDE_FROM } = await import("/src/app/meshRead.ts");
  const { loadCsgWasm } = await import("/src/app/csgWasm.ts");
  await loadCsgWasm();
  const reader = meshReader(${JSON.stringify(format)});
  if (!reader) return "no reader for ${format}";
  const get = async (k) => new Uint8Array(await (await fetch("/__check/${i}/" + k)).arrayBuffer());
  const whole = await get(-1);
  const siblings = await Promise.all(${JSON.stringify(beside)}.map(async (n, k) => new File([await get(k)], n)));
  // big enough for the worker, whatever the file's size: File.size is what readMeshAside asks
  const asked = (bytes) => { const f = new File([bytes], ${JSON.stringify(name)}); if (f.size < ASIDE_FROM) Object.defineProperty(f, "size", { value: ASIDE_FROM }); return f; };
  const differ = (a, b, at) => {
    if (Object.is(a, b)) return "";
    if (typeof a !== "object" || typeof b !== "object" || !a || !b) return at + ": " + String(a).slice(0, 60) + " / " + String(b).slice(0, 60);
    if (Object.prototype.toString.call(a) !== Object.prototype.toString.call(b)) return at + ": kinds differ";
    if (ArrayBuffer.isView(a)) { if (a.length !== b.length) return at + ": lengths " + a.length + " / " + b.length; for (let k = 0; k < a.length; k++) if (!Object.is(a[k], b[k])) return at + "[" + k + "]"; return ""; }
    if (a instanceof Map) return differ([...a], [...b], at);
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.join() !== kb.join()) return at + ": keys " + ka.join().slice(0, 80) + " / " + kb.join().slice(0, 80);
    for (const k of ka) { const d = differ(a[k], b[k], at + "." + k); if (d) return d; }
    return "";
  };
  const one = async (bytes) => {
    const say = (e) => ({ failed: e.name + ": " + e.message });
    const aside = await readMeshAside(${JSON.stringify(format)}, reader, asked(bytes), siblings).catch(say);
    const here = await readMesh(reader, new File([bytes], "x"), ${JSON.stringify(name)}, siblings).catch(say);
    return { d: differ(here, aside, "model"), failed: here.failed };
  };
  const a = await one(whole), b = await one(whole.slice(0, whole.length >> 1));
  return (a.d || b.d ? "DIFFERENT " + a.d + " | " + b.d : "same") + (a.failed ? "  whole fails: " + a.failed.slice(0, 70) : "") + "  half: " + (b.failed ?? "opens").slice(0, 70);
})()`;

let bad = 0;
let fellBack = 0;
const page = await browser.newPage();
page.on("console", (m: { text(): string }) => {
  if (/its worker did not start/.test(m.text())) fellBack++;
});
await page.goto(url);
await page.waitForSelector("#welcome-new");
for (const [i, f] of files.entries()) {
  const ext = f.split(".").pop()!.toLowerCase();
  const said = String(await page.evaluate(compare(i, FORMAT[ext] ?? ext, basename(f), mates[i]!.map((m) => basename(m)))).catch((e: unknown) => `DIFFERENT ${String(e).slice(0, 200)}`));
  if (!said.startsWith("same")) bad++;
  console.log(basename(f).slice(0, 40).padEnd(41), said);
}
if (fellBack) {
  bad++;
  console.log(`${fellBack} reads fell back to the page: the worker did not start`);
}
console.log(bad ? `${bad} of ${files.length} differ` : `${files.length} files, all the same both ways`);
await browser.close();
await server.close();
process.exit(bad ? 1 : 0);
