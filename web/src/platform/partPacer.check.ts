// Checks how a large file's parts are sized (api.ts's partPacer): the largest part (8 MB) on a quick line, halved
// after a slow part down to 256 KB, raised again once the line is quick, and a short last part does not raise it.
// Run from web/: node --import tsx src/platform/partPacer.check.ts
import { partPacer } from "./api.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const MB = 1024 * 1024;
const p = partPacer();
check(p.size() === 8 * MB, "a file starts in 8 MB parts");
p.took(8 * MB, 2000);
check(p.size() === 8 * MB, "a quick part keeps the largest size");
p.took(8 * MB, 30_000);
check(p.size() === 4 * MB, "a slow part (30 s) halves the next part");
p.took(4 * MB, 30_000);
p.took(2 * MB, 30_000);
p.took(MB, 30_000);
p.took(512 * 1024, 30_000);
p.took(256 * 1024, 30_000);
check(p.size() === 256 * 1024, "slow parts go down to 256 KB and no lower");
p.took(256 * 1024, 1000);
check(p.size() === 512 * 1024, "a quick part of the current size raises the next one");
p.took(100 * 1024, 1000);
check(p.size() === 512 * 1024, "a quick short part (less than the size) does not raise it");
for (let i = 0; i < 10; i++) p.took(p.size(), 1000);
check(p.size() === 8 * MB, "back to 8 MB on a quick line, and no higher");

console.log(failures === 0 ? "\nall partPacer checks passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
