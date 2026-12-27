// Checks the agent tools' part loader (loadPart.ts): a part that fails to import says which part it was, and the
// browser's own reason stays with it, so the bridge can report it once and stop. DOM-free.
//
// Run: cd web && npx tsx src/features/mcp/loadPart.check.ts

import { loadPart, ToolsLoadError } from "./loadPart.ts";

let failures = 0;
function check(label: string, ok: boolean): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
}

async function main(): Promise<void> {
  const value = await loadPart("tools", async () => ({ n: 1 }));
  check("a part that loads gives its module", value.n === 1);

  const reason = new TypeError("Importing a module script failed.");
  let caught: unknown = null;
  try {
    await loadPart("../agents/prompt.ts", () => Promise.reject(reason));
  } catch (err) {
    caught = err;
  }
  check("a failed part throws a ToolsLoadError", caught instanceof ToolsLoadError);
  check("the error names the part that failed", caught instanceof ToolsLoadError && caught.module === "../agents/prompt.ts");
  check("the browser's reason is kept as the cause", caught instanceof ToolsLoadError && caught.cause === reason);
  check("the message is the browser's", caught instanceof Error && caught.message === "Importing a module script failed.");

  if (failures > 0) {
    console.log(`${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("all loadPart checks pass");
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
