//! The path tracer's BVH build, step for step with three-mesh-bvh 0.9.18 as three-gpu-pathtracer calls it with
//! { strategy: SAH, maxLeafTris: 1, indirect: true } (the worker's BvhBuilder, bvh.worker.ts). Module 95, op 9500.
//!
//! Input: [positions (Float32Array), index (Uint16Array, Uint32Array or null), groups (flat start, count pairs)].
//! Answer: [roots (the packed nodes, 32 bytes each, as Bytes), indirect (the triangle index, U16s or U32s)].
//! The index is not changed, so the caller keeps the one it sent.
//!
//! Each step is the library's: the triangle bounds (computePrimitiveBounds: min and max of the three vertices, centre
//! and half-extent with FLOAT32_EPSILON), the node bounds and centroid bounds (getBounds), the surface-area heuristic
//! (getOptimalSplit: a sweep for fewer than 8 triangles, eight bins otherwise), the Hoare partition (sortUtils'
//! partition on the indirect buffer), the depth-first node writes (buildTree's splitNode and writeLeaf), and the
//! root ranges of the groups (getRootPrimitiveRanges). Every bound the library keeps in a Float32Array is rounded to
//! f32 at each store (`fround` below); every other number is an f64 as in JavaScript. Math.min and Math.max go through
//! js::min and js::max, `~~` through js::to_int32.
//!
//! Refused (the caller falls back to the library): positions or index not a whole number of triangles, a vertex index
//! past the positions, a group with a start or count that is not a whole number of triangles, a negative or
//! non-finite group, no triangle covered by a group, and any position that is not a float32.

use std::borrow::Cow;

use rodeo_format::js;
use rodeo_format::Value;

/// three-mesh-bvh's maxDepth default (DEFAULT_OPTIONS).
const MAX_DEPTH: u32 = 40;
/// targetLeafSize from maxLeafTris: 1.
const TARGET_LEAF_SIZE: usize = 1;
/// PRIMITIVE_INTERSECT_COST and TRAVERSAL_COST (Constants.js).
const PRIMITIVE_INTERSECT_COST: f64 = 1.25;
const TRAVERSAL_COST: f64 = 1.0;
/// FLOAT32_EPSILON, Math.pow(2, -24).
const FLOAT32_EPSILON: f64 = 5.960464477539063e-8;
/// BIN_COUNT and SWEEP_COUNT (splitUtils.js).
const BIN_COUNT: usize = 8;
const SWEEP_COUNT: usize = 8;
/// BYTES_PER_NODE: six f32 bounds, a right offset or leaf offset, and an axis or leaf count and flag.
const NODE_BYTES: usize = 32;
/// The lower bound a group index needs 32 bits for (generateIndirectBuffer: 2 ** 16).
const UINT16_LIMIT: i64 = 65536;

/// Module 95's operations, by own op (op 9500 + own).
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => build(&input),
        _ => Err(format!("no operation {}", 9500 + own)),
    }
}

/// Rounds to f32, as a store into a Float32Array does.
#[inline]
fn fround(x: f64) -> f64 {
    x as f32 as f64
}

/// Empty bounds as [minx, miny, minz, maxx, maxy, maxz]: Infinity below, -Infinity above.
fn empty_bounds() -> [f64; 6] {
    [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY]
}

/// A refusal: the caller's TypeScript (the library) does the work instead.
fn refuse<T>(why: &str) -> Result<T, String> {
    Err(rodeo_format::wasm::to_typescript(why))
}

/// computeSurfaceArea (ArrayBoxUtilities.js), and computeSurfaceAreaAt on the same six numbers.
#[inline]
fn surface_area(b: &[f64; 6]) -> f64 {
    let d0 = b[3] - b[0];
    let d1 = b[4] - b[1];
    let d2 = b[5] - b[2];
    2.0 * (d0 * d1 + d1 * d2 + d2 * d0)
}

/// expandByPrimitiveBounds: grows `bounds` by the primitive whose centre and half-extent start at `start`.
/// `bounds` is a Float32Array in the library, so each stored bound is rounded.
#[inline]
fn expand_by_primitive(start: usize, pb: &[f32], bounds: &mut [f64; 6]) {
    for d in 0..3 {
        let center = pb[start + 2 * d] as f64;
        let half = pb[start + 2 * d + 1] as f64;
        let t_min = center - half;
        let t_max = center + half;
        if t_min < bounds[d] {
            bounds[d] = fround(t_min);
        }
        if t_max > bounds[d + 3] {
            bounds[d + 3] = fround(t_max);
        }
    }
}

