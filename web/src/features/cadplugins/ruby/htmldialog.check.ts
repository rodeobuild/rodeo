// Checks SketchUp's HTML windows (api/61_htmldialog.rb, calls/htmldialog.ts) under Node, with a FAKE
// `side.htmlDialogs` that records what it is told and plays the page's part: the fake keeps each window's
// spec, and a page call is the dispatch the view makes for a callback. Run from web/:
//   npx tsx src/features/cadplugins/ruby/htmldialog.check.ts

import { done, ok, rubyKit, same, type RubyKit } from "./rubyCheck.ts";
import "./calls/htmldialog.ts";
import type { HtmlDialogHost, HtmlDialogSpec, HtmlPlace } from "./calls/htmldialog.ts";

interface Win {
  readonly id: number;
  spec: HtmlDialogSpec;
  scripts: string[];
  rect: HtmlPlace[];
  fronts: number;
  readonly closers: Array<() => void>;
}

const wins = new Map<number, Win>();
const opened: number[] = [];
const pageValues: Record<string, string> = { name: "typed" };
let kit: RubyKit;

/** Closes a window the way the view does: its closers run, and the on-closed callback follows. */
function takeAway(id: number): void {
  const w = wins.get(id);
  if (!w) return;
  wins.delete(id);
  for (const resolve of w.closers.splice(0)) resolve();
}

/** A close the user asks for: the can-close block answers first, then the window goes if it may. */
async function userClose(id: number): Promise<boolean> {
  const w = wins.get(id);
  if (!w) return false;
  const answer = await kit.ruby.dispatch(w.spec.callback, ["__can_close", []]);
  if (answer === "false") return false;
  takeAway(id);
  await kit.ruby.dispatch(w.spec.callback, ["__closed", []]);
  return true;
}

/** The page's own call: what the view dispatches for a callback the page named. */
function pageCall(id: number, name: string, args: unknown[]): Promise<string> {
  const w = wins.get(id);
  if (!w) throw new Error(`no window ${id} is open`);
  return kit.ruby.dispatch(w.spec.callback, [name, args]);
}

const fake: HtmlDialogHost = {
  open(id, spec) {
    opened.push(id);
    wins.set(id, { id, spec, scripts: [], rect: [], fronts: 0, closers: [] });
  },
  script(id, js) {
    wins.get(id)?.scripts.push(js);
  },
  close(id) {
    const w = wins.get(id);
    if (!w) return;
    takeAway(id);
    // like the view, the on-closed block runs after Ruby's call has finished
    setTimeout(() => void kit.ruby.dispatch(w.spec.callback, ["__closed", []]), 0);
  },
  visible(id) {
    return wins.has(id);
  },
  place(id, rect) {
    wins.get(id)?.rect.push(rect);
  },
  front(id) {
    const w = wins.get(id);
    if (w) w.fronts++;
  },
  async getValue(id, elementId) {
    return wins.has(id) ? (pageValues[elementId] ?? "") : "";
  },
  closed(id) {
    const w = wins.get(id);
    if (!w) return Promise.resolve();
    return new Promise<void>((resolve) => w.closers.push(resolve));
  },
};

const PAGE_JS = "window.appReady = true;";
const PAGE_CSS = ".hero { color: red; }";
const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const PNG_B64 = Buffer.from(PNG).toString("base64");

kit = await rubyKit({
  files: {
    "ext/html/page.html": `<!DOCTYPE html>
<html><head><title>Page</title>
<link rel="stylesheet" href="site.css">
<script src="app.js"></script>
</head><body><img src="logo.png"><a href="next.html">next</a></body></html>`,
    "ext/html/app.js": PAGE_JS,
    "ext/html/site.css": PAGE_CSS,
    "ext/html/logo.png": PNG,
    "ext/html/sub/deep.txt": "deep",
    "ext/other/unrelated.js": "var unrelated = 1;",
  },
  side: { htmlDialogs: fake },
});
kit.side.dispatch = (handler, args) => kit.ruby.dispatch(handler, args);

const modelOk = await kit.run("Sketchup.active_model.class.name");
same(modelOk, "Sketchup::Model", "the drawing is there for the dialog's callbacks");

