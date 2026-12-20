//! read.ts's MULTILEADER: its context (CONTEXT_DATA{ with its LEADER{ roots, text or block, and its LEADER_LINE{ lines), and
//! the entity's own groups. Step for step with the TypeScript (multileaderEntity, leaderContext, leaderRoot, leaderLine).

use rodeo_dxf::read::PairValue;
use crate::bytes::R;
use crate::entities::{at, num, Body};
use crate::objects::{hex_upper, text, Ctx};
use crate::records::Pair;
use crate::tables::cmc_color;

fn pair(code: f64, value: &str) -> Pair {
    Pair { code, value: PairValue::Text(rodeo_dxf::read::Text::from(value.to_string())) }
}

fn flag(b: bool) -> f64 {
    if b {
        1.0
    } else {
        0.0
    }
}

/// multileaderEntity: from R2010 a version, then its context (the leaders first in the data, then the content and the
/// block), then its own line, arrowhead, content and text settings.
pub fn multileader_entity(c: &mut Ctx) -> R<Body> {
    let v = c.m.v;
    if v >= 1024 {
        c.m.bs(); // 270, the version
    }
    let context = leader_context(c)?;
    c.m.bl(); // 90, property overrides
    let path_type = c.m.bs(); // 170, leader line type
    cmc_color(c)?; // 91, leader line colour
    c.h.handle(c.handle)?; // 341, leader line type
    c.m.bl(); // 171, leader line weight
    let landing = c.m.bit() as f64; // 290, enable landing
    let dogleg = c.m.bit() as f64; // 291, enable dogleg
    let landing_distance = c.m.bd(); // 41, dogleg length
    let arrowhead = c.h.handle(c.handle)?; // 342, arrowhead, 0 for the default
    let arrow = c.m.bd(); // 42, arrowhead size
    let content_type = c.m.bs(); // 172, content type
    c.h.handle(c.handle)?; // 343, text style
    c.m.bs(); // 173, left text attachment
    c.m.bs(); // 95, right text attachment
    c.m.bs(); // 174, text angle
    c.m.bs(); // 175, text alignment
    cmc_color(c)?; // 92, text colour
    c.m.bit(); // 292, text frame
    c.h.handle(c.handle)?; // 344, block content
    cmc_color(c)?; // 93, block colour
    c.m.bd3(); // 10, block scale
    c.m.bd(); // 43, block rotation
    c.m.bs(); // 176, block connection type
    c.m.bit(); // 293, annotation scale
    if v <= 1021 {
        // before 2010, its arrowheads, each with a flag for the default one (345)
        let arrows = c.m.bl();
        c.m.room(arrows)?;
        let mut k = 0.0;
        while k < arrows {
            c.m.bit();
            c.h.handle(c.handle)?;
            k += 1.0;
        }
    }
    // its block attributes: a definition (330), its text (302), index (177) and width (44)
    let labels = c.m.bl();
    c.m.room(labels)?;
    let mut k = 0.0;
    while k < labels {
        c.h.handle(c.handle)?;
        text(c)?;
        c.m.bs();
        c.m.bd();
        k += 1.0;
    }
    c.m.bit(); // 294, text direction negative
    c.m.bs(); // 178, text align in IPE
    c.m.bs(); // 179, text attachment point
    c.m.bd(); // 45, scale factor
    if v >= 1024 {
        c.m.bs(); // 271, text attachment direction
        c.m.bs(); // 272, bottom text attachment
        c.m.bs(); // 273, top text attachment
    }
    if v >= 1027 {
        c.m.bit(); // 295, extended to text
    }
    let mut pairs = context.pairs;
    pairs.push(num(170.0, path_type));
    pairs.push(num(290.0, landing));
    pairs.push(num(291.0, dogleg));
    pairs.push(num(41.0, landing_distance));
    pairs.push(num(42.0, arrow));
    pairs.push(num(172.0, content_type));
    pairs.push(pair(342.0, &hex_upper(arrowhead)));
    Ok(Body { typ: "MULTILEADER".to_string(), pairs, r#ref: Some(context.r#ref), data: None, style: None })
}

/// A MULTILEADER's CONTEXT_DATA{: its leader roots first (each a LEADER{), then the content. Text (290) is MText, read in
/// full; otherwise a block (296) whose record is `ref`, placed at group 15 and turned by 46.
struct Context {
    pairs: Vec<Pair>,
    r#ref: f64,
}

fn leader_context(c: &mut Ctx) -> R<Context> {
    let v = c.m.v;
    let roots = c.m.bl();
    c.m.room(roots)?;
    let mut leaders: Vec<Vec<Pair>> = Vec::new();
    let mut k = 0.0;
    while k < roots {
        leaders.push(leader_root(c)?);
        k += 1.0;
    }
    let mut pairs = vec![pair(300.0, "CONTEXT_DATA{")];
    c.m.bd(); // 40, overall scale
    c.m.bd3(); // 10, content base point
    let text_height = c.m.bd();
    pairs.push(num(41.0, text_height)); // text height
    let arrow_size = c.m.bd();
    pairs.push(num(140.0, arrow_size)); // arrowhead size
    c.m.bd(); // 145, landing gap
    c.m.bs(); // 174, left text attachment
    c.m.bs(); // 175, right text attachment
    c.m.bs(); // 176, text alignment
    c.m.bs(); // 177, block connection
    let has_text = c.m.bit() == 1;
    pairs.push(num(290.0, flag(has_text)));
    if has_text {
        let t = text(c)?;
        pairs.push(pair(304.0, &t));
        c.m.bd3(); // 11, normal
        c.h.handle(c.handle)?; // 340, text style
        let location = c.m.bd3();
        pairs.extend(at(12.0, (location.x, location.y))); // location
        let direction = c.m.bd3();
        pairs.extend(at(13.0, (direction.x, direction.y))); // direction
        c.m.bd(); // 42, rotation
        c.m.bd(); // 43, boundary width
        c.m.bd(); // 44, boundary height
        c.m.bd(); // 45, line spacing factor
        c.m.bs(); // 170, line spacing style
        cmc_color(c)?; // 90, text colour
        let attachment = c.m.bs();
        pairs.push(num(171.0, attachment)); // attachment point
        c.m.bs(); // 172, flow direction
        cmc_color(c)?; // 91, background colour
        c.m.bd(); // 141, background scale
        c.m.bl(); // 92, background transparency
        c.m.bit(); // 291, background fill
        c.m.bit(); // 292, background mask fill
        c.m.bs(); // 173, column type
        c.m.bit(); // 293, text height automatic
        c.m.bd(); // 142, column width
        c.m.bd(); // 143, column gutter
        c.m.bit(); // 294, column flow reversed
        let sizes = c.m.bl();
        c.m.room(sizes)?;
        let mut k = 0.0;
        while k < sizes {
            c.m.bd(); // 144, column sizes
            k += 1.0;
        }
        c.m.bit(); // 295, word break
        c.m.bit(); // a flag this text branch ends with
    }
    // a block is only read when there is no text (296 is the ELSE of the text)
    let has_block = !has_text && c.m.bit() == 1;
    pairs.push(num(296.0, flag(has_block)));
    let mut r#ref = 0.0;
    if has_block {
        r#ref = c.h.handle(c.handle)?; // 341, the block record
        pairs.push(pair(341.0, &hex_upper(r#ref)));
        c.m.bd3(); // 14, normal
        let location = c.m.bd3();
        pairs.extend(at(15.0, (location.x, location.y))); // location
        let scale = c.m.bd3();
        pairs.extend(at(16.0, (scale.x, scale.y))); // scale
        let rotation = c.m.bd();
        pairs.push(num(46.0, rotation)); // rotation, in radians
        cmc_color(c)?; // 93, block colour
        for _ in 0..16 {
            c.m.bd(); // 47, the transformation matrix, which is not used
        }
    }
    c.m.bd3(); // 110, base point
    c.m.bd3(); // 111, base direction
    c.m.bd3(); // 112, base vertical
    c.m.bit(); // 297, normal reversed
    for leader in leaders {
        pairs.extend(leader);
    }
    if v >= 1024 {
        let top = c.m.bs(); // 273, top text attachment
        let bottom = c.m.bs(); // 272, bottom text attachment
        pairs.push(num(272.0, bottom));
        pairs.push(num(273.0, top));
    }
    pairs.push(pair(301.0, "}"));
    Ok(Context { pairs, r#ref })
}

/// A LEADER{ of a MULTILEADER's context: its last point, dogleg vector and length, and its lines.
fn leader_root(c: &mut Ctx) -> R<Vec<Pair>> {
    let v = c.m.v;
    let mut pairs = vec![pair(302.0, "LEADER{")];
    let set_last = c.m.bit() as f64;
    pairs.push(num(290.0, set_last)); // the last leader line point is set
    let set_dogleg = c.m.bit() as f64;
    pairs.push(num(291.0, set_dogleg)); // the dogleg vector is set
    let last = c.m.bd3();
    pairs.extend(at(10.0, (last.x, last.y))); // the last leader line point
    let dogleg = c.m.bd3();
    pairs.extend(at(11.0, (dogleg.x, dogleg.y))); // the dogleg vector
    let breaks = c.m.bl();
    c.m.room(breaks * 12.0)?;
    let mut k = 0.0;
    while k < breaks {
        c.m.bd3(); // break start point
        c.m.bd3(); // break end point
        k += 1.0;
    }
    c.m.bl(); // 90, leader index
    let length = c.m.bd();
    pairs.push(num(40.0, length)); // the dogleg's length
    let lines = c.m.bl();
    c.m.room(lines)?;
    let mut k = 0.0;
    while k < lines {
        pairs.extend(leader_line(c)?);
        k += 1.0;
    }
    if v >= 1024 {
        let a = c.m.bs(); // text attachment direction
        pairs.push(num(271.0, a));
    }
    pairs.push(pair(303.0, "}"));
    Ok(pairs)
}

/// A LEADER_LINE{: its points, then from R2010 its path type (170), arrowhead size (40), arrowhead handle (341, 0 for the
/// default) and override flags (93).
fn leader_line(c: &mut Ctx) -> R<Vec<Pair>> {
    let v = c.m.v;
    let count = c.m.bl();
    c.m.room(count * 6.0)?;
    let mut points: Vec<(f64, f64)> = Vec::new();
    let mut k = 0.0;
    while k < count {
        let p = c.m.bd3();
        points.push((p.x, p.y));
        k += 1.0;
    }
    let breaks = c.m.bl();
    c.m.room(breaks)?;
    let mut k = 0.0;
    while k < breaks {
        c.m.bl(); // 90, segment index
        let ends = c.m.bl();
        c.m.room(ends * 12.0)?;
        let mut j = 0.0;
        while j < ends {
            c.m.bd3(); // break start point
            c.m.bd3(); // break end point
            j += 1.0;
        }
        k += 1.0;
    }
    let mut pairs = vec![pair(304.0, "LEADER_LINE{")];
    for p in points {
        pairs.extend(at(10.0, p));
    }
    let index = c.m.bl();
    pairs.push(num(91.0, index)); // leader line index
    if v >= 1024 {
        let kind = c.m.bs(); // 170, 0 invisible, 1 straight, 2 spline
        cmc_color(c)?; // 92, line colour
        c.h.handle(c.handle)?; // 340, line type
        c.m.bl(); // 171, line weight
        let size = c.m.bd(); // 40, arrowhead size
        let arrow = c.h.handle(c.handle)?; // 341, arrowhead
        let overrides = c.m.bl(); // 93, the properties this line sets itself
        pairs.push(num(170.0, kind));
        pairs.push(num(40.0, size));
        pairs.push(pair(341.0, &hex_upper(arrow)));
        pairs.push(num(93.0, overrides));
    }
    pairs.push(pair(305.0, "}"));
    Ok(pairs)
}
