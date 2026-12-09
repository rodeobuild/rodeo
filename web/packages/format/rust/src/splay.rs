//! splaytree 3.2.3's splay tree (Alexander Milevski, MIT: "The MIT License (MIT), Copyright (c) 2016 Alexander
//! Milevski", the notice polygon-clipping's LICENSE.md carries for the code it forked from martinez), step for step as
//! dist/splaytree.js runs it, so polygon-clipping's trees have the same shape, make the same comparisons in the same
//! order and call a comparator with its arguments in the same order (which matters where a comparator has side
//! effects, as polygon-clipping's SweepEvent.compare does). Nodes live in an arena (indices, NIL for null) in place of
//! JavaScript's objects; node 0 is a sentinel for the splay's left and right fragments, as `new Node(null, null)` is
//! in JavaScript. Only the operations polygon-clipping uses are here: insert, add, remove, pop, find, prev, next.
//!
//! The comparator is called as `cmp(a, b)` where JavaScript calls `comparator(a, b)`, and returns a number whose sign
//! is what the tree reads (`< 0`, `=== 0`, `> 0`).

pub const NIL: usize = usize::MAX;

#[derive(Clone, Copy)]
pub struct Node<K> {
    pub key: K,
    left: usize,
    right: usize,
}

pub struct Tree<K> {
    root: usize,
    size: usize,
    nodes: Vec<Node<K>>,
}

const SENTINEL: usize = 0;

impl<K: Copy + Default> Tree<K> {
    pub fn new() -> Self {
        Tree { root: NIL, size: 0, nodes: vec![Node { key: K::default(), left: NIL, right: NIL }] }
    }

    pub fn size(&self) -> usize {
        self.size
    }

    pub fn key(&self, node: usize) -> K {
        self.nodes[node].key
    }

    fn new_node(&mut self, key: K) -> usize {
        self.nodes.push(Node { key, left: NIL, right: NIL });
        self.nodes.len() - 1
    }

    /// `u(key, t, cmp)` in splaytree: splays the node nearest `key` to the top of the subtree at `t`.
    fn splay(&mut self, mut t: usize, key: K, cmp: &mut dyn FnMut(K, K) -> i32) -> usize {
        let r = SENTINEL;
        self.nodes[r].left = NIL;
        self.nodes[r].right = NIL;
        let (mut l, mut i) = (r, r);
        loop {
            let o = cmp(key, self.nodes[t].key);
            if o < 0 {
                if self.nodes[t].left == NIL {
                    break;
                }
                let tl = self.nodes[t].left;
                if cmp(key, self.nodes[tl].key) < 0 {
                    let s = tl;
                    self.nodes[t].left = self.nodes[s].right;
                    self.nodes[s].right = t;
                    t = s;
                    if self.nodes[t].left == NIL {
                        break;
                    }
                }
                self.nodes[i].left = t;
                i = t;
                t = self.nodes[t].left;
            } else if o > 0 {
                if self.nodes[t].right == NIL {
                    break;
                }
                let tr = self.nodes[t].right;
                if cmp(key, self.nodes[tr].key) > 0 {
                    let s = tr;
                    self.nodes[t].right = self.nodes[s].left;
                    self.nodes[s].left = t;
                    t = s;
                    if self.nodes[t].right == NIL {
                        break;
                    }
                }
                self.nodes[l].right = t;
                l = t;
                t = self.nodes[t].right;
            } else {
                break;
            }
        }
        self.nodes[l].right = self.nodes[t].left;
        self.nodes[i].left = self.nodes[t].right;
        self.nodes[t].left = self.nodes[r].right;
        self.nodes[t].right = self.nodes[r].left;
        t
    }

    /// `insert(key)`: allows duplicates.
    pub fn insert(&mut self, key: K, cmp: &mut dyn FnMut(K, K) -> i32) {
        self.size += 1;
        let n = self.new_node(key);
        if self.root == NIL {
            self.root = n;
            return;
        }
        let root = self.root;
        let e = self.splay(root, key, cmp);
        let i = cmp(key, self.nodes[e].key);
        if i < 0 {
            self.nodes[n].left = self.nodes[e].left;
            self.nodes[n].right = e;
            self.nodes[e].left = NIL;
        } else {
            self.nodes[n].right = self.nodes[e].right;
            self.nodes[n].left = e;
            self.nodes[e].right = NIL;
        }
        self.root = n;
    }

