// Pictures of building objects without the editor. Run from web/:
//   npx tsx src/features/building/building.shots.ts <folder> [--kind <file>] ["Rodeo Slab"] [Name=value …]
// Writes, for each kind (or the one named), <name>-plan.svg and <name>-corner, -back, -front, -side
// and -top .svg of its solids, and a .png beside each when rsvg-convert is installed. --kind imports
// one kind's file in place of them all (kinds/index.ts), for looking at a kind still being written.
// Name=value sets a setting: a number, true or false, or text.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { RecordValue } from "../../core/index.ts";
import { buildingKinds, contextOf, renderBuilding } from "./engine.ts";
import { planSvg, solidsSvg, type ViewName } from "./picture.ts";

const args = process.argv.slice(2);
const folder = args.shift();
if (!folder) {
  console.error('usage: building.shots.ts <folder> [--kind <file>] ["Rodeo Slab"] [Name=value …]');
  process.exit(1);
}
let only: string | null = null;
const given: Record<string, RecordValue> = {};
let scale = 50;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--kind") await import(pathToFileURL(resolve(args[++i])).href);
  else if (a === "--scale") scale = Number(args[++i]) || 50;
  else if (/^[A-Za-z][A-Za-z0-9]*=/.test(a)) {
    const [name, ...rest] = a.split("=");
    const text = rest.join("=");
    given[name] = text === "true" ? true : text === "false" ? false : text !== "" && Number.isFinite(Number(text)) ? Number(text) : text;
  } else only = a;
}
if (!buildingKinds().length) await import("./kinds/index.ts");

mkdirSync(folder, { recursive: true });
const views: ViewName[] = ["corner", "back", "front", "side", "top"];
let wrote = 0;
for (const kind of buildingKinds()) {
  if (only && kind.name !== only && kind.label !== only) continue;
  const slug = kind.label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  try {
    const mine = Object.fromEntries(Object.entries(given).filter(([name]) => kind.fields.some((f) => f.name === name)));
    const built = renderBuilding(kind, mine, contextOf(scale, "Millimeters"));
    const files: [string, string][] = [[`${slug}-plan`, planSvg(built.plan, `${kind.label}: plan`)], ...views.map((v): [string, string] => [`${slug}-${v}`, solidsSvg(built, v)])];
    for (const [name, svg] of files) {
      const path = join(folder, `${name}.svg`);
      writeFileSync(path, svg);
      try {
        execFileSync("rsvg-convert", ["-w", "1100", path, "-o", join(folder, `${name}.png`)], { stdio: "ignore" });
      } catch {
        // no rsvg-convert: the SVG stands
      }
      wrote++;
    }
    const faces = built.solids.reduce((sum, p) => sum + p.faces.length, 0);
    console.log(`${kind.name}: ${built.plan.length} plan items, ${built.solids.length} parts, ${faces} faces${built.data ? `, ${JSON.stringify(built.data)}` : ""}`);
  } catch (err) {
    console.log(`${kind.name}: FAILED: ${(err as Error).message}`);
  }
}
console.log(`${wrote} pictures in ${folder}`);
