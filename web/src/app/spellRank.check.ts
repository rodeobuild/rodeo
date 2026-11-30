// Suggestions are ordered by how near they are to the word. Run from web/: npx tsx src/app/spellRank.check.ts
import { closestFirst, editDistance } from "./spellRank.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

check(editDistance("Kitchn", "Kitchen") === 1, "a missing letter is one edit");
check(editDistance("Kitchn", "Kitten") === 2, "Kitten is two edits from Kitchn");
check(editDistance("teh", "the") === 1, "a swap is one edit");
check(closestFirst("Kitchn", ["Kitten", "Kitchen", "Kitchens"])[0] === "Kitchen", "Kitchen ranks before Kitten");
check(closestFirst("x", ["ab", "ac"]).join() === "ab,ac", "ties keep the dictionary's order");
process.exit(failures ? 1 : 0);
