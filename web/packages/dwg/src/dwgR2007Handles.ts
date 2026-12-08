// The handle stream of the R2007 (AC1021) header section. From R2007 the header's object handles (CLAYER,
// TEXTSTYLE, the table controls, the dictionaries and so on) are not in the data stream the header reader
// walks (read.ts `readHeader`); they are in a stream of their own, after the data stream. Its place, found
// on the public AC1021 files (see docs/formats/dwg.md): the section's data stream is sized in bits by an RL
// right after the section's size, and its last bit is the string stream's flag. The handle stream begins on
// the bit after that flag. Each handle is written as the object handle references are (the H form: a form
// byte with its kind in the high nibble and a byte count in the low one, then that many big-endian bytes),
// in the order the header's list gives them, with HANDSEED left in the data stream. What follows the last handle, up to
// the content's end, is not read: a pad to the byte and then 9 or 10 bytes that no open reader explains (docs/formats/dwg.md,
// the handle stream line and its Open question).

import { headerItemsFor } from "./dwgHeader.ts";

/** The header section starts with a 16-byte sentinel and then its size (RL); in R2007 the data stream's size (RL) follows. */
const DATA_SIZE_BIT = (16 + 4) * 8;

/** R2007's version code, as read.ts and dwgHeader.ts give it. */
const R2007 = 1021;

export interface R2007HeaderHandles {
  /** each handle variable by ODA's name, as the header lists it (CPSNID for CPSNID_IF_CEPSNTYPE_3) */
  readonly handles: ReadonlyMap<string, number>;
  /** the bit where the handle stream starts (the bit after the data stream's flag bit) */
  readonly start: number;
  /** the bit where the last handle ends */
  readonly end: number;
  /**
   * how many handles were relative (codes 6, 8, 0xA and 0xC), which are left out of `handles`: a relative handle counts
   * from the object that holds it, and the header is no object, so what it would point at is not known (none of the
   * public files has one)
   */
  readonly relative: number;
}

/** A plain bit reader over the header section, MSB first as the DWG bit streams are. */
class HandleBits {
  constructor(
    private readonly buf: Uint8Array,
    public pos: number,
  ) {}

  bit(): number {
    const p = this.pos++;
    if (p >> 3 >= this.buf.length) throw new Error("the handle stream runs past the header");
    return (this.buf[p >> 3] >> (7 - (p & 7))) & 1;
  }

  byte(): number {
    let v = 0;
    for (let k = 0; k < 8; k++) v = v * 2 + this.bit();
    return v;
  }

  /** RL, little endian, for the data stream's size in bits */
  rl(): number {
    let v = 0;
    for (let k = 0; k < 4; k++) v += this.byte() * 256 ** k;
    return v;
  }
}

/**
 * The handle variables of a header section from R2007 on (its bytes from the sentinel, as read.ts's `headerOf` gets
 * them), read from the handle stream. `cepsnType` is CEPSNTYPE from the data stream: CPSNID is in the stream only
 * when it is 3. `version` picks the header's list (R2007's by default) and `dataSizeBit` is where the data stream's
 * size is (bit 160 in R2007; a later file with an extra RL before it has it 32 bits on). Throws when the stream runs
 * past the section.
 */
export function r2007HeaderHandles(sec: Uint8Array, cepsnType: number | undefined, version = R2007, dataSizeBit = DATA_SIZE_BIT): R2007HeaderHandles {
  const r = new HandleBits(sec, dataSizeBit);
  const dataBits = r.rl();
  // the string stream's flag is the data stream's last bit, and the handles begin on the bit after it
  const start = dataSizeBit + dataBits;
  const s = new HandleBits(sec, start);
  const handles = new Map<string, number>();
  let relative = 0;
  for (const item of headerItemsFor(version)) {
    if (item.kind !== "H" || item.name === "HANDSEED") continue;
    if (item.name === "CPSNID_IF_CEPSNTYPE_3" && cepsnType !== 3) continue;
    const form = s.byte();
    const code = form >> 4;
    let n = 0;
    for (let k = form & 0x0f; k > 0; k--) n = n * 256 + s.byte();
    if (code > 5) {
      if (code !== 6 && code !== 8 && code !== 0xa && code !== 0xc) throw new Error(`a header handle (${item.name}) has an unknown code ${code}`);
      relative++;
      continue;
    }
    handles.set(item.name === "CPSNID_IF_CEPSNTYPE_3" ? "CPSNID" : item.name, n);
  }
  return { handles, start, end: s.pos, relative };
}
