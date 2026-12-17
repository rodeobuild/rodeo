//! dxfJohab.ts in Rust: Johab (Microsoft code page 1361, the Korean two-byte code that `\M+4XXXX` escapes carry, and the
//! code page a DXF names as ANSI_1361). The Hangul area is computed here, step for step. The symbol and hanja areas (leads
//! 0xD9 to 0xDE and 0xE0 to 0xF9) are KS X 1001 cells: each becomes its EUC-KR bytes, which codepage.rs's EUC-KR table
//! reads where the engines agree; a code the table does not give is handed to the TypeScript.

use crate::codepage::{decode, Codec};
use rodeo_format::wasm::to_typescript;

/// The initial consonant codes (2 to 20) in the order of the Hangul syllables.
const CHO: [u32; 19] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
/// The vowel codes (3 to 29, skipping the fills) in the order of the Hangul syllables.
const JUNG: [u32; 21] = [3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15, 18, 19, 20, 21, 22, 23, 26, 27, 28, 29];
/// The final consonant codes, where 1 is none, in the order of the Hangul syllables.
const JONG: [u32; 28] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29];
/// The compatibility jamo a lone initial consonant code stands for, in CHO order.
const INITIAL_JAMO: [u32; 19] = [0x3131, 0x3132, 0x3134, 0x3137, 0x3138, 0x3139, 0x3141, 0x3142, 0x3143, 0x3145, 0x3146, 0x3147, 0x3148, 0x3149, 0x314a, 0x314b, 0x314c, 0x314d, 0x314e];
/// The compatibility jamo a lone vowel code stands for, in JUNG order.
const VOWEL_JAMO: [u32; 21] = [0x314f, 0x3150, 0x3151, 0x3152, 0x3153, 0x3154, 0x3155, 0x3156, 0x3157, 0x3158, 0x3159, 0x315a, 0x315b, 0x315c, 0x315d, 0x315e, 0x315f, 0x3160, 0x3161, 0x3162, 0x3163];
/// The final consonant codes that have a lone jamo (every final but 1), in their order.
const FINAL_CODES: [u32; 27] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29];
const FINAL_JAMO: [u32; 27] = [0x3131, 0x3132, 0x3133, 0x3134, 0x3135, 0x3136, 0x3137, 0x3139, 0x313a, 0x313b, 0x313c, 0x313d, 0x313e, 0x313f, 0x3140, 0x3141, 0x3142, 0x3144, 0x3145, 0x3146, 0x3147, 0x3148, 0x314a, 0x314b, 0x314c, 0x314d, 0x314e];

/// The fields of a Hangul code (initial, vowel, final) as the syllable or jamo they name, or None when they name none.
fn hangul_at(code: u32) -> Option<u32> {
    let c = (code >> 10) & 31;
    let j = (code >> 5) & 31;
    let f = code & 31;
    let cho = CHO.iter().position(|&x| x == c);
    let jung = JUNG.iter().position(|&x| x == j);
    let jong = JONG.iter().position(|&x| x == f);
    if let (Some(cho), Some(jung), Some(jong)) = (cho, jung, jong) {
        return Some(0xac00 + (cho as u32 * 21 + jung as u32) * 28 + jong as u32);
    }
    if c == 1 && j == 2 && f == 1 {
        return Some(0x3000);
    }
    if c == 1 && j == 2 {
        return FINAL_CODES.iter().position(|&x| x == f).map(|k| FINAL_JAMO[k]);
    }
    if let (Some(cho), true, true) = (cho, j == 2, f == 1) {
        return Some(INITIAL_JAMO[cho]);
    }
    if let (true, Some(jung), true) = (c == 1, jung, f == 1) {
        return Some(VOWEL_JAMO[jung]);
    }
    None
}

