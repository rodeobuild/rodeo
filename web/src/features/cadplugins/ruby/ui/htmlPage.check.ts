// Checks the page preparation (ui/htmlPage.ts) under Node: each kind of reference inlined, external and
// missing ones left alone, quotes of each style, the bootstrap first in the head, pages without a head or
// an html tag, the skp: rewrites of WebDialog pages, CSS url() inlining, and the size limit.
//   npx tsx src/features/cadplugins/ruby/ui/htmlPage.check.ts

import {
  bootstrapElement,
  decodedSize,
  mediaDataUrl,
  normalizePath,
  parseStartTag,
  prepareHtml,
  resolveRef,
  rewriteCssUrls,
  rewriteSkpCalls,
  type PageFiles,
} from "./htmlPage.ts";

let passed = 0;
function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
}
function same(got: unknown, want: unknown, what: string): void {
  if (got !== want) throw new Error(`FAILED: ${what}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`);
  passed++;
}
function has(text: string, part: string, what: string): void {
  if (!text.includes(part)) throw new Error(`FAILED: ${what}\n  missing: ${part}\n  in: ${text.slice(0, 600)}`);
  passed++;
}
function hasNot(text: string, part: string, what: string): void {
  if (text.includes(part)) throw new Error(`FAILED: ${what}\n  should not contain: ${part}\n  in: ${text.slice(0, 600)}`);
  passed++;
}

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");
const PNG = b64("\x89PNG fake bytes");
const PNG_URL = `data:image/png;base64,${PNG}`;
const JS = b64("var x = 1;");
const CSS = b64("body { color: red; }");
const files: PageFiles = {
  "app.js": JS,
  "site.css": CSS,
  "logo.png": PNG,
  "css/site.css": b64(".hero { background: url(img/bg.png) no-repeat; } .x { background: url('bg.png'); }"),
  "css/img/bg.png": PNG,
  "css/bg.png": b64("css-level"),
  "fonts/face.woff2": b64("font"),
  "css/fonts.css": b64("@font-face { src: url(../fonts/face.woff2); }"),
  "fav.ico": b64("icon"),
  "photo.jpg": b64("jpeg"),
  "js/data.txt": b64("data"),
  "big.png": b64("x".repeat(3 * 1024 * 1024)),
};
const opts = { kind: "html" as const, id: 7 };
const web = { kind: "web" as const, id: 9 };
const BOOT_OPEN = "<script>(function () {";

// ---- paths and sizes -----------------------------------------------------------------------------------
same(normalizePath("a/./b//c"), "a/b/c", "normalizePath drops . and empty parts");
same(normalizePath("a/b/../c"), "a/c", "normalizePath resolves ..");
same(normalizePath("../x"), null, "normalizePath refuses a climb above the folder");
same(normalizePath(""), null, "an empty path is nothing");
same(resolveRef("app.js", ""), "app.js", "a plain name is its own key");
same(resolveRef("./js/app.js", ""), "js/app.js", "a ./ prefix is dropped");
same(resolveRef("../x.png", "a/b"), "a/x.png", "a .. climbs from the page's folder");
same(resolveRef("../../../x", "a"), null, "a reference that climbs out of the extension is refused");
same(resolveRef("https://cdn.example/x.js", ""), null, "an https reference is not a file");
same(resolveRef("http://x/y.png", ""), null, "an http reference is not a file");
same(resolveRef("data:image/png;base64,AA", ""), null, "a data: URL is not a file");
same(resolveRef("skp:close", ""), null, "an skp: link is not a file");
same(resolveRef("//cdn.example/x.js", ""), null, "a scheme-relative reference is not a file");
same(resolveRef("/abs/x.css", ""), null, "an absolute path is not a file of the extension");
same(resolveRef("#top", ""), null, "a fragment is not a file");
same(resolveRef("", ""), null, "an empty reference is nothing");
same(resolveRef("logo.png?v=2#x", ""), "logo.png", "a query and a fragment are dropped");
same(resolveRef("a b/c.png", ""), "a b/c.png", "spaces in a name stay");
same(decodedSize(b64("abc")), 3, "decoded size of three bytes");
same(decodedSize(b64("ab")), 2, "decoded size with one padding character");
same(decodedSize(b64("a")), 1, "decoded size with two padding characters");

