// Checks plug-in loading end to end under Node: the files SketchUp ships that extensions require,
// the Plugins folder on the load path, the standard extension shape (a loader, a main file, a library
// required three ways), old-style scripts with file_loaded, a main file that raises, encrypted files
// refused clearly, support files and Dir.glob, LanguageHandler's .strings in UTF-8 and UTF-16, saved
// settings, the extension list, the licence stand-in, and the stdlib still loading. Run from web/:
//   npx tsx src/features/cadplugins/ruby/loading.check.ts

import { done, ok, rubyKit, same } from "./rubyCheck.ts";
import "./calls/loading.ts";

// ---- the plug-in files ----------------------------------------------------------------------------

/** UTF-16 with its byte-order mark, little or big endian. */
function utf16(text: string, big: boolean): Uint8Array {
  const le = Buffer.from(text, "utf16le");
  if (big) for (let i = 0; i + 1 < le.length; i += 2) [le[i], le[i + 1]] = [le[i + 1]!, le[i]!];
  return Uint8Array.from([big ? 0xfe : 0xff, big ? 0xff : 0xfe, ...le]);
}

/** UTF-8 with its byte-order mark. */
const utf8bom = (text: string): Uint8Array => Uint8Array.from(Buffer.from(`\uFEFF${text}`, "utf8"));

const LOADER_ACME = String.raw`require 'sketchup.rb'
require 'extensions.rb'
module Acme
  module Tool
    FILE = __FILE__.dup.force_encoding("UTF-8")
    PLUGIN_ID = File.basename(FILE, ".*")
    ROOT = File.join(File.dirname(FILE), PLUGIN_ID)
    EXT = SketchupExtension.new("Acme Tool", File.join(ROOT, "main"))
    EXT.creator = "Acme"
    EXT.description = "A test tool"
    EXT.version = "1.2.3"
    EXT.copyright = "2026 Acme"
    Sketchup.register_extension(EXT, true)
  end
end
`;

const MAIN_ACME = String.raw`require 'acme_tool/lib/util'
require_relative 'lib/rel'
Sketchup.require "/plugins/acme_tool/lib/sk"
module Acme
  module Tool
    def self.hello
      [Acme::Util.label, Acme::Rel.label, Acme::Sk.label].join(",")
    end
    UI.menu("Plugins").add_item("Acme tool") { Acme::Tool.hello }
  end
end
`;