    /// `add(key)`: adds the key unless it is present; returns the root, whose key is the one kept.
    pub fn add(&mut self, key: K, cmp: &mut dyn FnMut(K, K) -> i32) -> usize {
        let r = self.new_node(key);
        if self.root == NIL {
            self.size += 1;
            self.root = r;
        }
        let root = self.root;
        let i = self.splay(root, key, cmp);
        let o = cmp(key, self.nodes[i].key);
        if o == 0 {
            self.root = i;
        } else {
            if o < 0 {
                self.nodes[r].left = self.nodes[i].left;
                self.nodes[r].right = i;
                self.nodes[i].left = NIL;
            } else if o > 0 {
                self.nodes[r].right = self.nodes[i].right;
                self.nodes[r].left = i;
                self.nodes[i].right = NIL;
            }
            self.size += 1;
            self.root = r;
        }
        self.root
    }

    /// `remove(key)`: deletes the node the comparator finds equal to `key`, if there is one.
    pub fn remove(&mut self, key: K, cmp: &mut dyn FnMut(K, K) -> i32) {
        let root = self.root;
        self.root = self.remove_at(key, root, cmp);
    }

    fn remove_at(&mut self, key: K, e: usize, cmp: &mut dyn FnMut(K, K) -> i32) -> usize {
        if e == NIL {
            return NIL;
        }
        let e = self.splay(e, key, cmp);
        if cmp(key, self.nodes[e].key) == 0 {
            let l;
            if self.nodes[e].left == NIL {
                l = self.nodes[e].right;
            } else {
                let el = self.nodes[e].left;
                l = self.splay(el, key, cmp);
                self.nodes[l].right = self.nodes[e].right;
            }
            self.size -= 1;
            return l;
        }
        e
    }

    /// `pop()`: removes and returns the smallest key.
    pub fn pop(&mut self, cmp: &mut dyn FnMut(K, K) -> i32) -> Option<K> {
        let mut t = self.root;
        if t == NIL {
            return None;
        }
        while self.nodes[t].left != NIL {
            t = self.nodes[t].left;
        }
        let key = self.nodes[t].key;
        let root = self.root;
        self.root = self.splay(root, key, cmp);
        let root = self.root;
        self.root = self.remove_at(key, root, cmp);
        Some(key)
    }

    /// `find(key)`: the node the comparator finds equal to `key`, splayed to the top, or None.
    pub fn find(&mut self, key: K, cmp: &mut dyn FnMut(K, K) -> i32) -> Option<usize> {
        let root = self.root;
        if root == NIL {
            return None;
        }
        self.root = self.splay(root, key, cmp);
        if cmp(key, self.nodes[self.root].key) != 0 {
            None
        } else {
            Some(self.root)
        }
    }

    /// `prev(node)`: the node before `t` in key order (searched from the root, not splayed).
    pub fn prev(&self, t: usize, cmp: &mut dyn FnMut(K, K) -> i32) -> Option<usize> {
        if self.nodes[t].left != NIL {
            let mut r = self.nodes[t].left;
            while self.nodes[r].right != NIL {
                r = self.nodes[r].right;
            }
            return Some(r);
        }
        let mut e = self.root;
        let mut r = NIL;
        while e != NIL {
            let i = cmp(self.nodes[t].key, self.nodes[e].key);
            if i == 0 {
                break;
            }
            if i < 0 {
                e = self.nodes[e].left;
            } else {
                r = e;
                e = self.nodes[e].right;
            }
        }
        if r == NIL {
            None
        } else {
            Some(r)
        }
    }

    /// `next(node)`: the node after `t` in key order (searched from the root, not splayed).
    pub fn next(&self, t: usize, cmp: &mut dyn FnMut(K, K) -> i32) -> Option<usize> {
        if self.nodes[t].right != NIL {
            let mut r = self.nodes[t].right;
            while self.nodes[r].left != NIL {
                r = self.nodes[r].left;
            }
            return Some(r);
        }
        let mut e = self.root;
        let mut r = NIL;
        while e != NIL {
            let i = cmp(self.nodes[t].key, self.nodes[e].key);
            if i == 0 {
                break;
            }
            if i < 0 {
                r = e;
                e = self.nodes[e].left;
            } else {
                e = self.nodes[e].right;
            }
        }
        if r == NIL {
            None
        } else {
            Some(r)
        }
    }
}

impl<K: Copy + Default> Default for Tree<K> {
    fn default() -> Self {
        Self::new()
    }
}
