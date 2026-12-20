// Checks the list of GDL command names the Rust interpreter takes from the TypeScript (rust/src/gdl/ts_commands.rs) against the
// names the TypeScript registers (commands.ts, runtime.ts's commandNames). WRITE_RUST=1 writes the Rust list from the registry.
// Run from web/: node --import tsx packages/archicad/src/gdl/tsCommandNames.check.ts

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import "./commands.ts";
import { commandNames } from "./runtime.ts";

const path = fileURLToPath(new URL("../../rust/src/gdl/ts_commands.rs", import.meta.url));
const names = commandNames();

if (process.env.WRITE_RUST) {
  const text = readFileSync(path, "utf8");
  const list = names.map((n) => `    "${n}",`).join("\n");
  const next = text.replace(/pub const TS_COMMANDS: &\[&str\] = &\[[^\]]*\];/, `pub const TS_COMMANDS: &[&str] = &[\n${list}\n];`);
  writeFileSync(path, next);
  console.log(`wrote ${names.length} names to ${path}`);
}

const rust = readFileSync(path, "utf8");
const block = /pub const TS_COMMANDS: &\[&str\] = &\[([^\]]*)\];/.exec(rust);
const listed = block ? [...block[1]!.matchAll(/"([^"]*)"/g)].map((m) => m[1]!) : [];
const missing = names.filter((n) => !listed.includes(n));
const extra = listed.filter((n) => !names.includes(n));
const ok = missing.length === 0 && extra.length === 0 && listed.length === names.length;
console.log(`${ok ? "ok  " : "FAIL"} ts_commands.rs lists the ${names.length} commands the TypeScript registers${ok ? "" : ` (missing ${missing.join(", ") || "none"}; extra ${extra.join(", ") || "none"})`}`);
process.exit(ok ? 0 : 1);