// ---- construction -------------------------------------------------------------------------------------
same(await kit.run(`UI::HtmlDialog.new(dialog_title: "T", preferences_key: "k", scrollable: true, resizable: true, width: 300, height: 450, min_width: 230, min_height: 200, max_width: 1000, style: UI::HtmlDialog::STYLE_DIALOG).class.name`), "UI::HtmlDialog", "HtmlDialog takes keyword arguments");
same(await kit.run(`UI::HtmlDialog::STYLE_DIALOG == UI::HtmlDialog::STYLE_WINDOW`), "false", "the styles are different constants");
same(await kit.run(`[UI::HtmlDialog::STYLE_DIALOG, UI::HtmlDialog::STYLE_WINDOW, UI::HtmlDialog::STYLE_UTILITY].uniq.length`), "3", "three styles");
same(await kit.run(`UI::HtmlDialog.const_defined?(:CEF_VERSION) && UI::HtmlDialog.const_defined?(:CHROME_VERSION)`), "true", "the version constants exist");
same(await kit.run(`UI::HtmlDialog.new(dialog_title: "x").visible?`), "false", "a new dialog is not visible");
same(await kit.run(`UI::HtmlDialog.new({dialog_title: "hash form"}).class.name`), "UI::HtmlDialog", "HtmlDialog takes a hash too");
same(await kit.run(`UI::WebDialog.new(dialog_title: "W", width: 200, height: 100).class.name`), "UI::WebDialog", "WebDialog takes keyword arguments");
same(await kit.run(`UI::WebDialog.new("Old", true, "pref", 640, 480, 10, 20, false).class.name`), "UI::WebDialog", "WebDialog takes its positional arguments");
same(await kit.run(`UI::WebDialog.new({dialog_title: "H", width: 90}).class.name`), "UI::WebDialog", "WebDialog takes a hash");
same(await kit.run(`UI::WebDialog.new.visible?`), "false", "a WebDialog with no arguments is not visible");
same(await kit.run(`
class QuadWindow < UI::WebDialog
  def initialize(*args)
    super
    @closing = false
    set_on_close { @closing = true }
  end
  def closing? = @closing
end
$quad = QuadWindow.new("Q", true, "q", 300, 200, 0, 0, true)
$quad.closing?`), "false", "a subclass of WebDialog with its own initialize works");

// ---- content ----------------------------------------------------------------------------------------------
const plain = await kit.run(`$plain = UI::HtmlDialog.new(dialog_title: "T", width: 300, height: 450, min_width: 230, min_height: 200, max_width: 1000); $plain.set_html("<p>hi</p>"); $plain.show; $plain.visible?`);
same(plain, "true", "a shown dialog is visible");
let spec = wins.get(opened[0]!)!.spec;
same(spec.title, "T", "the title is passed");
same(spec.kind, "html", "an HtmlDialog is of kind html");
same(spec.width, 300, "the width is passed");
same(spec.height, 450, "the height is passed");
same(spec.minWidth, 230, "the minimum width is passed");
same(spec.minHeight, 200, "the minimum height is passed");
same(spec.maxWidth, 1000, "the maximum width is passed");
same(spec.maxHeight, -1, "no maximum height is -1");
same(spec.modal, false, "show is not modal");
same(spec.resizable, true, "resizable is passed");
same(spec.center, false, "a window with no centre request is not centred");
same(spec.left, null, "no left was given");
ok(spec.html !== null && spec.html.includes("<p>hi</p>"), "the page's HTML reaches the view");
ok(spec.html !== null && spec.html.includes("var ID = " + spec.callback + ";"), "the bootstrap carries the dialog's number");
ok(spec.html !== null && spec.html.startsWith("<script>(function"), "a fragment with no head gets the bootstrap at its start");
ok(spec.html !== null && spec.html.includes("window.sketchup"), "the page gets window.sketchup");
same(spec.url, null, "a set_html page has no address");
same(await kit.run("$plain.visible?"), "true", "visible? answers from the view");
same(await kit.run("$plain.show; 1"), "1", "show of an open dialog brings it to the front");
same(opened.length, 1, "showing again did not open a second window");
same(wins.get(opened[0]!)!.fronts, 1, "and it was brought to the front");

