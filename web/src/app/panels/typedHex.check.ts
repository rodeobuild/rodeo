// Checks typedHex, which reads a hex colour typed into the colour popover's search box.
import { typedHex } from "./typedHex.ts";

let failed = 0;
function expect(name: string, got: unknown, want: unknown): void {
  if (got !== want) {
    failed++;
    console.log(`FAIL ${name}: got ${String(got)}, want ${String(want)}`);
  }
}

expect("with hash", typedHex("#e9c46a"), "#e9c46a");
expect("without hash", typedHex("E9C46A"), "#e9c46a");
expect("short", typedHex("#fa0"), "#ffaa00");
expect("spaces", typedHex("  #0af "), "#00aaff");
expect("a name is not a colour", typedHex("red"), null);
expect("five digits", typedHex("#12345"), null);
expect("not hex digits", typedHex("#gg0000"), null);
expect("empty", typedHex(""), null);
if (failed) process.exit(1);
console.log("typedHex ok");
