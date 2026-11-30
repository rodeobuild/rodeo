// Checks the UI module (message boxes, input boxes, file panels, menus, context menus, toolbars and
// commands, notifications, timers, web links) end to end under Node: Ruby runs the SketchUp API, and
// the calls answer through stand-ins for the page that the checks drive. Run from web/:
//   npx tsx src/features/cadplugins/ruby/ui.check.ts

import { done, ok, rubyKit, same } from "./rubyCheck.ts";
import type { FilePanelAnswer, FilePanelKind, RubyMenuItem, RubyToolbar } from "./calls/ui.ts";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>';
const big = new Uint8Array(300 * 1024);

const shown: { text: string; type: number; title: string }[] = [];
const answers: number[] = [];
const asked: { prompts: string[]; defaults: string[]; lists: string[]; title: string }[] = [];
const inputs: (string[] | null)[] = [];
const panels: { kind: FilePanelKind; title: string; directory: string; filter: string }[] = [];
const panelAnswers: (FilePanelAnswer | null)[] = [];

const k = await rubyKit({
  files: {
    "icons/a.svg": SVG,
    "icons/b.png": Uint8Array.from([137, 80, 78, 71]),
    "icons/c.pdf": Uint8Array.from([37, 80, 68, 70]),
    "icons/d.jpg": Uint8Array.from([255, 216, 255]),
    "icons/e.gif": Uint8Array.from([71, 73, 70]),
    "icons/f.bmp": Uint8Array.from([66, 77]),
    "icons/big.png": big,
  },
});

async function errs(code: string, pattern: RegExp, what: string): Promise<void> {
  const r = await k.run(code);
  ok(r.startsWith("ERROR:") && pattern.test(r), `${what}: got ${JSON.stringify(r)}`);
}

// ---- before any page member is given: constants, sounds, and what needs the page ----------------

const constants: [string, string][] = [
  ["MB_OK", "0"], ["MB_OKCANCEL", "1"], ["MB_ABORTRETRYIGNORE", "2"], ["MB_YESNOCANCEL", "3"],
  ["MB_YESNO", "4"], ["MB_RETRYCANCEL", "5"], ["MB_MULTILINE", "4096"],
  ["IDOK", "1"], ["IDCANCEL", "2"], ["IDABORT", "3"], ["IDRETRY", "4"], ["IDIGNORE", "5"], ["IDYES", "6"], ["IDNO", "7"],
  ["MF_ENABLED", "0"], ["MF_GRAYED", "1"], ["MF_DISABLED", "2"], ["MF_CHECKED", "8"], ["MF_UNCHECKED", "0"],
  ["TB_HIDDEN", "0"], ["TB_VISIBLE", "1"], ["TB_NEVER_SHOWN", "-1"],
];
for (const [name, want] of constants) same(await k.run(`${name}.inspect`), want, `${name} is ${want}`);

same(await k.run("UI.beep.inspect"), "nil", "UI.beep does nothing and gives nil");
same(await k.run('UI.play_sound("x.wav").inspect'), "nil", "UI.play_sound is a no-op");
same(await k.run("UI.scale_factor.inspect"), "1.0", "the scale factor is 1.0");
same(await k.run("UI.scale_factor(nil).inspect"), "1.0", "the scale factor takes a view and is still 1.0");

await errs('UI.messagebox("x")', /nobody to show a message to/, "a message box with no page is an error");
await errs('UI.inputbox(["a"], ["b"])', /nobody to ask for input/, "an input box with no page is an error");
await errs('UI.openpanel("t")', /nobody to choose a file/, "a file panel with no page is an error");
await errs('UI.start_timer(0) { }', /no clock/, "a timer with no page is an error");
await errs('UI.openURL("https://rodeo.build")', /nobody to open a web page/, "a web link with no page is an error");
same(await k.run('UI.openURL("file:///etc/passwd").inspect'), "false", "a file link is refused before the page is asked");
same(await k.run("UI::Notification.new(\"EXT\", \"Hi\").show.inspect"), "true", "a notification with no page shows nothing and says true");

// ---- message boxes ---------------------------------------------------------------------------

k.side.messagebox = async (text, type, title) => {
  shown.push({ text, type, title });
  return answers.shift() ?? 1;
};
for (const type of [0, 1, 2, 3, 4, 5, 4096]) {
  shown.length = 0;
  same(await k.run(`UI.messagebox("hi ${type}", ${type}, "Title ${type}").inspect`), "1", `a message box of type ${type} gives the page's answer`);
  ok(shown.length === 1 && shown[0]!.type === type && shown[0]!.text === `hi ${type}` && shown[0]!.title === `Title ${type}`, `type ${type} reaches the page with its text and title`);
}
shown.length = 0;
same(await k.run('UI.messagebox("plain").inspect'), "1", "a message box with no type gives the page's answer");
ok(shown[0]!.type === 0 && shown[0]!.title === "", "the default type is MB_OK and the title empty");
answers.push(7);
same(await k.run('UI.messagebox("Really?", MB_YESNO, "Q").inspect'), "7", "the page's answer IDNO comes back");
answers.push(2);
same(await k.run('UI.messagebox("Stop?", MB_OKCANCEL, "Q") == IDCANCEL'), "true", "IDCANCEL compares as the answer");
answers.push(6);
same(await k.run('UI.messagebox("Yes?", MB_YESNOCANCEL).class.name'), "Integer", "the answer is an Integer");

