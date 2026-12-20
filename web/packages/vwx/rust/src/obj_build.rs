//! Building an Obj key by key when its keys are known to be all different (a fixed list of names): one allocation of
//! the right size, and no looking for each key before adding it, as Obj::set does. The object is the same as `set`
//! makes, keys in the same order.

use rodeo_format::{Key, Obj, Value};

/// An empty object with room for `n` keys.
pub fn obj(n: usize) -> Obj {
    Obj(Vec::with_capacity(n))
}

pub trait Add {
    /// `set` of a key the object doesn't have yet.
    fn add(self, key: impl Into<Key>, value: impl Into<Value>) -> Obj;
    /// `add` when there is a value (`set_opt`).
    fn add_opt<V: Into<Value>>(self, key: impl Into<Key>, value: Option<V>) -> Obj;
}

impl Add for Obj {
    fn add(mut self, key: impl Into<Key>, value: impl Into<Value>) -> Obj {
        let key = key.into();
        debug_assert!(self.get(&key).is_none(), "add of a key the object has");
        self.0.push((key, value.into()));
        self
    }

    fn add_opt<V: Into<Value>>(self, key: impl Into<Key>, value: Option<V>) -> Obj {
        match value {
            Some(v) => self.add(key, v),
            None => self,
        }
    }
}