/// The build's state: the primitive bounds (centre and half-extent per axis, six f32 per triangle, as the library
/// keeps them), the indirect triangle index, and the packed nodes written so far.
struct Builder {
    pb: Vec<f32>,
    indirect: Vec<u32>,
    nodes: Vec<u8>,
    node_count: usize,
}

impl Builder {
    /// getBounds (computeBoundsUtils.js) over the triangles from `offset` for `count`: the bounds and the centroid
    /// bounds, both stored as f32.
    fn bounds(&self, offset: usize, count: usize) -> ([f64; 6], [f64; 6]) {
        let mut minx = f64::INFINITY;
        let mut miny = f64::INFINITY;
        let mut minz = f64::INFINITY;
        let mut maxx = f64::NEG_INFINITY;
        let mut maxy = f64::NEG_INFINITY;
        let mut maxz = f64::NEG_INFINITY;
        let mut cminx = f64::INFINITY;
        let mut cminy = f64::INFINITY;
        let mut cminz = f64::INFINITY;
        let mut cmaxx = f64::NEG_INFINITY;
        let mut cmaxy = f64::NEG_INFINITY;
        let mut cmaxz = f64::NEG_INFINITY;
        let mut i = offset * 6;
        let end = (offset + count) * 6;
        while i < end {
            let cx = self.pb[i] as f64;
            let hx = self.pb[i + 1] as f64;
            let lx = cx - hx;
            let rx = cx + hx;
            if lx < minx {
                minx = lx;
            }
            if rx > maxx {
                maxx = rx;
            }
            if cx < cminx {
                cminx = cx;
            }
            if cx > cmaxx {
                cmaxx = cx;
            }
            let cy = self.pb[i + 2] as f64;
            let hy = self.pb[i + 3] as f64;
            let ly = cy - hy;
            let ry = cy + hy;
            if ly < miny {
                miny = ly;
            }
            if ry > maxy {
                maxy = ry;
            }
            if cy < cminy {
                cminy = cy;
            }
            if cy > cmaxy {
                cmaxy = cy;
            }
            let cz = self.pb[i + 4] as f64;
            let hz = self.pb[i + 5] as f64;
            let lz = cz - hz;
            let rz = cz + hz;
            if lz < minz {
                minz = lz;
            }
            if rz > maxz {
                maxz = rz;
            }
            if cz < cminz {
                cminz = cz;
            }
            if cz > cmaxz {
                cmaxz = cz;
            }
            i += 6;
        }
        let target = [fround(minx), fround(miny), fround(minz), fround(maxx), fround(maxy), fround(maxz)];
        let centroid = [fround(cminx), fround(cminy), fround(cminz), fround(cmaxx), fround(cmaxy), fround(cmaxz)];
        (target, centroid)
    }

