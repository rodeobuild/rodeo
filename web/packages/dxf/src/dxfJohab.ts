// Johab (Microsoft code page 1361, KS X 1001 Annex 3), the Korean two-byte code that a DXF names as ANSI_1361 in
// $DWGCODEPAGE and that `\M+4XXXX` escapes carry. A Johab code is 16 bits, lead byte then trail byte, and a
// lead of 0x80 or more starts one. Three areas, each read by its own rule:
//   - Hangul (leads 0x84 to 0xD3): a code is three 5-bit fields, the initial consonant (bits 14 to 10), the
//     vowel (9 to 5) and the final consonant (4 to 0). Fields that hold a valid index make a syllable. An initial
//     of 1 and a vowel of 2 are fills, and a final of 1 is none: a code with fills is a compatibility jamo
//     (U+3131 to U+318E) or the ideographic space (U+3000). Every other field combination is not a character.
//   - Symbols (leads 0xD9 to 0xDE) and hanja (leads 0xE0 to 0xF9): the cell arithmetic of KS X 1001, so a code
//     becomes its EUC-KR bytes and TextDecoder("euc-kr") reads it. Two symbol cells TextDecoder does not map are
//     given here, and KS X 1001's jamo row is left to the Hangul area.
// Proved against Python's johab codec over every two-byte code: dxfJohab.check.ts compares a digest of the output.

/** The initial consonant codes (2 to 20) in the order of the Hangul syllables: 19 of them. */
const CHO = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
/** The vowel codes (3 to 29, skipping the fills) in the order of the Hangul syllables: 21 of them. */
const JUNG = [3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15, 18, 19, 20, 21, 22, 23, 26, 27, 28, 29];
/** The final consonant codes, where 1 is none, in the order of the Hangul syllables: 28 of them. */
const JONG = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29];

/** The compatibility jamo a lone initial consonant code stands for, in CHO order. */
const INITIAL_JAMO = [0x3131, 0x3132, 0x3134, 0x3137, 0x3138, 0x3139, 0x3141, 0x3142, 0x3143, 0x3145, 0x3146, 0x3147, 0x3148, 0x3149, 0x314a, 0x314b, 0x314c, 0x314d, 0x314e];
/** The compatibility jamo a lone vowel code stands for, in JUNG order. */
const VOWEL_JAMO = [0x314f, 0x3150, 0x3151, 0x3152, 0x3153, 0x3154, 0x3155, 0x3156, 0x3157, 0x3158, 0x3159, 0x315a, 0x315b, 0x315c, 0x315d, 0x315e, 0x315f, 0x3160, 0x3161, 0x3162, 0x3163];
/** The compatibility jamo a lone final consonant code stands for: the final codes except 1 (none), in their order. */
const FINAL_CODES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29];
const FINAL_JAMO = [0x3131, 0x3132, 0x3133, 0x3134, 0x3135, 0x3136, 0x3137, 0x3139, 0x313a, 0x313b, 0x313c, 0x313d, 0x313e, 0x313f, 0x3140, 0x3141, 0x3142, 0x3144, 0x3145, 0x3146, 0x3147, 0x3148, 0x314a, 0x314b, 0x314c, 0x314d, 0x314e];

/**
 * The character of a Johab code whose fields are a syllable or a jamo, as its code point, or null when the fields
 * name none. The fields are bits 14 to 10 (initial), 9 to 5 (vowel) and 4 to 0 (final).
 */
function hangulAt(code: number): number | null {
  const c = (code >> 10) & 31;
  const j = (code >> 5) & 31;
  const f = code & 31;
  const cho = CHO.indexOf(c);
  const jung = JUNG.indexOf(j);
  const jong = JONG.indexOf(f);
  if (cho >= 0 && jung >= 0 && jong >= 0) return 0xac00 + (cho * 21 + jung) * 28 + jong;
  if (c === 1 && j === 2 && f === 1) return 0x3000;
  if (c === 1 && j === 2) {
    const k = FINAL_CODES.indexOf(f);
    return k >= 0 ? FINAL_JAMO[k] : null;
  }
  if (cho >= 0 && j === 2 && f === 1) return INITIAL_JAMO[cho];
  if (c === 1 && jung >= 0 && f === 1) return VOWEL_JAMO[jung];
  return null;
}

/**
 * The index of a symbol or hanja trail byte among the 188 cells of a lead's two KS X 1001 rows: 0x31 to 0x7E are
 * cells 0 to 77 and 0x91 to 0xFE are cells 78 to 187. Null for any other trail byte.
 */
