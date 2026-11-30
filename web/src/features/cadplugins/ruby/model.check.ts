// Checks the Model family under Node: Sketchup.active_model and its parts (selection, layers, materials,
// definitions, pages, styles, rendering and shadow settings, options), the Sketchup module's functions and
// constants, undo through nested and aborted operations, and the attribute dictionaries. One kit on a
// millimetre drawing, a second on a feet-and-inches drawing. Run from web/:
//   npx tsx src/features/cadplugins/ruby/model.check.ts

import { done, ok, rubyKit, same } from "./rubyCheck.ts";
import "./calls/model.ts";

const SKETCHUP_FUNCTIONS = [
  "version", "version_number", "app_name", "is_pro?", "platform", "os_language", "get_locale", "is_online",
  "debug_mode?", "debug_mode=", "status_text=", "set_status_text", "vcb_label=", "vcb_value=", "undo", "send_action",
  "active_model", "file_new", "open_file", "template", "template_dir", "temp_dir", "break_edges?", "fix_shadow_strings?",
  "quit", "beep", "is_valid_filename?", "save_thumbnail", "resize_viewport", "focus",
];

const MODEL_METHODS = [
  "entities", "active_entities", "selection", "layers", "tags", "active_layer", "active_layer=", "materials", "definitions",
  "pages", "styles", "options", "rendering_options", "shadow_info", "active_path", "active_view", "tools", "select_tool",
  "close_active", "edit_transform", "axes", "title", "name", "name=", "path", "modified?", "description", "description=",
  "guid", "valid?", "georeferenced?", "get_product_family", "mipmapping?", "save", "save_as", "save_copy", "export",
  "import", "bounds", "number_faces", "start_operation", "commit_operation", "abort_operation", "attribute_dictionaries",
  "attribute_dictionary", "get_attribute", "set_attribute", "add_observer", "remove_observer",
];

// Left out on purpose: these must not exist on the model.
const LEFT_OUT = ["latlong_to_point", "point_to_latlong", "utm_to_point", "point_to_utm", "place_component", "list_datums", "find_entity_by_id", "find_entity_by_persistent_id"];

const log: [string, string][] = [];
const k = await rubyKit({});
k.side.status = (kind, text) => void log.push([kind, text]);
// the drawing window's tool pump: what the tool stack asks the page to route events to
const toolActivations: [number, string][] = [];
let toolDeactivations = 0;
k.side.tools = {
  activate: (pump, name) => void toolActivations.push([pump, name]),
  deactivate: () => void (toolDeactivations += 1),
};

const t = async (code: string, want: string, what = code): Promise<void> => same(await k.run(code), want, what);
const tt = async (code: string, what = code): Promise<void> => {
  const got = await k.run(code);
  ok(got === "true", `${what}: got ${got}`);
};
const f = async (code: string, what = code): Promise<void> => {
  const got = await k.run(code);
  ok(got === "false", `${what}: got ${got}`);
};
const raises = async (code: string, klass: string, what: string): Promise<void> => {
  const got = await k.run(`begin; ${code}; "no error"; rescue ${klass}; "raised"; end`);
  same(got, "raised", what);
};

// ---- the Sketchup module ---------------------------------------------------------------------------
for (const name of SKETCHUP_FUNCTIONS) await tt(`Sketchup.respond_to?(:"${name}")`, `Sketchup.${name} exists`);
await t("Sketchup.version", "24.0.553");
await t("Sketchup.version_number", "2400553");
await t("Sketchup.app_name", "SketchUp");
await t("Sketchup.is_pro?", "true");
await t("Sketchup.platform.inspect", ":platform_osx");
await t("Sketchup.os_language", "en");
await t("Sketchup.get_locale", "en-US");
await t("Sketchup.is_online", "true");
await t("Sketchup.debug_mode?", "false");
await t("(Sketchup.debug_mode = true; Sketchup.debug_mode?)", "true");
await t("(Sketchup.debug_mode = false; Sketchup.debug_mode?)", "false");
await t("Sketchup.temp_dir", "/tmp");
await t("Sketchup.break_edges?", "false");
await t("Sketchup.fix_shadow_strings?", "false");
await t("Sketchup.is_valid_filename?('Plan.skp')", "true");
await t("Sketchup.is_valid_filename?('a/b.skp')", "false");
await t("Sketchup.is_valid_filename?('')", "false");
await t("Sketchup.is_valid_filename?('a:b')", "false");
await t("Sketchup.save_thumbnail('x.skp', 'x.png')", "false");
await t("Sketchup.resize_viewport(1, 1)", "false");
await t("Sketchup.open_file('x.skp')", "false");
await t("Sketchup.send_action('editFoo:')", "false");
await t("Sketchup.quit.inspect", "nil");
await t("Sketchup.beep.inspect", "nil");
await t("SB_PROMPT.class.name", "Integer");
await t("[SB_PROMPT, SB_VCB_LABEL, SB_VCB_VALUE].uniq.length", "3");
await t("SKETCHUP_CONSOLE.respond_to?(:write) && SKETCHUP_CONSOLE.respond_to?(:puts) && SKETCHUP_CONSOLE.respond_to?(:print)", "true");
await tt("SKETCHUP_CONSOLE.respond_to?(:show) && SKETCHUP_CONSOLE.respond_to?(:hide) && SKETCHUP_CONSOLE.respond_to?(:clear)", "the console has show, hide and clear");
await t("SKETCHUP_CONSOLE.puts('console line'); 'ok'", "ok");
ok(/console line/.test(k.printed()), "the console prints through puts");
await t("Sketchup::Length::Feet", "1");
await t("Sketchup::Length::Inches", "0");
await t("Sketchup::Length::Millimeter", "2");

// the status bar goes to the page's status line, by kind
await t("Sketchup.status_text = 'Pick a point'; 'ok'", "ok");
await t("Sketchup.set_status_text('Length', SB_VCB_LABEL)", "Length");
await t("Sketchup.vcb_value = 12", "12");
same(JSON.stringify(log), JSON.stringify([["prompt", "Pick a point"], ["vcb_label", "Length"], ["vcb_value", "12"]]), "the status bar gets the kind and text");
const logged = log.length;
await t("Sketchup.set_status_text('x', 99)", "x");
same(log[logged]?.[0], "prompt", "an unknown position is the prompt line");