same(await kit.run(`$plain.center; 1`), "1", "center runs");
same(wins.get(opened[0]!)!.rect.at(-1)?.center, true, "center is passed to the view");
same(await kit.run(`$plain.set_size(500, 300)`), "true", "set_size is true for HtmlDialog");
same(wins.get(opened[0]!)!.rect.at(-1)?.width, 500, "set_size passes the width");
same(wins.get(opened[0]!)!.rect.at(-1)?.height, 300, "set_size passes the height");
same(await kit.run(`$plain.set_position(40, 60)`), "true", "set_position is true for HtmlDialog");
same(wins.get(opened[0]!)!.rect.at(-1)?.left, 40, "set_position passes the left");
same(wins.get(opened[0]!)!.rect.at(-1)?.top, 60, "set_position passes the top");
same(await kit.run(`$plain.get_size.inspect`), "[500, 300]", "get_size gives the size set");
same(await kit.run(`$plain.get_position.inspect`), "[40, 60]", "get_position gives the position set");
same(await kit.run(`$plain.bring_to_front.inspect`), "nil", "bring_to_front gives nil");
ok(wins.get(opened[0]!)!.fronts >= 2, "bring_to_front reached the view");
same(await kit.run(`$plain.execute_script("app.x = 1"); 2`), "2", "execute_script runs");
same(await kit.run(`$plain.execute_script("app.y = 2").inspect`), "nil", "HtmlDialog's execute_script gives nil");
ok(wins.get(opened[0]!)!.scripts.includes("app.x = 1") && wins.get(opened[0]!)!.scripts.includes("app.y = 2"), "the script reached the view");

// ---- set_file: the page's files come with it -------------------------------------------------------------
await kit.run(`$file = UI::HtmlDialog.new(dialog_title: "File"); $file.set_file("/plugins/ext/html/page.html"); $file.show`);
const fileWin = wins.get(opened[1]!)!;
ok(fileWin.spec.html !== null && fileWin.spec.html.includes(`<script>${PAGE_JS}</script>`), "a script beside the page is inlined");
ok(fileWin.spec.html !== null && !fileWin.spec.html.includes('src="app.js"'), "the inlined script has no src left");
ok(fileWin.spec.html !== null && fileWin.spec.html.includes(`<style>${PAGE_CSS}</style>`), "a stylesheet beside the page is inlined");
ok(fileWin.spec.html !== null && fileWin.spec.html.includes(`src="data:image/png;base64,${PNG_B64}"`), "an image beside the page becomes a data URL");
ok(fileWin.spec.html !== null && fileWin.spec.html.includes("<title>Page</title>"), "the page's own head is kept");
ok(fileWin.spec.html !== null && fileWin.spec.html.includes(`href="next.html"`), "a link to another page is kept as it was");
ok(fileWin.spec.html !== null && fileWin.spec.html.indexOf("window.sketchup") < fileWin.spec.html.indexOf(PAGE_JS), "the bootstrap comes before the page's script");
const fileWidth = fileWin.spec.width;
same(fileWidth, 250, "a window with no width gets the default");
same(await kit.run(`$file.visible?`), "true", "the file dialog is open");

await kit.run(`$rel = UI::WebDialog.new(dialog_title: "Rel", width: 200, height: 100); $rel.set_file("page.html", "/plugins/ext/html")`);
await kit.run(`$rel.show`);
const relWin = wins.get(opened[2]!)!;
ok(relWin.spec.html !== null && relWin.spec.html.includes(PAGE_JS), "set_file with a folder finds the page beside it");

same(await kit.run(`$addr = UI::HtmlDialog.new(dialog_title: "Addr"); $addr.set_url("https://example.com/panel"); $addr.show; 1`), "1", "set_url and show");
const addrWin = wins.get(opened[3]!)!;
same(addrWin.spec.url, "https://example.com/panel", "the address is passed");
same(addrWin.spec.html, null, "a page on an address has no prepared HTML");
same(await kit.run(`$nothere = UI::HtmlDialog.new(dialog_title: "No"); begin; $nothere.set_file("/plugins/ext/html/missing.html"); "no error"; rescue SystemCallError => e; e.class.name; end`), "Errno::ENOENT", "a missing file is raised as Ruby raises it");

// ---- callbacks ------------------------------------------------------------------------------------------------
same(await kit.run(`
$probe = nil
$ctx = nil
$probe_dialog = UI::HtmlDialog.new(dialog_title: "Probe")
$probe_dialog.set_html("<p>p</p>")
$probe_dialog.add_action_callback("probe") { |ctx, *vals| $ctx = ctx.class.name; $probe = vals }
$probe_dialog.add_action_callback("draw") { |ctx| m = Sketchup.active_model; m.start_operation("Draw from page", true); m.entities.add_line([0, 0, 0], [10, 0, 0]); m.commit_operation; nil }
$probe_dialog.show
$probe_dialog.visible?`), "true", "the probe dialog is open");
const probeId = opened[4]!;
same(await kit.run(`$probe_dialog.add_action_callback("no_block")`), "false", "a callback without a block is refused");
same(await kit.run(`$probe_dialog.add_action_callback("cb") { }`), "true", "a callback with a block is added");