function cellOf(trail: number): number | null {
  if (trail >= 0x31 && trail <= 0x7e) return trail - 0x31;
  if (trail >= 0x91 && trail <= 0xfe) return 78 + (trail - 0x91);
  return null;
}

/** The EUC-KR bytes of a symbol or hanja code: the lead's row pair from its first KS X 1001 row, then the cell. */
function eucBytes(lead: number, trail: number): Uint8Array | null {
  const cell = cellOf(trail);
  if (cell === null) return null;
  if (lead >= 0xd9 && lead <= 0xde) return Uint8Array.of(0xa1 + 2 * (lead - 0xd9) + Math.floor(cell / 94), 0xa1 + (cell % 94));
  if (lead >= 0xe0 && lead <= 0xf9) return Uint8Array.of(0xca + 2 * (lead - 0xe0) + Math.floor(cell / 94), 0xa1 + (cell % 94));
  return null;
}

/**
 * Two symbols whose KS X 1001 cells TextDecoder's EUC-KR index leaves unmapped: A2E6 (the euro sign) and A2E7 (the
 * registered sign), which KS X 1001:2002 has and Python's euc_kr codec reads. They are Johab D9E6 and D9E7.
 */
const SYMBOL_OVERRIDES: ReadonlyMap<number, string> = new Map([
  [0xd9e6, "€"],
  [0xd9e7, "®"],
]);

const eucDecoder = new TextDecoder("euc-kr");
const symbolCache = new Map<number, string | null>();

/**
 * The character a two-byte Johab code names, or null when the code names none: a Hangul field combination with no
 * character, a symbol cell that is not a character here, or a lead byte outside the three areas.
 */
export function johabChar(lead: number, trail: number): string | null {
  if (lead < 0x80 || lead > 0xfe) return null;
  if (lead <= 0xd3) {
    const cp = trail >= 0x31 ? hangulAt((lead << 8) | trail) : null;
    return cp === null ? null : String.fromCodePoint(cp);
  }
  const key = (lead << 8) | trail;
  const hit = symbolCache.get(key);
  if (hit !== undefined) return hit;
  let out: string | null = null;
  if (lead === 0xda && trail >= 0xa1 && trail <= 0xd3) {
    // KS X 1001's row 4 (A4A1 to A4D3) is the Hangul jamo, which Johab codes in the Hangul area: not symbols here
    out = null;
  } else if (SYMBOL_OVERRIDES.has(key)) {
    out = SYMBOL_OVERRIDES.get(key) ?? null;
  } else {
    const bytes = eucBytes(lead, trail);
    if (bytes) {
      const text = eucDecoder.decode(bytes);
      out = text === "" || text.includes("�") ? null : text;
    }
  }
  symbolCache.set(key, out);
  return out;
}

/**
 * A stream of Johab text, decoded as TextDecoder does: a two-byte code split between two pieces is held until its
 * second byte comes. A lead that names no character with its trail is one U+FFFD, and the trail is read again as
 * the next byte, so a newline after a bad lead is kept. ASCII bytes are ASCII.
 */
export class JohabDecoder {
  private pending = -1;

  decode(input?: Uint8Array, options?: { stream?: boolean }): string {
    const bytes = input ?? new Uint8Array(0);
    const stream = options?.stream === true;
    let out = "";
    let i = 0;
    if (this.pending >= 0) {
      if (bytes.length === 0) return stream ? "" : this.flush();
      const lead = this.pending;
      this.pending = -1;
      const ch = johabChar(lead, bytes[0]);
      if (ch === null) {
        out += "�";
      } else {
        out += ch;
        i = 1;
      }
    }
    while (i < bytes.length) {
      const b = bytes[i];
      if (b < 0x80) {
        out += String.fromCharCode(b);
        i++;
      } else if (i + 1 < bytes.length) {
        const ch = johabChar(b, bytes[i + 1]);
        if (ch === null) {
          out += "�";
          i++;
        } else {
          out += ch;
          i += 2;
        }
      } else {
        this.pending = b;
        i++;
      }
    }
    if (!stream && this.pending >= 0) out += this.flush();
    return out;
  }

  /** The held lead byte, if any, as U+FFFD: the text ended in the middle of a code. */
  private flush(): string {
    if (this.pending < 0) return "";
    this.pending = -1;
    return "�";
  }
}

/** A whole Johab text (ANSI_1361). */
export function johabText(bytes: Uint8Array): string {
  return new JohabDecoder().decode(bytes);
}