// ---- data URLs ----------------------------------------------------------------------------------------------
same(mediaDataUrl("x/logo.png", "AAAA"), "data:image/png;base64,AAAA", "a png is a data URL of its type");
same(mediaDataUrl("A.JPG", "AAAA"), "data:image/jpeg;base64,AAAA", "upper-case JPG is a jpeg");
same(mediaDataUrl("a.jpeg", "AAAA"), "data:image/jpeg;base64,AAAA", "jpeg");
same(mediaDataUrl("a.gif", "AAAA"), "data:image/gif;base64,AAAA", "gif");
same(mediaDataUrl("a.svg", "AAAA"), "data:image/svg+xml;base64,AAAA", "svg");
same(mediaDataUrl("a.webp", "AAAA"), "data:image/webp;base64,AAAA", "webp");
same(mediaDataUrl("a.ico", "AAAA"), "data:image/x-icon;base64,AAAA", "ico");
same(mediaDataUrl("a.woff", "AAAA"), "data:font/woff;base64,AAAA", "woff");
same(mediaDataUrl("a.woff2", "AAAA"), "data:font/woff2;base64,AAAA", "woff2");
same(mediaDataUrl("a.ttf", "AAAA"), "data:font/ttf;base64,AAAA", "ttf");
same(mediaDataUrl("a.html", "AAAA"), null, "an html file is not a media file");
same(mediaDataUrl("noext", "AAAA"), null, "a name without an extension is not media");

// ---- scripts -------------------------------------------------------------------------------------------------
let out = prepareHtml(`<html><head></head><body><script src="app.js"></script></body></html>`, files, opts);
has(out, "<script>var x = 1;</script>", "a script with a src becomes inline text");
hasNot(out, 'src="app.js"', "the src is gone from an inlined script");
out = prepareHtml(`<head><script src='app.js'></script></head>`, files, opts);
has(out, "<script>var x = 1;</script>", "single-quoted src is inlined");
out = prepareHtml(`<head><script src=app.js></script></head>`, files, opts);
has(out, "<script>var x = 1;</script>", "unquoted src is inlined");
out = prepareHtml(`<HEAD><SCRIPT SRC="app.js"></SCRIPT></HEAD>`, files, opts);
has(out, "var x = 1;", "upper-case tags and attributes are inlined");
out = prepareHtml(`<head><script src="https://cdn.example.com/lib.js"></script></head>`, files, opts);
has(out, 'src="https://cdn.example.com/lib.js"', "an external script is left alone");
out = prepareHtml(`<head><script src="missing.js"></script></head>`, files, opts);
has(out, 'src="missing.js"', "a missing script is left as it is");
out = prepareHtml(`<head><script type="text/template" id="t">  <b>hi</b>  </script></head>`, files, opts);
has(out, '<script type="text/template" id="t">  <b>hi</b>  </script>', "a template script keeps its body");
out = prepareHtml(`<head><script src="app.js" type="text/javascript"></script></head>`, files, opts);
has(out, '<script type="text/javascript">var x = 1;</script>', "other attributes of an inlined script stay");
out = prepareHtml(`<head><script>var a = 1;</script></head>`, files, opts);
has(out, "<script>var a = 1;</script>", "an inline script of the page keeps its text");
out = prepareHtml(`<head><script src="app.js"></script></head>`, { "app.js": b64('var s = "</SCRIPT>";') }, opts);
has(out, 'var s = "<\\/SCRIPT>";', "an inlined script with a closing tag inside is escaped, case kept");
out = prepareHtml(`<head><script src="big.png"></script></head>`, files, { kind: "html", id: 1, maxFileBytes: 2 * 1024 * 1024 });
has(out, 'src="big.png"', "a 3 MB file is left alone under a 2 MB limit");
out = prepareHtml(`<head><script src="big.png"></script></head>`, files, opts);
hasNot(out, 'src="big.png"', "the same 3 MB file is inlined under the default 8 MB limit");

