// Checks the Ruby host end to end under Node: Ruby starts with the SketchUp API, a plug-in in the
// Plugins folder loads, adds a menu item and draws in the drawing when the item is chosen, waits on a
// message box, and its errors are reported with where they happened. Run from web/:
//   npx tsx src/features/cadplugins/ruby/host.check.ts

import { done, ok, rubyKit, same } from "./rubyCheck.ts";

const PLUGIN = `
require "json"
require_relative "hello/helper"
UI.menu("Plugins").add_item("Draw a line") do
  model = Sketchup.active_model
  model.start_operation("Line", true)
  edge = model.entities.add_line([0, 0, 0], [10, 0, 0])
  model.entities.add_face([0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0])
  model.commit_operation
  answer = UI.messagebox(Hello.greet(edge.length))
  answer
end
UI.menu("Plugins").add_submenu("More").add_item("Fail") { raise ArgumentError, "bad thing" }
`;

const shown: string[] = [];
const k = await rubyKit({
  files: { "hello.rb": PLUGIN, "hello/helper.rb": 'module Hello\n  def self.greet(n) = "Length #{n.round(2)}"\nend\n', "broken.rb": "this is not ruby (((" },
  side: {
    messagebox: async (text) => {
      shown.push(text);
      return 6;
    },
  },
});

same(await k.run("1 + 2"), "3", "Ruby runs");
same(await k.run('RUBY_VERSION.split(".").first'), "3", "it is Ruby 3");
same(await k.run("Rodeo.load_plugins"), '["hello.rb"]', "the good plug-in loads and the broken one doesn't stop it");
ok(k.reported.length === 1 && /SyntaxError/.test(k.reported[0]!.cls), `the broken plug-in is reported as a syntax error, got ${JSON.stringify(k.reported)}`);

const items = k.side.menuItems ?? [];
same(items.length, 2, "two menu items were added");
same(items[0]!.label, "Draw a line", "the first by its label");
same(items[1]!.path.join("/"), "More", "the second under its submenu");

const before = k.s.undoDepth;
same(await k.ruby.dispatch(items[0]!.handler), "6", "choosing the item runs its block, which gives the message box's answer");
same(shown.join("|"), "Length 10.0", "the message box was asked with the edge's length in inches");
const all = k.doc.all();
same(all.length, 2, "a line and a face are in the drawing");
ok(all[0]!.kind === "poly3d" && Math.abs((all[0]!.points?.[1]?.[0] ?? 0) - 254) < 1e-6, "the line is 254 mm long: ten inches");
ok(all[1]!.kind === "poly3d" && all[1]!.closed === true && all[1]!.points?.length === 4, "the face is a closed 3D polygon");
same(k.s.undoDepth, before + 1, "the operation is one undo step");
same(await k.run("Sketchup.active_model.entities.count"), "2", "Ruby reads the drawing back");
same(await k.run("Sketchup.active_model.entities.grep(Sketchup::Face).length"), "1", "one of them is a face");

let raised = "";
try {
  await k.ruby.dispatch(items[1]!.handler);
} catch (err) {
  raised = String(err);
}
ok(/bad thing/.test(raised), "an error in a handler reaches the caller");
ok(k.reported.length === 2 && k.reported[1]!.cls === "ArgumentError" && k.reported[1]!.trace.some((t) => t.includes("/plugins/hello.rb")), "and is reported with its class and the plug-in's file");
same(await k.run('Rodeo::Host.call(:no_such_call) rescue $!.message'), "Rodeo has no host call named no_such_call", "an unknown host call is a Ruby error");
done("ruby host");