const files: Record<string, string | Uint8Array> = {
  // the standard shape
  "acme_tool.rb": LOADER_ACME,
  "acme_tool/main.rb": MAIN_ACME,
  "acme_tool/lib/util.rb": String.raw`module Acme
  LOG = [] unless const_defined?(:LOG, false)
  LOG << "util"
  module Util
    def self.label = "util"
  end
end
`,
  "acme_tool/lib/rel.rb": String.raw`module Acme
  LOG << "rel"
  module Rel
    def self.label = "rel"
  end
end
`,
  "acme_tool/lib/sk.rb": String.raw`module Acme
  LOG << "sk"
  module Sk
    def self.label = "sk"
  end
end
`,
  // old-style: no loader, guarded by file_loaded
  "old_style.rb": String.raw`unless file_loaded?(__FILE__)
  UI.menu("Plugins").add_item("Old style") { :old }
  add_separator_to_menu("Plugins")
  file_loaded(__FILE__)
end
`,
  // a main file that raises: the others still load
  "broken_tool.rb": String.raw`require 'sketchup.rb'
ext = SketchupExtension.new("Broken Tool", "broken_tool/main")
ext.version = "0.1"
Sketchup.register_extension(ext, true)
`,
  "broken_tool/main.rb": 'raise "main went wrong"\n',
  "raiser.rb": 'raise ArgumentError, "raiser went wrong"\n',
  // only encrypted files
  "enc_tool.rb": String.raw`ext = SketchupExtension.new("Encrypted Tool", "enc_tool/main")
ext.version = "2"
Sketchup.register_extension(ext, true)
`,
  "enc_tool/main.rbe": "THIS IS NOT RUBY (((((\n",
  "rbs_only/thing.rbs": "NOT RUBY EITHER (((\n",
  "enc_holder.rb": String.raw`module EncHolder
  def self.via_relative
    require_relative "enc_tool/main"
  end
end
`,
  // support files next to the code
  "icon_tool.rb": String.raw`ext = SketchupExtension.new("Icon Tool", "icon_tool/main")
ext.version = "1"
Sketchup.register_extension(ext, false)
`,
  "icon_tool/main.rb": String.raw`module IconTool
  DIR = File.dirname(__FILE__)
  ALT = __dir__
  def self.icon = Sketchup.find_support_file("icon.png", "icon_tool")
  def self.data = File.read(File.join(DIR, "data.txt"))
  def self.dat_files = Dir.glob(File.join(DIR, "extra", "*.dat")).map { |f| File.basename(f) }.sort
end
`,
  "icon_tool/icon.png": Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x49, 0x43, 0x4f, 0x4e]),
  "icon_tool/data.txt": "hello data\nline2",
  "icon_tool/extra/one.dat": "1",
  "icon_tool/extra/two.dat": "2",
  "icon_tool/extra/skip.txt": "x",
  // LanguageHandler: .strings in UTF-8 (with a byte-order mark), UTF-16 LE and BE
  "lang_tool.rb": String.raw`ext = SketchupExtension.new("Lang Tool", "lang_tool/main")
Sketchup.register_extension(ext, true)
`,
  "lang_tool/main.rb": String.raw`require_relative 'lib/deep'
module LangTool
  UI_STRINGS = LanguageHandler.new("ui.strings")
  ALT16 = LanguageHandler.new("ui16.strings")
  BE16 = LanguageHandler.new("be16.strings")
end
`,
  "lang_tool/lib/deep.rb": String.raw`module LangTool
  DEEP = LanguageHandler.new("ui.strings")
end
`,
  "lang_tool/Resources/en-US/ui.strings": utf8bom(
    [
      "// a line comment",
      "/* a block",
      "   comment */",
      '"Hello" = "Hello from en-US";',
      '"Greeting" = "Hi \\"friend\\"\\nNew line \\u00e9";',
      '"Joined" = "Part one " +',
      '  "part two";',
      '"Unicode key é" = "é value";',
      '"Broken" "no equals here";',
      '"After" = "still here";',
      "",
    ].join("\r\n"),
  ),
  "lang_tool/Resources/en-US/be16.strings": utf16('"Big" = "Big endian";\n', true),
  "lang_tool/Resources/en-US/pic.png": Uint8Array.from([1, 2, 3]),
  "lang_tool/Resources/en/ui.strings": '"Hello" = "Hello from en";\n"OnlyEn" = "en only";\n',
  "lang_tool/Resources/en/ui16.strings": utf16('"Sixteen" = "Sixteen LE é \u{1F600}";\n', false),
  // a loader that registers with a path that doesn't exist, after the others (see below)
  // loading order: named ord_a, ord_b, ord_c, inserted out of order
  "ord_c.rb": 'Ord::LOG << "c"\n',
  "ord_a.rb": 'module Ord\n  LOG = []\nend\nOrd::LOG << "a"\n',
  "ord_b.rb": 'Ord::LOG << "b"\n',
};

const k = await rubyKit({
  files,
  side: {
    // the page's stand-in for the Extension Manager list is not needed here: side.extensions fills in
  },
});

// What Ruby raised by `code`: its class, or its message. LoadError is not a StandardError, so a rescue
// modifier would miss it; these rescue Exception.
const raisedClass = (code: string) => k.run(`(begin; ${code}; 'none'; rescue Exception => e; e.class.name; end)`);
const raisedMessage = (code: string) => k.run(`(begin; ${code}; 'none'; rescue Exception => e; e.message; end)`);

// ---- loading -------------------------------------------------------------------------------------

same(await k.run("1 + 2"), "3", "Ruby runs");
same(await k.run('RUBY_VERSION.split(".").first'), "3", "it is Ruby 3");

const loaded = await k.run("Rodeo.load_plugins");
same(
  loaded,
  '["acme_tool.rb","broken_tool.rb","enc_holder.rb","enc_tool.rb","icon_tool.rb","lang_tool.rb","old_style.rb","ord_a.rb","ord_b.rb","ord_c.rb"]',
  "every .rb in Plugins loads in name order, and the ones that raise are left out of the list",
);
same(await k.run("Ord::LOG.join(',')"), "a,b,c", "files load in name order, not the order they were given");
same(await k.run("Ord::LOG.size"), "3", "each ordered file ran once");