// ---- input boxes ------------------------------------------------------------------------------

k.side.inputbox = async (prompts, defaults, lists, title) => {
  asked.push({ prompts, defaults, lists, title });
  if (inputs.length === 0) return null;
  return inputs.shift() ?? null;
};

inputs.push(["Bob"]);
same(await k.run('UI.inputbox(["Name"], ["x"], "Who").inspect'), '["Bob"]', "the typed text comes back as a String");
same(JSON.stringify(asked.at(-1)), JSON.stringify({ prompts: ["Name"], defaults: ["x"], lists: [""], title: "Who" }), "the page is asked for the prompts, the defaults, no list and the title");

inputs.push(["12"]);
same(await k.run('UI.inputbox(["N"], [3]).inspect'), "[12]", "an Integer default gives an Integer");
same(JSON.stringify(asked.at(-1)!.defaults), '["3"]', "the default is shown as its text");
inputs.push(["-4"]);
same(await k.run('UI.inputbox(["N"], [3]).first.class.name'), "Integer", "the Integer is an Integer");
inputs.push(["3.25"]);
same(await k.run('UI.inputbox(["F"], [2.0]).inspect'), "[3.25]", "a Float default gives a Float");
inputs.push(["-4"]);
same(await k.run('UI.inputbox(["N"], [3]).inspect'), "[-4]", "a negative whole number reads");
inputs.push(["hello world"]);
same(await k.run('UI.inputbox(["S"], ["x"]).first.class.name'), "String", "a String default gives a String");
inputs.push(["hello world"]);
same(await k.run('UI.inputbox(["S"], ["x"]).inspect'), '["hello world"]', "a String keeps its spaces");

inputs.push(["300mm"]);
same(await k.run('(UI.inputbox(["L"], [1.to_l]).first.to_f - 300 / 25.4).abs < 0.0001'), "true", "a Length default reads a length in the drawing's units");
inputs.push(["300mm"]);
same(await k.run('UI.inputbox(["L"], [1.to_l]).first.is_a?(Sketchup::Length).inspect'), "true", "a Length default gives a Length");
const messagesBeforeLength = shown.length;
inputs.push(["abc"], ["2 in"]);
same(await k.run('(UI.inputbox(["L"], [1.to_l]).first.to_f - 2).abs < 0.0001'), "true", "a length that does not read is asked again");
ok(shown.length === messagesBeforeLength + 1, "the refused length is shown in a message box first");

inputs.push(["b"]);
same(await k.run('UI.inputbox(["Pick"], ["a"], ["a|b|c"], "Choose").inspect'), '["b"]', "a dropdown answer comes back as its text");
same(asked.at(-1)!.lists[0], "a|b|c", "the dropdown's list goes to the page");
same(asked.at(-1)!.title, "Choose", "the title with a list is the fourth argument");

inputs.push(null);
same(await k.run('UI.inputbox(["x"], ["y"]).inspect'), "false", "a cancelled input box gives false");
inputs.push(null);
same(await k.run('UI.inputbox(["x"], ["y"]) == false'), "true", "cancel is false, not nil");

const messagesBeforeBad = shown.length;
const askedBeforeBad = asked.length;
inputs.push(["abc"], ["7"]);
same(await k.run('UI.inputbox(["Count"], [1]).inspect'), "[7]", "a number that does not read is asked again, then accepted");
same(asked.length - askedBeforeBad, 2, "the page was asked twice");
same(asked.at(-1)!.defaults[0], "abc", "the second time the page shows what was typed");
ok(shown.length === messagesBeforeBad + 1 && /valid value for Count/.test(shown.at(-1)!.text), "the refusal says which value");

inputs.push(["1.5x"], ["2.5"]);
same(await k.run('UI.inputbox(["Scale"], [1.0]).inspect'), "[2.5]", "a Float that does not read is asked again");
inputs.push(["1e3"]);
same(await k.run('UI.inputbox(["Scale"], [1.0]).inspect'), "[1000.0]", "a Float in exponent form reads");
inputs.push(["2.5"]);
same(await k.run('UI.inputbox(["Count"], [1]).inspect'), "false", "an Integer that is 2.5 is refused and asked again, and cancelled when the page gives nothing");

inputs.push(["v"]);
same(await k.run('UI.inputbox(["a"], ["b"]).inspect'), '["v"]', "the two-array form works");
same(asked.at(-1)!.title, "", "with no title it is empty");
inputs.push(["z"]);
same(await k.run('UI.inputbox(["a"]).inspect'), '["z"]', "the one-array form works, with no defaults");
same(JSON.stringify(asked.at(-1)!.defaults), '[""]', "and shows an empty text for the prompt with no default");
inputs.push(["1", "x"]);
same(await k.run('UI.inputbox(["n", "s"], [0, "y"]).inspect'), '[1, "x"]', "several prompts come back in order, each as its default's type");
same(JSON.stringify(asked.at(-1)!.prompts), '["n","s"]', "the prompts go to the page in order");
inputs.push(["ok"]);
same(await k.run('UI.inputbox(["Q"], ["x"], "Titled").inspect'), '["ok"]', "the title may be the third argument");
same(asked.at(-1)!.title, "Titled", "and it reaches the page");

