//! c4dWalk.ts: the HyperFile chunk tree of a Cinema 4D scene, read from the bytes. The nodes live in one list
//! (`Walk::nodes`, index 0 the root) so the tree needs no references; each node lists its items and its children in
//! the order the file has them, which the readers depend on (a colour is the three items after its key).

use rodeo_format::js;

/// the byte offset the walk starts from: the first START in the header (the release number is not a tag)
pub const WALK_START: usize = 13;

/// One value in a chunk, in the order it is in the file (`at` is its byte offset).
#[derive(Clone, Debug)]
pub enum Item {
    I32 { value: i32, at: usize },
    F64 { value: f64, at: usize },
    Vec3 { value: [f64; 3], at: usize },
    Matrix { at: usize },
    Str { text: String, at: usize },
    Blob { length: usize, at: usize },
    Time { at: usize },
    Fixed { at: usize },
    Array(ArrayInfo),
}

/// An array's count, element size and where its data starts.
#[derive(Clone, Copy, Debug)]
pub struct ArrayInfo {
    pub count: usize,
    pub element_size: usize,
    pub data_at: usize,
    pub at: usize,
}

#[derive(Clone, Debug)]
pub struct Node {
    pub id: u32,
    pub at: usize,
    pub items: Vec<Item>,
    pub children: Vec<usize>,
}

pub struct Walk {
    pub nodes: Vec<Node>,
    /// the index of the root node
    pub root: usize,
    /// the byte offset the walk stopped at (the file length when it reached the end)
    pub end: usize,
    /// START chunks still open at the end (0 when the file is balanced)
    pub open_at_end: usize,
}

/// C4dWalkError: a message and the byte it is at.
#[derive(Debug)]
pub struct WalkError {
    pub message: String,
    pub at: usize,
}

fn fail(message: String, at: usize) -> WalkError {
    WalkError { message, at }
}

fn need(len: usize, o: usize, n: u64, what: &str) -> Result<(), WalkError> {
    if o as u64 + n > len as u64 {
        return Err(fail(format!("{what} runs past the end of the file"), o));
    }
    Ok(())
}

fn u32_at(b: &[u8], o: usize) -> u32 {
    u32::from_be_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

/// getInt32 big-endian at `o` (4 bytes present)
pub fn i32_at(b: &[u8], o: usize) -> i32 {
    i32::from_be_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

/// getFloat64 big-endian at `o` (8 bytes present)
pub fn f64_at(b: &[u8], o: usize) -> f64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&b[o..o + 8]);
    f64::from_bits(u64::from_be_bytes(a))
}

/// The bytes of a fixed value after its tag (`FIXED` in c4dWalk.ts), None for a tag that has none.
fn fixed_size(t: u8) -> Option<usize> {
    Some(match t {
        0x0b | 0x0c | 0x15 => 1,
        0x0d | 0x0e => 2,
        0x0f | 0x10 | 0x1d => 4,
        0x11 | 0x12 | 0x13 | 0x14 => 8,
        0x16 => 16,
        0x17 | 0x18 => 24,
        0x19 | 0x1a => 96,
        0x1b => 12,
        0x1c => 48,
        _ => return None,
    })
}

/// C4D_ELEMENT_SIZES: the element size of each array type the walker reads.
pub fn element_size(ty: u8) -> Option<usize> {
    Some(match ty {
        0x0c => 8,
        0x06 => 4,
        0x30 => 32,
        0x04 | 0x0a | 0x12 | 0x26 | 0x28 | 0x64 | 0x66 | 0x00 => 4,
        0x08 | 0x14 | 0x25 | 0x4d | 0xcd | 0xe6 => 8,
        0x03 | 0x05 | 0x20 | 0x24 | 0x2e | 0x32 | 0x45 | 0x51 | 0x96 => 32,
        0x01 => 8,
        0x72 => 4,
        _ => return None,
    })
}

/// C4D_ELEMENT_BY_HEADER: the sizes that depend on the two bytes after the type byte as well.
fn element_size_by_header(ty: u8, descriptor: u16) -> Option<usize> {
    Some(match (ty, descriptor) {
        (0x25, 0x8106) => 24,
        (0x00, 0x3906) => 8,
        (0x14, 0x4106) => 8,
        (0xe6, 0x3106) => 8,
        (0x01, 0x9106) => 8,
        (0x00, 0xc906) => 8,
        (0x05, 0x6503) => 12,
        _ => return None,
    })
}

