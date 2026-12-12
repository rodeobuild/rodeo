//! info.ts's isRevitBytes, step for step: an OLE compound file (its eight signature bytes) whose directory, from byte 512
//! on, names the stream "BasicFileInfo" (in UTF-16LE). Returns the same yes or no as the TypeScript.

/// The compound file signature every OLE2 file starts with.
const COMPOUND_SIGNATURE: [u8; 8] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/// "BasicFileInfo" in UTF-16LE.
const BASIC_FILE_INFO: [u8; 26] = [
    0x42, 0x00, 0x61, 0x00, 0x73, 0x00, 0x69, 0x00, 0x63, 0x00, 0x46, 0x00, 0x69, 0x00, 0x6c, 0x00, 0x65, 0x00, 0x49, 0x00, 0x6e, 0x00, 0x66, 0x00, 0x6f, 0x00,
];

pub fn is_revit_bytes(bytes: &[u8]) -> bool {
    if bytes.len() < 512 || bytes[..8] != COMPOUND_SIGNATURE {
        return false;
    }
    let needle = &BASIC_FILE_INFO;
    let first = needle[0];
    let n = needle.len();
    // the TypeScript's `i + n <= bytes.length` from i = 512
    if bytes.len() < 512 + n {
        return false;
    }
    let last = bytes.len() - n;
    let mut i = 512;
    while i <= last {
        if bytes[i] == first && bytes[i..i + n] == needle[..] {
            return true;
        }
        i += 1;
    }
    false
}