const before = kit.doc.all().length;
const answer = await pageCall(probeId, "probe", [1.5, "two", true, false, null, [1, "a"], { k: "v" }, 3]);
same(answer, "null", "a callback answers nothing to the page");
same(await kit.run(`$probe.inspect`), `[1.5, "two", true, false, nil, [1, "a"], {"k" => "v"}, 3]`, "every JSON type reaches the block as its Ruby value");
same(await kit.run(`$ctx`), "Object", "the first argument is the action context");
same(await kit.run(`$probe.map(&:class).map(&:name).inspect`), `["Float", "String", "TrueClass", "FalseClass", "NilClass", "Array", "Hash", "Integer"]`, "each JSON value has its Ruby class");
await pageCall(probeId, "probe", []);
same(await kit.run(`$probe.inspect`), "[]", "a call with no arguments reaches the block with none");
await pageCall(probeId, "draw", []);
same(kit.doc.all().length, before + 1, "a drawing change made in a callback lands in the drawing");
same(await kit.run(`Sketchup.active_model.entities.count`), String(before + 1), "Ruby reads that drawing change back");
same(await pageCall(probeId, "unknown_name", [1]), "null", "a call to a name with no callback does nothing");

// two dialogs stay separate
same(await kit.run(`
$a = UI::HtmlDialog.new(dialog_title: "A")
$b = UI::HtmlDialog.new(dialog_title: "B")
$a.add_action_callback("who") { $who = "a" }
$b.add_action_callback("who") { $who = "b" }
$a.show; $b.show
[$a.visible?, $b.visible?].inspect`), "[true, true]", "two dialogs are open at once");
const aId = opened[5]!;
const bId = opened[6]!;
ok(aId !== bId && wins.get(aId)!.spec.title === "A" && wins.get(bId)!.spec.title === "B", "each has its own number and title");
await pageCall(bId, "who", []);
same(await kit.run("$who"), "b", "a callback of the second dialog runs its own block");
await pageCall(aId, "who", []);
same(await kit.run("$who"), "a", "and the first runs its own");
await kit.run(`$a.close`);
same(await kit.run(`[$a.visible?, $b.visible?].inspect`), "[false, true]", "closing one leaves the other open");

// errors in a callback: reported, and the next callback still works
await kit.run(`$boom = UI::HtmlDialog.new(dialog_title: "Boom"); $boom.add_action_callback("boom") { raise ArgumentError, "bad page call" }; $boom.add_action_callback("fine") { $fine = 1 }; $boom.show`);
const boomId = opened[7]!;
const reportedBefore = kit.reported.length;
let raised = "";
try {
  await pageCall(boomId, "boom", []);
} catch (err) {
  raised = String(err);
}
ok(/bad page call/.test(raised), "an error in a callback reaches the caller");
ok(kit.reported.length === reportedBefore + 1 && kit.reported.at(-1)!.cls === "ArgumentError", "and is reported with its class");
await pageCall(boomId, "fine", []);
same(await kit.run("$fine"), "1", "the next callback runs after an error");

// ---- close, on_closed and can_close ------------------------------------------------------------------------------
await kit.run(`
$closed_ran = 0
$refuse = true
$c = UI::HtmlDialog.new(dialog_title: "C")
$c.set_html("<p>c</p>")
$c.set_on_closed { $closed_ran += 1 }
$c.set_can_close { !$refuse }
$c.show`);
const cId = opened[8]!;
same(await kit.run(`$c.visible?`), "true", "the dialog with a can-close block is open");
same(await userClose(cId), false, "a user close the can-close block refuses is refused");
same(wins.has(cId), true, "the window stays open after a refused close");
same(await kit.run(`$c.visible?`), "true", "visible? is still true after the refusal");
same(await kit.run("$closed_ran"), "0", "on-closed did not run for a refused close");
same(await kit.run(`$refuse = false; 1`), "1", "the can-close block now allows the close");
same(await userClose(cId), true, "a user close the can-close block allows goes ahead");
same(wins.has(cId), false, "the window is gone");
await new Promise((r) => setTimeout(r, 5));
same(await kit.run("$closed_ran"), "1", "on-closed ran once the window closed");
same(await kit.run(`$c.visible?`), "false", "visible? is false after the close");
{
  let refused = false;
  try {
    await pageCall(cId, "anything", []);
  } catch {
    refused = true;
  }
  ok(refused, "a call to a closed dialog reaches no window");
}