/// Walks the HyperFile chunk tree from the header to the end of the file. Fails at the first unknown tag.
pub fn walk(b: &[u8]) -> Result<Walk, WalkError> {
    let len = b.len();
    let mut nodes = vec![Node { id: 0, at: WALK_START, items: Vec::new(), children: Vec::new() }];
    let mut stack: Vec<usize> = vec![0];
    let mut i = WALK_START;
    // the last INT32 read, with its offset (a count is the INT32 just before its array)
    let mut last_int: Option<(usize, i32)> = None;
    let mut group_count: Option<i64> = None;
    let mut prev_array_end: Option<usize> = None;

    while i < len {
        let t = b[i];
        let top = stack[stack.len() - 1];
        match t {
            0x01 => {
                need(len, i, 9, "START")?;
                let id = u32_at(b, i + 1);
                nodes.push(Node { id, at: i, items: Vec::new(), children: Vec::new() });
                let idx = nodes.len() - 1;
                nodes[top].children.push(idx);
                stack.push(idx);
                i += 9;
            }
            0x02 | 0x03 => {
                if stack.len() > 1 {
                    stack.pop();
                }
                i += 1;
            }
            0x0f => {
                need(len, i, 5, "INT32")?;
                let value = i32_at(b, i + 1);
                nodes[top].items.push(Item::I32 { value, at: i });
                last_int = Some((i, value));
                i += 5;
            }
            0x13 => {
                need(len, i, 9, "FLOAT")?;
                nodes[top].items.push(Item::F64 { value: f64_at(b, i + 1), at: i });
                i += 9;
            }
            0x17 => {
                need(len, i, 25, "VECTOR")?;
                let value = [f64_at(b, i + 1), f64_at(b, i + 9), f64_at(b, i + 17)];
                nodes[top].items.push(Item::Vec3 { value, at: i });
                i += 25;
            }
            0x19 | 0x1a => {
                need(len, i, 97, "MATRIX")?;
                nodes[top].items.push(Item::Matrix { at: i });
                i += 97;
            }
            0x16 => {
                need(len, i, 17, "TIME")?;
                nodes[top].items.push(Item::Time { at: i });
                i += 17;
            }
            0x82 => {
                need(len, i, 5, "STRING")?;
                let n = u32_at(b, i + 1) as u64;
                need(len, i + 5, n, "STRING text")?;
                let n = n as usize;
                let text = js::decode_utf16(&b[i + 5..i + 5 + n], true);
                nodes[top].items.push(Item::Str { text, at: i });
                i += 5 + n;
            }
            0x80 | 0x81 | 0x83 | 0x86 => {
                need(len, i, 5, "blob")?;
                let n = u32_at(b, i + 1) as u64;
                need(len, i + 5, n, "blob bytes")?;
                let n = n as usize;
                nodes[top].items.push(Item::Blob { length: n, at: i });
                i += 5 + n;
            }
            0x8c => {
                need(len, i, 6, "ARRAY header")?;
                let ty = b[i + 3];
                let descriptor = ((b[i + 4] as u16) << 8) | b[i + 5] as u16;
                let size = match element_size_by_header(ty, descriptor) {
                    Some(s) => s,
                    None => element_size(ty).ok_or_else(|| fail(format!("ARRAY element type 0x{ty:x} is not known"), i))?,
                };
                let count: i64 = match last_int {
                    Some((at, v)) if at + 5 == i => {
                        group_count = Some(v as i64);
                        v as i64
                    }
                    _ => match (prev_array_end, group_count) {
                        (Some(end), Some(g)) if end == i => g,
                        _ => return Err(fail("ARRAY has no count before it".to_string(), i)),
                    },
                };
                if count < 0 {
                    return Err(fail("ARRAY count is negative".to_string(), i));
                }
                let count = count as usize;
                need(len, i + 6, count as u64 * size as u64, "ARRAY data")?;
                nodes[top].items.push(Item::Array(ArrayInfo { count, element_size: size, data_at: i + 6, at: i }));
                i += 6 + count * size;
                prev_array_end = Some(i);
            }
            _ => match fixed_size(t) {
                Some(k) => {
                    need(len, i, 1 + k as u64, "fixed value")?;
                    nodes[top].items.push(Item::Fixed { at: i });
                    i += 1 + k;
                }
                None => return Err(fail(format!("unknown tag 0x{t:x}"), i)),
            },
        }
    }
    Ok(Walk { nodes, root: 0, end: i, open_at_end: stack.len() - 1 })
}

impl Walk {
    /// the chunk's children, in order
    pub fn kids(&self, n: usize) -> &[usize] {
        &self.nodes[n].children
    }

    /// The array items of a chunk, in order.
    pub fn arrays(&self, n: usize) -> Vec<ArrayInfo> {
        self.nodes[n]
            .items
            .iter()
            .filter_map(|x| match x {
                Item::Array(a) => Some(*a),
                _ => None,
            })
            .collect()
    }

    /// The first STRING item of a chunk, or None.
    pub fn first_str(&self, n: usize) -> Option<&str> {
        self.nodes[n].items.iter().find_map(|x| match x {
            Item::Str { text, .. } => Some(text.as_str()),
            _ => None,
        })
    }
}

/// findChunk: the first descendant of `node` (depth first) with this id that holds at least `min_arrays` arrays.
pub fn find_chunk(w: &Walk, node: usize, id: u32, min_arrays: usize) -> Option<usize> {
    for &c in w.kids(node) {
        if w.nodes[c].id == id && w.arrays(c).len() >= min_arrays {
            return Some(c);
        }
        if let Some(hit) = find_chunk(w, c, id, min_arrays) {
            return Some(hit);
        }
    }
    None
}