// the report: the file that raised, the extension whose main raised, and the encrypted one
same(k.reported.length, 3, "three errors were reported: raiser.rb, broken_tool/main.rb, enc_tool/main.rbe");
const raiser = k.reported.find((e) => e.message === "raiser went wrong");
ok(raiser !== undefined && raiser.cls === "ArgumentError", "the raising file is reported with its class");
ok(raiser?.trace.some((t) => t.includes("/plugins/raiser.rb")) === true, "and its file name is in the trace");
const brokenMain = k.reported.find((e) => e.message === "main went wrong");
ok(brokenMain?.cls === "RuntimeError" && brokenMain.trace.some((t) => t.includes("/plugins/broken_tool/main.rb")), "a main file that raises is reported with its file name");
const encReport = k.reported.find((e) => e.message.includes("is encrypted"));
ok(encReport?.cls === "LoadError", "the encrypted main file is reported as a LoadError");

// ---- UI.inputbox behind the top-level inputbox -----------------------------------------------------

const asked: unknown[][] = [];
k.side.inputbox = async (prompts, defaults, lists, title) => {
  asked.push([prompts, defaults, lists, title]);
  return prompts.length === 2 ? ["bob", "4"] : null;
};
same(await k.run('inputbox(["Name", "Count"], ["x", 3], [], "Title").inspect'), '["bob", 4]', "inputbox asks the page and gives the answers converted to the defaults' types");
same(JSON.stringify(asked[0]), JSON.stringify([["Name", "Count"], ["x", "3"], ["", ""], "Title"]), "the page was asked with the prompts, the shown texts, the lists and the title");
same(await k.run('inputbox(["Only one"], ["x"]).inspect'), "false", "a cancelled box gives false, as UI.inputbox does");

// ---- the standard shape (acme_tool) ---------------------------------------------------------------

same(await k.run("Sketchup.extensions.keys.join('|')"), "Acme Tool|Broken Tool|Encrypted Tool|Icon Tool|Lang Tool", "the five loaders registered in name order");
const acme = (expr: string) => k.run(`Sketchup.extensions["Acme Tool"].${expr}`);
same(await acme("name"), "Acme Tool", "the extension's name");
same(await acme("version"), "1.2.3", "its version");
same(await acme("creator"), "Acme", "its creator");
same(await acme("description"), "A test tool", "its description");
same(await acme("copyright"), "2026 Acme", "its copyright");
same(await acme("loaded?.to_s"), "true", "its main file loaded");
same(await acme("registered?.to_s"), "true", "it is registered");
same(await acme("load_on_start?.to_s"), "true", "its load-on-start flag is what the loader gave");
same(await acme("load_error.inspect"), "nil", "no load error");
same(await acme("extension_path"), "/plugins/acme_tool", "its folder is the Plugins folder's subfolder");
same(await acme("id"), "", "an extension made here has no Extension Warehouse id");
same(await acme("version_id"), "", "nor a warehouse version id");
same(await acme("check.to_s"), "true", "check on a loaded extension says it is loaded");
same(await k.run("Acme::Tool.hello"), "util,rel,sk", "the library, the relative require and Sketchup.require all loaded");
same(await k.run("Acme::LOG.count('util')"), "1", "the library required three ways loaded once");
same(await k.run("Acme::LOG.count('rel')"), "1", "the relative library loaded once");
same(await k.run("Acme::LOG.count('sk')"), "1", "the Sketchup.require library loaded once");
same(await k.run("require 'acme_tool/lib/util'"), "false", "requiring the library again by its load-path name loads nothing");
same(await k.run('require "/plugins/acme_tool/lib/util"'), "false", "and by its full path");
same(await k.run('Sketchup.require "/plugins/acme_tool/lib/sk"'), "false", "Sketchup.require of a loaded file loads nothing");
same(await raisedClass("require_relative \"lib/rel\""), "LoadError", "require_relative from eval has no file to look from: a LoadError");
same(await k.run("Acme::Tool::EXT.equal?(Sketchup.extensions['Acme Tool'])"), "true", "the same extension object comes back each time");
same(await k.run("Acme::Tool::EXT.extension_path == File.dirname(Acme::Tool::ROOT + '/main')"), "true", "the loader and the extension agree on the folder");
const acmeItem = k.side.menuItems?.find((i) => i.label === "Acme tool");
ok(acmeItem !== undefined, "the main file added its menu item");
same(acmeItem ? await k.ruby.dispatch(acmeItem.handler) : "missing", '"util,rel,sk"', "choosing the menu item runs the main file's code");

// ---- an old-style script (file_loaded guards) ----------------------------------------------------