same(await kit.run(`
$d = UI::HtmlDialog.new(dialog_title: "D")
$d.set_html("<p>d</p>")
$d.set_on_closed { $d_closed = true }
$d.show
$d.close
$d.visible?`), "false", "close takes the window away");
await new Promise((r) => setTimeout(r, 5));
same(await kit.run("$d_closed"), "true", "close runs on-closed after Ruby's call");
same(await kit.run(`$refuse = true; $d.show; $d.close; $d.visible?`), "false", "Ruby's close ignores the can-close block");

same(await kit.run(`$nocan = UI::HtmlDialog.new(dialog_title: "N"); $nocan.set_html("<p>n</p>"); $nocan.show; 1`), "1", "a dialog with no can-close block shows");
same(await userClose(opened[opened.length - 1]!), true, "with no can-close block a user close goes ahead");

// ---- show_modal blocks until the window closes --------------------------------------------------------------------
await kit.run(`$modal_seen = nil; $accepted = nil; $after_modal = nil; $m = UI::HtmlDialog.new(dialog_title: "Modal"); $m.set_html("<p>m</p>"); $m.add_action_callback("accept") { |ctx, value| $accepted = value; $m.close; nil }`);
let modalDone = false;
const modalRun = kit.run(`$m.show_modal; $after_modal = "ran"; "returned"`).then((text) => {
  modalDone = true;
  return text;
});
// wait until the window is up
let modalId = -1;
for (let i = 0; i < 200 && modalId < 0; i++) {
  await new Promise((r) => setTimeout(r, 5));
  for (const [id, w] of wins) if (w.spec.modal) modalId = id;
}
ok(modalId >= 0, "show_modal opened a modal window");
same(wins.get(modalId)!.spec.modal, true, "the modal window is marked modal");
await new Promise((r) => setTimeout(r, 20));
same(modalDone, false, "show_modal has not returned while the window is open");
const acceptAnswer = await pageCall(modalId, "accept", [{ name: "x", n: 2 }]);
same(acceptAnswer, "null", "the page's accept call ran while Ruby waited");
same(await modalRun, "returned", "show_modal returns once the window is closed");
same(modalDone, true, "and the Ruby after it ran");
same(await kit.run(`$after_modal`), "ran", "the code after show_modal ran after the close");
same(await kit.run(`$accepted.inspect`), `{"name" => "x", "n" => 2}`, "the accept block got the page's values");
same(await kit.run(`$m.visible?`), "false", "the modal window is closed");

// ---- WebDialog -------------------------------------------------------------------------------------------------
same(await kit.run(`
$web = UI::WebDialog.new(dialog_title: "Web", width: 320, height: 240)
$web.set_html("<p>web</p>")
$web.add_action_callback("ruby_messagebox") { |dialog, params| $wparams = [dialog.class.name, params]; nil }
$web.add_action_callback("no_params") { |dialog, params| $noparams = params.inspect }
$web.max_width = 700
$web.set_on_close { $web_closed = true }
$web.show { |d| $web_shown = d.class.name }
$web.visible?`), "true", "a WebDialog shows");
const webId = opened[opened.length - 1]!;
const webWin = wins.get(webId)!;
same(webWin.spec.kind, "web", "a WebDialog is of kind web");
same(webWin.spec.maxWidth, 700, "a WebDialog's maximum width is passed");
same(webWin.spec.width, 320, "a WebDialog's width is passed");
same(await kit.run("$web_shown"), "UI::WebDialog", "show with a block runs it with the dialog");
ok(webWin.spec.html !== null && webWin.spec.html.includes("var KIND = 'web';"), "a WebDialog page's bootstrap is the web one");
ok(webWin.spec.html !== null && webWin.spec.html.includes("<p>web</p>"), "a WebDialog page is the page it was given");
await pageCall(webId, "ruby_messagebox", ["Hello World"]);
same(await kit.run("$wparams.inspect"), `["UI::WebDialog", "Hello World"]`, "a skp: callback gets the dialog and the one parameter string");
await pageCall(webId, "no_params", []);
same(await kit.run("$noparams"), `""`, "a skp: link with no parameters gets an empty string");
same(await kit.run(`$web.execute_script("x = 1")`), "true", "a WebDialog's execute_script is true");
ok(webWin.scripts.includes("x = 1"), "and the script reached the view");
same(await kit.run(`$web.set_size(400, 300).inspect`), "nil", "a WebDialog's set_size is nil");
same(webWin.rect.at(-1)?.width, 400, "a WebDialog's set_size passes the width");
same(await kit.run(`$web.set_position(5, 6).inspect`), "nil", "a WebDialog's set_position is nil");
same(webWin.rect.at(-1)?.top, 6, "a WebDialog's set_position passes the top");
same(await kit.run(`$web.min_width = 50; $web.min_width`), "50", "a WebDialog keeps its minimum width");
same(await kit.run(`$web.set_background_color(nil); $web.navigation_buttons_enabled = false; $web.set_full_security.class.name`), "UI::WebDialog", "the screen-only settings are accepted");

