//! info.ts's isRevitBytes, step for step, on what the TypeScript hands over: the compound file's header (its first 512
//! bytes) and the directory sectors it read, in chain order. The answer is whether the root has a stream named
//! "BasicFileInfo" (a root-level entry reached from the root's child through the siblings, as cfb.ts's walk reaches it).

/// The compound file signature every OLE2 file starts with.
const COMPOUND_SIGNATURE: [u8; 8] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/// "BasicFileInfo" as UTF-16 code units.
const BASIC_FILE_INFO: [u16; 13] = [0x42, 0x61, 0x73, 0x69, 0x63, 0x46, 0x69, 0x6c, 0x65, 0x49, 0x6e, 0x66, 0x6f];

const NONE: u32 = 0xffff_ffff;

fn u16le(b: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([b[at], b[at + 1]])
}

fn u32le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

/// Whether the 128-byte directory entry at `at` is named "BasicFileInfo": its name length with the null is 28 bytes
/// (cfb.ts reads 26 bytes of name, 13 units), and the units match.
fn is_basic_file_info(dir: &[u8], at: usize) -> bool {
    u16le(dir, at + 0x40) == 28 && BASIC_FILE_INFO.iter().enumerate().all(|(k, &unit)| u16le(dir, at + 2 * k) == unit)
}

pub fn is_revit_bytes(header: &[u8], dir: &[u8]) -> bool {
    if header.len() < 512 || header[..8] != COMPOUND_SIGNATURE {
        return false;
    }
    let count = dir.len() / 128;
    if count == 0 || dir[0x42] != 5 {
        return false;
    }
    let mut visited = vec![false; count];
    // the root's children: the siblings tree from its child (left and right); a storage's children are not root-level
    let mut stack = vec![u32le(dir, 0x4c)];
    while let Some(i) = stack.pop() {
        if i == NONE || i as usize >= count || visited[i as usize] {
            continue;
        }
        visited[i as usize] = true;
        let at = i as usize * 128;
        stack.push(u32le(dir, at + 0x44));
        stack.push(u32le(dir, at + 0x48));
        if dir[at + 0x42] == 2 && is_basic_file_info(dir, at) {
            return true;
        }
    }
    false
}
