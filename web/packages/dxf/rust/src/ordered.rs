//! A Map keyed by strings, as a JavaScript Map keeps it: a key set again keeps its first place and takes the new value.

use std::collections::HashMap;

#[derive(Clone, Debug)]
pub struct Ordered<T> {
    keys: Vec<String>,
    vals: Vec<T>,
    at: HashMap<String, usize, std::hash::BuildHasherDefault<crate::flat::NameHasher>>,
}

impl<T> Default for Ordered<T> {
    fn default() -> Self {
        Ordered { keys: Vec::new(), vals: Vec::new(), at: HashMap::default() }
    }
}

impl<T> Ordered<T> {
    pub fn set(&mut self, key: String, val: T) {
        let found = self.at.get(&key).copied();
        match found {
            Some(i) => self.vals[i] = val,
            None => {
                self.at.insert(key.clone(), self.keys.len());
                self.keys.push(key);
                self.vals.push(val);
            }
        }
    }

    pub fn get(&self, key: &str) -> Option<&T> {
        self.at.get(key).map(|&i| &self.vals[i])
    }

    pub fn get_mut(&mut self, key: &str) -> Option<&mut T> {
        match self.at.get(key) {
            Some(&i) => Some(&mut self.vals[i]),
            None => None,
        }
    }

    pub fn len(&self) -> usize {
        self.keys.len()
    }

    pub fn is_empty(&self) -> bool {
        self.keys.is_empty()
    }

    /// The entries in the order they were first set.
    pub fn iter(&self) -> impl Iterator<Item = (&String, &T)> {
        self.keys.iter().zip(self.vals.iter())
    }
}
