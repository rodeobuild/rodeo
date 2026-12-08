// Checks the Johab decoder under Node. Run from web/:
//   npx tsx packages/dxf/src/dxfJohab.check.ts
// The proof is over every two-byte Johab code: the decoder's output for each is serialised as one line ("code:cp,cp",
// hex, ascending, with the 128 single bytes first), and the digest of those lines is compared with the digest of
// Python's johab codec over the same codes (the generator is kept in the openvwx scratch folder, johab_digest.py). Invalid
// codes have no line on either side, so an extra or a missing code also fails. The other checks read Johab text
// built here: its Hangul, its symbols and hanja, a stream split at every byte, and a bad lead before a newline.

import { createHash } from "node:crypto";
import { JohabDecoder, johabChar, johabText } from "./dxfJohab.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The digest and count of Python's johab codec over every two-byte code it decodes (johab_digest.py, Python 3.14). */
const PYTHON_COUNT = 17065;
const PYTHON_DIGEST = "138c05a1e5bed33295e3c3507be456f13c06985c01e7cdb89591a5b618b35358";

{
  const lines: string[] = [];
  for (let b = 0; b < 0x80; b++) lines.push(`${b.toString(16).padStart(4, "0")}:${b.toString(16)}`);
  let count = 0;
  const trails: number[] = [];
  for (let t = 0x31; t <= 0x7e; t++) trails.push(t);
  for (let t = 0x81; t <= 0xfe; t++) trails.push(t);
  for (let lead = 0x81; lead <= 0xfe; lead++) {
    for (const trail of trails) {
      const s = johabChar(lead, trail);
      if (s === null) continue;
      count++;
      const cps = [...s].map((c) => (c.codePointAt(0) ?? 0).toString(16));
      lines.push(`${((lead << 8) | trail).toString(16).padStart(4, "0")}:${cps.join(",")}`);
    }
  }
  const digest = createHash("sha256").update(lines.join("\n") + "\n").digest("hex");
  check(count === PYTHON_COUNT, `Johab has ${count} two-byte codes that name a character, as Python's codec has ${PYTHON_COUNT}`);
  check(digest === PYTHON_DIGEST, `every Johab code decodes as Python's johab codec does (digest ${digest.slice(0, 16)}…, Python ${PYTHON_DIGEST.slice(0, 16)}…)`);
}

{
  // the Hangul area: 19 initials, 21 vowels and 28 finals (none included) make 11,172 syllables, and 가 and 한 read as theirs
  let syllables = 0;
  for (let lead = 0x84; lead <= 0xd3; lead++) {
    for (let trail = 0x31; trail <= 0xfe; trail++) {
      const s = johabChar(lead, trail);
      if (s !== null && s.length === 1 && s.charCodeAt(0) >= 0xac00 && s.charCodeAt(0) <= 0xd7a3) syllables++;
    }
  }
  check(syllables === 11172, `the Hangul area holds all 11,172 syllables (${syllables})`);
  check(johabText(Uint8Array.of(0x88, 0x61)) === "가" && johabText(Uint8Array.of(0xd0, 0x65)) === "한", "Johab 8861 reads as 가 and D065 as 한");
}

{
  // sample text from Python's johab encoder: 한국어 漢字 ㄱ ㅏ ㅎ, the euro and registered signs, a fullwidth space
  const cases: [string, number[]][] = [
    ["한국어", [0xd0, 0x65, 0x8a, 0x82, 0xb4, 0xe1]],
    ["漢字", [0xf7, 0xd3, 0xf1, 0xae]],
    ["ㄱㅏㅎ", [0x88, 0x41, 0x84, 0x61, 0xd0, 0x41]],
    ["€®", [0xd9, 0xe6, 0xd9, 0xe7]],
    ["　ＡＢ", [0xd9, 0x31, 0xda, 0x51, 0xda, 0x52]],
    ["㈜①", [0xd9, 0xdf, 0xdc, 0xe7]],
  ];
  for (const [want, bytes] of cases) {
    const got = johabText(Uint8Array.of(...bytes));
    check(got === want, `Johab ${bytes.map((b) => b.toString(16).padStart(2, "0")).join("")} reads as ${want} (${JSON.stringify(got)})`);
  }
}

{
  // a text split at every byte, held between the pieces as TextDecoder holds a multibyte code
  const bytes = Uint8Array.of(0x41, 0xd0, 0x65, 0x8a, 0x82, 0x42, 0xd9, 0xe6, 0x43);
  const whole = johabText(bytes);
  let split = true;
  for (let cut = 0; cut <= bytes.length; cut++) {
    const d = new JohabDecoder();
    const got = d.decode(bytes.subarray(0, cut), { stream: true }) + d.decode(bytes.subarray(cut));
    if (got !== whole) split = false;
  }
  check(split && whole === "A한국B€C", `a Johab text cut into two pieces at every byte reads as one (${whole})`);
}

{
  // a lead that names no character is one U+FFFD, and the byte after it is read again: a newline is kept
  const bytes = Uint8Array.of(0x84, 0x0a, 0x41, 0xff, 0x0a);
  const got = johabText(bytes);
  check(got === "�\nA�\n", `a bad lead is one replacement, and the byte after it is read again (${JSON.stringify(got)})`);
  check(johabText(Uint8Array.of(0xd0)) === "�", "a text that ends after a lead ends in one replacement");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
