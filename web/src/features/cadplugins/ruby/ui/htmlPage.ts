// Getting a dialog's page ready to show in a sandboxed frame, which has no access to the extension's
// files. Ruby sends the HTML and the files beside it (base64); this file puts what the page refers to
// into the page itself: scripts and stylesheets become inline text, images and fonts become data: URLs.
// It also puts a small bootstrap script first in <head>: it gives the page `window.sketchup` (the calls
// go to Ruby through the parent window), reports the page's loading, and runs what Ruby asks.
//
// Pure: plain string work, no DOM, so the checks run it under Node. The scan is hand-written over
// tags. It is tolerant of quotes of each kind and of upper-case tags, but it is not an HTML parser:
// see the notes on rewriteSkpCalls for what the skp: rewrite misses.

export type PageKind = "html" | "web";

export interface PrepareOptions {
  /** "web" for a UI::WebDialog page: its skp: navigation is rewritten to reach Ruby */
  readonly kind: PageKind;
  /** the dialog's number: the page reports under it, and only the view that made it listens */
  readonly id: number;
  /** a file bigger than this (decoded) is left alone; default 8 MB, the same as Ruby's budget */
  readonly maxFileBytes?: number;
}

export const DEFAULT_MAX_FILE_BYTES = 8 * 1024 * 1024;

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  webp: "image/webp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
};

/** Files as Ruby sends them: relative path (forward slashes) to base64 text. */
export type PageFiles = Readonly<Record<string, string>>;

/** A path with . and .. resolved, relative to the page's folder; null when it climbs above it. */
export function normalizePath(path: string): string | null {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out.length === 0 ? null : out.join("/");
}

/**
 * The file a reference names, as a key of the files map, or null when the reference is not a file of
 * the extension: a web address, a data: URL, an absolute path, a fragment, or one that climbs out.
 */