// ---- stylesheets and url() ---------------------------------------------------------------------------------------
out = prepareHtml(`<head><link rel="stylesheet" href="site.css"></head>`, files, opts);
has(out, "<style>body { color: red; }</style>", "a stylesheet link becomes an inline style");
hasNot(out, "<link", "the link is gone after inlining");
out = prepareHtml(`<head><link rel='stylesheet' href='site.css' media="screen"></head>`, files, opts);
has(out, "<style>body { color: red; }</style>", "single-quoted stylesheet link");
out = prepareHtml(`<head><link href="site.css" REL="Stylesheet"></head>`, files, opts);
has(out, "<style>body { color: red; }</style>", "the rel is matched without case and in any order");
out = prepareHtml(`<head><link rel="stylesheet" href="https://fonts.example.com/x.css"></head>`, files, opts);
has(out, 'href="https://fonts.example.com/x.css"', "an external stylesheet is left alone");
out = prepareHtml(`<head><link rel="stylesheet" href="nothere.css"></head>`, files, opts);
has(out, 'href="nothere.css"', "a missing stylesheet is left alone");
const css = rewriteCssUrls(".a { background: url(logo.png); }", "", files);
has(css, `url("${PNG_URL}")`, "a url() naming a media file becomes a data URL");
const cssQuoted = rewriteCssUrls(".a { background: url('logo.png'), url(\"logo.png\"); }", "", files);
same(cssQuoted.split(PNG_URL).length - 1, 2, "url() with single and double quotes are both inlined");
has(rewriteCssUrls(".a { background: url(https://x.example/y.png); }", "", files), "url(https://x.example/y.png)", "an external url() stays");
has(rewriteCssUrls(".a { background: url(gone.png); }", "", files), "url(gone.png)", "a missing url() stays");
has(rewriteCssUrls(".a { background: url(#grad); }", "", files), "url(#grad)", "a fragment url() stays");
has(rewriteCssUrls(".a { background: url(data:image/png;base64,AA); }", "", files), "url(data:image/png;base64,AA)", "a data: url() stays");
has(rewriteCssUrls(".a { background: url(logo.png); }", "", files), PNG_URL, "a url() relative to the page's folder");
has(rewriteCssUrls(".a{background:url(img/bg.png)}", "css", files), PNG_URL, "a url() relative to the stylesheet's own folder");
out = prepareHtml(`<head><link rel="stylesheet" href="css/site.css"></head>`, files, opts);
has(out, `url("${PNG_URL}")`, "a stylesheet's url() is relative to that stylesheet");
has(out, `url("data:image/png;base64,${b64("css-level")}")`, "a url() next to the stylesheet is found beside it");
out = prepareHtml(`<head><link rel="stylesheet" href="css/fonts.css"></head>`, files, opts);
has(out, `url("data:font/woff2;base64,${files["fonts/face.woff2"]}")`, "a font referred to by a stylesheet of a subfolder is inlined");
out = prepareHtml(`<head><style>.b { background: url(logo.png); }</style></head>`, files, opts);
has(out, `url("${PNG_URL}")`, "url() inside an inline style is inlined");
out = prepareHtml(`<div style="background: url(logo.png)"></div>`, files, opts);
has(out, `style="background: url(&quot;${PNG_URL}&quot;)"`, "url() in a style attribute is inlined, with its quotes escaped");

// ---- images and other media ------------------------------------------------------------------------------------
out = prepareHtml(`<body><img src="logo.png" alt="x"></body>`, files, opts);
has(out, `<img src="${PNG_URL}" alt="x">`, "an img with a known png gets a data URL");
out = prepareHtml(`<body><img src='logo.png'></body>`, files, opts);
has(out, `<img src='${PNG_URL}'>`, "a single-quoted img keeps its quote style");
out = prepareHtml(`<body><img src=logo.png></body>`, files, opts);
has(out, `<img src=${PNG_URL}>`, "an unquoted img is replaced");
out = prepareHtml(`<body><IMG ALT="x" SRC="logo.png" /></body>`, files, opts);
has(out, `<IMG ALT="x" SRC="${PNG_URL}" />`, "upper-case and self-closing img");
out = prepareHtml(`<body><img src="photo.jpg"><img src="none.png"></body>`, files, opts);
has(out, `<img src="data:image/jpeg;base64,${files["photo.jpg"]}">`, "a jpg file inside the extension");
has(out, `<img src="none.png">`, "a missing image is left alone");
out = prepareHtml(`<body><img src="https://example.com/x.png"></body>`, files, opts);
has(out, `src="https://example.com/x.png"`, "an external image is untouched");
out = prepareHtml(`<head><link rel="icon" href="fav.ico"></head>`, files, opts);
has(out, `href="data:image/x-icon;base64,${files["fav.ico"]}"`, "a favicon link gets a data URL");
out = prepareHtml(`<body><a href="other.html">next</a></body>`, files, opts);
has(out, `<a href="other.html">next</a>`, "a link to another page is not media and stays");
out = prepareHtml(`<body><!-- <img src="logo.png"> --><p>a < b</p></body>`, files, opts);
has(out, `<!-- <img src="logo.png"> -->`, "an image inside a comment is not touched");
has(out, "<p>a < b</p>", "a stray < in text is kept");