const oldItems = () => (k.side.menuItems ?? []).filter((i) => i.label === "Old style").length;
same(oldItems(), 1, "the old-style script added its menu item when it loaded");
same(await k.run("load '/plugins/old_style.rb'"), "true", "loading it again runs");
same(await k.run("load '/plugins/old_style.rb'; 1"), "1", "and again");
same(oldItems(), 1, "but the file_loaded guard stops it adding the item twice");
same(await k.run("file_loaded?('/plugins/old_style.rb').to_s"), "true", "file_loaded? says the file is loaded");
same(await k.run("file_loaded?('/plugins/never_loaded.rb').to_s"), "false", "file_loaded? is false for a file never loaded");
same(await k.run("file_loaded('/plugins/made_up.rb').to_s"), "true", "file_loaded marks a file");
same(await k.run("file_loaded?('/plugins/made_up.rb').to_s"), "true", "and file_loaded? sees it");
same(await k.run("require '/plugins/old_style.rb'"), "false", "requiring it does nothing once it is loaded");
const separatorsOn = (menu: string) => (k.side.menuItems ?? []).filter((i) => i.label === null && i.menu === menu).length;
same(separatorsOn("Extensions"), 1, "add_separator_to_menu added one separator to Plugins");
same(await k.run("add_separator_to_menu('Plugins'); add_separator_to_menu('Plugins'); 1"), "1", "asking again is fine");
same(separatorsOn("Extensions"), 1, "and adds no second separator to that menu");
same(await k.run("add_separator_to_menu('Tools'); add_separator_to_menu('Tools'); 1"), "1", "a second menu gets its own");
same(separatorsOn("Tools"), 1, "one separator there too");

// ---- a main file that raises (broken_tool) -------------------------------------------------------

same(await k.run("Sketchup.extensions['Broken Tool'].loaded?.to_s"), "false", "a main file that raises does not count as loaded");
same(await k.run("Sketchup.extensions['Broken Tool'].load_error.class.name"), "RuntimeError", "its error is kept as load_error");
same(await k.run("Sketchup.extensions['Broken Tool'].load_error.message"), "main went wrong", "with its message");
same(await k.run("Sketchup.extensions.count"), "5", "the other extensions still registered");
same(await k.run("Sketchup.extensions['Acme Tool'].loaded?.to_s"), "true", "and loaded, after one failed");

// ---- encrypted files are refused, never read -----------------------------------------------------

const enc = "Sketchup.extensions['Encrypted Tool']";
same(await k.run(`${enc}.loaded?.to_s`), "false", "an extension whose main is only encrypted is not loaded");
same(await k.run(`${enc}.load_error.class.name`), "LoadError", "its load error is a LoadError, not a SyntaxError from reading the file");
same(
  await k.run(`${enc}.load_error.message`),
  "/plugins/enc_tool/main is encrypted (.rbe/.rbs): Rodeo doesn't run encrypted Ruby",
  "with the clear message",
);
same(await raisedClass("Sketchup.require('/plugins/enc_tool/main')"), "LoadError", "Sketchup.require refuses it as a LoadError");
same(await raisedMessage("Sketchup.require('/plugins/enc_tool/main')"), "/plugins/enc_tool/main is encrypted (.rbe/.rbs): Rodeo doesn't run encrypted Ruby", "with the same message");
same(await raisedMessage("require('/plugins/enc_tool/main')"), "/plugins/enc_tool/main is encrypted (.rbe/.rbs): Rodeo doesn't run encrypted Ruby", "plain require refuses it with the same message");
same(await raisedMessage("load('/plugins/enc_tool/main')"), "/plugins/enc_tool/main is encrypted (.rbe/.rbs): Rodeo doesn't run encrypted Ruby", "plain load refuses it too");
same(await raisedMessage("EncHolder.via_relative"), "/plugins/enc_tool/main is encrypted (.rbe/.rbs): Rodeo doesn't run encrypted Ruby", "require_relative refuses it too");
same(await raisedMessage("require('rbs_only/thing')"), "rbs_only/thing is encrypted (.rbe/.rbs): Rodeo doesn't run encrypted Ruby", "a .rbs file by a load-path name is refused too");
same(await raisedMessage("Sketchup.load('/plugins/rbs_only/thing')"), "/plugins/rbs_only/thing is encrypted (.rbe/.rbs): Rodeo doesn't run encrypted Ruby", "Sketchup.load refuses a .rbs");
same(await raisedMessage("require('no/such/thing')"), "cannot load such file -- no/such/thing", "a missing file with no encrypted twin is Ruby's own message");
same(await raisedClass("require('no/such/thing')"), "LoadError", "and it is a LoadError");
same(await raisedClass("Sketchup.load('/plugins/no/such')"), "LoadError", "Sketchup.load of a missing file is a LoadError");
same(await k.run("(Sketchup.extensions['Encrypted Tool'].check.to_s)"), "false", "check on it says it did not load");
same(k.reported.filter((e) => e.message.includes("is encrypted")).length, 2, "only the registration and the check reported it: the Ruby calls above did not");

