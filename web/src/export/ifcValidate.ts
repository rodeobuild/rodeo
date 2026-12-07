// Runs ifcopenshell's validator (its EXPRESS attribute and WHERE rules) on an IFC file the writer made, for the export
// checks. It needs Python with ifcopenshell, named by IFC_PYTHON; with that unset the checks skip it and say so.
// Run a check with it, for example:
//   IFC_PYTHON=/path/to/venv/bin/python npx tsx src/export/ifc.check.ts

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PYTHON_CODE = `
import json, sys
import ifcopenshell.validate as v
logger = v.json_logger()
v.validate(sys.argv[1], logger, express_rules=True)
print(json.dumps([str(s.get("message", "")) if isinstance(s, dict) else str(s) for s in logger.statements]))
`;

/**
 * The messages ifcopenshell's validator gives for an IFC text, or null when IFC_PYTHON is not set. The text is written to
 * a file named `name` in a folder of the temporary directory, so a failing check leaves the file to look at.
 */
export function ifcopenshellMessages(text: string, name: string): string[] | null {
  const python = process.env.IFC_PYTHON;
  if (!python) return null;
  const dir = join(tmpdir(), "rodeo-ifc-validate");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, text);
  // -I: the interpreter loads no module from the file's or the current folder
  const out = execFileSync(python, ["-I", "-c", PYTHON_CODE, path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(out.trim().split("\n").pop() ?? "[]") as string[];
}

/**
 * A check's line for the validator on an IFC text: whether it reports nothing, and what it says (its first message's first
 * line). Null when IFC_PYTHON is not set, so the check skips the validator.
 */
export function validationResult(text: string, name: string): { ok: boolean; what: string } | null {
  const messages = ifcopenshellMessages(text, name);
  if (!messages) return null;
  const first = messages[0]?.split("\n")[0].slice(0, 160);
  return { ok: messages.length === 0, what: `ifcopenshell's validator reports nothing on ${name} (${messages.length} message(s)${first ? `: ${first}` : ""})` };
}