// ---- the bootstrap ------------------------------------------------------------------------------------------------
out = prepareHtml(`<html><head><meta charset="utf-8"><script src="app.js"></script></head><body></body></html>`, files, opts);
has(out, `<head>${BOOT_OPEN}`, "the bootstrap is the first thing in the head");
ok(out.indexOf("var ID = 7;") < out.indexOf("var x = 1;"), "the bootstrap runs before the page's own script");
same(out.split("var ID = ").length - 1, 1, "the bootstrap is in the page once");
has(out, `<meta charset="utf-8">`, "the page's own head content stays after it");
out = prepareHtml(`<HTML><HEAD data-x="1"><TITLE>t</TITLE></HEAD></HTML>`, files, opts);
has(out, `<HEAD data-x="1"><script>`, "an upper-case head keeps its attributes and gets the bootstrap first");
out = prepareHtml(`<html><body>hi</body></html>`, files, opts);
has(out, `<html><head><script>(function () {`, "a page with an html tag but no head gets a head after it");
has(out, "</head><body>hi</body></html>", "the new head is closed before the body");
out = prepareHtml(`<b>Hi</b>`, files, opts);
ok(out.startsWith("<script>(function () {"), "a fragment with no head or html gets the bootstrap at its start");
has(out, "<b>Hi</b>", "the fragment's own text stays");
out = prepareHtml(`<!DOCTYPE html><p>x</p>`, files, opts);
ok(out.startsWith("<!DOCTYPE html><script>(function () {"), "after a doctype, the bootstrap keeps the page in standards mode");
out = prepareHtml("", files, opts);
ok(out.startsWith(BOOT_OPEN) && out.endsWith("</script>"), "an empty page is only the bootstrap");
const boot = bootstrapElement(7, "html");
has(boot, "var ID = 7;", "the bootstrap carries the dialog's number");
has(boot, "var KIND = 'html';", "the html kind is set in the bootstrap");
has(bootstrapElement(9, "web"), "var KIND = 'web';", "the web kind is set in the bootstrap");
hasNot(boot.slice("<script>".length, -"</script>".length), "</script", "the bootstrap cannot end its own element");
has(boot, "window.sketchup", "the bootstrap defines window.sketchup");
has(boot, "rodeoDialog: ID, booted: true", "the bootstrap says the page is listening");
has(boot, "'*'", "messages to the parent go to any origin, the parent being the only listener");

