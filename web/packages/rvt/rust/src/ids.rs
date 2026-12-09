//! The census ids a reader searches for: a JavaScript Set of numbers, in the order given. Only whole numbers from 0 to
//! 2^32 - 1 can match a little-endian u32 in a partition, so the others are left out: a Set holding one of them finds
//! nothing with it in any reader here.

use rodeo_format::Value;
use std::collections::HashSet;

pub struct Ids {
    /// the ids that can match, in the order given, each once (the Set's order)
    pub list: Vec<u32>,
    pub set: HashSet<u32>,
}

impl Ids {
    pub fn from_value(v: &Value) -> Ids {
        let mut list = Vec::new();
        let mut set = HashSet::new();
        let mut push = |x: f64| {
            if x.fract() == 0.0 && (0.0..4_294_967_296.0).contains(&x) {
                let id = x as u32;
                if set.insert(id) {
                    list.push(id);
                }
            }
        };
        match v {
            Value::Nums(ns) => ns.iter().for_each(|&x| push(x)),
            Value::Arr(items) => items.iter().filter_map(|i| i.as_f64()).for_each(&mut push),
            _ => {}
        }
        Ids { list, set }
    }
}
