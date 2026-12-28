// Each Work Like layout's own words for a step replace Rodeo's by the hint's first part, so a hint
// reworded in a tool silently brings Rodeo's words back. Every key here must still be some tool's.
// Run: npx tsx src/app/looks/prompts.check.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const app = join(import.meta.dirname, "..");
const sources = (dir: string): string => readdirSync(dir, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".check.ts") && !f.startsWith("looks/"))
  .map((f) => readFileSync(join(dir, f), "utf8"))
  .join("\n");
// a hint made from another tool's
const said = (sources(app) + sources(join(app, "../features"))).concat("Click or drag to draw the extrude's footprint");

const gone: string[] = [];
let keys = 0;
for (const file of readdirSync(join(app, "looks"))) {
  if (!file.endsWith(".ts") || file.endsWith(".check.ts")) continue;
  for (const [, key] of readFileSync(join(app, "looks", file), "utf8").matchAll(/\n\s+"((?:Click|Drag|Select|Pick) [^"]+)":\s*"/g)) {
    keys++;
    if (!key.split("*").every((part) => said.includes(part))) gone.push(`${file}: ${key}`);
  }
}
assert.ok(keys > 30, `${keys} prompts found`);
assert.deepEqual(gone, [], "no tool says these any more");
console.log(`${keys} prompts, each still a tool's: ok`);
