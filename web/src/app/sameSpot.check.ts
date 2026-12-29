// Checks which of two solids in the same place is drawn behind (sameSpot.ts). Run from web/:
//   npx tsx src/app/sameSpot.check.ts

import { behindGroups, type PlacedRuns } from "./sameSpot.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const group = (runs: readonly { obj: number; order: number; box: readonly number[] }[]): PlacedRuns => ({
  obj: (r) => runs[r].obj,
  order: runs.map((r) => r.order),
  boxes: runs.flatMap((r) => r.box),
});
const behind = (...groups: PlacedRuns[]): string => [...behindGroups(groups)].sort().join(",");

const top = [-342.9, -342.9, 1048, 342.9, 342.9, 1054];
check(behind(group([{ obj: 1, order: 3, box: top }]), group([{ obj: 1, order: 5, box: top }])) === "0", "the earlier of two solids in one place goes behind");
check(behind(group([{ obj: 1, order: 5, box: top }]), group([{ obj: 1, order: 3, box: top }])) === "1", "whichever group comes first");
check(behind(group([{ obj: 1, order: 3, box: top }]), group([{ obj: 1, order: 5, box: top.map((v) => v + 1e-9) }])) === "0", "boxes a rounding apart are the same place");
check(behind(group([{ obj: 1, order: 3, box: top }]), group([{ obj: 1, order: 5, box: [...top.slice(0, 5), 1056] }])) === "", "a taller solid is not in the same place");
check(behind(group([{ obj: 1, order: 3, box: top }]), group([{ obj: 2, order: 5, box: top }])) === "", "nor is another object's");
check(behind(group([{ obj: 1, order: 3, box: top }, { obj: 1, order: 5, box: top }])) === "", "two in one group look the same, so neither moves");
check(behind(group([{ obj: 1, order: 1, box: top }]), group([{ obj: 1, order: 2, box: top }]), group([{ obj: 1, order: 3, box: top }])) === "0,1", "of three, the last shows");

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