    /// The SAH split of a node (getOptimalSplit with SAH): the axis (-1 for none) and the position.
    fn optimal_split(&self, nb: &[f64; 6], cb: &[f64; 6], offset: usize, count: usize) -> (i32, f64) {
        let mut axis: i32 = -1;
        let mut pos: f64 = 0.0;
        let root_sa = surface_area(nb);
        let mut best = PRIMITIVE_INTERSECT_COST * count as f64;
        let pb = &self.pb;
        let c_start = offset * 6;
        let c_end = (offset + count) * 6;
        for a in 0..3usize {
            let axis_left = cb[a];
            let axis_right = cb[a + 3];
            let axis_length = axis_right - axis_left;
            let bin_width = axis_length / BIN_COUNT as f64;
            if count < SWEEP_COUNT {
                // the primitives ordered by centre along the axis, by their offsets into the bounds
                let mut order = [0usize; SWEEP_COUNT];
                for i in 0..count {
                    let c = c_start + i * 6;
                    let center = pb[c + 2 * a] as f64;
                    let mut j = i;
                    while j > 0 && (pb[order[j - 1] + 2 * a] as f64) > center {
                        order[j] = order[j - 1];
                        j -= 1;
                    }
                    order[j] = c;
                }
                let mut left_b = empty_bounds();
                let mut right_b = empty_bounds();
                let mut sweep_right = [[0.0f64; 6]; SWEEP_COUNT];
                for i in (0..count).rev() {
                    expand_by_primitive(order[i], pb, &mut right_b);
                    sweep_right[i] = right_b;
                }
                for i in 0..count - 1 {
                    expand_by_primitive(order[i], pb, &mut left_b);
                    let candidate = pb[order[i + 1] + 2 * a] as f64;
                    if pb[order[i] + 2 * a] as f64 == candidate {
                        continue;
                    }
                    let left_count = i + 1;
                    let right_count = count - left_count;
                    let left_prob = surface_area(&left_b) / root_sa;
                    let right_prob = surface_area(&sweep_right[left_count]) / root_sa;
                    let cost = TRAVERSAL_COST
                        + PRIMITIVE_INTERSECT_COST * (left_prob * left_count as f64 + right_prob * right_count as f64);
                    if cost < best {
                        axis = a as i32;
                        best = cost;
                        pos = candidate;
                    }
                }
            } else {
                let mut bin_counts = [0usize; BIN_COUNT];
                let mut bin_bounds = [empty_bounds(); BIN_COUNT];
                let mut c = c_start;
                while c < c_end {
                    let tri_center = pb[c + 2 * a] as f64;
                    let relative_center = tri_center - axis_left;
                    // ~~(x): ToInt32, so NaN and the infinities are 0; a negative index is no bin at all
                    let mut bin_index = js::to_int32(relative_center / bin_width) as i64;
                    if bin_index >= BIN_COUNT as i64 {
                        bin_index = (BIN_COUNT - 1) as i64;
                    }
                    if bin_index >= 0 {
                        let bi = bin_index as usize;
                        bin_counts[bi] += 1;
                        expand_by_primitive(c, pb, &mut bin_bounds[bi]);
                    }
                    c += 6;
                }
                let mut bin_right = [[0.0f64; 6]; BIN_COUNT];
                bin_right[BIN_COUNT - 1] = bin_bounds[BIN_COUNT - 1];
                for i in (0..BIN_COUNT - 1).rev() {
                    for d in 0..3 {
                        bin_right[i][d] = js::min(bin_bounds[i][d], bin_right[i + 1][d]);
                        bin_right[i][d + 3] = js::max(bin_bounds[i][d + 3], bin_right[i + 1][d + 3]);
                    }
                }
                let mut left_count: usize = 0;
                let mut left_b = [0.0f64; 6];
                for i in 0..BIN_COUNT - 1 {
                    let bin_count = bin_counts[i];
                    if bin_count != 0 {
                        for d in 0..3 {
                            if left_count == 0 {
                                left_b[d] = bin_bounds[i][d];
                                left_b[d + 3] = bin_bounds[i][d + 3];
                            } else {
                                left_b[d] = js::min(left_b[d], bin_bounds[i][d]);
                                left_b[d + 3] = js::max(left_b[d + 3], bin_bounds[i][d + 3]);
                            }
                        }
                    }
                    left_count += bin_count;
                    let mut left_prob = 0.0;
                    let mut right_prob = 0.0;
                    if left_count != 0 {
                        left_prob = surface_area(&left_b) / root_sa;
                    }
                    let right_count = count - left_count;
                    if right_count != 0 {
                        right_prob = surface_area(&bin_right[i + 1]) / root_sa;
                    }
                    let cost = TRAVERSAL_COST
                        + PRIMITIVE_INTERSECT_COST * (left_prob * left_count as f64 + right_prob * right_count as f64);
                    if cost < best {
                        axis = a as i32;
                        best = cost;
                        pos = axis_left + bin_width + (i as f64) * bin_width;
                    }
                }
            }
        }
        (axis, pos)
    }

    /// partition (sortUtils.js) on the indirect buffer: triangles with a centre below `pos` on the axis go left.
    fn partition(&mut self, offset: usize, count: usize, axis: usize, pos: f64) -> usize {
        let mut left = offset as i64;
        let mut right = (offset + count) as i64 - 1;
        let axis_offset = axis * 2;
        loop {
            while left <= right && (self.pb[left as usize * 6 + axis_offset] as f64) < pos {
                left += 1;
            }
            while left <= right && (self.pb[right as usize * 6 + axis_offset] as f64) >= pos {
                right -= 1;
            }
            if left < right {
                let (l, r) = (left as usize, right as usize);
                self.indirect.swap(l, r);
                for i in 0..6 {
                    self.pb.swap(l * 6 + i, r * 6 + i);
                }
                left += 1;
                right -= 1;
            } else {
                return left as usize;
            }
        }
    }