export function resolveRef(ref: string, dir: string): string | null {
  const bare = ref.trim().split(/[?#]/)[0] ?? "";
  if (bare === "") return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(bare)) return null;
  if (bare.startsWith("/") || bare.startsWith("\\")) return null;
  return normalizePath(dir === "" ? bare : `${dir}/${bare}`);
}

function folderOf(path: string): string {
  const at = path.lastIndexOf("/");
  return at < 0 ? "" : path.slice(0, at);
}

function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** Decoded size in bytes of a base64 text, without decoding it. */
export function decodedSize(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/** The file's text (UTF-8) from its base64. */
export function decodeText(base64: string): string {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

/** A data: URL for a file of a media type this file knows, or null for any other extension. */
export function mediaDataUrl(path: string, base64: string): string | null {
  const type = MEDIA_TYPES[extensionOf(path)];
  return type ? `data:${type};base64,${base64}` : null;
}

/** Keeps inline text from ending its own <script> or <style> element. */
function escapeRawText(text: string, element: "script" | "style"): string {
  return text.replace(new RegExp(`</(${element})`, "gi"), "<\\/$1");
}

// ---- tags ---------------------------------------------------------------------------------------------

interface Attr {
  readonly name: string;
  /** the lower-case name */
  readonly lname: string;
  /** the span of the whole attribute, name to closing quote */
  readonly start: number;
  readonly end: number;
  /** the span of the value inside its quotes (or the bare value) */
  readonly valueStart: number;
  readonly valueEnd: number;
  readonly value: string;
  readonly quote: string;
}

interface StartTag {
  readonly name: string;
  readonly start: number;
  /** the index just after the closing '>' */
  readonly end: number;
  readonly attrs: readonly Attr[];
}

/** Parses a start tag at `at` (which holds '<' and a letter); null when it is not a complete tag. */
export function parseStartTag(html: string, at: number): StartTag | null {
  let i = at + 1;
  const nameStart = i;
  while (i < html.length && !/[\s/>]/.test(html[i]!)) i++;
  const name = html.slice(nameStart, i);
  const attrs: Attr[] = [];
  for (;;) {
    while (i < html.length && /[\s/]/.test(html[i]!)) i++;
    if (i >= html.length) return null;
    if (html[i] === ">") return { name, start: at, end: i + 1, attrs };
    const attrStart = i;
    while (i < html.length && !/[\s=>]/.test(html[i]!)) i++;
    const attrName = html.slice(attrStart, i);
    let j = i;
    while (j < html.length && /\s/.test(html[j]!)) j++;
    if (html[j] !== "=") {
      attrs.push({ name: attrName, lname: attrName.toLowerCase(), start: attrStart, end: i, valueStart: i, valueEnd: i, value: "", quote: "" });
      i = j;
      continue;
    }
    j++;
    while (j < html.length && /\s/.test(html[j]!)) j++;
    const q = html[j];
    if (q === '"' || q === "'") {
      const close = html.indexOf(q, j + 1);
      if (close < 0) return null;
      attrs.push({ name: attrName, lname: attrName.toLowerCase(), start: attrStart, end: close + 1, valueStart: j + 1, valueEnd: close, value: html.slice(j + 1, close), quote: q });
      i = close + 1;
    } else {
      let k = j;
      while (k < html.length && !/[\s>]/.test(html[k]!)) k++;
      attrs.push({ name: attrName, lname: attrName.toLowerCase(), start: attrStart, end: k, valueStart: j, valueEnd: k, value: html.slice(j, k), quote: "" });
      i = k;
    }
  }
}

/** The raw text of a tag with some attributes' values replaced (by their index in tag.attrs). */
function rebuildTag(html: string, tag: StartTag, replaced: ReadonlyMap<number, string | null>): string {
  let out = "";
  let at = tag.start;
  tag.attrs.forEach((attr, index) => {
    if (!replaced.has(index)) return;
    const next = replaced.get(index);
    if (next === null || next === undefined) {
      // drop the whole attribute, name and value
      out += html.slice(at, attr.start).replace(/\s+$/, "");
      at = attr.end;
      return;
    }
    // a value has to stay inside its own quotes
    const value = attr.quote === '"' ? next.replace(/"/g, "&quot;") : attr.quote === "'" ? next.replace(/'/g, "&#39;") : next;
    out += html.slice(at, attr.valueStart) + value;
    at = attr.valueEnd;
  });
  return out + html.slice(at, tag.end);
}

/** Where the element closing `name` starts (its "</name"), searched from `from`, or -1. */
function findClose(html: string, from: number, name: string): number {
  const re = new RegExp(`</${name}[\\s>]`, "gi");
  re.lastIndex = from;
  const m = re.exec(html);
  return m ? m.index : -1;
}

function typeIsScript(tag: StartTag): boolean {
  const type = tag.attrs.find((a) => a.lname === "type");
  if (!type) return true;
  return /javascript|ecmascript|module/i.test(type.value);
}

// ---- CSS ------------------------------------------------------------------------------------------------

/** A stylesheet's url(...) references turned into data: URLs where they name a known media file. */
export function rewriteCssUrls(css: string, dir: string, files: PageFiles): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (whole, _quote: string, ref: string) => {
    const key = resolveRef(ref, dir);
    const base64 = key !== null ? files[key] : undefined;
    const url = key !== null && base64 !== undefined ? mediaDataUrl(key, base64) : null;
    return url === null ? whole : `url("${url}")`;
  });
}

// ---- skp: navigation (UI::WebDialog) ------------------------------------------------------------------------

/** Where a JavaScript statement that starts at `from` ends: a ';', or a line break that ends it. */
function statementEnd(js: string, from: number): number {
  let depth = 0;
  let last = "";
  for (let i = from; i < js.length; i++) {
    const c = js[i]!;
    if (c === '"' || c === "'" || c === "`") {
      i++;
      while (i < js.length && js[i] !== c) {
        if (js[i] === "\\") i++;
        i++;
      }
      last = c;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) return i;
      depth--;
    } else if (c === ";" && depth === 0) return i;
    else if (c === "\n" && depth === 0 && !/[+\-*/&|,(=?:.]$/.test(last)) return i;
    if (!/\s/.test(c)) last = c;
  }
  return js.length;
}

/**
 * JavaScript with the WebDialog navigation `window.location = 'skp:name@params'` (and `location.href =`,
 * `document.location =` and the others of the same shape) rewritten to `__rodeoSkp(expression)`, which
 * the bootstrap defines. Only an assignment that starts a statement is rewritten: after a ';', a brace,
 * a line break, a closing ')' or `else`. It misses: an assignment inside a longer expression, through a
 * variable (`var url = 'skp:x'; location = url`, which does work at runtime but is not rewritten and so
 * does not reach Ruby), `location.replace()` and `assign()`, `top.location` and `parent.location`,
 * and a statement split over lines by a method chain that starts a line.
 */
export function rewriteSkpCalls(js: string): string {
  const re = /(^|[;{}\n)]|\belse\b)(\s*)((?:window\.|document\.)?location(?:\.href)?)\s*=(?!=)\s*/g;
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(js)) !== null) {
    const exprStart = m.index + m[0].length;
    const end = statementEnd(js, exprStart);
    const expr = js.slice(exprStart, end).replace(/\s+$/, "");
    if (expr === "") continue;
    out += js.slice(last, m.index) + m[1] + m[2] + "__rodeoSkp(" + expr + ")";
    last = end;
    re.lastIndex = end;
  }
  return out + js.slice(last);
}

