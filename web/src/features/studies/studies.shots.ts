// Writes every study as SVG pictures, to look at them without the editor. Run from web/:
//   npx tsx src/features/studies/studies.shots.ts <folder> [name-part] [setting=value ...]
//   npx tsx src/features/studies/studies.shots.ts <folder> --kind src/features/studies/kinds/sunPath.ts [setting=value ...]
// One file for each study in each look ("sun-path.scientific.svg", ...), plus one by hand and one
// in the Night palette. `name-part` keeps the studies whose name holds it ("moon"); `--kind` loads
// that one kind's file and no other; settings given as Name=value are applied to all of them
// (Latitude=-33.9 Date=2026-12-21). `tag=word` adds a word to the file names, to keep two runs apart.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RecordValue } from "@rodeo.build/vwx";
import { renderStudy, studyKinds } from "./engine.ts";
import { allFields } from "@rodeo.build/site/kind";
import { pathToFileURL } from "node:url";
import { ground, LOOKS, palette } from "@rodeo.build/site/style";
import { svgOf } from "@rodeo.build/site/svg";

const [folder, ...args] = process.argv.slice(2);
const only = args.indexOf("--kind");
const rest = only < 0 ? args : [...args.slice(0, only), ...args.slice(only + 2)];
if (only >= 0) await import(pathToFileURL(args[only + 1]).href);
else await import("./kinds/index.ts");
if (!folder) {
  console.error("usage: npx tsx src/features/studies/studies.shots.ts <folder> [name-part] [setting=value ...]");
  process.exit(2);
}
const part = rest.find((a) => !a.includes("="))?.toLowerCase() ?? "";
const given = Object.fromEntries(rest.filter((a) => a.includes("=")).map((a) => [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]));
const tag = given.tag ? `.${given.tag}` : "";
mkdirSync(folder, { recursive: true });

for (const kind of studyKinds()) {
  if (part && !kind.name.toLowerCase().includes(part)) continue;
  const slug = kind.label.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
  // the settings given, each as its field takes it
  const values: Record<string, RecordValue> = {};
  for (const f of allFields(kind)) {
    if (!(f.name in given)) continue;
    const raw = given[f.name];
    values[f.name] = f.type === "number" || f.type === "integer" ? Number(raw) : f.type === "bool" ? raw === "true" : raw;
  }
  const shots: [string, Record<string, RecordValue>][] = [...LOOKS.map((l): [string, Record<string, RecordValue>] => [l.value, { Look: l.value }]), ["hand", { Look: "clean", HandDrawn: true }], ["night", { Look: "clean", Palette: "night" }]];
  for (const [name, extra] of shots) {
    const all = { ...values, ...extra };
    const items = renderStudy(kind, all);
    const file = join(folder, `${slug}${tag}.${name}.svg`);
    writeFileSync(file, svgOf(items, 6, ground(palette(String(all.Palette ?? "ink")))));
    console.log(`${file}  ${items.length} items`);
  }
}