    /// writeLeaf: the leaf's offset in word 6, its count in the low half of word 7 (a uint16: the count wraps), and
    /// 0xFFFF in the high half.
    fn write_leaf(&mut self, base: usize, offset: usize, count: usize) {
        self.nodes[base + 24..base + 28].copy_from_slice(&(offset as u32).to_le_bytes());
        let count16 = (count % 65536) as u16;
        self.nodes[base + 28..base + 30].copy_from_slice(&count16.to_le_bytes());
        self.nodes[base + 30..base + 32].copy_from_slice(&0xFFFFu16.to_le_bytes());
    }

    /// splitNode: writes the node whose bounds and centroid bounds are given, then recurses into its children, the
    /// left one directly after it.
    fn split_node(&mut self, offset: usize, count: usize, depth: u32, nb: [f64; 6], cb: [f64; 6]) {
        let node_index = self.node_count;
        self.node_count += 1;
        let base = node_index * NODE_BYTES;
        for d in 0..6 {
            self.nodes[base + d * 4..base + d * 4 + 4].copy_from_slice(&(nb[d] as f32).to_le_bytes());
        }
        if (count <= TARGET_LEAF_SIZE) || depth >= MAX_DEPTH {
            self.write_leaf(base, offset, count);
            return;
        }
        let (axis, pos) = self.optimal_split(&nb, &cb, offset, count);
        let split_offset: i64 = if axis == -1 { -1 } else { self.partition(offset, count, axis as usize, pos) as i64 };
        if axis == -1 || split_offset == offset as i64 || split_offset == (offset + count) as i64 {
            self.write_leaf(base, offset, count);
            return;
        }
        let split_offset = split_offset as usize;
        self.nodes[base + 28..base + 32].copy_from_slice(&(axis as u32).to_le_bytes());

        let left_count = split_offset - offset;
        let (lnb, lcb) = self.bounds(offset, left_count);
        self.split_node(offset, left_count, depth + 1, lnb, lcb);

        let relative_right = self.node_count - node_index;
        self.nodes[base + 24..base + 28].copy_from_slice(&(relative_right as u32).to_le_bytes());

        let right_count = count - left_count;
        let (rnb, rcb) = self.bounds(split_offset, right_count);
        self.split_node(split_offset, right_count, depth + 1, rnb, rcb);
    }
}

/// getRootPrimitiveRanges for a geometry with no draw range: the triangle ranges covered by a group, in order, with
/// overlaps counted once. Each group is (start, count) in triangles. Refused (None) when no triangle is covered.
fn root_ranges(n: i64, groups: &[(i64, i64)]) -> Option<Vec<(i64, i64)>> {
    if groups.is_empty() {
        return Some(vec![(0, n)]);
    }
    // events: (position, is a start); the library's comparator ties do not change the ranges, so a stable sort
    // by position gives the same ranges
    let mut events: Vec<(i64, bool)> = Vec::new();
    for &(offset, count) in groups {
        let (group_start, group_end) = (offset, offset + count);
        if group_start < n && group_end > 0 {
            events.push((group_start.max(0), true));
            events.push((group_end.min(n), false));
        }
    }
    events.sort_by_key(|e| e.0);
    let mut ranges: Vec<(i64, i64)> = Vec::new();
    let mut active: i64 = 0;
    let mut last: Option<i64> = None;
    for (pos, is_start) in events {
        if let Some(prev) = last {
            if active != 0 && pos != prev {
                ranges.push((prev, pos - prev));
            }
        }
        active += if is_start { 1 } else { -1 };
        last = Some(pos);
    }
    if ranges.is_empty() {
        None
    } else {
        Some(ranges)
    }
}

