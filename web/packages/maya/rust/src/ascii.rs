//! mayaAscii.ts: Maya ASCII (.ma). The file is read in one pass over its bytes (the TypeScript's string indexes are
//! UTF-16 units, but every delimiter is ASCII, so the bytes give the same statements and the same text). A
//! statement ends at a `;` outside a string; a `//` line outside a statement is a comment, and the comment lines
//! before a file's first statement are its header. The commands are createNode, setAttr, connectAttr, parent,
//! select -ne, currentUnit, requires, fileInfo and file; any other command is not read, and counted in the scene's
//! `unread` as the TypeScript counts it (mayaSceneOf gives it; the model never reads it).

use crate::scene::{short_name, MayaValue, Scene, Text};
use rodeo_format::js;
use std::borrow::Cow;

/// One word of a statement: its text, and whether it was a quoted string.
struct Tok<'a> {
    text: Cow<'a, str>,
    quoted: bool,
}

/// A quoted word (the `"` is already passed): its text, and where the scan stops after its closing quote. A
/// backslash takes the next character (`\n` and `\t` are a newline and a tab).
fn quoted<'a>(text: &'a str, i: &mut usize) -> Cow<'a, str> {
    let b = text.as_bytes();
    let n = b.len();
    let start = *i;
    let mut j = start;
    while j < n && b[j] != b'"' && b[j] != b'\\' {
        j += 1;
    }
    if j >= n || b[j] == b'"' {
        *i = j + 1;
        return Cow::Borrowed(&text[start..j]);
    }
    let mut s = String::from(&text[start..j]);
    let mut k = j;
    while k < n && b[k] != b'"' {
        if b[k] == b'\\' && k + 1 < n {
            match b[k + 1] {
                b'n' => {
                    s.push('\n');
                    k += 2;
                }
                b't' => {
                    s.push('\t');
                    k += 2;
                }
                _ => {
                    let ch = text[k + 1..].chars().next().unwrap_or('\u{fffd}');
                    s.push(ch);
                    k += 1 + ch.len_utf8();
                }
            }
        } else {
            // the run up to the next quote or backslash, whole (both are ASCII, so the run ends on a character)
            let run = k;
            while k < n && b[k] != b'"' && b[k] != b'\\' {
                k += 1;
            }
            if k == run {
                // a backslash that ends the text: kept as itself
                s.push('\\');
                k += 1;
            } else {
                s.push_str(&text[run..k]);
            }
        }
    }
    *i = k + 1;
    Cow::Owned(s)
}

/// The flags each command takes one argument for (the rest are switches).
fn one_arg_flags(command: &str) -> &'static [&'static str] {
    match command {
        "setAttr" => &["-type", "-typ", "-s", "-size", "-k", "-keyable", "-ch", "-channelBox", "-cb", "-l", "-lock"],
        "createNode" => &["-n", "-name", "-p", "-parent"],
        "currentUnit" => &["-l", "-linear", "-a", "-angle", "-t", "-time"],
        "file" => &["-rdi", "-referenceDepthInfo", "-ns", "-namespace", "-dr", "-deferReference", "-rfn", "-referenceNode", "-op"],
        _ => &[],
    }
}

fn is_flag(t: &Tok) -> bool {
    if t.quoted {
        return false;
    }
    let b = t.text.as_bytes();
    b.len() >= 2 && b[0] == b'-' && b[1].is_ascii_alphabetic()
}

/// Number(s) for a word that is only an optional minus, digits, and optionally a dot and digits (the shape nearly
/// every value in a Maya file has): Rust's float parse is correctly rounded like the engine's, and there is no
/// whitespace, sign or exponent for Number to read differently, so the value is the same. Anything else is None, and
/// the word goes through js::to_number.
fn plain_number(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    let mut i = usize::from(b.first() == Some(&b'-'));
    let digits = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    if i == digits {
        return None;
    }
    if i < b.len() {
        if b[i] != b'.' {
            return None;
        }
        i += 1;
        let fraction = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == fraction || i != b.len() {
            return None;
        }
    }
    s.parse::<f64>().ok()
}

/// valueOf: yes and on are 1, no and off are 0, a number is its value, and anything else is the word itself.
fn value_of(t: &Tok) -> MayaValue {
    if t.quoted {
        return MayaValue::Str(Text::new(&t.text));
    }
    match t.text.as_ref() {
        "yes" | "on" => return MayaValue::Num(1.0),
        "no" | "off" => return MayaValue::Num(0.0),
        _ => {}
    }
    if let Some(v) = plain_number(&t.text) {
        if v.is_finite() {
            return MayaValue::Num(v);
        }
    }
    let v = js::to_number(&t.text);
    if !t.text.is_empty() && v.is_finite() {
        MayaValue::Num(v)
    } else {
        MayaValue::Str(Text::new(&t.text))
    }
}