// ---- the model -------------------------------------------------------------------------------------
for (const name of MODEL_METHODS) await tt(`Sketchup.active_model.respond_to?(:"${name}")`, `Model#${name} exists`);
for (const name of LEFT_OUT) await f(`Sketchup.active_model.respond_to?(:"${name}")`, `Model#${name} is left out`);
await tt("Sketchup.active_model.equal?(Sketchup.active_model)", "the one model");
await t("Sketchup.active_model.class.name", "Sketchup::Model");
await tt("Sketchup.active_model.entities.equal?(Sketchup.active_model.active_entities)", "active entities are the entities");
await t("Sketchup.active_model.selection.class.name", "Sketchup::Selection");
await t("Sketchup.active_model.title", "Untitled");
await t("Sketchup.active_model.name", "");
await t("Sketchup.active_model.path", "");
await f("Sketchup.active_model.modified?", "a new drawing is not modified");
await tt("Sketchup.active_model.valid?", "valid");
await f("Sketchup.active_model.georeferenced?", "not georeferenced");
await f("Sketchup.active_model.mipmapping?", "no mipmapping");
await t("Sketchup.active_model.get_product_family", "0");
await t("Sketchup.active_model.active_path.inspect", "nil");
await t("Sketchup.active_model.close_active.inspect", "false");
await t("Sketchup.active_model.description", "");
await t("(Sketchup.active_model.description = 'Test house'; Sketchup.active_model.description)", "Test house");
await tt("Sketchup.active_model.guid.match?(/\\A\\h{8}-\\h{4}-\\h{4}-\\h{4}-\\h{12}\\z/)", "guid is a GUID");
await tt("Sketchup.active_model.guid == Sketchup.active_model.guid", "guid stays the same");
for (const call of ["save", "save_as(\"x.skp\")", "save_copy(\"x.skp\")", "export(\"x.dae\")", "import(\"x.dae\")"]) await f(`Sketchup.active_model.${call}`, `${call} does nothing and says false`);
await t("Sketchup.active_model.number_faces", "0");

// the document's name and path come from the editor
k.side.documentInfo = () => ({ name: "Plan.skp", path: "/Users/someone/Plan.skp", modified: true });
await t("Sketchup.active_model.name", "Plan.skp");
await t("Sketchup.active_model.title", "Plan");
await t("Sketchup.active_model.path", "/Users/someone/Plan.skp");
await tt("Sketchup.active_model.modified?", "a changed drawing is modified");
await t("(Sketchup.active_model.name = 'Renamed'; Sketchup.active_model.name)", "Renamed");
k.side.documentInfo = undefined;

// observers are kept and removed; nothing is sent yet
await t("(Sketchup.active_model.add_observer($o = Object.new))", "true");
await f("Sketchup.active_model.add_observer($o)", "the same observer twice");
await tt("Sketchup.active_model.remove_observer($o)", "the observer is removed");
await f("Sketchup.active_model.remove_observer($o)", "removing it again");

// ---- bounds and faces ------------------------------------------------------------------------------
await tt("Sketchup.active_model.bounds.empty?", "an empty drawing has empty bounds");
await t("Sketchup.active_model.entities.add_line([0, 0, 0], [10, 20, 30]).class.name", "Sketchup::Edge");
await t("Sketchup.active_model.bounds.max.x", "10.0");
await t("Sketchup.active_model.bounds.max.y", "20.0");
await t("Sketchup.active_model.bounds.max.z", "30.0");
await t("Sketchup.active_model.bounds.min.x", "0.0");
await t("(Sketchup.active_model.entities.add_face([0,0,0],[4,0,0],[4,4,0],[0,4,0]); Sketchup.active_model.number_faces)", "1");
await t("Sketchup.active_model.bounds.max.x", "10.0", "the face is inside the bounds");
// a closed square in plan at 10,20,30 stays inside; lines in the drawing count
await t("Sketchup.active_model.entities.add_line([-5, 0, 0], [0, 0, 0]); Sketchup.active_model.bounds.min.x", "-5.0");

// ---- operations and undo ---------------------------------------------------------------------------
const depth0 = k.s.undoDepth;
await t("Sketchup.active_model.start_operation('Outer', true)", "true");
await t("Sketchup.active_model.start_operation('Inner', true)", "true");
await t("Sketchup.active_model.entities.add_line([0, 50, 0], [5, 50, 0]); 'ok'", "ok");
await t("Sketchup.active_model.commit_operation", "true");
await t("Sketchup.active_model.entities.add_line([0, 60, 0], [5, 60, 0]); 'ok'", "ok");
await t("Sketchup.active_model.commit_operation", "true");
same(k.s.undoDepth, depth0 + 1, "nested operations make one undo step");
const before = await k.run("Sketchup.active_model.entities.count");
await t("Sketchup.active_model.start_operation('Gone', true)", "true");
await t("Sketchup.active_model.entities.add_line([0, 70, 0], [5, 70, 0]); 'ok'", "ok");
await t("Sketchup.active_model.abort_operation", "true");
same(await k.run("Sketchup.active_model.entities.count"), before, "abort takes the changes back");
same(k.s.undoDepth, depth0 + 1, "an aborted operation makes no undo step");
// an inner abort takes back only what the inner operation did
await t("Sketchup.active_model.start_operation('Keep', true)", "true");
await t("Sketchup.active_model.entities.add_line([0, 80, 0], [5, 80, 0]); 'ok'", "ok");
await t("Sketchup.active_model.start_operation('Inner gone', true)", "true");
await t("Sketchup.active_model.entities.add_line([0, 90, 0], [5, 90, 0]); 'ok'", "ok");
await t("Sketchup.active_model.abort_operation", "true");
same(await k.run("Sketchup.active_model.entities.count"), String(Number(before) + 1), "the inner abort keeps the outer's line");
await t("Sketchup.active_model.commit_operation", "true");
await f("Sketchup.active_model.commit_operation", "a commit with nothing open");
await f("Sketchup.active_model.abort_operation", "an abort with nothing open");
const drawn = k.doc.all().length;
await t("Sketchup.undo.inspect", "nil");
same(k.doc.all().length, drawn - 1, "undo takes back the last step: the line kept inside the nested operation");
await t("Sketchup.send_action('editRedo:')", "true");
same(k.doc.all().length, drawn, "the menu's redo puts it back");
await t("Sketchup.send_action('editUndo:')", "true");
same(k.doc.all().length, drawn - 1, "the menu's undo takes it back");
await t("Sketchup.redo.inspect", "nil");
same(k.doc.all().length, drawn, "the call redo puts it back");
await f("Sketchup.send_action('editFoo:')", "an unknown action is not done");

// ---- attribute dictionaries ------------------------------------------------------------------------
await t("Sketchup.active_model.attribute_dictionaries.length", "0");
await t("Sketchup.active_model.attribute_dictionary('Info').inspect", "nil");
await t("Sketchup.active_model.attribute_dictionary('Info', true).name", "Info");
await t("Sketchup.active_model.set_attribute('Info', 'owner', 'Cal')", "Cal");
await t("Sketchup.active_model.get_attribute('Info', 'owner')", "Cal");
await t("Sketchup.active_model.get_attribute('Info', 'missing', 7)", "7");
await t("Sketchup.active_model.get_attribute('Nothing', 'x', 'dflt')", "dflt");
await t("Sketchup.active_model.attribute_dictionary('Info').keys.inspect", '["owner"]');
await t("Sketchup.active_model.attribute_dictionaries.length", "1");
await t("Sketchup.active_model.attribute_dictionary('Info').class.name", "Sketchup::AttributeDictionary", "the entities side's dictionary class");
await t("Sketchup.active_model.set_attribute('Info', 'size', 3)", "3");
await t("Sketchup.active_model.attribute_dictionary('Info').length", "2");
await t("Sketchup.active_model.get_attribute('Info', 'size')", "3");