fn build(input: &Value) -> Result<Value, String> {
    let position: Cow<[f32]> = match input.at(0) {
        Value::F32s(p) => Cow::Borrowed(p.as_slice()),
        other => {
            let Some(nums) = other.nums() else {
                return refuse("the positions are not a Float32Array");
            };
            let mut out = Vec::with_capacity(nums.len());
            for x in nums {
                let f = x as f32;
                if (f as f64) != x && !x.is_nan() {
                    return refuse("a position is not a float32");
                }
                out.push(f);
            }
            Cow::Owned(out)
        }
    };
    if position.len() % 3 != 0 {
        return refuse("the positions are not whole vertices");
    }
    // NaN corners: no check holds the module's tree to the library's there, so the library builds it (infinities, from
    // positions past float32's range, are checked and stay here)
    if position.iter().any(|v| v.is_nan()) {
        return refuse("a position is NaN");
    }
    let vertex_total = position.len() / 3;
    let index: Option<Vec<u32>> = match input.at(1) {
        Value::Null | Value::Undefined => None,
        Value::U16s(v) => Some(v.iter().map(|&x| x as u32).collect()),
        Value::U32s(v) => Some(v.clone()),
        _ => return refuse("the index is not a Uint16Array or Uint32Array"),
    };
    // getVertexCount: the index's length, or the position count when there is no index
    let index_len = match &index {
        Some(ix) => ix.len(),
        None => vertex_total,
    };
    if index_len == 0 || index_len % 3 != 0 {
        return refuse("the index is not a whole number of triangles");
    }
    if let Some(ix) = &index {
        if ix.iter().any(|&v| v as usize >= vertex_total) {
            return refuse("an index is past the positions");
        }
    }
    let n = (index_len / 3) as i64;

    let flat: Vec<f64> = match input.at(2) {
        Value::Undefined | Value::Null => Vec::new(),
        other => match other.nums() {
            Some(v) => v,
            None => return refuse("the groups are not numbers"),
        },
    };
    if flat.len() % 2 != 0 {
        return refuse("the groups are not start and count pairs");
    }
    let mut groups: Vec<(i64, i64)> = Vec::with_capacity(flat.len() / 2);
    for pair in flat.chunks(2) {
        let (s, c) = (pair[0], pair[1]);
        // past 2^40 the sums of ranges could not be counted in i64 here; no such mesh exists
        if !s.is_finite() || !c.is_finite() || s < 0.0 || c < 0.0 || s > 1e12 || c > 1e12 || s % 3.0 != 0.0 || c % 3.0 != 0.0 {
            return refuse("a group is not whole triangles");
        }
        groups.push(((s / 3.0) as i64, (c / 3.0) as i64));
    }

    let Some(ranges) = root_ranges(n, &groups) else {
        return refuse("no triangle is in a group");
    };
    let total: i64 = ranges.iter().map(|r| r.1).sum();
    let last = *ranges.last().ok_or("no triangle")?;
    let use_u32 = last.0 + last.1 > UINT16_LIMIT;
    let total = total as usize;

    // generateIndirectBuffer: the triangle index of each range in order
    let mut indirect: Vec<u32> = Vec::with_capacity(total);
    for &(offset, count) in &ranges {
        for i in 0..count {
            indirect.push((offset + i) as u32);
        }
    }

    // computePrimitiveBounds over the compact index (the library's own range is 0 to total)
    let mut pb: Vec<f32> = vec![0.0; 6 * total];
    for i in 0..total {
        let tri = indirect[i] as usize;
        let (mut ai, mut bi, mut ci) = (tri * 3, tri * 3 + 1, tri * 3 + 2);
        if let Some(ix) = &index {
            ai = ix[ai] as usize;
            bi = ix[bi] as usize;
            ci = ix[ci] as usize;
        }
        for el in 0..3 {
            let a = position[ai * 3 + el] as f64;
            let b = position[bi * 3 + el] as f64;
            let c = position[ci * 3 + el] as f64;
            let mut min = a;
            if b < min {
                min = b;
            }
            if c < min {
                min = c;
            }
            let mut max = a;
            if b > max {
                max = b;
            }
            if c > max {
                max = c;
            }
            let half = (max - min) / 2.0;
            pb[i * 6 + el * 2] = (min + half) as f32;
            pb[i * 6 + el * 2 + 1] = (half + (min.abs() + half) * FLOAT32_EPSILON) as f32;
        }
    }

    let mut builder = Builder {
        pb,
        indirect,
        nodes: vec![0u8; NODE_BYTES * (2 * total - 1).max(1)],
        node_count: 0,
    };
    let (nb, cb) = builder.bounds(0, total);
    builder.split_node(0, total, 0, nb, cb);

    let mut nodes = builder.nodes;
    nodes.truncate(builder.node_count * NODE_BYTES);
    let indirect_out = if use_u32 {
        Value::U32s(builder.indirect)
    } else {
        Value::U16s(builder.indirect.iter().map(|&x| x as u16).collect())
    };
    Ok(Value::Arr(vec![Value::Bytes(nodes), indirect_out]))
}