// ---- file panels -------------------------------------------------------------------------------

k.side.filePanel = async (kind, title, directory, filter) => {
  panels.push({ kind, title, directory, filter });
  return panelAnswers.shift() ?? null;
};

same(await k.run('UI.openpanel("Open", "/x", "f").inspect'), "nil", "a cancelled open panel gives nil");
same(panels.at(-1)!.kind, "open", "the open panel asks for an open");
same(JSON.stringify([panels.at(-1)!.title, panels.at(-1)!.directory, panels.at(-1)!.filter]), '["Open","/x","f"]', "its title, folder and filter go to the page");

panelAnswers.push({ path: "/home/open/notes/model.txt", bytes: Buffer.from("hello").toString("base64") });
same(await k.run('File.read(UI.openpanel("Open", "", ""))'), "hello", "an opened file's bytes are readable from Ruby");
same(await k.run('File.exist?("/home/open/notes/model.txt").inspect'), "true", "and the file exists in Ruby's file system");
panelAnswers.push({ path: "/home/open/none.txt" });
same(await k.run('UI.openpanel("t").inspect'), '"/home/open/none.txt"', "an open panel path with no bytes is returned as it is");
same(await k.run('File.exist?("/home/open/none.txt").inspect'), "false", "and nothing is written for it");

