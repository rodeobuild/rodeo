// Counts each field of the store listings (../listing/*.md) against the store's limit.
// A field is a "## Name (limit)" heading and the text under it, up to the next heading.
//
//   node tools/check-listing.mjs
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "listing");
let bad = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
  const text = readFileSync(join(dir, file), "utf8");
  const parts = text.split(/^## /m).slice(1);
  for (const part of parts) {
    const head = part.slice(0, part.indexOf("\n"));
    const limit = /\((\d+)/.exec(head);
    if (!limit) continue;
    const body = part.slice(head.length).trim();
    const max = Number(limit[1]);
    const over = body.length > max;
    if (over) bad += 1;
    console.log(`${over ? "OVER" : "ok  "} ${String(body.length).padStart(4)} / ${String(max).padEnd(4)} ${file}: ${head.replace(/\s*\(.*$/, "")}`);
    if (/keywords/i.test(head) && /, /.test(body)) console.log("      keywords have a space after a comma: it counts against the limit");
  }
}
process.exit(bad ? 1 : 0);