// ---- SketchUp's own files and the names of libraries (the wrapper must not break them) ----------

for (const lib of ["sketchup.rb", "sketchup", "extensions.rb", "extensions", "langhandler.rb", "langhandler"]) {
  same(await k.run(`(require '${lib}'; 'ok')`), "ok", `require '${lib}' works and does nothing`);
}
for (const lib of ["json", "set", "fileutils", "stringio", "tmpdir", "pathname", "base64", "uri", "tempfile", "open3"]) {
  same(await k.run(`(begin; require '${lib}'; 'ok'; rescue LoadError => e; "ERR #{e.message}"; end)`), "ok", `require "${lib}" still works`);
}
same(
  await raisedMessage("require('net/http')"),
  "cannot load such file -- socket",
  "net/http needs socket, which is missing here, and Ruby's own message names socket",
);
for (const lib of ["win32ole", "fiddle", "socket"]) {
  same(
    await k.run(`(begin; require '${lib}'; 'loaded'; rescue LoadError => e; e.message.include?('${lib}') ? 'names the library' : e.message; end)`),
    "names the library",
    `require "${lib}" raises Ruby's LoadError, and it names the library`,
  );
}
same(await k.run("(JSON.parse('[1]')[0])"), "1", "JSON is usable after the wrapper");
same(await k.run("(Set.new([1, 1, 2]).size)"), "2", "Set is usable after the wrapper");

// ---- support files, Dir.glob, __FILE__ and __dir__ ---------------------------------------------

same(await k.run("IconTool.icon"), "/plugins/icon_tool/icon.png", "find_support_file finds the icon next to the code");
same(await k.run("File.exist?(IconTool.icon).to_s"), "true", "and the file is there");
same(await k.run("Sketchup.find_support_file('icon.png', 'Plugins/icon_tool/')"), "/plugins/icon_tool/icon.png", "a directory written 'Plugins/x/' is read from the Plugins folder");
same(await k.run("Sketchup.find_support_file('icon.png', 'Plugins')"), "false", "a file in the Plugins folder itself is not under icon_tool");
same(await k.run("Sketchup.find_support_file('missing.png', 'icon_tool').to_s"), "false", "a file that isn't there gives false");
same(await k.run("Sketchup.find_support_file('acme_tool.rb')"), "/plugins/acme_tool.rb", "a file in the Plugins folder is found with no folder given");
same(await k.run("Sketchup.find_support_files('dat', 'icon_tool/extra').join(',')"), "/plugins/icon_tool/extra/one.dat,/plugins/icon_tool/extra/two.dat", "find_support_files lists one kind of file in a folder");
same(await k.run("Sketchup.find_support_files('.dat', 'icon_tool/extra').size.to_s"), "2", "the extension may be given with its dot");
same(await k.run("IconTool.data"), "hello data\nline2", "a data file reads back");
same(await k.run("IconTool.dat_files.join(',')"), "one.dat,two.dat", "Dir.glob finds the data files");
same(await k.run("Dir.glob(File.join(IconTool::DIR, '*')).map { |f| File.basename(f) }.sort.join(',')"), "data.txt,extra,icon.png,main.rb", "Dir.glob of its own folder");
same(await k.run("IconTool::DIR"), "/plugins/icon_tool", "File.dirname(__FILE__) is the extension folder");
same(await k.run("IconTool::ALT"), "/plugins/icon_tool", "__dir__ is the same folder");
same(await k.run("File.join(IconTool::ALT, 'icon.png') == IconTool.icon.to_s ? 'same' : 'different'"), "same", "File.join builds the same path");
same(await k.run("File.file?(IconTool.icon).to_s"), "true", "File.file? sees the icon");
same(await k.run("Sketchup.get_resource_path('nope.png').inspect"), "nil", "get_resource_path is nil when the file isn't in the resources");
same(await k.run("Sketchup.get_datfile_info('no_key', 'dflt')"), "dflt", "get_datfile_info gives the default: Rodeo has no SketchUp data file");
same(await k.run("Sketchup.get_i18n_datfile_info('no_key', 'dflt2')"), "dflt2", "and the translated one too");
same(await k.run("Sketchup.plugins_disabled?.to_s"), "false", "plug-ins are not disabled");
same(await k.run("(Sketchup.plugins_disabled = true; Sketchup.plugins_disabled?.to_s)"), "true", "setting it is kept");
same(await k.run("(Sketchup.plugins_disabled = false; Sketchup.plugins_disabled?.to_s)"), "false", "and set back");