/// splitArgs: a command's flags (each with the word index of its value, or None for a switch; the last of a name
/// wins) and its positional words, as indexes into the statement's words after the command.
#[derive(Default)]
struct Args {
    flags: Vec<(usize, Option<usize>)>,
    pos: Vec<usize>,
}

impl Args {
    fn split(&mut self, rest: &[Tok], command: &str) {
        self.flags.clear();
        self.pos.clear();
        let takes = one_arg_flags(command);
        let mut i = 0;
        while i < rest.len() {
            let w = &rest[i];
            if is_flag(w) {
                let flag_at = i;
                let value = if takes.contains(&w.text.as_ref()) && i + 1 < rest.len() {
                    i += 1;
                    Some(i)
                } else {
                    None
                };
                match self.flags.iter_mut().find(|(n, _)| rest[*n].text == rest[flag_at].text) {
                    Some(slot) => slot.1 = value,
                    None => self.flags.push((flag_at, value)),
                }
            } else {
                self.pos.push(i);
            }
            i += 1;
        }
    }

    /// `flags.get(name)`: None when absent, Some(None) for a switch (`true`), Some(Some(i)) for the value at word i.
    fn get<'r>(&self, rest: &[Tok<'r>], name: &str) -> Option<Option<usize>> {
        self.flags.iter().find(|(n, _)| rest[*n].text == name).map(|(_, v)| *v)
    }

    fn has(&self, rest: &[Tok], name: &str) -> bool {
        self.get(rest, name).is_some()
    }
}

/// The version a header comment names (`Maya ASCII 2024 scene`): the digits after `Maya ASCII ` (a digit, then word
/// characters and dots), when ` scene` follows.
fn version_of_comment(line: &str) -> Option<&str> {
    let rest = line.strip_prefix("Maya ASCII ")?;
    let b = rest.as_bytes();
    if b.is_empty() || !b[0].is_ascii_digit() {
        return None;
    }
    let run = b.iter().position(|&c| !(c.is_ascii_alphanumeric() || c == b'_' || c == b'.')).unwrap_or(b.len());
    if rest[run..].starts_with(" scene") {
        Some(&rest[..run])
    } else {
        None
    }
}