/// The EUC-KR bytes of a symbol or hanja code (dxfJohab.ts's eucBytes): the lead's row pair from its first KS X 1001 row,
/// then the cell. None for a trail that is not one of the 188 cells.
fn euc_bytes(lead: u32, trail: u32) -> Option<[u8; 2]> {
    let cell = match trail {
        0x31..=0x7e => trail - 0x31,
        0x91..=0xfe => 78 + (trail - 0x91),
        _ => return None,
    };
    if (0xd9..=0xde).contains(&lead) {
        Some([(0xa1 + 2 * (lead - 0xd9) + cell / 94) as u8, (0xa1 + cell % 94) as u8])
    } else if (0xe0..=0xf9).contains(&lead) {
        Some([(0xca + 2 * (lead - 0xe0) + cell / 94) as u8, (0xa1 + cell % 94) as u8])
    } else {
        None
    }
}

/// johabChar: the character a two-byte Johab code names, None when it names none. A symbol or hanja code is its EUC-KR
/// bytes read by codepage.rs's EUC-KR table, where that table gives a character; a code the table does not give is
/// handed to the TypeScript, whose engine decides.
pub fn johab_char(lead: u32, trail: u32) -> Result<Option<String>, String> {
    if !(0x80..=0xfe).contains(&lead) {
        return Ok(None);
    }
    if lead <= 0xd3 {
        if trail < 0x31 {
            return Ok(None);
        }
        return Ok(hangul_at((lead << 8) | trail).and_then(char::from_u32).map(String::from));
    }
    if lead == 0xda && (0xa1..=0xd3).contains(&trail) {
        // KS X 1001's row 4 is the Hangul jamo, which Johab codes in the Hangul area: not symbols here
        return Ok(None);
    }
    match (lead << 8) | trail {
        0xd9e6 => return Ok(Some("€".to_string())),
        0xd9e7 => return Ok(Some("®".to_string())),
        _ => {}
    }
    match euc_bytes(lead, trail) {
        Some(eb) => match decode(Codec::Multi(2), &eb) {
            Some(s) if !s.is_empty() => Ok(Some(s)),
            _ => Err(to_typescript("a Johab symbol or hanja code the EUC-KR table does not give here")),
        },
        None => Ok(None),
    }
}

/// JohabDecoder: a stream of Johab text, decoded as TextDecoder does. A two-byte code split between two pieces is held
/// until its second byte comes; a lead that names no character with its trail is one U+FFFD, and the trail is read
/// again as the next byte.
#[derive(Default)]
pub struct JohabDecoder {
    pending: Option<u32>,
}

impl JohabDecoder {
    pub fn decode(&mut self, bytes: &[u8], stream: bool) -> Result<String, String> {
        let mut out = String::new();
        let mut i = 0;
        if let Some(lead) = self.pending {
            if bytes.is_empty() {
                return Ok(if stream { String::new() } else { self.flush() });
            }
            self.pending = None;
            match johab_char(lead, bytes[0] as u32)? {
                None => out.push('\u{fffd}'),
                Some(ch) => {
                    out.push_str(&ch);
                    i = 1;
                }
            }
        }
        while i < bytes.len() {
            let b = bytes[i] as u32;
            if b < 0x80 {
                out.push(b as u8 as char);
                i += 1;
            } else if i + 1 < bytes.len() {
                match johab_char(b, bytes[i + 1] as u32)? {
                    None => {
                        out.push('\u{fffd}');
                        i += 1;
                    }
                    Some(ch) => {
                        out.push_str(&ch);
                        i += 2;
                    }
                }
            } else {
                self.pending = Some(b);
                i += 1;
            }
        }
        if !stream && self.pending.is_some() {
            out.push_str(&self.flush());
        }
        Ok(out)
    }

    /// The held lead byte, if any, as U+FFFD: the text ended in the middle of a code.
    fn flush(&mut self) -> String {
        match self.pending.take() {
            Some(_) => "\u{fffd}".to_string(),
            None => String::new(),
        }
    }
}