// ---- the view, tools and axes ----------------------------------------------------------------------
await tt("Sketchup.active_model.active_view.equal?(Sketchup.active_model.active_view)", "the view is kept");
await tt("Sketchup.active_model.active_view.invalidate.equal?(Sketchup.active_model.active_view)", "invalidate gives the view back");
await tt("Sketchup.active_model.active_view.zoom_extents.equal?(Sketchup.active_model.active_view)", "zoom_extents gives the view back");
await tt("Sketchup.active_model.active_view.zoom(2).equal?(Sketchup.active_model.active_view)", "zoom gives the view back");
await tt("Sketchup.active_model.active_view.refresh.equal?(Sketchup.active_model.active_view)", "refresh gives the view back");
await t("Sketchup.active_model.tools.active_tool_name", "");
await t("Sketchup.active_model.tools.class.name", "Sketchup::Tools");
await t("(class ModelCheckTool; def activate(view = nil); $activated = (($activated || 0) + 1); end; def deactivate(view = nil); $deactivated = (($deactivated || 0) + 1); end; end; 'ok')", "ok");
await t("Sketchup.active_model.select_tool(ModelCheckTool.new)", "true", "select_tool pushes a tool");
same(toolActivations.length, 1, "the page's pump is asked to route events once");
same(toolActivations[0]?.[1], "ModelCheckTool", "activate is recorded with the tool's class name");
await t("Sketchup.active_model.tools.active_tool_name", "ModelCheckTool");
await t("$activated", "1", "the tool's activate is called");
await t("Sketchup.active_model.tools.active_tool_id.is_a?(Integer).to_s", "true");
await t("(Sketchup.active_model.select_tool(nil))", "true", "select_tool(nil) clears the stack");
same(toolDeactivations, 1, "the page stops routing events");
await t("Sketchup.active_model.tools.active_tool_name", "", "the editor's own tool is active again");
await t("($t = ModelCheckTool.new; Sketchup.active_model.select_tool($t); Sketchup.active_model.tools.pop_tool.equal?($t).to_s)", "true", "pop_tool gives back the tool it popped");
await t("Sketchup.active_model.tools.pop_tool.inspect", "nil", "popping an empty stack gives nil");
await t("(Sketchup.active_model.select_tool(ModelCheckTool.new); Sketchup.active_model.select_tool(Object.new); Sketchup.active_model.tools.active_tool_name)", "Object");
await t("Sketchup.active_model.tools.pop_tool.class.name", "Object");
await t("Sketchup.active_model.tools.active_tool_name", "ModelCheckTool", "popping resumes the tool under it");
same(toolActivations[toolActivations.length - 1]?.[1], "ModelCheckTool", "the resumed tool is activated again");
await t("Sketchup.active_model.select_tool(nil)", "true");
k.side.tools = undefined;
same(await k.run("begin; Sketchup.active_model.select_tool(Object.new); 'no error'; rescue => e; e.message; end"), "there is no drawing window for the tool", "a tool needs a drawing window");
k.side.tools = {
  activate: (pump, name) => void toolActivations.push([pump, name]),
  deactivate: () => void (toolDeactivations += 1),
};
await t("Sketchup.active_model.axes.origin.x", "0.0");
await t("Sketchup.active_model.axes.zaxis.z", "1.0");
await t("Sketchup.active_model.edit_transform.class.name", "Geom::Transformation");

// ---- layers (SketchUp's layers are the drawing's classes) ------------------------------------------
await t("Sketchup.active_model.layers.count", String(k.doc.layers().length));
await t("Sketchup.active_model.layers[0].class.name", "Sketchup::Layer");
await t("Sketchup.active_model.layers[0].name", "Layer0", "the first layer is named Layer0");
await tt("Sketchup.active_model.layers['Layer0'].equal?(Sketchup.active_model.layers[0])", "Layer0 is the default class");
await tt("Sketchup.active_model.layers['Untagged'].equal?(Sketchup.active_model.layers[0])", "Untagged is the default class");
await tt("Sketchup.active_model.layers.add('Layer0').equal?(Sketchup.active_model.layers[0])", "adding Layer0 gives the default class");
await tt("Sketchup.active_model.tags.equal?(Sketchup.active_model.layers)", "tags is the layers");
await t("Sketchup.active_model.layers.add('Walls').name", "Walls");
await tt("Sketchup.active_model.layers.add('Walls').equal?(Sketchup.active_model.layers['walls'])", "the same class by name, any case");
await t("(Sketchup.active_model.layers['Walls'].color = Sketchup::Color.new(255, 0, 0)).class.name", "Sketchup::Color");
await t("Rodeo.css(Sketchup.active_model.layers['Walls'].color)", "#ff0000");
await t("(Sketchup.active_model.layers['Walls'].visible = false; Sketchup.active_model.layers['Walls'].visible?)", "false");
await t("(Sketchup.active_model.layers['Walls'].visible = true; Sketchup.active_model.layers['Walls'].visible?)", "true");
await t("(Sketchup.active_model.layers['Walls'].page_behavior)", "0");
await t("(Sketchup.active_model.layers['Walls'].page_behavior = 3)", "3");
await t("Sketchup.active_model.layers['Walls'].page_behavior", "3");
await t("Sketchup.active_model.layers['Walls'].folder.inspect", "nil");
await t("Sketchup.active_model.layers['Walls'].line_style.inspect", "nil");
await t("Sketchup.active_model.layers['Walls'].deleted?.to_s", "false");
await t("Sketchup.active_model.layers['Walls'].display_name", "Walls");
await t("Sketchup.active_model.layers['Walls'] == Sketchup.active_model.layers['Walls']", "true");
await t("Sketchup.active_model.layers['Walls'] == Sketchup.active_model.layers[0]", "false");
await t("(Sketchup.active_model.layers['Walls'] <=> Sketchup.active_model.layers[0]).class.name", "Integer");
await t("Sketchup.active_model.layers['Walls'] == 5", "false");
await t("Sketchup.active_model.layers['Nope'].inspect", "nil");
await raises("Sketchup.active_model.layers[1.5]", "TypeError", "a float is not an index or a name");
await t("Sketchup.active_model.layers.unique_name('Walls')", "Walls 1");
await t("Sketchup.active_model.layers.unique_name('Doors')", "Doors");
await t("Sketchup.active_model.layers.purge_unused", "0");
await t("(Sketchup.active_model.layers['Walls'].name = 'Wall Work'; Sketchup.active_model.layers['Wall Work'].name)", "Wall Work");
await t("(Sketchup.active_model.layers['Wall Work'].name = 'Walls'; Sketchup.active_model.layers['Walls'].name)", "Walls");
await raises("Sketchup.active_model.layers['Walls'].name = ''", "ArgumentError", "an empty layer name is refused");
await t("(Sketchup.active_model.active_layer = Sketchup.active_model.layers['Walls']).name", "Walls");
await t("Sketchup.active_model.active_layer.name", "Walls");
same(k.doc.currentLayer(), "Walls", "the editor's current class is Walls");
await t("(Sketchup.active_model.active_layer = Sketchup.active_model.layers[0]).name", "Layer0");
same(k.doc.currentLayer(), "None", "back to the default class");
await raises("Sketchup.active_model.active_layer = 5", "TypeError", "the current layer must be a layer");
await t("Sketchup.active_model.layers.each { |l| }.class.name", "Sketchup::Layers");
await t("Sketchup.active_model.layers.count", String(k.doc.layers().length));
await f("Sketchup.active_model.layers.respond_to?(:remove)", "remove is left out");
await f("Sketchup.active_model.layers.respond_to?(:each_folder)", "folders are left out");
await t("Sketchup.active_model.layers.add_observer(Object.new)", "true");
await t("Sketchup.active_model.layers.to_a.first.name", "Layer0");

