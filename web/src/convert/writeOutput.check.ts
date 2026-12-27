// Checks how the converter writes its output file (writeOutput.ts): a write that fails leaves the file that was
// there as it was, and a link is written through, not replaced. Under Node: npx tsx src/convert/writeOutput.check.ts
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeOutput } from "./writeOutput.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (ok) console.log(`ok   ${what}`);
  else {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const dir = mkdtempSync(join(tmpdir(), "rodeo-out-"));
try {
  const out = join(dir, "plan.dxf");
  writeFileSync(out, "the drawing before");
  await writeOutput(out, new TextEncoder().encode("the new drawing"));
  check(readFileSync(out, "utf8") === "the new drawing", "the output is replaced by the new bytes");
  check(readdirSync(dir).join() === "plan.dxf", "no temporary file is left beside it");

  // a folder that takes no new files: the write fails, and the file that was there stays as it was
  writeFileSync(out, "the drawing before");
  chmodSync(dir, 0o555);
  let failed = false;
  try {
    await writeOutput(out, new TextEncoder().encode("the new drawing"));
  } catch {
    failed = true;
  } finally {
    chmodSync(dir, 0o755);
  }
  check(failed, "a write into a folder that takes no new file reports the failure");
  check(readFileSync(out, "utf8") === "the drawing before", "the file that was there is kept whole after a failed write");

  // a link to the output: the file it names is written, and the link stays a link
  const real = join(dir, "real.dxf");
  const link = join(dir, "link.dxf");
  writeFileSync(real, "old");
  symlinkSync(real, link);
  await writeOutput(link, new TextEncoder().encode("through the link"));
  check(readFileSync(real, "utf8") === "through the link", "the file a link names is the one written");
  check(existsSync(link) && readFileSync(link, "utf8") === "through the link", "the link is still there and reads the new bytes");
} finally {
  chmodSync(dir, 0o755);
  rmSync(dir, { recursive: true, force: true });
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all writeOutput checks passed");