// ---- the bootstrap ----------------------------------------------------------------------------------------

/**
 * The script placed first in the page's head. Written as a string (not a function) so the build cannot
 * change it. Defines `window.sketchup` (a call posts { rodeoDialog, call, name, args } to the parent and
 * a trailing { onCompleted } runs when Ruby has finished), `window.__rodeoSkp` (web pages), answers the
 * view's script, completed and getValue requests, and says `booted` once it is listening.
 */
function bootstrapSource(id: number, kind: PageKind): string {
  return `(function () {
  var ID = ${id};
  var KIND = '${kind}';
  var count = 0;
  var waiting = {};
  function report(e) {
    try { console.error('[Rodeo dialog] ' + (e && e.message ? e.message : e)); } catch (x) {}
  }
  function post(message) {
    try { parent.postMessage(message, '*'); } catch (e) { report(e); }
  }
  function invoke(name, args) {
    var done = null;
    var last = args.length ? args[args.length - 1] : null;
    if (last && typeof last === 'object' && typeof last.onCompleted === 'function') {
      done = last.onCompleted;
      args = args.slice(0, args.length - 1);
    }
    count += 1;
    if (done) waiting[count] = done;
    post({ rodeoDialog: ID, call: count, name: name, args: args });
  }
  var api = Object.create(null);
  window.sketchup = new Proxy(api, {
    get: function (target, name) {
      if (typeof name !== 'string') return undefined;
      if (!(name in target)) {
        target[name] = function () { invoke(name, Array.prototype.slice.call(arguments)); };
      }
      return target[name];
    }
  });
  window.__rodeoSkp = function (value) {
    if (typeof value === 'string' && value.indexOf('skp:') === 0) {
      var rest = value.slice(4);
      var at = rest.indexOf('@');
      invoke(at < 0 ? rest : rest.slice(0, at), [at < 0 ? '' : rest.slice(at + 1)]);
      return;
    }
    if (value === window.location) return;
    window.location = value;
  };
  if (KIND === 'web') {
    document.addEventListener('click', function (event) {
      var node = event.target;
      while (node && node.nodeType === 1 && node.tagName !== 'A') node = node.parentNode;
      var href = node && node.nodeType === 1 ? node.getAttribute('href') : null;
      if (href && href.indexOf('skp:') === 0) {
        event.preventDefault();
        window.__rodeoSkp(href);
      }
    }, true);
  }
  window.addEventListener('message', function (event) {
    if (event.source !== parent) return;
    var data = event.data;
    if (!data || data.rodeoDialog !== ID) return;
    if (typeof data.completed === 'number') {
      var done = waiting[data.completed];
      delete waiting[data.completed];
      if (done) { try { done(); } catch (e) { report(e); } }
    } else if (typeof data.script === 'string') {
      try { (0, eval)(data.script); } catch (e) { report(e); }
    } else if (typeof data.getValue === 'string') {
      var el = document.getElementById(data.getValue);
      post({ rodeoDialog: ID, reply: data.reply, value: el && typeof el.value === 'string' ? el.value : '' });
    }
  });
  post({ rodeoDialog: ID, booted: true });
})();`;
}

/** The bootstrap as a <script> element, ready to put into a page. */
export function bootstrapElement(id: number, kind: PageKind): string {
  return `<script>${bootstrapSource(id, kind)}</script>`;
}

// ---- the page -------------------------------------------------------------------------------------------

/**
 * The page with what it refers to inside it, and the bootstrap first in its head. Scripts with a src
 * that is a file of the extension become inline <script> text; stylesheets become inline <style> with
 * their url()s inlined; img, link, source and similar src/href values that are image or font files
 * become data: URLs. Web addresses, data: URLs, missing files and files over the limit are left alone.
 */
