//! sightlineSeats.ts's seatsOf, step for step (the same float operations in the same order as the TypeScript's body, which
//! still runs without stage.wasm as seatsOfTs): module 40, op 4001, the whole audience in one call. blockSeats (one block's
//! rows and seats) is the loop's body here, not a call of its own.
//!
//! Input: one Float64Array: the block count, then nine numbers a block: rows, seats per row, across (mm), down (mm), curve
//! up (mm), eye (mm), rise (mm), row spacing (mm), seat width (mm). The block's name stays in TypeScript.
//!
//! Output: a Float64Array: the seat count, then six numbers a seat: the block's index, row, seat, across, up and eye (mm).
//! The TypeScript builds each Seat from them, its block's name from the index.
//!
//! A block whose rows or seats per row is not finite has no seats (the TypeScript does the same, so an infinite count
//! never runs the loops).

use rodeo_format::js;
use rodeo_format::Value;

/** One block's numbers, as sent. */
struct Block {
    rows: f64,
    per_row: f64,
    across: f64,
    down: f64,
    curve_up: f64,
    eye: f64,
    rise: f64,
    row_spacing: f64,
    seat_width: f64,
}

/** blockSeats(b) appended to `out` as six numbers a seat, with the block's index. Returns the seats it added. */
fn block_seats(b: &Block, index: usize, out: &mut Vec<f64>) -> usize {
    if !b.rows.is_finite() || !b.per_row.is_finite() {
        return 0;
    }
    let rows = js::max(0.0, b.rows.floor());
    let per_row = js::max(0.0, b.per_row.floor());
    // the first row's middle, and the curve's centre (across 0, up curve_up)
    let first_across = b.across;
    let first_up = -b.down;
    let centre_across = 0.0;
    let centre_up = b.curve_up;
    let radius = js::hypot2(first_across - centre_across, first_up - centre_up);
    // isCurved: curveUpMm !== 0 (NaN counts as curved, as it does in the TypeScript)
    let curved = b.curve_up != 0.0 && radius > 0.0;
    // the first row's middle as an angle about the centre (-90 degrees is straight downstage of it)
    let middle = js::atan2(first_up - centre_up, first_across - centre_across);
    let mut n = 0usize;
    let mut r = 0.0f64;
    while r < rows {
        let eye = b.eye + r * b.rise;
        let big_r = radius + r * b.row_spacing;
        let mut s = 0.0f64;
        while s < per_row {
            // seats centred on the block's middle, spaced along the row (on the arc for a curve)
            let along = (s - (per_row - 1.0) / 2.0) * b.seat_width;
            let (across, up) = if curved {
                (
                    centre_across + big_r * js::cos(middle + along / big_r),
                    centre_up + big_r * js::sin(middle + along / big_r),
                )
            } else {
                (b.across + along, first_up - r * b.row_spacing)
            };
            out.extend_from_slice(&[index as f64, r + 1.0, s + 1.0, across, up, eye]);
            n += 1;
            s += 1.0;
        }
        r += 1.0;
    }
    n
}

/** seatsOf(audience): every block's seats, block by block. */
fn seats_of(input: &Value) -> Result<Value, String> {
    let flat = input
        .at(0)
        .nums()
        .ok_or_else(|| "the blocks are numbers".to_string())?;
    let blocks = flat.first().copied().unwrap_or(0.0) as usize;
    let mut out: Vec<f64> = vec![0.0];
    let mut count = 0usize;
    for k in 0..blocks {
        let at = 1 + 9 * k;
        let get = |i: usize| flat.get(at + i).copied().unwrap_or(f64::NAN);
        let b = Block {
            rows: get(0),
            per_row: get(1),
            across: get(2),
            down: get(3),
            curve_up: get(4),
            eye: get(5),
            rise: get(6),
            row_spacing: get(7),
            seat_width: get(8),
        };
        count += block_seats(&b, k, &mut out);
    }
    out[0] = count as f64;
    Ok(Value::F64s(out))
}

/** The module's operations of this file: called by lib.rs for the ops 4001 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => seats_of(input),
        _ => Err(format!("no operation {own} in sightlineSeats")),
    }
}
