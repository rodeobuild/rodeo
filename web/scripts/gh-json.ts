// Reads Grasshopper files (.gh binary or .ghx XML) with the repo reader (web/src/import/grasshopper) and writes
// each definition as JSON (the GhDefinition shape in definition.ts). Nothing is evaluated.
//
//   npx tsx scripts/gh-json.ts <file.gh|file.ghx> [out.json]        one file (to stdout without out.json)
//   npx tsx scripts/gh-json.ts --corpus <dir> --out <dir>           every .gh/.ghx under <dir>, one JSON each
//
// The corpus form keeps the folder structure under <dir>, adding .json to each name (foo.gh.json). A file the
// reader can't read is written as {"error": "..."} so the census can count it.
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { readGrasshopper } from "../src/import/grasshopper/index.ts";

function walk(dir: string, out: string[]): void {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) {
      if (e === "samples") continue; // client drawings are never read
      walk(p, out);
    } else if (/\.(gh|ghx)$/i.test(p)) out.push(p);
  }
}

function convert(file: string): unknown {
  const bytes = new Uint8Array(readFileSync(file));
  try {
    return readGrasshopper(bytes, basename(file));
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

// JSON cannot carry bytes or undefined: the reader's Uint8Array values (geometry) become a marker
function replacer(_key: string, value: unknown): unknown {
  if (value instanceof Uint8Array) return { bytes: value.length };
  if (value === undefined) return null;
  return value;
}

const args = process.argv.slice(2);
const corpusAt = args.indexOf("--corpus");
if (corpusAt >= 0) {
  const outAt = args.indexOf("--out");
  if (outAt < 0) throw new Error("gh-json: --corpus needs --out <dir>");
  const from = resolve(args[corpusAt + 1]);
  const to = resolve(args[outAt + 1]);
  const files: string[] = [];
  walk(from, files);
  let written = 0;
  for (const f of files.sort()) {
    // the extension stays in the name (foo.gh.json, foo.ghx.json) so a .gh and a .ghx beside each other don't clash
    const dest = join(to, relative(from, f)) + ".json";
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, JSON.stringify(convert(f), replacer));
    written++;
  }
  console.log(`gh-json: wrote ${written} definitions to ${to}`);
} else {
  const file = args[0];
  if (!file) throw new Error("usage: gh-json.ts <file> [out.json] | --corpus <dir> --out <dir>");
  const json = JSON.stringify(convert(resolve(file)), replacer, 1);
  if (args[1]) writeFileSync(resolve(args[1]), json);
  else process.stdout.write(json + "\n");
}