/// Reads one statement: its words (`words[0]` is the command) and the comment lines before it.
fn statement(scene: &mut Scene, current: &mut Option<usize>, args: &mut Args, words: &[Tok], comments: &[&str], header_done: bool) {
    if !header_done {
        for line in comments {
            if scene.version.is_none() {
                if let Some(v) = version_of_comment(line) {
                    scene.version = Some(v.to_string());
                }
            }
        }
    }
    let cmd = words[0].text.as_ref();
    let rest = &words[1..];
    match cmd {
        "requires" => {
            if rest.first().map(|t| t.text.as_ref()) == Some("maya") {
                if let Some(v) = rest.get(1) {
                    if !v.text.is_empty() && scene.version.is_none() {
                        scene.version = Some(v.text.to_string());
                    }
                }
            } else {
                let parts: Vec<&str> = rest.iter().map(|t| t.text.as_ref()).collect();
                scene.requires.push(parts.join(" "));
            }
        }
        "fileInfo" => {
            if rest.len() >= 2 {
                scene.file_info.push((rest[0].text.to_string(), rest[1].text.to_string()));
            }
        }
        "currentUnit" => {
            args.split(rest, "currentUnit");
            let groups: [(&str, [&str; 2]); 3] = [("linear", ["-l", "-linear"]), ("angle", ["-a", "-angle"]), ("time", ["-t", "-time"])];
            for (key, names) in groups {
                for name in names {
                    if let Some(Some(i)) = args.get(rest, name) {
                        let v = rest[i].text.to_string();
                        match key {
                            "linear" => scene.units.linear = Some(v),
                            "angle" => scene.units.angle = Some(v),
                            _ => scene.units.time = Some(v),
                        }
                        break;
                    }
                }
            }
        }
        "createNode" => {
            args.split(rest, "createNode");
            let type_ = args.pos.first().map(|&i| rest[i].text.to_string()).unwrap_or_else(|| "unknown".to_string());
            let name_tok = match args.get(rest, "-n") {
                Some(v) => Some(v),
                None => args.get(rest, "-name"),
            };
            let name = match name_tok {
                Some(Some(i)) => rest[i].text.to_string(),
                _ => type_.clone(),
            };
            let parent_tok = match args.get(rest, "-p") {
                Some(v) => Some(v),
                None => args.get(rest, "-parent"),
            };
            let parent = match parent_tok {
                Some(Some(i)) => Some(rest[i].text.to_string()),
                _ => None,
            };
            *current = Some(scene.create_node_at(&name, &type_, parent.as_deref()));
        }
        "setAttr" => {
            args.split(rest, "setAttr");
            let Some(&first) = args.pos.first() else {
                return;
            };
            let plug = rest[first].text.as_ref();
            // the node the plug is on (a leading dot is the current node) and the attribute path on it; a statement
            // with no node or no attribute stops before anything is made
            let (node, attr): (usize, &str) = if plug.starts_with('.') {
                let attr = &plug[1..];
                match *current {
                    Some(node) if !attr.is_empty() => (node, attr),
                    _ => return,
                }
            } else {
                match plug.find('.') {
                    Some(d) if d + 1 < plug.len() => (scene.node_named(&plug[..d], "unknown"), &plug[d + 1..]),
                    _ => return,
                }
            };
            let values: Vec<MayaValue> = args.pos[1..].iter().map(|&i| value_of(&rest[i])).collect();
            scene.add_attr(node, attr, values.into());
        }
        "connectAttr" => {
            args.split(rest, "connectAttr");
            if args.pos.len() >= 2 {
                scene.connections.push((Text::new(&rest[args.pos[0]].text), Text::new(&rest[args.pos[1]].text)));
            }
        }
        "parent" => {
            args.split(rest, "parent");
            let n = args.pos.len();
            if args.has(rest, "-add") && n >= 2 && args.has(rest, "-s") {
                // `parent -add -s <shape> <transform>`: the shape is also placed under the transform (an instance)
                let shape = scene.node_named(rest[args.pos[0]].text.as_ref(), "unknown");
                let under_name = rest[args.pos[n - 1]].text.as_ref();
                let under = match scene.find_node(under_name) {
                    Some(u) => scene.nodes[u].path.clone(),
                    None => Text::new(short_name(under_name)),
                };
                if !scene.nodes[shape].parents.contains(&under) {
                    scene.nodes[shape].parents.push(under);
                }
            } else if !args.has(rest, "-add") && n >= 2 && !args.has(rest, "-s") {
                let child = scene.node_named(rest[args.pos[0]].text.as_ref(), "unknown");
                let parent_name = rest[args.pos[n - 1]].text.as_ref();
                let parent = match scene.find_node(parent_name) {
                    Some(u) => scene.nodes[u].path.clone(),
                    None => Text::new(short_name(parent_name)),
                };
                scene.nodes[child].parents = vec![parent];
            } else {
                scene.count_unread("parent (not an instance or a move)");
            }
        }
        "select" => {
            args.split(rest, "select");
            if (args.has(rest, "-ne") || args.has(rest, "-noExpand")) && !args.pos.is_empty() {
                *current = Some(scene.node_named(rest[args.pos[0]].text.as_ref(), "unknown"));
            }
        }
        "file" => {
            args.split(rest, "file");
            if let Some(&last) = args.pos.last() {
                scene.references.push(rest[last].text.to_string());
            }
        }
        _ => scene.count_unread(cmd),
    }
}

/// parseMayaAscii: the scene a Maya ASCII text holds. Refuses a text with no statements at all.
pub fn parse_maya_ascii(text: &str) -> Result<Scene, String> {
    let b = text.as_bytes();
    let n = b.len();
    let mut scene = Scene::new();
    let mut current: Option<usize> = None;
    let mut args = Args::default();
    let mut words: Vec<Tok> = Vec::new();
    let mut comments: Vec<&str> = Vec::new();
    let mut header_done = false;
    let mut statements = 0usize;
    let mut i = 0usize;
    while i < n {
        let c = b[i];
        match c {
            b' ' | b'\t' | b'\r' | b'\n' => i += 1,
            b'/' if i + 1 < n && b[i + 1] == b'/' => {
                let end = b[i..].iter().position(|&c| c == b'\n').map(|p| i + p);
                if words.is_empty() {
                    let line = &text[i + 2..end.unwrap_or(n)];
                    comments.push(js::trim(line));
                }
                i = match end {
                    Some(e) => e + 1,
                    None => n,
                };
            }
            b';' => {
                if !words.is_empty() {
                    statement(&mut scene, &mut current, &mut args, &words, &comments, header_done);
                    header_done = true;
                    statements += 1;
                    words.clear();
                }
                comments.clear();
                i += 1;
            }
            b'"' => {
                i += 1;
                let t = quoted(text, &mut i);
                words.push(Tok { text: t, quoted: true });
            }
            _ => {
                let start = i;
                while i < n && !matches!(b[i], b' ' | b'\t' | b'\r' | b'\n' | b';' | b'"') {
                    i += 1;
                }
                words.push(Tok { text: Cow::Borrowed(&text[start..i]), quoted: false });
            }
        }
    }
    if !words.is_empty() {
        statement(&mut scene, &mut current, &mut args, &words, &comments, header_done);
        statements += 1;
    }
    if scene.version.is_none() && statements == 0 {
        return Err("this Maya ASCII file has no commands".into());
    }
    Ok(scene)
}