// ---- LanguageHandler -----------------------------------------------------------------------------

const lang = (expr: string) => k.run(`(${expr}).to_s`);
same(await lang("LangTool::UI_STRINGS['Hello']"), "Hello from en-US", "the en-US file wins over en for the same key");
same(await lang("LangTool::UI_STRINGS['OnlyEn']"), "OnlyEn", "one file is used, the en-US one: a key only in en is not merged in");
same(await k.run("LangTool::UI_STRINGS['Greeting'] == \"Hi \\\"friend\\\"\\nNew line \\u00e9\".to_s ? 'yes' : 'no'"), "yes", "escapes inside quotes are read");
same(await lang("LangTool::UI_STRINGS['Joined']"), "Part one part two", "quoted parts joined with +");
same(await lang("LangTool::UI_STRINGS['Unicode key é']"), "é value", "a key with non-ASCII letters");
same(await lang("LangTool::UI_STRINGS['After']"), "still here", "a broken line is skipped and the next one is read");
same(await lang("LangTool::UI_STRINGS['Broken']"), "Broken", "the broken line's key gives back the key itself");
same(await lang("LangTool::UI_STRINGS['missing key']"), "missing key", "a missing key gives back itself");
same(await lang("LangTool::UI_STRINGS.GetString('Hello')"), "Hello from en-US", "GetString reads like []");
same(await k.run("LangTool::UI_STRINGS['Greeting'].include?(\"\\n\") ? 'yes' : 'no'"), "yes", "\\n is a newline");
same(await lang("LangTool::UI_STRINGS.strings.size"), "5", "strings lists what the file holds");
same(await lang("LangTool::ALT16['Sixteen']"), "Sixteen LE é \u{1F600}", "UTF-16 little endian with a surrogate pair");
same(await lang("LangTool::ALT16.strings.size"), "1", "the UTF-16 file has one key");
same(await lang("LangTool::BE16['Big']"), "Big endian", "UTF-16 big endian");
same(await lang("LangTool::DEEP['Hello']"), "Hello from en-US", "a handler made in a subfolder finds the Resources above it");
same(await lang("LangTool::UI_STRINGS.resource_path('pic.png')"), "/plugins/lang_tool/Resources/en-US/pic.png", "resource_path finds a file in the locale folder");
same(await lang("LangTool::UI_STRINGS.resource_path('nope.png').inspect"), "nil", "resource_path is nil for a file that isn't there");
same(await lang("LangTool::UI_STRINGS.resource_path"), "/plugins/lang_tool/Resources/en-US/ui.strings", "resource_path with no name is the strings file itself");
same(await lang("LanguageHandler.new('nope.strings')['x']"), "x", "a missing .strings file gives back the keys");
same(await lang("LanguageHandler.new('nope.strings').strings.size"), "0", "and holds no strings");

// ---- saved settings: values round-trip within the session ----------------------------------------

const cases: [string, string][] = [
  ["str", "'text'"],
  ["int", "42"],
  ["float", "1.5"],
  ["t", "true"],
  ["f", "false"],
  ["nil", "nil"],
  ["arr", "[1, 'two', [3]]"],
  ["hash", "{'a' => 1, 'b' => [true]}"],
];
for (const [key, literal] of cases) {
  same(await k.run(`Sketchup.write_default('sec', '${key}', ${literal}).to_s`), "true", `write_default of ${key} says true`);
  same(await k.run(`Sketchup.read_default('sec', '${key}', :missing) == (${literal}) ? 'same' : Sketchup.read_default('sec', '${key}', :missing).inspect`), "same", `${key} reads back as it was written`);
}
same(await k.run("Sketchup.read_default('sec', 'nowhere', 7)"), "7", "a missing setting gives the default");
same(await k.run("Sketchup.read_default('sec', 'nowhere').inspect"), "nil", "a missing setting with no default is nil");
same(await k.run("Sketchup.read_default('sec', 'nil', :d).inspect"), "nil", "a stored nil is not the default");
same(await k.run("Sketchup.write_default('sec', 'str', 'again'); Sketchup.read_default('sec', 'str')"), "again", "a second write replaces the first");
same(await k.run("Sketchup.read_default('other', 'str', 'none')"), "none", "sections keep their own settings");