// ---- WebDialog skp: navigation ---------------------------------------------------------------------------------------
out = prepareHtml(`<head><script>window.location = 'skp:Window_Ready';</script></head>`, files, web);
has(out, `__rodeoSkp('skp:Window_Ready');`, "window.location = skp: becomes a call to __rodeoSkp");
hasNot(out, "window.location = 'skp", "the original assignment is gone");
has(prepareHtml(`<script>window.location = 'skp:update_transformation@' + entity_ma;</script>`, files, web), `__rodeoSkp('skp:update_transformation@' + entity_ma);`, "a concatenated parameter string is one expression");
has(rewriteSkpCalls(`location.href = "skp:x@1";`), `__rodeoSkp("skp:x@1");`, "location.href = is rewritten");
has(rewriteSkpCalls(`document.location = 'skp:y';`), `__rodeoSkp('skp:y');`, "document.location = is rewritten");
has(rewriteSkpCalls(`if (ok) window.location = 'skp:z';`), `if (ok) __rodeoSkp('skp:z');`, "an assignment after an if is rewritten");
has(rewriteSkpCalls(`else window.location = 'skp:q';`), `else __rodeoSkp('skp:q');`, "an assignment after else is rewritten");
has(rewriteSkpCalls(`window.location = 'skp:a' +\n  'b';`), `__rodeoSkp('skp:a' +\n  'b');`, "a statement continued after + is one expression");
has(rewriteSkpCalls(`window.location = 'skp:a'\nvar y = 2;`), `__rodeoSkp('skp:a')\nvar y = 2;`, "a line break ends a statement");
has(rewriteSkpCalls(`var location = 'skp:a';`), `var location = 'skp:a';`, "a variable named location is not rewritten");
has(rewriteSkpCalls(`if (location == 'skp:a') { }`), `if (location == 'skp:a') { }`, "a comparison is not rewritten");
has(rewriteSkpCalls(`window.location = window.location;`), `__rodeoSkp(window.location);`, "a self assignment is rewritten and then does nothing");
has(rewriteSkpCalls(`window.location = 'http://example.com/p';`), `__rodeoSkp('http://example.com/p');`, "a real address goes through the same call, which navigates");
has(rewriteSkpCalls(`window.location = 'skp:a'; window.location = 'skp:b';`), `__rodeoSkp('skp:a'); __rodeoSkp('skp:b');`, "two in a line are both rewritten");
has(rewriteSkpCalls(`window.location = f('skp:a;b');`), `__rodeoSkp(f('skp:a;b'));`, "a semicolon inside a string does not end the statement");
has(rewriteSkpCalls(`window.location = (a ? 'skp:x' : 'skp:y');`), `__rodeoSkp((a ? 'skp:x' : 'skp:y'));`, "a parenthesised expression is one argument");
out = prepareHtml(`<body><button onclick="window.location = 'skp:Event_Accept'">ok</button></body>`, files, web);
has(out, `onclick="__rodeoSkp('skp:Event_Accept')"`, "an onclick attribute is rewritten and keeps its quotes");
out = prepareHtml(`<body><button onclick='window.location="skp:c"'>x</button></body>`, files, web);
has(out, `onclick='__rodeoSkp("skp:c")'`, "an onclick in single quotes is rewritten");
out = prepareHtml(`<body><a href="skp:close">x</a></body>`, files, web);
has(out, `href="skp:close"`, "an skp: link is left for the bootstrap's click handler");
out = prepareHtml(`<script>window.location = 'skp:Window_Ready';</script>`, files, opts);
has(out, `window.location = 'skp:Window_Ready';`, "a HtmlDialog page is not rewritten");
out = prepareHtml(`<script>window.location = 'skp:x';</script>`, files, web);
has(out, "var KIND = 'web';", "a web page's bootstrap says so");
has(prepareHtml(`<script src="app.js"></script>`, { "app.js": b64("window.location = 'skp:in';") }, web), `__rodeoSkp('skp:in');`, "a script inlined from a file is rewritten for a web page");
ok(rewriteSkpCalls("nothing here").length === "nothing here".length, "a script without navigation is unchanged");

// ---- ready for the view ---------------------------------------------------------------------------------------------------
out = prepareHtml(`<html><head><script src="app.js"></script></head><body><img src="logo.png"></body></html>`, files, opts);
ok(out.indexOf(BOOT_OPEN) < out.indexOf("var x = 1;") && out.indexOf("var x = 1;") < out.indexOf("<body>"), "the order is bootstrap, the page's script, then the body");
has(out, `<img src="${PNG_URL}">`, "a page with a script and an image is prepared in one go");
hasNot(out, "logo.png", "no file name of the extension remains in the prepared page");
same(resolveRef("app.js", ""), "app.js", "keys match what Ruby sends");
out = prepareHtml(`<head><script src="app.js"></script></head>`, {}, opts);
has(out, 'src="app.js"', "with no files at all, references stay");

const quoted = parseStartTag(`<a title="a>b" href='x'>`, 0);
ok(quoted !== null && quoted.attrs.length === 2 && quoted.attrs[0]!.value === "a>b", "a > inside a quoted value does not end the tag");
same(parseStartTag(`<a href="x`, 0), null, "an unterminated tag is not a tag");
const selfClosing = parseStartTag(`<img src="a.png" />`, 0);
same(selfClosing?.attrs.length, 1, "a self-closing tag has its attribute and no more");

console.log(`htmlPage: ${passed} checks passed`);