ok(webWin.spec.html !== null, "the WebDialog page is prepared");
same(await kit.run(`$web.get_element_value("name")`), "typed", "get_element_value asks the page for a field's value");
same(await kit.run(`$web.get_element_value("missing")`), "", "a field the page does not have gives an empty string");
await userClose(webId);
await new Promise((r) => setTimeout(r, 5));
same(await kit.run("$web_closed"), "true", "a WebDialog's set_on_close runs when it closes");

same(await kit.run(`
$skpweb = UI::WebDialog.new(dialog_title: "S")
$skpweb.set_html("<p>s</p>")
$skpweb.show_modal
$skpweb.visible?`), "true", "a WebDialog's show_modal does not wait for the window");
same(await kit.run(`$skpweb.close; $skpweb.visible?`), "false", "and it closes");

// a subclass of WebDialog, as Quadface Tools has one
same(await kit.run(`$quad.set_html("<p>q</p>"); $quad.show; $quad.visible?`), "true", "a subclass opens its window");
same(wins.get(opened[opened.length - 1]!)!.spec.title, "Q", "with its title");
await userClose(opened[opened.length - 1]!);
await new Promise((r) => setTimeout(r, 5));
same(await kit.run("$quad.closing?"), "true", "and its own set_on_close ran when it closed");

// ---- no window to show in ---------------------------------------------------------------------------------------------
const saved = kit.side.htmlDialogs;
delete kit.side.htmlDialogs;
same(await kit.run(`UI::HtmlDialog.new(dialog_title: "No window").visible?`), "false", "with no window, visible? is false");
same(await kit.run(`$nowin = UI::HtmlDialog.new(dialog_title: "No window"); $nowin.set_html("<p>x</p>"); begin; $nowin.show; "no error"; rescue => e; e.message; end`), "there is no window to show the dialog in", "show with no window says so");
same(await kit.run(`$nowin.close.inspect`), "nil", "close with no window does nothing");
same(await kit.run(`$nowin.execute_script("1").inspect`), "nil", "execute_script with no window does nothing");
same(await kit.run(`$nowin.set_size(1, 2)`), "true", "set_size with no window does nothing");
same(await kit.run(`$nowin.get_size.inspect`), "nil", "get_size with no window is nil");
kit.side.htmlDialogs = saved;

// ---- defaults ----------------------------------------------------------------------------------------------------------
same(await kit.run(`$dflt = UI::HtmlDialog.new({}); $dflt.show; 1`), "1", "a dialog with no properties opens");
same(wins.get(opened[opened.length - 1]!)!.spec.width, 250, "its default width is 250");
same(wins.get(opened[opened.length - 1]!)!.spec.height, 250, "its default height is 250");
same(wins.get(opened[opened.length - 1]!)!.spec.resizable, true, "and it is resizable by default");
same(await kit.run(`$dflt.set_on_closed { }; $dflt.close; $dflt.visible?`), "false", "close with a block set works");

// ---- a subclass that overrides show and calls show_modal (solid inspector) does not loop -------------------------

same(await kit.run(`class LoopWin < UI::WebDialog; def show; show_modal {}; end; end; $loop = LoopWin.new("L"); $loop.set_html("<p>l</p>"); $loop.show; "shown"`), "shown", "show calling show_modal returns instead of recursing");
same(await kit.run(`$loop.visible?`), "true", "and the window is open");
same(await kit.run(`$loop.close; $loop.visible?`), "false", "and it closes");

done("htmldialog");
