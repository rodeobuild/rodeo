// Stop hook: when this branch changes file-format code but no page of the format ledger
// (docs/formats/), ask the agent once to update the ledger before it stops. It asks again only
// when more format files change. Any error lets the stop through.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Paths whose changes are format work: readers, writers, the vwx core, vendored decoders, byte notes. */
const FORMAT_CODE = /^(web\/src\/(import|export|convert|core)\/|web\/packages\/|web\/vendor\/|web\/src\/features\/(theatre\/patch|photoshop\/psd|vwplugins|rhino)\/|openvwx\/|FORMAT\.md$|docs\/RODEO-FORMAT\.md$)/;
const NOT_CODE = /\.(check|fixture)\.ts$/;

function main() {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {}
  if (input.stop_hook_active) return;

  const cwd = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const root = git("rev-parse", "--show-toplevel");
  let base = "HEAD";
  try {
    base = git("merge-base", "HEAD", "origin/main");
  } catch {}
  const run = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const changed = [...run("diff", "--name-only", base).split("\n"), ...run("ls-files", "--others", "--exclude-standard").split("\n")].filter(Boolean);

  if (changed.some((f) => f.startsWith("docs/formats/") && f.endsWith(".md"))) return;
  const formatFiles = [...new Set(changed.filter((f) => FORMAT_CODE.test(f) && !NOT_CODE.test(f)))].sort();
  if (!formatFiles.length) return;

  const dir = join(tmpdir(), "rodeo-format-ledger");
  const mark = join(dir, `${String(input.session_id || "session").replace(/[^\w-]/g, "")}.json`);
  let told = [];
  try {
    told = JSON.parse(readFileSync(mark, "utf8"));
  } catch {}
  const fresh = formatFiles.filter((f) => !told.includes(f));
  if (!fresh.length) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(mark, JSON.stringify([...new Set([...told, ...formatFiles])]));

  const list = fresh.slice(0, 12).join(", ") + (fresh.length > 12 ? `, and ${fresh.length - 12} more` : "");
  const reason =
    `Format ledger: this branch changes file-format code (${list}) but no page in docs/formats/. ` +
    "If you decoded, read or wrote any part of a file format, or found something about one (a record, field, flag, version difference), " +
    "update that format's page as docs/formats/README.md says (tick what is done, log what you found but didn't do) " +
    "and run `node web/scripts/format-ledger.ts write`. If this wasn't format work, say so in one line and stop.";
  process.stdout.write(JSON.stringify({ decision: "block", reason }));
}

try {
  main();
} catch {}