// ---- temporary folder: Dir.tmpdir is /tmp, and the stdlib helpers work on top of it ----------------

same(await k.run("Dir.tmpdir"), "/tmp", "Dir.tmpdir is /tmp");
same(await k.run("Dir.mktmpdir('chk') { |d| File.directory?(d).to_s }"), "true", "Dir.mktmpdir makes a folder and hands it over");
same(await k.run("Dir.mktmpdir('chk') { |d| File.write(File.join(d, 'a.txt'), 'hi'); File.read(File.join(d, 'a.txt')) }"), "hi", "a file written in a temporary folder reads back");
same(await k.run("require 'tempfile'; t = Tempfile.new('chk'); t.write('yo'); t.close; r = File.read(t.path); t.unlink; r"), "yo", "Tempfile writes and reads back");

// ---- the extension list --------------------------------------------------------------------------

same(await k.run("Sketchup.extensions.count"), "5", "count");
same(await k.run("Sketchup.extensions.size"), "5", "size");
same(await k.run("Sketchup.extensions.length"), "5", "length");
same(await k.run("Sketchup.extensions.each.map(&:name).join('|')"), "Acme Tool|Broken Tool|Encrypted Tool|Icon Tool|Lang Tool", "each with no block gives the extensions");
same(await k.run("Sketchup.extensions[0].name"), "Acme Tool", "by position");
same(await k.run("Sketchup.extensions[99].inspect"), "nil", "a position past the end is nil");
same(await k.run("Sketchup.extensions['No Such Tool'].inspect"), "nil", "a name not there is nil");
same(await k.run("Sketchup.extensions['Icon Tool'].version"), "1", "a registered extension lists its version");
same(await k.run("Sketchup.extensions['Icon Tool'].load_on_start?.to_s"), "false", "its load-on-start flag was false, and it still loaded");
same(await k.run("Sketchup.extensions['Icon Tool'].loaded?.to_s"), "true", "so it is loaded");
same(await k.run("Sketchup.extensions['Lang Tool'].version"), "", "a field never set is empty");
same(await k.run("Sketchup.extensions.each { |e| }.class.name"), "Sketchup::ExtensionsManager", "each with a block gives the list back");
same(await k.run("Sketchup.extensions.keys.size.to_s"), "5", "keys lists them all");
same(await k.run("Sketchup.extensions.each.map { |e| e.loaded? }.inspect"), "[true, false, false, true, true]", "loaded is true for each that loaded and false for the one that didn't");
same(k.side.extensions?.length, 5, "the page is told about all five");
const acmeInfo = k.side.extensions?.find((e) => e.name === "Acme Tool");
same(acmeInfo?.path, "/plugins/acme_tool/main", "its main file is its path, as the loader gave it");
same(acmeInfo?.loaded, true, "the page is told it loaded");
same(k.side.extensions?.find((e) => e.name === "Encrypted Tool")?.loaded, false, "and that the encrypted one did not");

// ---- a registration that fails: the extension lifecycle -----------------------------------------

same(await k.run("Sketchup.extensions['Broken Tool'].check.to_s"), "false", "check on a main file that still raises says false");
same(await k.run("Sketchup.extensions['Icon Tool'].uncheck.to_s"), "true", "uncheck says true");
same(await k.run("Sketchup.extensions['Icon Tool'].load_on_start?.to_s"), "false", "and clears the load-on-start flag");
same(await k.run("Sketchup.extensions['Lang Tool'].check.to_s"), "true", "check on a loaded extension says true");
same(await k.run("Sketchup.register_extension(SketchupExtension.new('Plain', 'plain/none'), false).to_s"), "true", "a registration whose file is missing still returns true");
same(await k.run("Sketchup.extensions['Plain'].loaded?.to_s"), "false", "and the extension did not load");
same(await k.run("Sketchup.extensions['Plain'].load_error.class.name"), "LoadError", "its missing file is a LoadError");
same(await k.run("Sketchup.extensions['Plain'].registered?.to_s"), "true", "it is registered");
same(await k.run("SketchupExtension.new('Unregistered', 'x/y').registered?.to_s"), "false", "a new extension is not registered");
same(await raisedClass("Sketchup.register_extension('not an extension')"), "TypeError", "registering something else is a TypeError");
same(await k.run("Sketchup.extensions.keys.include?('Plain').to_s"), "true", "the failed registration is listed");
same(await k.run("late = SketchupExtension.new('Late', 'late/main'); Sketchup.register_extension(late, false); Dir.mkdir('/plugins/late'); File.write('/plugins/late/main.rb', 'LATE = 1'); late.check.to_s"), "true", "a file that appears later loads on check");
same(k.side.extensions?.find((e) => e.name === "Late")?.loaded, true, "and the page is told it loaded");
same(await k.run("LATE"), "1", "the file's code ran");