// the editor's own view of the classes
same(k.doc.layer("Walls")?.pen, "#ff0000", "the colour is the class's pen colour in the editor");
same(k.doc.layer("Walls")?.visible, true, "the class is shown again");

// ---- selection --------------------------------------------------------------------------------------
const e1 = (await k.run("($s1 = Sketchup.active_model.entities.add_line([0, 0, 100], [50, 0, 100]); $s1.rodeo_id)")).replace(/"/g, "");
const e2 = (await k.run("($s2 = Sketchup.active_model.entities.add_line([0, 0, 200], [50, 0, 200]); $s2.rodeo_id)")).replace(/"/g, "");
await t("Sketchup.active_model.selection.clear.class.name", "Sketchup::Selection");
same(k.doc.selection().length, 0, "nothing is selected");
await t("Sketchup.active_model.selection.add($s1).count", "1");
same(k.doc.selection().join(","), e1, "a selection made in Ruby is the editor's selection");
await t("Sketchup.active_model.selection.add($s2).length", "2");
same(k.doc.selection().length, 2, "both are selected in the editor");
await t("Sketchup.active_model.selection.remove($s2).size", "1");
await t("Sketchup.active_model.selection.nitems", "1");
await t("Sketchup.active_model.selection.contains?($s1).to_s", "true");
await t("Sketchup.active_model.selection.include?($s2).to_s", "false");
await t("Sketchup.active_model.selection.toggle($s2).count", "2");
await t("Sketchup.active_model.selection.toggle($s2).count", "1");
await t("Sketchup.active_model.selection.single_object?.to_s", "true");
await t("Sketchup.active_model.selection.empty?.to_s", "false");
await t("Sketchup.active_model.selection.model.equal?(Sketchup.active_model)", "true");
await t("Sketchup.active_model.selection.is_surface?.to_s", "false");
await t("Sketchup.active_model.selection.is_curve?.to_s", "false");
await t("Sketchup.active_model.selection.clear.empty?.to_s", "true");
same(k.doc.selection().length, 0, "clear empties the editor's selection");
// the editor's selection read by Ruby
k.doc.select([e2]);
await t("Sketchup.active_model.selection.count", "1");
await t("Sketchup.active_model.selection.contains?($s2).to_s", "true", "a selection made in the editor reads back in Ruby");
same(await k.run("Sketchup.active_model.selection.invert.count"), String(k.doc.all().length - 1), "invert selects everything but what was selected");

// ---- the selection's entities (wrapped by the entities side) --------------------------------------
await t("Sketchup.active_model.selection.clear.count", "0");
await t("Sketchup.active_model.selection.add($s1, $s2).count", "2");
await t("Sketchup.active_model.selection.first.equal?($s1).to_s", "true", "the first entity is the same Ruby object");
await t("Sketchup.active_model.selection[1].equal?($s2).to_s", "true");
await t("Sketchup.active_model.selection.at(5).inspect", "nil");
await t("Sketchup.active_model.selection.to_a.length", "2");
await t("Sketchup.active_model.selection.each { |e| }.class.name", "Sketchup::Selection");
await t("Sketchup.active_model.selection.shift.equal?($s1).to_s", "true", "shift gives the first and takes it out");
await t("Sketchup.active_model.selection.count", "1");
await t("Sketchup.active_model.selection.clear.count", "0");
await t("Sketchup.active_model.selection.first.inspect", "nil");

// ---- materials (in memory; colours reach the drawing through material_css) ------------------------
await t("Sketchup.active_model.materials.count", "0");
await t("Sketchup.active_model.materials.add('Brick').name", "Brick");
await t("(Sketchup.active_model.materials['Brick'].color = Sketchup::Color.new(0x996633)).class.name", "Sketchup::Color");
await t("Rodeo.material_css(Sketchup.active_model.materials['Brick'])", "#336699");
await t("Rodeo.material_css('Brick')", "#336699", "a material's name gives its colour");
await t("Rodeo.material_css(Sketchup::Color.new(255, 0, 0))", "#ff0000");
await t("Rodeo.material_css('#00ff00')", "#00ff00", "a #rrggbb text is itself");
await t("Rodeo.material_css('NoSuch').inspect", "nil");
await t("Rodeo.material_css(nil).inspect", "nil");
await t("Rodeo.css(Sketchup.active_model.materials.add('Plain').color)", "#ffffff", "a new material is white");
await t("Sketchup.active_model.materials.add('Brick').name", "Brick1", "a second Brick is named uniquely");
await t("Sketchup.active_model.materials.unique_name('Brick')", "Brick2");
await t("Sketchup.active_model.materials['Brick1'].equal?(Sketchup.active_model.materials.at(2))", "true");
await t("(Sketchup.active_model.materials['Brick'].alpha = 0.5)", "0.5");
await tt("Sketchup.active_model.materials['Brick'].use_alpha?", "a half-transparent material uses alpha");
await f("Sketchup.active_model.materials['Plain'].use_alpha?", "an opaque material does not");
await raises("Sketchup.active_model.materials['Brick'].alpha = 2", "ArgumentError", "alpha above 1 is refused");
await t("(Sketchup.active_model.materials['Brick'].texture = '/tex/brick.jpg')", "/tex/brick.jpg");
await t("Sketchup.active_model.materials['Brick'].texture", "/tex/brick.jpg");
await t("Sketchup.active_model.materials['Brick'].materialType", "1");
await t("Sketchup.active_model.materials['Plain'].materialType", "0");
await raises("Sketchup.active_model.materials['Brick'].texture = 5", "TypeError", "a texture is a file path");
await t("Sketchup.active_model.materials['Plain'].colorize_type", "0");
await t("Sketchup.active_model.materials['Plain'].colorize_deltas.length", "4");
await f("Sketchup.active_model.materials['Plain'].write_thumbnail('x.png', 64)", "no thumbnail is written");
await t("(Sketchup.active_model.materials['Plain'].name = 'Painted'; Sketchup.active_model.materials['Painted'].name)", "Painted");
await raises("Sketchup.active_model.materials['Painted'].name = ''", "ArgumentError", "an empty material name is refused");
await tt("Sketchup.active_model.materials['Painted'] == Sketchup.active_model.materials['Painted']", "a material equals itself");
await f("Sketchup.active_model.materials['Painted'] == Sketchup.active_model.materials['Brick']", "two materials differ");
await t("Sketchup.active_model.materials['Brick'] <=> Sketchup.active_model.materials['Painted']", "-1");

// ---- component definitions --------------------------------------------------------------------------
const symbols = k.doc.blocks().length;
await t("Sketchup.active_model.definitions.count", String(symbols));
await t("Sketchup.active_model.definitions.add('Chair').name", "Chair");
await tt("Sketchup.active_model.definitions['Chair'].equal?(Sketchup.active_model.definitions.to_a.find { |d| d.name == 'Chair' })", "a definition is kept: one object per name");
await t("Sketchup.active_model.definitions.add('Chair').name", "Chair1", "a second Chair is named uniquely");
await t("Sketchup.active_model.definitions.count", String(symbols + 2));
await t("Sketchup.active_model.definitions[99].inspect", "nil");
await t("Sketchup.active_model.definitions['Nope'].inspect", "nil");
await t("Sketchup.active_model.definitions.purge_unused", "0");
await t("Sketchup.active_model.definitions.each { |d| }.class.name", "Sketchup::DefinitionList");
await t("Sketchup.active_model.definitions.unique_name('Chair')", "Chair2");
await t("Sketchup.active_model.definitions['Chair'].class.name", "Sketchup::ComponentDefinition");
for (const name of ["load", "load_from_url", "remove"]) await f(`Sketchup.active_model.definitions.respond_to?(:"${name}")`, `DefinitionList#${name} is left out`);
await t("Sketchup.active_model.definitions.count", String(symbols + 2));

// ---- pages (scenes kept in Ruby) -------------------------------------------------------------------
await t("Sketchup.active_model.pages.count", "0");
await t("Sketchup.active_model.pages.add.name", "Scene 1");
await t("Sketchup.active_model.pages.add('Plan').name", "Plan");
await tt("Sketchup.active_model.pages['Plan'].equal?(Sketchup.active_model.pages[1])", "a page is found by name or position");
await t("Sketchup.active_model.pages.add('Plan').name", "Plan1", "a second Plan is named uniquely");
await t("Sketchup.active_model.pages.count", "3");
await t("Sketchup.active_model.pages.selected_page.inspect", "nil");
await t("(Sketchup.active_model.pages.selected_page = Sketchup.active_model.pages[1]).name", "Plan");
await t("Sketchup.active_model.pages.selected_page.name", "Plan");
await raises("Sketchup.active_model.pages.selected_page = Object.new", "ArgumentError", "a page must be in the model");
await t("Sketchup.active_model.pages.add('Front', Sketchup::Pages::PAGE_USE_ALL, 0).name", "Front");
await t("Sketchup.active_model.pages[0].name", "Front", "a page can go in at an index");
await t("Sketchup.active_model.pages.count", "4");
await t("(Sketchup.active_model.pages.erase(Sketchup.active_model.pages['Plan'])).inspect", "nil");
await t("Sketchup.active_model.pages.selected_page.inspect", "nil", "erasing the selected page clears it");
await t("Sketchup.active_model.pages.count", "3");
await t("Sketchup.active_model.pages.show_frame_at(1.0).inspect", "nil");
await t("Sketchup.active_model.pages['Front'].label", "Front");
await t("(Sketchup.active_model.pages['Front'].label = 'Front view'; Sketchup.active_model.pages['Front'].label)", "Front view");
await t("(Sketchup.active_model.pages['Front'].description = 'Elevation'; Sketchup.active_model.pages['Front'].description)", "Elevation");
await t("(Sketchup.active_model.pages['Front'].transition_time = 2.5).to_s", "2.5");
await t("Sketchup.active_model.pages['Front'].transition_time", "2.5");
await t("(Sketchup.active_model.pages['Front'].delay_time = 1).to_s", "1");
await t("Sketchup.active_model.pages['Front'].delay_time", "1.0");
await t("Sketchup.active_model.pages['Front'].camera.inspect", "nil");
await tt("Sketchup.active_model.pages['Front'].update(Sketchup::Pages::PAGE_USE_CAMERA)", "update takes flags");
await tt("Sketchup.active_model.pages['Front'].use_camera?", "the camera flag is stored");
await f("Sketchup.active_model.pages['Front'].use_hidden_objects?", "a flag not set is off");
await tt("Sketchup.active_model.pages['Front'].use_camera? && !Sketchup.active_model.pages['Front'].use_style?", "flags are separate");
await f("Sketchup.active_model.pages.respond_to?(:slideshow_time)", "slideshow time is left out");
await f("Sketchup.active_model.pages.respond_to?(:add_matchphoto_page)", "match photo pages are left out");
await t("Sketchup.active_model.pages.add_observer(Object.new)", "true");

// ---- styles ----------------------------------------------------------------------------------------
await t("Sketchup.active_model.styles.count", "1");
await t("Sketchup.active_model.styles[0].name", "Default Style");
await tt("Sketchup.active_model.styles.active_style.equal?(Sketchup.active_model.styles.selected_style)", "the active style is the selected one");
await tt("Sketchup.active_model.styles['Default Style'].equal?(Sketchup.active_model.styles.active_style)", "the one style is found by name");
await f("Sketchup.active_model.styles.add_style('Pencil')", "styles can't be added yet");
await t("Sketchup.active_model.styles.purge_unused", "0");
await raises("Sketchup.active_model.styles.selected_style = Object.new", "ArgumentError", "the selected style must be in the model");
await t("Sketchup.active_model.styles.each { |s| }.class.name", "Sketchup::Styles");

// ---- rendering and shadow settings -----------------------------------------------------------------
await t("Sketchup.active_model.rendering_options['DrawSilhouettes'].to_s", "true");
await t("Sketchup.active_model.rendering_options['DrawHidden'].to_s", "false");
await t("Rodeo.css(Sketchup.active_model.rendering_options['BackgroundColor'])", "#ffffff");
await t("Sketchup.active_model.rendering_options['ForegroundColor'].class.name", "Sketchup::Color");
await t("Sketchup.active_model.rendering_options['NoSuchOption'].inspect", "nil");
await t("(Sketchup.active_model.rendering_options['DrawHidden'] = true)", "true");
await t("Sketchup.active_model.rendering_options['DrawHidden'].to_s", "true");
await raises("Sketchup.active_model.rendering_options['NotAKey'] = 1", "KeyError", "unknown rendering keys are refused");
await t("Sketchup.active_model.rendering_options.keys.include?('EdgeDisplayMode').to_s", "true");
await t("Sketchup.active_model.rendering_options.keys.length >= 60 ? 'yes' : 'no'", "yes", "SketchUp's rendering keys are all there");
await t("Sketchup.active_model.rendering_options.count == Sketchup.active_model.rendering_options.keys.length ? 'same' : 'diff'", "same");
await t("Sketchup.active_model.rendering_options.each { |k, v| }.class.name", "Sketchup::RenderingOptions");
await t("Sketchup.active_model.shadow_info['City']", "");
await t("Sketchup.active_model.shadow_info['DisplayShadows'].to_s", "false");
await t("Sketchup.active_model.shadow_info['NorthAngle'].to_s", "0.0");
await t("Sketchup.active_model.shadow_info['TZOffset'].to_s", "0.0");
await t("Sketchup.active_model.shadow_info['ShadowTime'].to_s", "12.0");
await t("(Sketchup.active_model.shadow_info['Latitude'] = 51.5).to_s", "51.5");
await t("Sketchup.active_model.shadow_info['Latitude'].to_s", "51.5");
await t("(Sketchup.active_model.shadow_info['DisplayShadows'] = true).to_s", "true");
await t("Sketchup.active_model.shadow_info['DisplayShadows'].to_s", "true");
await raises("Sketchup.active_model.shadow_info['Bogus']", "KeyError", "an unknown shadow key is a KeyError");
await raises("Sketchup.active_model.shadow_info['Bogus'] = 1", "KeyError", "an unknown shadow key can't be set");
await t("Sketchup.active_model.shadow_info.equal?(Sketchup.active_model.shadow_info).to_s", "true");
await t("Sketchup.active_model.shadow_info.keys.include?('Dark').to_s", "true");

// ---- options (UnitsOptions read from the drawing's units) -----------------------------------------
await t("Sketchup.active_model.options.count", "5");
await t("Sketchup.active_model.options['UnitsOptions'].name", "UnitsOptions");
await t("Sketchup.active_model.options['UnitsOptions']['LengthUnit']", "2", "a millimetre drawing: LengthUnit 2");
await t("Sketchup.active_model.options['UnitsOptions']['LengthFormat']", "0", "decimal");
await t("Sketchup.active_model.options['UnitsOptions']['LengthPrecision']", "1");
await t("Sketchup.active_model.options['UnitsOptions']['AnglePrecision']", "0");
await t("Sketchup.active_model.options['UnitsOptions']['LengthSnapEnabled'].to_s", "true");
await t("Sketchup.active_model.options['UnitsOptions'].keys.include?('LengthUnit').to_s", "true");
await raises("Sketchup.active_model.options['UnitsOptions']['LengthUnit'] = 1", "ArgumentError", "the drawing's units are read here, not set");
await t("(Sketchup.active_model.options['UnitsOptions']['AnglePrecision'] = 2)", "2");
await t("Sketchup.active_model.options['UnitsOptions']['AnglePrecision']", "2", "other settings can be kept");
await t("Sketchup.active_model.options['NoSuch'].inspect", "nil");
await t("(Sketchup.active_model.options['PrintOptions']['Paper'] = 'A4')", "A4");
await t("Sketchup.active_model.options['PrintOptions']['Paper']", "A4");
for (const name of ["PageOptions", "SlideshowOptions", "NamedOptions"]) await t(`Sketchup.active_model.options['${name}'].name`, name);
await t("Sketchup.active_model.options.each { |o| }.class.name", "Sketchup::OptionsManager");
await t("Sketchup.active_model.options.map(&:name).first", "UnitsOptions");
await t("Sketchup.active_model.options['UnitsOptions'].each { |k, v| }.class.name", "Sketchup::OptionsProvider");
await t("Sketchup.active_model.options['UnitsOptions'].count", "6");
await t("Rodeo.length_format[:unit].to_s", "mm", "the geometry side reads the same units");

// a second drawing, in feet and inches
const ftin = await rubyKit({ units: "ftin" });
same(await ftin.run("Sketchup.active_model.options['UnitsOptions']['LengthUnit']"), "1", "feet and inches: LengthUnit 1 (feet)");
same(await ftin.run("Sketchup.active_model.options['UnitsOptions']['LengthFormat']"), "1", "feet and inches is architectural");
same(await ftin.run("Sketchup.active_model.options['UnitsOptions']['LengthPrecision']"), "3", "feet precision is 3");
same(await ftin.run("Rodeo.length_format[:unit]"), "ft", "the geometry side reads feet");
same(await ftin.run("Rodeo::Host.call(:units)['architectural'].to_s"), "true", "the units call says architectural (Rodeo.length_format does not read it yet)");
same(await ftin.run("Sketchup.active_model.bounds.empty?.to_s"), "true", "an empty feet drawing has empty bounds");
same(await ftin.run("Sketchup::Length::Architectural"), "1", "the architectural format is 1");
same(await ftin.run("Sketchup.active_model.layers[0].name"), "Layer0", "the default layer is first in a feet drawing");
same(await ftin.run("Sketchup.active_model.layers.count"), String(ftin.doc.layers().length), "the layers are counted in feet");

// ---- observers: the families fire their callbacks through Rodeo::Observers ------------------------
await t(`class CheckObs
  def initialize; @events = []; end
  def reset; @events = []; nil; end
  def events_text; @events.join(","); end
  def onSelectionAdded(s, e); @events << "added:" + e.class.name.split("::").last + (s.equal?(Sketchup.active_model.selection) ? "" : "!"); end
  def onSelectionRemoved(s, e); @events << "removed:" + e.class.name.split("::").last; end
  def onSelectionCleared(s); @events << "cleared"; end
  def onSelectionBulkChange(s); @events << "bulk"; end
  def onTransactionStart(m); @events << "start"; end
  def onTransactionCommit(m); @events << "commit"; end
  def onTransactionAbort(m); @events << "abort"; end
  def onTransactionUndo(m); @events << "undo"; end
  def onLayerAdded(ls, l); @events << "layerAdded"; end
  def onLayerChanged(ls, l); @events << "layerChanged"; end
  def onCurrentLayerChanged(ls, l); @events << "current"; end
  def onMaterialAdd(ms, m); @events << "matAdd"; end
  def onMaterialChange(ms, m); @events << "matChange"; end
  def onMaterialRemove(ms, m); @events << "matRemove"; end
  def onMaterialSetCurrent(ms, m); @events << "matCurrent"; end
  def onElementAdded(p, pg); @events << "element"; end
  def onContentsModified(p); @events << "contents"; end
  def onComponentAdded(d, c); @events << "component"; end
end
class CheckBoom
  def onSelectionAdded(s, e); raise "boom"; end
  def onTransactionStart(m); raise "boom"; end
  def onLayerAdded(ls, l); raise "boom"; end
end
$o = CheckObs.new; $boom = CheckBoom.new; 'ok'`, "ok");

// selection
await t("Sketchup.active_model.selection.add_observer($o).to_s", "true");
await f("Sketchup.active_model.selection.add_observer($o)", "the same observer is not added twice");
await t("Sketchup.active_model.selection.clear; $o.reset; Sketchup.active_model.selection.add($s1); $o.events_text", "added:Edge", "adding fires onSelectionAdded with the entity");
await t("$o.reset; Sketchup.active_model.selection.add($s1); $o.events_text", "", "adding what is already selected fires nothing");
await t("$o.reset; Sketchup.active_model.selection.remove($s1); $o.events_text", "removed:Edge", "removing fires onSelectionRemoved");
await t("$o.reset; Sketchup.active_model.selection.add($s1, $s2); Sketchup.active_model.selection.clear; $o.events_text", "added:Edge,added:Edge,cleared", "clear fires onSelectionCleared after the adds");
await t("$o.reset; Sketchup.active_model.selection.clear; $o.events_text", "", "clearing an empty selection fires nothing");
await t("$o.reset; Sketchup.active_model.selection.toggle($s1); Sketchup.active_model.selection.toggle($s1); $o.events_text", "added:Edge,removed:Edge", "toggle fires added then removed");
await t("$o.reset; Sketchup.active_model.selection.invert; $o.events_text", "bulk", "invert fires onSelectionBulkChange");
await t("Sketchup.active_model.selection.clear; $o.reset; Sketchup.active_model.selection.add($s2); $o.events_text", "added:Edge", "the observer hears adds again");
await t("Sketchup.active_model.selection.clear; $o.reset; Sketchup.active_model.selection.remove_observer($o).to_s", "true");
await t("$o.reset; Sketchup.active_model.selection.add($s1); $o.events_text", "", "a removed observer hears nothing");
await f("Sketchup.active_model.selection.remove_observer($o)", "removing it again");
await t("Sketchup.active_model.selection.clear; 'ok'", "ok");

// model transactions and undo
await t("Sketchup.active_model.add_observer($o).to_s", "true");
await t("$o.reset; Sketchup.active_model.start_operation('Test', true); Sketchup.active_model.commit_operation; $o.events_text", "start,commit", "start and commit fire");
await t("$o.reset; Sketchup.active_model.start_operation('Test', true); Sketchup.active_model.abort_operation; $o.events_text", "start,abort", "abort fires");
await t("$o.reset; Sketchup.undo; $o.events_text", "undo", "undo fires onTransactionUndo");
await t("$o.reset; Sketchup.send_action('editUndo:'); $o.events_text", "undo", "the undo menu action fires it too");
await t("Sketchup.active_model.remove_observer($o).to_s", "true");
await t("$o.reset; Sketchup.active_model.start_operation('Test', true); Sketchup.active_model.commit_operation; $o.events_text", "", "a removed model observer hears nothing");

// layers
await t("Sketchup.active_model.layers.add_observer($o).to_s", "true");
await t("$o.reset; Sketchup.active_model.layers.add('Zones'); $o.events_text", "layerAdded", "a new layer fires onLayerAdded");
await t("$o.reset; Sketchup.active_model.layers.add('Zones'); $o.events_text", "", "adding an existing layer fires nothing");
await t("$o.reset; Sketchup.active_model.layers['Zones'].visible = false; $o.events_text", "layerChanged", "visibility fires onLayerChanged");
await t("$o.reset; Sketchup.active_model.layers['Zones'].color = Sketchup::Color.new(0, 0, 255); $o.events_text", "layerChanged", "colour fires onLayerChanged");
await t("$o.reset; Sketchup.active_model.layers['Zones'].name = 'Zone'; $o.events_text", "layerChanged", "rename fires onLayerChanged");
await t("$o.reset; Sketchup.active_model.active_layer = Sketchup.active_model.layers['Zone']; $o.events_text", "current", "the current layer fires onCurrentLayerChanged");
await t("Sketchup.active_model.active_layer = Sketchup.active_model.layers[0]; Sketchup.active_model.layers['Zone'].visible = true; 'ok'", "ok");
await t("Sketchup.active_model.layers.remove_observer($o).to_s", "true");

// materials
await t("Sketchup.active_model.materials.add_observer($o).to_s", "true");
await t("$o.reset; $mat = Sketchup.active_model.materials.add('Ruby'); $o.events_text", "matAdd", "a new material fires onMaterialAdd");
await t("$o.reset; $mat.color = Sketchup::Color.new(255, 0, 0); $o.events_text", "matChange", "colour fires onMaterialChange");
await t("$o.reset; $mat.alpha = 0.9; $o.events_text", "matChange", "alpha fires onMaterialChange");
await t("$o.reset; $mat.name = 'Ruby2'; $o.events_text", "matChange", "rename fires onMaterialChange");
await t("$o.reset; $mat.texture = '/x.png'; $o.events_text", "matChange", "texture fires onMaterialChange");
await t("$o.reset; Sketchup.active_model.materials.current = $mat; $o.events_text", "matCurrent", "setting the current material fires onMaterialSetCurrent");
await t("$o.reset; Sketchup.active_model.materials.remove($mat); $o.events_text", "matRemove", "removing fires onMaterialRemove");
await t("Sketchup.active_model.materials.remove_observer($o).to_s", "true");

// pages
await t("Sketchup.active_model.pages.add_observer($o).to_s", "true");
await t("$o.reset; $pg = Sketchup.active_model.pages.add('Observed'); $o.events_text", "element", "a new page fires onElementAdded");
await t("$o.reset; $pg.update(1); $o.events_text", "contents", "a page update fires onContentsModified");
await t("$o.reset; Sketchup.active_model.pages.erase($pg); $o.events_text", "contents", "erasing fires onContentsModified");
await t("Sketchup.active_model.pages.remove_observer($o).to_s", "true");

// definitions
await t("Sketchup.active_model.definitions.add_observer($o).to_s", "true");
await t("$o.reset; Sketchup.active_model.definitions.add('Desk'); $o.events_text", "component", "a new definition fires onComponentAdded");
await t("Sketchup.active_model.definitions.remove_observer($o).to_s", "true");

// an observer that raises does not stop the call that fired it, and the error is reported
const reportedBefore = k.reported.length;
await t("Sketchup.active_model.selection.add_observer($boom); Sketchup.active_model.selection.add_observer($o); Sketchup.active_model.selection.clear; $o.reset; $s9 = Sketchup.active_model.entities.add_line([0, 0, 300], [50, 0, 300]); Sketchup.active_model.selection.add($s9); $o.events_text", "added:Edge", "the other observer still hears the event");
await t("Sketchup.active_model.selection.clear; 'ok'", "ok", "the call itself went through");
same(k.doc.selection().length, 0, "clear took effect in the editor");
ok(k.reported.slice(reportedBefore).some((r) => r.message === "boom"), "the observer's error is reported");
await t("Sketchup.active_model.add_observer($boom); Sketchup.active_model.start_operation('Boom', true); Sketchup.active_model.commit_operation", "true", "a raising model observer does not stop the operation");
await t("Sketchup.active_model.layers.add_observer($boom); Sketchup.active_model.layers.add('Boomy').name", "Boomy", "a raising layers observer does not stop the add");
await t("Sketchup.active_model.selection.remove_observer($boom).to_s", "true");
await t("Sketchup.active_model.remove_observer($boom).to_s", "true");
await t("Sketchup.active_model.layers.remove_observer($boom).to_s", "true");
await t("Sketchup.active_model.selection.clear; 'ok'", "ok");

// the whole check file also counts what each call answered
ok(log.length >= 3, "the status calls were recorded");
// ---- batch: active path, close, axes, ray tests, observers, follow me, groups as components, importers ----
await t("Sketchup.active_model.close", "false", "a model is not closed from an extension");
await t("Sketchup.active_model.close(true)", "false", "close takes an argument too (RetroUp passes one)");
await t("Sketchup.active_model.close(true, 1)", "false", "close takes any number of arguments");
await t("Sketchup.active_model.axes.axes.length", "3", "the axes give three vectors");
await t("Sketchup.active_model.axes.sketch_plane.length", "4", "the sketch plane is four numbers");
await t("Sketchup.active_model.axes.transformation.class.name", "Geom::Transformation", "the axes have a transformation");
await t("Sketchup.active_model.axes.class.name", "Sketchup::Axes", "the axes are a Sketchup::Axes");
await t("Sketchup.active_model.axes.set([1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0]).origin.x", "1.0", "axes set takes four points");
await t("Sketchup.active_model.active_path.inspect", "nil", "no group is being edited at first");
await t("(gp = Sketchup.active_model.entities.add_group; gp.entities.add_face([0,0,0],[1,0,0],[1,1,0],[0,1,0]); Sketchup.active_model.active_path = [gp]; Sketchup.active_model.active_entities.length.to_s)", "1", "entering a group makes its entities the active ones");
await t("(Sketchup.active_model.active_path = nil; Sketchup.active_model.active_entities.class.name)", "Sketchup::Entities", "leaving the group gives the model's entities");
await t("Sketchup.active_model.raytest([[0, 0, 0], [0, 0, 1]]).inspect.class.name", "String", "a ray test answers a pair or nil");
await t("(f = Sketchup.active_model.entities.add_face([0,0,0],[10,0,0],[10,10,0],[0,10,0]); r = Sketchup.active_model.raytest([[5, 5, 10], [0, 0, -1]]); [r[0].z, r[1][0].class.name].join(','))", "0.0,Sketchup::Face", "a ray down hits the face at its point");
await t("Sketchup.active_model.raytest([[50, 50, 10], [0, 0, -1]]).inspect", "nil", "a ray that misses the faces gives nil");
await t("Sketchup.active_model.raytest([[5, 5, 10], [0, 0, 1]]).inspect", "nil", "a ray pointing away gives nil");
await t("Sketchup::Styles.instance_method(:update_selected_style).owner.name", "Sketchup::Styles", "styles can update the selected style");
await t("Sketchup.active_model.styles.update_selected_style", "true", "and it reports success");
await t("Sketchup::RegionalSettings.decimal_separator + Sketchup::RegionalSettings.list_separator", ".,", "regional separators");
await t("[Sketchup::DimensionLinear.superclass.name, Sketchup::DimensionRadial.ancestors.include?(Sketchup::Dimension)].join(',')", "Sketchup::Dimension,true", "dimension classes exist");
await t("[TRUE, FALSE, NIL].inspect", "[true, false, nil]", "the old true, false and nil constants");
await t("JSON::VERSION_MAJOR.class.name", "Integer", "json's major version");
await t("[Geom::PolygonMesh::MESH_POINTS.class.name, Geom::PolygonMesh::SMOOTH_SOFT_EDGES, Geom::PolygonMesh::NO_SMOOTH_OR_HIDE].join(',')", "Integer,8,0", "the mesh constants");
await t("[TextAlignLeft, TextAlignCenter, TextAlignRight].uniq.length", "3", "the text alignment constants are distinct");
await t("Sketchup::Face::PointNotOnPlane.class.name", "Integer", "a face's point-not-on-plane constant");
await t("Sketchup::Importer::ImportCanceled.class.name", "Integer", "the importer constants");
await t("class TI < Sketchup::Importer; def description = 'Text'; def file_extension = 'txt'; def id = 'ti'; end; Sketchup.register_importer(TI.new).inspect", "true", "an importer is registered");
await t("Sketchup.active_model.definitions.add('AttrD').set_attribute('x', 'k', 3); Sketchup.active_model.definitions['AttrD'].get_attribute('x', 'k').to_s", "3", "a definition keeps attributes");
await t("(l = Sketchup.active_model.layers.add('AttrL'); l.set_attribute('x', 'k', 4); l.get_attribute('x', 'k').to_s)", "4", "a layer keeps attributes");
await t("(m = Sketchup.active_model.materials.add('AttrM'); m.set_attribute('x', 'k', 5); m.delete_attribute('x', 'k').inspect)", "5", "a material keeps and deletes attributes");
await t("(es = []; ob = Object.new; def ob.onElementAdded(e, x) = (($added ||= 0); $added += 1); Sketchup.active_model.entities.add_observer(ob); Sketchup.active_model.entities.add_line([0,0,0],[2,0,0]); $added.to_s)", "1", "entities observers hear additions");
await t("(ob2 = Object.new; def ob2.onEraseEntities(e) = ($erased ||= 0; $erased += 1); Sketchup.active_model.entities.add_observer(ob2); Sketchup.active_model.entities.to_a.last.erase!; $erased.to_s)", "1", "and erasures");
await t("(g2 = Sketchup.active_model.entities.add_group; g2.entities.add_face([0,0,0],[1,0,0],[1,1,0],[0,1,0]); c = g2.to_component; [c.class.name, c.definition.entities.length].join(','))", "Sketchup::ComponentInstance,1", "a group becomes an instance of a definition with its faces");
await t("(fa = Sketchup.active_model.entities.add_face([0,0,30],[1,0,30],[1,1,30],[0,1,30]); fa.followme([Sketchup.active_model.entities.add_line([0,0,30],[0,0,40])]).inspect)", "true", "follow me sweeps a face along a path");
await t("Sketchup.active_model.entities.add_face([0,0,50],[1,0,50],[1,1,50]).followme([]).inspect", "false", "a follow me with no path does nothing");
done("model");