export function prepareHtml(html: string, files: PageFiles, options: PrepareOptions): string {
  const limit = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const boot = bootstrapElement(options.id, options.kind);
  const web = options.kind === "web";
  /** a file the page may have inline: its base64, when it is in the files and under the limit */
  const known = (key: string | null): string | undefined => {
    if (key === null) return undefined;
    const base64 = files[key];
    return base64 !== undefined && decodedSize(base64) <= limit ? base64 : undefined;
  };
  const scriptText = (text: string): string => escapeRawText(web ? rewriteSkpCalls(text) : text, "script");

  let out = "";
  let headAt = -1;
  let htmlAt = -1;
  let doctypeAt = -1;
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);
    i = lt;
    if (html.startsWith("<!--", i)) {
      const close = html.indexOf("-->", i + 4);
      const stop = close < 0 ? html.length : close + 3;
      out += html.slice(i, stop);
      i = stop;
      continue;
    }
    if (html[i + 1] === "!" || html[i + 1] === "?" || html[i + 1] === "/") {
      const close = html.indexOf(">", i);
      const stop = close < 0 ? html.length : close + 1;
      out += html.slice(i, stop);
      if (html[i + 1] === "!" && /^<!doctype/i.test(html.slice(i, i + 9))) doctypeAt = out.length;
      i = stop;
      continue;
    }
    const tag = /[a-z]/i.test(html[i + 1] ?? "") ? parseStartTag(html, i) : null;
    if (!tag) {
      out += "<";
      i++;
      continue;
    }
    const name = tag.name.toLowerCase();

    if (name === "script" || name === "style") {
      const close = findClose(html, tag.end, name);
      const closeEnd = close < 0 ? html.length : (html.indexOf(">", close) + 1 || html.length);
      const body = close < 0 ? html.slice(tag.end) : html.slice(tag.end, close);
      const closing = close < 0 ? "" : html.slice(close, closeEnd);
      if (name === "script") {
        const src = tag.attrs.find((a) => a.lname === "src");
        const key = src ? resolveRef(src.value, "") : null;
        const base64 = known(key);
        if (src && base64 !== undefined && typeIsScript(tag)) {
          const kept = rebuildTag(html, tag, new Map([[tag.attrs.indexOf(src), null]]));
          out += `${kept}${scriptText(decodeText(base64))}</script>`;
        } else {
          out += html.slice(tag.start, tag.end) + (typeIsScript(tag) ? scriptText(body) : body) + closing;
        }
      } else {
        out += html.slice(tag.start, tag.end) + rewriteCssUrls(escapeRawText(body, "style"), "", files) + closing;
      }
      i = close < 0 ? html.length : closeEnd;
      continue;
    }

    if (name === "link") {
      const rel = tag.attrs.find((a) => a.lname === "rel");
      const href = tag.attrs.find((a) => a.lname === "href");
      const key = href ? resolveRef(href.value, "") : null;
      const base64 = known(key);
      if (rel && /(^|\s)stylesheet(\s|$)/i.test(rel.value) && href && key !== null && base64 !== undefined && extensionOf(key) === "css") {
        out += `<style>${escapeRawText(rewriteCssUrls(decodeText(base64), folderOf(key), files), "style")}</style>`;
        i = tag.end;
        continue;
      }
    }

    const replaced = new Map<number, string | null>();
    tag.attrs.forEach((attr, index) => {
      if (attr.lname === "src" || attr.lname === "href" || attr.lname === "poster" || attr.lname === "data") {
        const key = resolveRef(attr.value, "");
        const base64 = known(key);
        const url = key !== null && base64 !== undefined ? mediaDataUrl(key, base64) : null;
        if (url !== null) replaced.set(index, url);
      } else if (attr.lname === "style" && attr.value.includes("url(")) {
        replaced.set(index, rewriteCssUrls(attr.value, "", files));
      } else if (web && attr.lname.startsWith("on") && attr.value.includes("location")) {
        replaced.set(index, rewriteSkpCalls(attr.value));
      }
    });
    const text = replaced.size === 0 ? html.slice(tag.start, tag.end) : rebuildTag(html, tag, replaced);
    out += text;
    i = tag.end;
    if (name === "head" && headAt < 0) headAt = out.length;
    if (name === "html" && htmlAt < 0) htmlAt = out.length;
  }

  // The bootstrap goes first in <head>; without one, into a new head after <html>; without that, right
  // after the doctype (so the page stays in standards mode); otherwise at the very start.
  if (headAt >= 0) return out.slice(0, headAt) + boot + out.slice(headAt);
  if (htmlAt >= 0) return out.slice(0, htmlAt) + `<head>${boot}</head>` + out.slice(htmlAt);
  if (doctypeAt >= 0) return out.slice(0, doctypeAt) + boot + out.slice(doctypeAt);
  return boot + out;
}