// ---- licences: never licensed -------------------------------------------------------------------

same(await k.run("Sketchup::Licensing.get_extension_license('abc').licensed?.to_s"), "false", "no extension is licensed");
same(await k.run("Sketchup::Licensing.get_extension_license('abc').state == Sketchup::Licensing::NOT_LICENSED ? 'yes' : 'no'"), "yes", "its state is NOT_LICENSED");
same(await k.run("Sketchup::Licensing.get_extension_license('abc').days_remaining"), "0", "no days remain");
same(await k.run("Sketchup::Licensing.get_extension_license('abc').error_description"), "Rodeo can't check Extension Warehouse licences", "the error says why");
same(await k.run("Sketchup::Licensing::LICENSED == Sketchup::Licensing::NOT_LICENSED ? 'yes' : 'no'"), "no", "the states are different numbers");
same(await k.run("Sketchup.extensions.each.map { |e| Sketchup::Licensing.get_extension_license(e.id).licensed? }.uniq.inspect"), "[false]", "no registered extension reports a licence");

// ---- the console object and the constants --------------------------------------------------------

same(await k.run("defined?(SKETCHUP_CONSOLE).to_s"), "constant", "SKETCHUP_CONSOLE is defined (api/24 defines it first, so this file's guard leaves it)");
same(await k.run("SKETCHUP_CONSOLE.class.name"), "Sketchup::Console", "SKETCHUP_CONSOLE is the Console class this file defines (it loads before api/24)");
same(await k.run("SKETCHUP_CONSOLE.show.to_s"), "true", "Sketchup::Console#show says true, as SketchUp's stub does");
same(await k.run("SKETCHUP_CONSOLE.hide.to_s"), "true", "hide says true");
same(await k.run("SKETCHUP_CONSOLE.clear.to_s"), "true", "clear says true");
k.printed();
same(await k.run("SKETCHUP_CONSOLE.puts('console line'); SKETCHUP_CONSOLE.print('a', 'b'); SKETCHUP_CONSOLE.write('w'); 'ok'"), "ok", "the console writes");
same(k.printed(), "console line\na\nb\nw\n", "and what it writes goes to the Ruby output");
same(await k.run("SKETCHUP_CONSOLE.respond_to?(:visible?).to_s"), "false", "visible? is not claimed: nothing can answer it");
same(await k.run("Sketchup::Licensing::TRIAL == Sketchup::Licensing::EXPIRED ? 'yes' : 'no'"), "no", "the licence states are different numbers");

// ---- a second Ruby: the settings carry over within the session -----------------------------------

const stored = new Map<string, string>();
const k2 = await rubyKit({
  files: {
    "solo.rb": String.raw`ext = SketchupExtension.new("Solo", "solo/main")
ext.version = "9"
Sketchup.register_extension(ext, true)
`,
    "solo/main.rb": String.raw`Sketchup.write_default('keep', 'list', [1, 'x'])
`,
  },
  side: {
    defaults: {
      get: (key) => stored.get(key) ?? null,
      set: (key, json) => {
        stored.set(key, json);
      },
    },
  },
});
same(await k2.run("Rodeo.load_plugins"), '["solo.rb"]', "a plug-in loads in the second Ruby");
same(stored.get(JSON.stringify(["keep", "list"])), '[[1,"x"]]', "a setting goes to the page's store as JSON text");
same(await k2.run("Sketchup.read_default('keep', 'list').inspect"), '[1, "x"]', "and reads back from that store");
same(k2.side.extensions?.[0]?.name, "Solo", "the page is told of the extension");
same(k2.side.extensions?.[0]?.loaded, true, "and that it loaded");
same(await k2.run("Sketchup.read_default('keep', 'missing', 'there')"), "there", "a setting not in the store gives the default");

// a Ruby with no store of the page's: the setting from the first Ruby is still there
const k3 = await rubyKit({});
same(await k3.run("Sketchup.read_default('sec', 'str')"), "again", "a setting written in this session is there in a new Ruby");
same(await k3.run("Sketchup.read_default('sec', 'int')"), "42", "numbers too");
same(await k3.run("Sketchup.read_default('sec', 'hash').inspect"), '{"a" => 1, "b" => [true]}', "and hashes");

done("loading");