panelAnswers.push({ path: "/home/saved/out.skp" });
same(await k.run('UI.savepanel("Save", "", "out.skp")'), "/home/saved/out.skp", "a save panel gives the path");
same(panels.at(-1)!.kind, "save", "the save panel asks for a save");
panelAnswers.push(null);
same(await k.run('UI.savepanel("Save").inspect'), "nil", "a cancelled save panel gives nil");
panelAnswers.push({ path: "/elsewhere/x.skp" });
await errs('UI.savepanel("Save", "", "x")', /path under \/home\/saved\//, "a save panel path outside /home/saved is refused");
same(JSON.stringify(k.side.savePaths), '["/home/saved/out.skp"]', "the save paths the page can offer: only the one that was given");

panelAnswers.push({ path: "/home/saved/dir" });
same(await k.run('UI.select_directory(title: "Pick", directory: "/x")'), "/home/saved/dir", "a directory chosen with keywords");
same(panels.at(-1)!.kind, "directory", "the directory panel asks for a directory");
same(panels.at(-1)!.title, "Pick", "with its title");
panelAnswers.push({ path: "/home/a" });
same(await k.run('UI.select_directory(title: "P", select_multiple: true).inspect'), '["/home/a"]', "several directories come back as an array");
panelAnswers.push(null);
same(await k.run('UI.select_directory({title: "H"}).inspect'), "nil", "a cancelled directory panel gives nil, also with a hash");
same(panels.filter((p) => p.kind === "directory").length, 3, "three directory choices were asked");

// ---- menus -------------------------------------------------------------------------------------

const MENUS = ["File", "Edit", "View", "Camera", "Draw", "Tools", "Window", "Extensions", "Help", "Developer", "Procedures"];
await k.run(`[${MENUS.map((m) => `"${m}"`).join(", ")}].each { |n| UI.menu(n).add_item("#{n} item") { } }; nil`);
const items = (): RubyMenuItem[] => k.side.menuItems ?? [];
for (const m of MENUS) ok(items().some((i) => i.menu === m && i.label === `${m} item`), `${m} is a menu a plug-in can add to`);
await k.run('UI.menu("file").add_item("lower") { }');
ok(items().some((i) => i.menu === "File" && i.label === "lower"), "menu names are found in any case");
await k.run('UI.menu("Plugins").add_item("Old name") { }');
ok(items().some((i) => i.menu === "Extensions" && i.label === "Old name"), "Plugins is the Extensions menu");
await errs('UI.menu("Nope")', /unknown menu name: Nope/, "an unknown menu name is an error");
same(await k.run('UI.menu("Tools").class.name'), "Sketchup::Menu", "UI.menu gives a Sketchup::Menu");
same(await k.run('UI.menu("Help").equal?(UI.menu("help"))'), "true", "the same menu each time");

const helpItem = items().find((i) => i.label === "Help item")!;
same(await k.run('UI.menu("Help").add_item("H") { }.class.name'), "Integer", "add_item gives the item's id");
const hItem = items().find((i) => i.label === "H")!;
ok(hItem.id !== undefined && hItem.id > (helpItem.id ?? 0), "the ids count up");
same(await k.run('UI.menu("Tools").add_submenu("Sub").add_submenu("Deeper").add_item("Go") { }.class.name'), "Integer", "a submenu of a submenu takes an item");
same(items().at(-1)!.path.join("/"), "Sub/Deeper", "the item is under both submenus");
same(items().at(-1)!.menu, "Tools", "in the Tools menu");
same(await k.run('UI.menu("Tools").add_separator.inspect'), "nil", "add_separator gives nil");
ok(items().at(-1)!.label === null && items().at(-1)!.handler === 0 && items().at(-1)!.menu === "Tools", "a separator is an item with no label and no proc");
same(await k.run('UI.menu("Tools").add_submenu("Sub").add_separator.inspect'), "nil", "a separator under a submenu");
same(items().at(-1)!.path.join("/"), "Sub", "it is under that submenu");
same(await k.run('UI.menu("Tools").add_item("No block").class.name'), "Integer", "an item with no block still adds");
same(items().at(-1)!.handler, 0, "and it has no proc");

await k.run('$cmd = 0; $cmd_cmd = UI::Command.new("Cmd Label") { $cmd += 1 }; $cmd_cmd.set_validation_proc { MF_GRAYED | MF_CHECKED }; UI.menu("Tools").add_item($cmd_cmd)');
const cmdItem = items().find((i) => i.label === "Cmd Label")!;
ok(cmdItem.menu === "Tools" && cmdItem.handler > 0 && (cmdItem.validate ?? 0) > 0, "a Command adds its menu text, its proc and its validation proc");
same(await k.ruby.dispatch(cmdItem.handler), "1", "choosing the Command runs its proc");
same(await k.run("$cmd.inspect"), "1", "and the proc ran once");
same(await k.ruby.dispatch(cmdItem.validate!), "9", "the Command's validation proc gives MF_GRAYED | MF_CHECKED");
await k.run('$nocmd = UI::Command.new("NoVal") { }; UI.menu("Tools").add_item($nocmd)');
ok(items().find((i) => i.label === "NoVal")!.validate === undefined, "a Command with no validation proc has none on its item");
await k.run('UI.menu("Tools").add_item(UI::Command.new("Blank"))');
same(items().find((i) => i.label === "Blank")!.handler, 0, "a Command with no proc adds an item with none");

const editId = await k.run('$edit = UI.menu("Edit").add_item("V") { }; $edit.to_s');
const editItem = items().find((i) => i.id === Number(editId))!;
same(editItem.label, "V", "set_validation_proc takes the item's id");
await k.run('UI.menu("Edit").set_validation_proc($edit) { MF_DISABLED | MF_CHECKED }');
const editAfter = items().find((i) => i.id === Number(editId))!;
same(await k.ruby.dispatch(editAfter.validate!), "10", "the validation proc gives MF_DISABLED | MF_CHECKED");
await k.run("$state = 0");
const states: [number, string][] = [[0, "0"], [1, "1"], [2, "2"], [8, "8"], [9, "9"], [10, "10"]];
const stateId = await k.run('$st = UI.menu("Edit").add_item("S") { }; $st.to_s');
await k.run('UI.menu("Edit").set_validation_proc($st) { $state }');
const stateItem = items().find((i) => i.id === Number(stateId))!;
for (const [flags, want] of states) {
  await k.run(`$state = ${flags}`);
  same(await k.ruby.dispatch(stateItem.validate!), want, `the validation flags ${flags} come back as ${want}`);
}
await errs('UI.menu("Edit").set_validation_proc(99999) { 0 }', /there is no menu item 99999/, "a validation proc for an unknown item is an error");
const ids = items().filter((i) => i.id !== undefined).map((i) => i.id);
ok(new Set(ids).size === ids.length, "every item has its own id");

// ---- context menus ----------------------------------------------------------------------------

same(await k.run('$a = 0; UI.add_context_menu_handler { |m| m.add_item("Alpha") { $a = 1 } }'), "1", "the first context handler makes the count 1");
same(await k.run('UI.add_context_menu_handler { |m| m.add_separator; m.add_item("Beta") { } }'), "2", "the second makes it 2");
same(typeof k.side.contextMenuBuilder, "number", "the context menu builder is kept");
await k.run('$n = 1; UI.add_context_menu_handler { |m| m.add_item("Dyn #{$n}") { } }');
await k.run('$vid = nil; UI.add_context_menu_handler { |m| $vid = m.add_item("VC") { }; m.set_validation_proc($vid) { MF_GRAYED } }');
same(await k.ruby.dispatch(k.side.contextMenuBuilder!), "null", "the builder runs on a right click");
let ctx = k.side.contextItems ?? [];
same(JSON.stringify(ctx.map((i) => i.label)), '["Alpha",null,"Beta","Dyn 1","VC"]', "the context menu is what the handlers added, in order");
same(ctx.every((i) => i.menu === "context"), true, "every context item says it is the context menu");
same(items().some((i) => i.menu === "context"), false, "no context item is in the menu bar");
same(await k.ruby.dispatch(k.side.contextMenuBuilder!), "null", "the builder runs again");
ctx = k.side.contextItems ?? [];
same(ctx.length, 5, "and rebuilds the list rather than adding to it");
await k.run("$n = 2");
await k.ruby.dispatch(k.side.contextMenuBuilder!);
same(JSON.stringify((k.side.contextItems ?? []).map((i) => i.label)), '["Alpha",null,"Beta","Dyn 2","VC"]', "a later right click shows what the handlers say then");
const alpha = (k.side.contextItems ?? []).find((i) => i.label === "Alpha")!;
same(await k.ruby.dispatch(alpha.handler), "1", "a context item runs its proc");
same(await k.run("$a.inspect"), "1", "the proc ran");
const vc = (k.side.contextItems ?? []).find((i) => i.label === "VC")!;
same(await k.ruby.dispatch(vc.validate!), "1", "a context item's validation proc gives its flags");
same(typeof vc.id, "number", "a context item has an id");

// ---- toolbars and commands --------------------------------------------------------------------

const changes = { n: 0 };
k.side.toolbarsChanged = () => {
  changes.n++;
};
const toolbar = (name: string): RubyToolbar => (k.side.toolbars ?? []).find((t) => t.name === name)!;

same(await k.run('$t1 = 0; $tb = UI::Toolbar.new("Tools A"); $c1 = UI::Command.new("One") { $t1 += 1 }; $c1.tooltip = "Tip"; $c1.status_bar_text = "Status"; $tb.add_item($c1).equal?($tb)'), "true", "add_item gives the toolbar back");
same(toolbar("Tools A").items.length, 1, "the toolbar has its button");
same(JSON.stringify(toolbar("Tools A").items[0]), JSON.stringify({ label: "One", tooltip: "Tip", status: "Status", handler: toolbar("Tools A").items[0]!.handler }), "a button has its label, tooltip, status and handler");
same(await k.run('$tb.add_separator.equal?($tb)'), "true", "add_separator gives the toolbar back");
same(toolbar("Tools A").items[1], null, "a separator is a null button");
same(await k.run("$tb.count"), "2", "count includes the separator");
same(await k.run("$tb.length"), "2", "length is the same");
same(await k.run("$tb.size"), "2", "size is the same");
same(await k.run('$y = []; $tb.each { |i| $y << (i.is_a?(UI::Command) ? i.menu_text : i) }; $y.inspect'), '["One", "|"]', "each yields the commands, and a separator as |");
same(await k.run("$tb.each.class.name"), "Enumerator", "each with no block is an Enumerator");
same(await k.run('UI::Toolbar.new("Tools A").equal?($tb)'), "true", "a toolbar of the same name is the same object");
same(await k.run("$tb.name"), "Tools A", "the toolbar's name");
same(await k.ruby.dispatch(toolbar("Tools A").items[0]!.handler), "1", "a button runs its command's proc");
same(await k.run("$t1.inspect"), "1", "the proc ran");
await errs("$tb.add_item(1)", /takes a UI::Command/, "a toolbar takes only a command");

await k.run('$c2 = UI::Command.new("Svg") { }; $c2.small_icon = "/plugins/icons/a.svg"; $tb.add_item($c2)');
const svgIcon = toolbar("Tools A").items.at(-1)!.icon!;
ok(svgIcon.startsWith("data:image/svg+xml;base64,"), "an svg icon is sent as an svg data: URL");
same(Buffer.from(svgIcon.split(",")[1]!, "base64").toString("utf8"), SVG, "and its bytes are the file's");
const iconCases: [string, string][] = [["b.png", "data:image/png;base64,"], ["d.jpg", "data:image/jpeg;base64,"], ["e.gif", "data:image/gif;base64,"], ["f.bmp", "data:image/bmp;base64,"]];
for (const [file, prefix] of iconCases) {
  await k.run(`$c3 = UI::Command.new("${file}") { }; $c3.small_icon = "/plugins/icons/${file}"; $tb.add_item($c3)`);
  ok(toolbar("Tools A").items.at(-1)!.icon?.startsWith(prefix) === true, `a ${file} icon is sent as ${prefix}`);
}
await k.run('$c4 = UI::Command.new("PDF") { }; $c4.small_icon = "/plugins/icons/c.pdf"; $tb.add_item($c4)');
ok(toolbar("Tools A").items.at(-1)!.icon === undefined, "a pdf icon is not sent");
await k.run('$c5 = UI::Command.new("Missing") { }; $c5.small_icon = "/plugins/icons/none.png"; $tb.add_item($c5)');
ok(toolbar("Tools A").items.at(-1)!.icon === undefined, "a missing icon is not sent");
await k.run('$c6 = UI::Command.new("Big") { }; $c6.small_icon = "/plugins/icons/big.png"; $tb.add_item($c6)');
ok(toolbar("Tools A").items.at(-1)!.icon === undefined, "an icon over 256 KB is not sent");
await k.run('$c7 = UI::Command.new("LargeOnly") { }; $c7.large_icon = "/plugins/icons/b.png"; $tb.add_item($c7)');
ok(toolbar("Tools A").items.at(-1)!.icon === undefined, "only the small icon is sent with a toolbar button");
await k.run('$c8 = UI::Command.new("Val") { }; $c8.set_validation_proc { MF_CHECKED }; $tb.add_item($c8)');
const valItem = toolbar("Tools A").items.at(-1)!;
same(await k.ruby.dispatch(valItem.validate!), "8", "a toolbar button's validation proc gives its flags");
same(toolbar("Tools A").items.at(-1)!.label, "Val", "the last button is the one just added");
same(await k.run('$c1.menu_text'), "One", "a command's menu text");
same(await k.run('$c1.small_icon.inspect'), "nil", "a command's icon is nil until set");
same(await k.run('$c1.tooltip = "T2"; $c1.tooltip'), "T2", "tooltip= sets the tooltip");
same(await k.run('$c1.status_bar_text = "S2"; $c1.status_bar_text'), "S2", "status_bar_text= sets the status text");
same(await k.run('$c1.extension = "EXT"; $c1.extension'), "EXT", "extension= sets the extension");
same(await k.run('$c1.large_icon = "x.png"; $c1.large_icon'), "x.png", "large_icon= sets the large icon");
same(await k.run("$c1.proc.class.name"), "Proc", "a command keeps its proc");
same(await k.run("$c1.get_validation_proc.inspect"), "nil", "a command with no validation proc gives nil");

// show, hide and their states
same(await k.run('$tb.visible?.inspect'), "false", "a new toolbar is hidden");
same(await k.run('$tb.get_last_state.inspect'), "-1", "and never shown yet");
const before = changes.n;
same(await k.run("$tb.show.inspect"), "nil", "show gives nil");
same(changes.n > before, true, "showing tells the page");
same(toolbar("Tools A").visible, true, "the page's record says visible");
same(await k.run('$tb.visible?.inspect'), "true", "visible? is true after show");
same(await k.run("$tb.get_last_state"), "1", "the last state is TB_VISIBLE");
same(await k.run("$tb.hide.inspect"), "nil", "hide gives nil");
same(toolbar("Tools A").visible, false, "hidden in the page's record");
same(await k.run("$tb.get_last_state"), "0", "the last state is TB_HIDDEN");
same(await k.run("$tb.show; $tb.hide; $tb.restore; $tb.visible?.inspect"), "false", "restore goes back to a hidden toolbar as hidden");
same(await k.run("$tb.show; $tb.restore; $tb.visible?.inspect"), "true", "restore shows a toolbar last shown");
same(await k.run('$nv = UI::Toolbar.new("Never Shown"); $nv.restore; $nv.visible?.inspect'), "false", "restore leaves a never-shown toolbar hidden");
same(await k.run("$nv.get_last_state"), "-1", "and it is still never shown");
same(await k.run('UI.toolbar_visible?("Tools A").inspect'), "true", "UI.toolbar_visible? reads the state");
same(await k.run('UI.set_toolbar_visible("Tools A", false).inspect'), "true", "UI.set_toolbar_visible gives true when the toolbar exists");
same(await k.run('UI.toolbar_visible?("Tools A").inspect'), "false", "and sets it");
same(await k.run('UI.set_toolbar_visible("Tools A", true).inspect'), "true", "it shows again");
same(await k.run('UI.set_toolbar_visible("Nope", true).inspect'), "false", "no such toolbar is false");
same(await k.run('UI.toolbar_visible?("Nope").inspect'), "false", "and it is not visible");
same(await k.run('UI.toolbar_names.include?("Tools A").inspect'), "true", "UI.toolbar_names lists the toolbar");
same(await k.run('UI::Toolbar.new("Second").add_item(UI::Command.new("S") { }).count'), "1", "a second toolbar has its own buttons");
same(await k.run('UI.toolbar_names.count { |n| n == "Tools A" }'), "1", "a toolbar name is listed once");
same(await k.run('UI.toolbar("Tools A").name'), "Tools A", "UI.toolbar gives the toolbar by name");
same(await k.run('UI.toolbar("Tools A").equal?($tb)'), "true", "and it is the same toolbar");
same(await k.run("UI.refresh_toolbars.inspect"), "nil", "refresh_toolbars does nothing");
same(toolbar("Second").items.length, 1, "the second toolbar's record has its button");

// ---- notifications ----------------------------------------------------------------------------

same(await k.run('$m = UI::Notification.new("EXT", "Saved", "icon", "tip"); [$m.message, $m.icon_name, $m.icon_tooltip].inspect'), '["Saved", "icon", "tip"]', "a notification has its message, icon and tooltip");
same(await k.run('$m.message = "Again"; $m.message'), "Again", "message= sets the message");
same(await k.run('$m.icon_name = "i2"; $m.icon_name'), "i2", "icon_name= sets the icon");
same(await k.run('$m.icon_tooltip = "t2"; $m.icon_tooltip'), "t2", "icon_tooltip= sets the tooltip");
same(await k.run('UI::Notification.new("EXT").message.inspect'), "nil", "a notification may have no message");
same(await k.run('$m.on_accept("Open") { $acc = []; $acc << 1 }.inspect'), "nil", "on_accept gives nil");
same(await k.run('$m.on_dismiss("Later") { $dis = [] ; $dis << 1 }.inspect'), "nil", "on_dismiss gives nil");

const notes: { text: string; buttons: Record<string, string>; answer: number }[] = [];
k.side.notify = (text, buttons, answer) => {
  notes.push({ text, buttons, answer });
};
await k.run('$acc = []; $dis = []; $n2 = UI::Notification.new("EXT", "Hello"); $n2.on_accept("Open") { $acc << 1 }; $n2.on_dismiss("Later") { $dis << 1 }');
same(await k.run("$n2.show.inspect"), "true", "show gives true");
const note = notes.at(-1)!;
same(note.text, "Hello", "the page is given the message");
same(JSON.stringify(note.buttons), '{"accept":"Open","dismiss":"Later"}', "with both buttons");
await k.ruby.dispatch(note.answer, ["accept"]);
same(await k.run("$acc.inspect"), "[1]", "accepting runs the accept block");
same(await k.run("$dis.inspect"), "[]", "and not the dismiss block");
await k.ruby.dispatch(note.answer, ["dismiss"]);
same(await k.run("$dis.inspect"), "[1]", "dismissing runs the dismiss block");
await k.run('$n3 = UI::Notification.new("EXT", "Only accept"); $n3.on_accept("Yes") { }; $n3.show');
const only = notes.at(-1)!;
same(JSON.stringify(only.buttons), '{"accept":"Yes"}', "a notification with only accept shows only that button");
same("dismiss" in only.buttons, false, "and no dismiss button");
await k.run('$n4 = UI::Notification.new("EXT", "Plain"); $n4.show');
same(JSON.stringify(notes.at(-1)!.buttons), "{}", "a notification with no buttons has none");
same(await k.ruby.dispatch(notes.at(-1)!.answer, ["dismiss"]), "null", "dispatching it with no block does nothing");
k.side.notify = undefined;

// ---- timers ------------------------------------------------------------------------------------

interface Timer {
  handler: number;
  ms: number;
  repeat: boolean;
}
const timers = new Map<number, Timer>();
let nextTimer = 100;
const startedMs: number[] = [];
k.side.timers = {
  start(handler, ms, repeat) {
    const id = nextTimer++;
    timers.set(id, { handler, ms, repeat });
    startedMs.push(ms);
    return id;
  },
  stop(id) {
    timers.delete(id);
  },
};
/** What the page does when a timer is due: run it, and forget it unless it repeats. */
async function fire(id: number): Promise<void> {
  const t = timers.get(id);
  if (!t) throw new Error(`no timer ${id}`);
  await k.ruby.dispatch(t.handler);
  if (!t.repeat) timers.delete(id);
}

await k.run("$tick = []; $z = 0");
same(await k.run('$z = UI.start_timer(0) { $tick << :zero }; $z.inspect'), "100", "a timer gives its id");
same(timers.get(100)!.ms, 0, "a 0-second timer is 0 ms");
same(timers.get(100)!.repeat, false, "and it does not repeat");
await fire(100);
same(await k.run("$tick.inspect"), "[:zero]", "the timer's block runs when it is due");
ok(!timers.has(100), "and a timer that does not repeat is over");
same(await k.run("UI.start_timer(0.5) { }.inspect"), "101", "the next timer's id");
same(timers.get(101)!.ms, 500, "half a second is 500 ms");
same(await k.run('$r = 0; UI.start_timer(2, true) { $r += 1 }.inspect'), "102", "a repeating timer gives its id");
same(timers.get(102)!.repeat, true, "and it repeats");
same(timers.get(102)!.ms, 2000, "two seconds is 2000 ms");
await fire(102);
await fire(102);
same(await k.run("$r.inspect"), "2", "a repeating timer runs again each time it is due");
ok(timers.has(102), "and stays set");
same(await k.run("UI.stop_timer(102).inspect"), "nil", "stop_timer gives nil");
ok(!timers.has(102), "stop_timer ends the timer");
same(await k.run("UI.stop_timer(999).inspect"), "nil", "stopping a timer that is not there is nothing");
same(await k.run("UI.start_timer(-3) { }.inspect"), "103", "a negative time gives a timer");
same(timers.get(103)!.ms, 0, "which runs at once");
same(await k.run("UI.start_timer(1.25, false) { }.inspect"), "104", "a timer with repeat given as false");
same(timers.get(104)!.ms, 1250, "1.25 seconds is 1250 ms");
same(startedMs.length, 5, "five timers were started on the page");

{
  const saved = k.side.timers;
  k.side.timers = undefined;
  await errs("UI.start_timer(0) { }", /no clock to start a timer on/, "a timer with no page clock is an error");
  await errs("UI.stop_timer(1)", /no clock to stop a timer on/, "stopping one with no page clock is an error");
  k.side.timers = saved;
}

// ---- web links --------------------------------------------------------------------------------

const urls: string[] = [];
k.side.openUrl = (url) => {
  urls.push(url);
  return true;
};
same(await k.run('UI.openURL("https://rodeo.build/").inspect'), "true", "an https address opens");
same(urls.at(-1), "https://rodeo.build/", "the page is given the address");
same(await k.run('UI.openURL("http://example.com").inspect'), "true", "an http address opens");
same(await k.run('UI.openURL("HTTPS://example.com").inspect'), "true", "the scheme may be in capitals");
same(await k.run('UI.openURL("file:///etc/passwd").inspect'), "false", "a file address is refused");
same(await k.run('UI.openURL("javascript:alert(1)").inspect'), "false", "a script address is refused");
same(await k.run('UI.openURL("ftp://example.com").inspect'), "false", "an ftp address is refused");
same(await k.run('UI.openURL("mailto:a@example.com").inspect'), "false", "a mail address is refused");
same(await k.run('UI.openURL("").inspect'), "false", "an empty address is refused");
same(urls.length, 3, "only the three web addresses reached the page");
k.side.openUrl = () => false;
same(await k.run('UI.openURL("https://x.example").inspect'), "false", "a page that cannot open it gives false");
k.side.openUrl = (url) => {
  urls.push(url);
  return true;
};

// ---- cursors, windows and pages -----------------------------------------------------------

same(await k.run('UI.create_cursor("/plugins/icons/a.svg", 1, 2).class.name'), "Integer", "create_cursor gives an id");
same(await k.run("UI.set_cursor(1).inspect"), "true", "set_cursor on a cursor it made is true");
same(await k.run("UI.set_cursor(99).inspect"), "false", "set_cursor on an unknown cursor is false");
same(await k.run("UI.set_cursor(nil).inspect"), "false", "set_cursor with nil is false");
await errs('UI.create_cursor("x.png", -1, 0)', /hot spot must not be negative/, "a negative hot spot is a RangeError");
same(await k.run('UI.show_inspector("Materials").inspect'), "true", "a known inspector shows");
same(await k.run('UI.show_inspector("Nope").inspect'), "false", "an unknown inspector does not");
same(await k.run('UI.inspector_names.include?("EntityInfo").inspect'), "true", "the inspector names include EntityInfo");
same(await k.run("UI.inspector_names.length"), "8", "there are eight inspector names");
same(await k.run('UI.show_preferences("General").inspect'), "true", "show_preferences gives true");
same(await k.run('UI.show_model_info("Units").inspect'), "true", "show_model_info gives true");
same(await k.run("UI.show_extension_manager.inspect"), "nil", "show_extension_manager gives nil");
same(await k.run("UI.refresh_inspectors.inspect"), "nil", "refresh_inspectors gives nil");
same(await k.run("UI.model_info_pages.class.name"), "Array", "model_info_pages is an Array");
same(await k.run("UI.preferences_pages.inspect"), "[]", "and lists no pages");

// ---- what ran through the page, in total -------------------------------------------------------

ok(k.reported.length === 0, `no plug-in error was reported: ${JSON.stringify(k.reported)}`);

// ---- cursors for the tools, and throw-away menus ----------------------------------------------

const menusBefore = (k.side.menuItems ?? []).length;
const ctxBefore = (k.side.contextItems ?? []).length;
same(await k.run('$cid = UI.create_cursor("/plugins/icons/a.svg", 1, 2); $cid.inspect'), "2", "a new cursor gets the next id");
const cur = (id: number) => k.side.cursors?.[id];
ok(cur(2)?.url?.startsWith("data:image/svg+xml;base64,") === true, "an svg cursor is defined as an svg data: URL");
same(cur(2)!.x, 1, "with its hot spot x");
same(cur(2)!.y, 2, "and y");
await k.run('UI.create_cursor("/plugins/icons/b.png", 3, 4)');
ok(cur(3)?.url?.startsWith("data:image/png;base64,") === true, "a png cursor is defined as a png data: URL");
same(cur(3)!.x + cur(3)!.y, 7, "its hot spot is recorded");
await k.run('UI.create_cursor("/plugins/icons/d.jpg", 5, 6)');
same(cur(4)!.url, null, "a jpg cursor has no url: only png and svg are sent");
same(cur(4)!.x, 5, "but its hot spot is still sent");
await k.run('UI.create_cursor("/plugins/icons/c.pdf", 0, 0)');
same(cur(5)!.url, null, "a pdf cursor has no url");
await k.run('UI.create_cursor("/plugins/icons/big.png", 1, 1)');
same(cur(6)!.url, null, "a cursor image over 64 KB has no url");
await k.run('UI.create_cursor("/plugins/icons/none.png", 2, 2)');
same(cur(7)!.url, null, "a missing cursor file has no url");
same(await k.run("UI.set_cursor(2).inspect"), "true", "set_cursor on a cursor made is true");
same(await k.run("Rodeo.tool_cursor.inspect"), "2", "set_cursor tells the tools which cursor the tool wants");
same(await k.run("UI.set_cursor(99).inspect"), "false", "set_cursor on an unknown cursor is false");
same(await k.run("Rodeo.tool_cursor.inspect"), "2", "and leaves the tool's cursor as it was");

same(await k.run("Sketchup::Menu.new.entries.inspect"), "[]", "a throw-away menu can be made with no arguments and is empty");
same(await k.run('$mm = Sketchup::Menu.new("context"); $mm.add_item("A") { 5 }'), "1", "its add_item gives an id");
same(await k.run('$mm.add_submenu("S").add_item("B") { }'), "2", "a submenu of it shares its items");
same(await k.run('$mm.entries.map { |e| e["label"] }.inspect'), '["A", "B"]', "the items read back in order from the menu");
same(await k.run('$mm.entries.last["path"].inspect'), '["S"]', "and the submenu item has its path");
same(await k.run('$mm.add_separator.inspect'), "nil", "a separator is added");
same(await k.run('$mm.entries.last["label"].inspect'), "nil", "and reads back with no label");
same(await k.run('$mm.add_item(UI::Command.new("Cm") { }).inspect'), "4", "a Command is an item of a throw-away menu");
same(await k.run('$mm.entries.last["label"]'), "Cm", "and reads back with its menu text");
same(await k.ruby.dispatch(Number(await k.run('$mm.entries.first["handler"]'))), "5", "an item's proc is kept and runs");
same(await k.run("$mm.set_validation_proc(1) { MF_CHECKED }.inspect"), "nil", "set_validation_proc on a throw-away menu gives nil");
same(await k.ruby.dispatch(Number(await k.run('$mm.entries.first["validate"]'))), "8", "and its validation proc gives the flags");
await errs('$mm.set_validation_proc(77) { 0 }', /there is no menu item 77/, "a validation proc for an item the menu hasn't got is an error");
same(await k.run('Class.new(Sketchup::Menu).new.add_item("Z") { }.inspect'), "1", "a subclass with no arguments can be made, as the tools family does");
same(await k.run('$tm = Class.new(Sketchup::Menu).new; $tm.add_item("Z") { }; $tm.entries.length'), "1", "and its items read back");
same((k.side.menuItems ?? []).length, menusBefore, "a throw-away menu adds nothing to the menu bar");
same((k.side.contextItems ?? []).length, ctxBefore, "nor to the context menu");

done("ui");
