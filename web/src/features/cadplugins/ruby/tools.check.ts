// Checks the tools family end to end under Node. Ruby starts with the SketchUp API, a set of test tools written
// here (in Ruby) is loaded, and the tools are selected and driven the way the page drives them: each event goes
// to the kept tool pump with the page's view state, and the pump's answer is read back. What the tools draw, add,
// report and what the observers see is read back from Ruby and from the drawing. Run from web/:
//   npx tsx src/features/cadplugins/ruby/tools.check.ts

import { done, ok, rubyKit, same } from "./rubyCheck.ts";
import "./calls/tools.ts";
import type { SnapAnswer, ViewState } from "./calls/tools.ts";

const TOOLS_RB = `
module TestTools
  LOG = []

  class LineTool
    def activate
      TestTools::LOG << "activate"
      @ip = Sketchup::InputPoint.new
      @first = Sketchup::InputPoint.new
      Sketchup.vcb_label = "Length"
    end

    def deactivate(view)
      TestTools::LOG << "deactivate"
      view.invalidate
    end

    def resume(view)
      TestTools::LOG << "resume"
      view.invalidate
    end

    def suspend(view)
      TestTools::LOG << "suspend"
    end

    def enableVCB?
      @first.valid?
    end

    def onMouseMove(flags, x, y, view)
      if @first.valid?
        @ip.pick(view, x, y, @first)
      else
        @ip.pick(view, x, y)
      end
      view.tooltip = @ip.tooltip if @ip.valid?
      view.invalidate
    end

    def onLButtonDown(flags, x, y, view)
      @ip.pick(view, x, y)
      if @first.valid?
        model = Sketchup.active_model
        model.start_operation("Line", true)
        model.active_entities.add_line(@first.position, @ip.position)
        model.commit_operation
        @first.clear
      else
        @first.copy!(@ip)
      end
      view.invalidate
    end

    def onKeyDown(key, repeat, flags, view)
      TestTools::LOG << "key#{key}"
      if key == VK_ESCAPE
        @first.clear
        view.invalidate
      end
    end

    def onCancel(reason, view)
      TestTools::LOG << "cancel#{reason}"
      @first.clear
      view.invalidate
    end

    def onUserText(text, view)
      distance = text.to_l.to_f
      start = @first.position
      end_point = start.offset(Geom::Vector3d.new(1, 0, 0), distance)
      model = Sketchup.active_model
      model.start_operation("Line", true)
      model.active_entities.add_line(start, end_point)
      model.commit_operation
      @first.clear
      view.invalidate
    end

    def onReturn(view)
      TestTools::LOG << "return"
    end

    def onMouseEnter(view)
      TestTools::LOG << "enter"
    end

    def onMouseLeave(view)
      TestTools::LOG << "leave"
    end

    def onMouseWheel(flags, delta, x, y, view)
      TestTools::LOG << "wheel#{delta}"
    end

    def onSetCursor
      Rodeo.tool_cursor = 632
    end

    def getExtents
      box = Geom::BoundingBox.new
      box.add(@first.position) if @first.valid?
      box.add(@ip.position) if @ip.valid?
      box
    end

    def getMenu(menu, flags, x, y, view)
      menu.add_item("Finish") { TestTools::LOG << "finish" }
      menu.add_submenu("More").add_item("Undo last") { TestTools::LOG << "undo" }
      menu.add_separator
    end

    def draw(view)
      if @first.valid?
        view.drawing_color = "purple"
        view.line_width = 2
        view.line_stipple = "-"
        view.draw(GL_LINES, [@first.position, @ip.position])
      end
      @ip.draw(view) if @ip.display?
    end
  end

  class ShapesTool
    def draw(view)
      p0 = Geom::Point3d.new(0, 0, 0)
      p1 = Geom::Point3d.new(1, 0, 0)
      p2 = Geom::Point3d.new(1, 1, 0)
      p3 = Geom::Point3d.new(0, 1, 0)
      quad = [p0, p1, p2, p3]
      view.drawing_color = "red"
      view.line_width = 3
      view.line_stipple = ""
      view.draw(GL_POINTS, quad)
      view.draw(GL_LINES, quad)
      view.draw(GL_LINE_STRIP, quad)
      view.draw(GL_LINE_LOOP, quad)
      view.draw(GL_TRIANGLES, quad)
      view.draw(GL_TRIANGLE_STRIP, quad)
      view.draw(GL_TRIANGLE_FAN, quad)
      view.draw(GL_QUADS, quad)
      view.draw(GL_QUAD_STRIP, quad)
      view.draw(GL_POLYGON, quad)
      view.draw2d(GL_LINE_LOOP, [[10, 10], [20, 10], [20, 20]])
      view.draw_text(Geom::Point3d.new(2, 2, 0), "Hi", color: "blue", size: 12)
      view.draw_points([Geom::Point3d.new(3, 3, 0)], 8, 2, "red")
      view.draw_line(p0, p2)
      view.draw_lines(p0, p1, p2, p3)
      view.draw_polyline(p0, p1, p2)
    end
  end

  class ColourTool
    def draw(view)
      o = Geom::Point3d.new(0, 0, 0)
      [Geom::Point3d.new(1, 0, 0), Geom::Point3d.new(0, 1, 0), Geom::Point3d.new(0, 0, 1), Geom::Point3d.new(1, 1, 0)].each do |p|
        view.set_color_from_line(o, p)
        view.draw(GL_LINES, [o, p])
      end
      view.set_color_from_line(o, Geom::Point3d.new(1, 1, 0), "purple")
      view.draw(GL_LINES, [o, Geom::Point3d.new(1, 1, 0)])
    end
  end

  class QuitTool
    def onLButtonDown(flags, x, y, view)
      Sketchup.active_model.select_tool(nil)
    end
  end

  class BadTool
    def onLButtonDown(flags, x, y, view)
      raise ArgumentError, "boom from the tool"
    end

    def onMouseMove(flags, x, y, view)
      view.invalidate
    end
  end

  class WatchTools < Sketchup::ToolsObserver
    def onActiveToolChanged(tools, name, id)
      TestTools::LOG << "changed:#{name}:#{id}"
    end

    def onToolStateChanged(tools, name, id, state)
      TestTools::LOG << "state:#{name}:#{state}"
    end
  end

  class WatchApp < Sketchup::AppObserver
    def onOpenModel(model)
      TestTools::LOG << "open:#{model.class}"
    end

    def onNewModel(model)
      TestTools::LOG << "new:#{model.class}"
    end
  end

  class WatchSelection < Sketchup::SelectionObserver
    def onSelectionBulkChange(selection)
      TestTools::LOG << "bulk:#{selection.class}"
    end
  end

  APP = WatchApp.new
  SEL = WatchSelection.new
end
`;

/** The view the page reports: 2 pixels per millimetre, the model's 0,0 at pixel (100, 400). */
const VIEW: ViewState = { scale: 2, originX: 100, originY: 400, width: 800, height: 600 };

interface Item {
  kind: string;
  space: string;
  pts: number[][];
  color?: string;
  alpha?: number;
  width?: number;
  dash?: string;
  text?: string;
  size?: number;
  style?: number;
}
interface Answer {
  redraw: boolean;
  items?: Item[];
  tooltip?: string;
  cursor?: number;
  menu?: { label: string | null; path: string[]; handler: number }[];
  extents?: [number[], number[]] | null;
  vcb_enabled?: boolean;
  done?: boolean;
}

let snapOverride: SnapAnswer | null = null;
let pickResult: string[] = [];
const pickCalls: number[][] = [];
const windowCalls: unknown[][] = [];
const acts: { pump: number; name: string }[] = [];
let deactivations = 0;

const plainSnap = (x: number, y: number): SnapAnswer => ({ at: [(x - VIEW.originX) / VIEW.scale, (VIEW.originY - y) / VIEW.scale, 0], kind: "" });

const k = await rubyKit({
  files: { "scratch_tools.rb": TOOLS_RB },
  side: {
    tools: {
      activate: (pump, name) => void acts.push({ pump, name }),
      deactivate: () => void (deactivations += 1),
    },
    viewState: () => VIEW,
    snapPoint: (x, y) => snapOverride ?? plainSnap(x, y),
    pickAt: (x, y, aperture) => {
      pickCalls.push([x, y, aperture]);
      return pickResult;
    },
    pickWindow: (x0, y0, x1, y1, mode) => {
      windowCalls.push([x0, y0, x1, y1, mode]);
      return pickResult;
    },
  },
});

const run = (code: string) => k.run(code);
const log = () => run("TestTools::LOG.join(',')");
const clearLog = () => run("TestTools::LOG.clear");
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const pumpId = (): number => {
  const last = acts[acts.length - 1];
  if (!last) throw new Error("no tool is active");
  return last.pump;
};
/** One event through the tool pump, as the page sends it (the view is the page's). */
async function ev(event: string, payload: Record<string, unknown> = {}): Promise<Answer> {
  const text = await k.ruby.dispatch(pumpId(), [event, { flags: 0, x: 0, y: 0, view: VIEW, ...payload }]);
  return JSON.parse(text) as Answer;
}
const kinds = (a: Answer): string[] => (a.items ?? []).map((i) => i.kind);
const ptsOf = (item: Item | undefined): number[][] => item?.pts ?? [];
/** Checks a list of points against millimetre values, to 1e-6. */
function samePts(got: readonly (readonly number[])[], want: readonly (readonly number[])[], what: string): void {
  ok(got.length === want.length, `${what}: ${got.length} points, want ${want.length}`);
  want.forEach((w, i) => w.forEach((v, j) => ok(near(got[i]?.[j] ?? NaN, v), `${what}: point ${i} coordinate ${j} is ${got[i]?.[j]}, want ${v}`)));
}

// ---- the Ruby side: constants, the observer classes, the tools loaded -------------------------------------

same(await run("1 + 2"), "3", "Ruby runs");
same(await run("Rodeo.load_plugins"), '["scratch_tools.rb"]', "the test tools load with no error");
same(k.reported.length, 0, "nothing is reported while the tools load");

same(await run("[GL_POINTS, GL_LINES, GL_LINE_LOOP, GL_LINE_STRIP, GL_TRIANGLES, GL_TRIANGLE_STRIP, GL_TRIANGLE_FAN, GL_QUADS, GL_QUAD_STRIP, GL_POLYGON].uniq.length"), "10", "the ten GL drawing modes are ten numbers");
same(await run("[MK_LBUTTON, MK_RBUTTON, MK_MBUTTON, MK_SHIFT, MK_CONTROL, MK_ALT, MK_COMMAND].uniq.length"), "7", "the mouse and modifier flags are distinct");
same(await run("VK_ESCAPE"), "27", "Escape is key 27");
same(await run("[VK_SHIFT, VK_CONTROL, VK_ALT, VK_COMMAND, VK_LEFT, VK_RIGHT, VK_UP, VK_DOWN, VK_RETURN, VK_SPACE, VK_DELETE, VK_BACK, VK_TAB, VK_HOME, VK_END, VK_PRIOR, VK_NEXT, VK_INSERT, VK_MENU].uniq.length"), "18", "the key codes are distinct (Alt and Menu are one key)");
same(await run("[CONSTRAIN_MODIFIER_KEY == VK_SHIFT, CONSTRAIN_MODIFIER_MASK == MK_SHIFT, COPY_MODIFIER_KEY == VK_ALT, COPY_MODIFIER_MASK == MK_ALT, ALT_MODIFIER_KEY == VK_COMMAND, ALT_MODIFIER_MASK == MK_COMMAND].all?"), "true", "the modifier names point at their key and flag");
same(await run("[Sketchup::View::CORNER_TOP_LEFT, Sketchup::View::CORNER_TOP_RIGHT, Sketchup::View::CORNER_BOTTOM_LEFT, Sketchup::View::CORNER_BOTTOM_RIGHT].join(',')"), "0,1,2,3", "the view corners are 0 to 3");
same(await run("[Sketchup::PickHelper::PICK_INSIDE, Sketchup::PickHelper::PICK_CROSSING].join(',')"), "0,1", "the pick types are inside and crossing");
same(await run("Sketchup::Tool.class rescue 'none'"), "none", "Sketchup::Tool is left undefined (not part of the API's classes)");

// Every observer base class with each callback the API names, as an empty method.
const OBSERVERS: Record<string, string[]> = {"AppObserver": ["expectsStartupModelNotifications", "onActivateModel", "onCloseModel", "onExtensionsLoaded", "onNewModel", "onOpenModel", "onQuit", "onUnloadExtension"], "DefinitionObserver": ["onComponentInstanceAdded", "onComponentInstanceRemoved"], "DefinitionsObserver": ["onComponentAdded", "onComponentPropertiesChanged", "onComponentRemoved", "onComponentTypeChanged"], "DimensionObserver": ["onTextChanged"], "EntitiesObserver": ["onActiveSectionPlaneChanged", "onElementAdded", "onElementModified", "onElementRemoved", "onEraseEntities"], "EntityObserver": ["onChangeEntity", "onEraseEntity"], "EnvironmentsObserver": ["onEnvironmentAdd", "onEnvironmentChange", "onEnvironmentRemove", "onEnvironmentSetCurrent"], "FrameChangeObserver": ["frameChange"], "InstanceObserver": ["onClose", "onOpen"], "LayersObserver": ["onCurrentLayerChanged", "onLayerAdded", "onLayerChanged", "onLayerFolderAdded", "onLayerFolderChanged", "onLayerFolderRemoved", "onLayerRemoved", "onParentFolderChanged", "onRemoveAllLayers"], "MaterialsObserver": ["onMaterialAdd", "onMaterialChange", "onMaterialRefChange", "onMaterialRemove", "onMaterialSetCurrent", "onMaterialUndoRedo"], "ModelObserver": ["onActivePathChanged", "onAfterComponentSaveAs", "onBeforeComponentSaveAs", "onDeleteModel", "onEraseAll", "onExplode", "onPidChanged", "onPlaceComponent", "onPostSaveModel", "onPreSaveModel", "onSaveModel", "onTransactionAbort", "onTransactionCommit", "onTransactionEmpty", "onTransactionRedo", "onTransactionStart", "onTransactionUndo"], "OptionsProviderObserver": ["onOptionsProviderChanged"], "PagesObserver": ["onContentsModified", "onElementAdded", "onElementRemoved"], "RenderingOptionsObserver": ["onRenderingOptionsChanged"], "SelectionObserver": ["onSelectionAdded", "onSelectionBulkChange", "onSelectionCleared", "onSelectionRemoved"], "ShadowInfoObserver": ["onShadowInfoChanged"], "ToolsObserver": ["onActiveToolChanged", "onToolStateChanged"], "ViewObserver": ["onScaleFactorChange", "onViewChanged"]};
for (const [cls, names] of Object.entries(OBSERVERS)) {
  const missing = await run(`${JSON.stringify(names)}.reject { |m| Sketchup::${cls}.method_defined?(m) }.join(",")`);
  same(missing, "", `Sketchup::${cls} has every callback the API names`);
}
same(await run("Sketchup::ToolsObserver.new.onActiveToolChanged(nil, 'x', 1)"), "", "a callback of a base class does nothing (returns nil, which prints as empty)");

// ---- selecting a tool: activate, the observers, the active tool ---------------------------------------------

same(await run("Sketchup.active_model.tools.add_observer(TestTools::WatchTools.new)"), "true", "a tools observer is added");
same(await run("Sketchup.active_model.tools.active_tool_name"), "", "no tool is active at first");
same(await run("Sketchup.active_model.tools.active_tool_id"), "0", "and its id is 0");
same(await run("Sketchup.active_model.tools.active_tool"), "", "active_tool is nil");

same(await run("Sketchup.active_model.select_tool(TestTools::LineTool.new)"), "true", "select_tool selects a tool and gives true");
same(acts.length, 1, "the editor is told to route events to the tool once");
same(acts[0]?.name, "TestTools::LineTool", "by the tool's class name");
ok(acts[0] !== undefined && acts[0].pump > 0, "through a kept pump with a number");
same(await log(), "activate,changed:TestTools::LineTool:1,state:TestTools::LineTool:1", "activate ran, then the observer saw the change and the state");
same(await run("Sketchup.active_model.tools.active_tool_name"), "TestTools::LineTool", "active_tool_name is the tool's class");
same(await run("Sketchup.active_model.tools.active_tool_id"), "1", "and its id is 1");
same(await run("Sketchup.active_model.tools.active_tool.class.name"), "TestTools::LineTool", "active_tool gives the tool object");
await clearLog();

// ---- mouse moves, draw, two clicks make an edge -----------------------------------------------------------

const m1 = await ev("mouse_move", { x: 100, y: 400 });
same(m1.redraw, true, "a mouse move asks for a new frame (view.invalidate)");
ok("tooltip" in m1 && m1.tooltip === "", "a tool that sets no snap tooltip gives an empty tooltip");
same(m1.items, undefined, "a mouse move that draws nothing gives no items");

const d1 = await ev("draw");
same(kinds(d1).join(","), "loop", "draw with no first point: only the input point's marker");
same(d1.items?.[0]?.space, "screen", "the marker is in screen space");
samePts(ptsOf(d1.items?.[0]), [[96, 396], [104, 396], [104, 404], [96, 404]], "the marker is an 8 pixel square at the pointer");

const c1 = await ev("l_down", { flags: 1, x: 100, y: 400 });
same(c1.redraw, true, "a click asks for a new frame");
same((await ev("vcb")).vcb_enabled, true, "once a first point is set, the measurement bar takes typing");
await ev("mouse_move", { x: 608, y: 400 });
const d2 = await ev("draw");
same(kinds(d2).join(","), "lines,loop", "the rubber band is a line, then the marker");
const band = d2.items?.[0];
samePts(ptsOf(band), [[0, 0, 0], [254, 0, 0]], "the rubber band runs from the first point to the pointer, in millimetres");
same(band?.color, await run('Rodeo.css(Sketchup::Color.new("purple"))'), "the colour set with drawing_color= reaches the item");
same(band?.width, 2, "the line width is 2");
same(band?.dash, "-", "the stipple is dashes");
same(band?.alpha, 1, "the colour is opaque");
same(band?.space, "model", "the rubber band is in model space");

await ev("l_down", { flags: 1, x: 608, y: 400 });
same(k.doc.all().length, 1, "the second click makes one edge in the drawing");
const edge1 = k.doc.all()[0]!;
ok(edge1.kind === "poly3d" && edge1.points?.length === 2, "the edge is an open two-point line");
samePts(edge1.points ?? [], [[0, 0, 0], [254, 0, 0]], "the edge runs from the first click to the second, in millimetres");
same(await run("Sketchup.active_model.entities.count"), "1", "Ruby counts the edge");
same((await ev("vcb")).vcb_enabled, false, "after the edge the first point is cleared, so the measurement bar is off");

// Escape drops the first point; the rubber band goes.
await ev("l_down", { flags: 1, x: 100, y: 200 });
await ev("mouse_move", { x: 300, y: 200 });
same((await ev("draw")).items?.some((i) => i.kind === "lines") ?? false, true, "a new first point gives a rubber band");
const esc = await ev("key_down", { key: 27, repeat: 1 });
same(esc.redraw, true, "Escape asks for a new frame");
same((await ev("draw")).items?.some((i) => i.kind === "lines") ?? false, false, "Escape clears the first point, so no rubber band");
same(await log(), "key27", "Escape reached onKeyDown with its key code");
await clearLog();

// The cancel event (reason 0) resets the tool the same way.
await ev("l_down", { flags: 1, x: 100, y: 200 });
await ev("cancel", { reason: 0 });
same(await log(), "cancel0", "a cancel reaches onCancel with its reason");
same(kinds(await ev("draw")).includes("lines"), false, "and clears the first point");

// Typed length: the measurement bar sets the length of the line from the first point.
await clearLog();
await ev("l_down", { flags: 1, x: 100, y: 400 });
const typed = await ev("user_text", { text: "254mm" });
same(typed.redraw, true, "typed text asks for a new frame");
same(k.doc.all().length, 2, "the typed length made a second edge");
samePts(k.doc.all()[1]?.points ?? [], [[0, 0, 0], [254, 0, 0]], "the typed 254 mm runs along x from the first point");
same(await run("Sketchup.active_model.entities.count"), "2", "Ruby counts both edges");

// Other events reach their methods with their arguments.
await ev("wheel", { delta: 120, x: 1, y: 2 });
await ev("return");
await ev("enter");
await ev("leave");
await ev("suspend");
same(await log(), "wheel120,return,enter,leave,suspend", "wheel, return, enter, leave and suspend each reach their method");
await clearLog();
same(JSON.stringify((await ev("cursor")).cursor), "632", "the cursor event answers the cursor the tool set");
const ext = await ev("extents");
samePts([ext.extents?.[0] ?? []], [[0, 0, 0]], "the extent starts at the origin point");
same(JSON.stringify(ext.extents?.[1] ?? null), "[0,0,0]", "and ends where nothing is picked yet: the origin again");
const menu = await ev("menu", { x: 5, y: 6 });
same((menu.menu ?? []).map((m) => `${m.label}|${m.path.join("/")}`).join(";"), "Finish|;Undo last|More;null|", "getMenu fills the menu: items, a submenu item and a separator");
const finish = menu.menu?.[0]?.handler;
ok(typeof finish === "number" && finish > 0, "each menu item has a kept handler");
await k.ruby.dispatch(finish!, []);
same(await log(), "finish", "choosing a menu item runs its block");
await clearLog();

// ---- a tool that draws every kind of display call -----------------------------------------------------------

same(await run("Sketchup.active_model.select_tool(TestTools::ShapesTool.new)"), "true", "a second tool is pushed");
same(await log(), "deactivate,changed:TestTools::ShapesTool:2,state:TestTools::ShapesTool:1", "the tool under it is deactivated; the new one is announced");
ok(acts.length === 2 && acts[1]?.name === "TestTools::ShapesTool", "the pump is routed to the new tool");
const shapes = await ev("draw");
same(kinds(shapes).join(","), "points,lines,strip,loop,polygon,polygon,polygon,polygon,polygon,polygon,polygon,polygon,loop,text,points,lines,lines,strip", "every display call is recorded in order; triangles, fans, strips and quads as polygons");
const sh = shapes.items ?? [];
same(sh[0]?.color, "#ff0000", "drawing_color = \"red\" reaches the items");
same(sh[0]?.width, 3, "and the width is 3");
same(sh[0]?.dash, "", "with solid lines");
const sq = [[0, 0, 0], [25.4, 0, 0], [25.4, 25.4, 0], [0, 25.4, 0]];
samePts(ptsOf(sh[0]), sq, "GL_POINTS keeps the four points in millimetres");
samePts(ptsOf(sh[1]), sq, "GL_LINES keeps the four points (two pairs)");
samePts(ptsOf(sh[2]), sq, "GL_LINE_STRIP keeps the points");
samePts(ptsOf(sh[3]), sq, "GL_LINE_LOOP keeps the points");
samePts(ptsOf(sh[4]), [[0, 0, 0], [25.4, 0, 0], [25.4, 25.4, 0]], "GL_TRIANGLES: the first triangle");
samePts(ptsOf(sh[5]), [[0, 0, 0], [25.4, 0, 0], [25.4, 25.4, 0]], "GL_TRIANGLE_STRIP: the first triangle");
samePts(ptsOf(sh[6]), [[25.4, 25.4, 0], [25.4, 0, 0], [0, 25.4, 0]], "GL_TRIANGLE_STRIP: the second triangle takes points 2, 1, 3");
samePts(ptsOf(sh[7]), [[0, 0, 0], [25.4, 0, 0], [25.4, 25.4, 0]], "GL_TRIANGLE_FAN: the first triangle");
samePts(ptsOf(sh[8]), [[0, 0, 0], [25.4, 25.4, 0], [0, 25.4, 0]], "GL_TRIANGLE_FAN: the second triangle shares the first point");
samePts(ptsOf(sh[9]), sq, "GL_QUADS: the quad");
samePts(ptsOf(sh[10]), [[0, 0, 0], [25.4, 0, 0], [0, 25.4, 0], [25.4, 25.4, 0]], "GL_QUAD_STRIP: one quad, points 0, 1, 3, 2");
samePts(ptsOf(sh[11]), sq, "GL_POLYGON: all four points");
samePts(ptsOf(sh[12]), [[10, 10], [20, 10], [20, 20]], "draw2d takes pixels, in screen space");
same(sh[12]?.space, "screen", "draw2d is screen space");
same(sh[13]?.text, "Hi", "draw_text records its text");
same(sh[13]?.color, "#0000ff", "and its colour option");
samePts(ptsOf(sh[13]), [[50.8, 50.8, 0]], "at its point, in millimetres");
samePts(ptsOf(sh[14]), [[76.2, 76.2, 0]], "draw_points keeps its point");
same(sh[14]?.size, 8, "with its size");
same(sh[14]?.style, 2, "and its style");
same(sh[14]?.color, "#ff0000", "and colour");
samePts(ptsOf(sh[15]), [[0, 0, 0], [25.4, 25.4, 0]], "draw_line is one line");
samePts(ptsOf(sh[16]), sq, "draw_lines is the points in pairs");
samePts(ptsOf(sh[17]), [[0, 0, 0], [25.4, 0, 0], [25.4, 25.4, 0]], "draw_polyline is one strip");
same((await ev("mouse_move", { x: 1, y: 1 })).redraw, false, "a tool without onMouseMove is skipped: no error, no new frame");
same(k.reported.length, 0, "and nothing is reported for it");
same(JSON.stringify((await ev("extents")).extents ?? null), "null", "a tool without getExtents has no extent");
same(JSON.stringify((await ev("menu")).menu ?? null), "null", "a tool without getMenu adds no menu");

await clearLog();
// Popping gives the tool back, and the one under it is resumed on the same pump.
same(await run("Sketchup.active_model.tools.pop_tool.class.name"), "TestTools::ShapesTool", "pop_tool gives back the tool it popped");
same(await run("Sketchup.active_model.tools.active_tool_name"), "TestTools::LineTool", "the tool under it is active again");
same(await log(), "resume,changed:TestTools::LineTool:1,state:TestTools::LineTool:1", "the line tool resumed, then the observer saw the pop");
same(acts[2]?.pump, acts[0]?.pump, "the line tool's pump is the same number it had");
same(acts[2]?.name, "TestTools::LineTool", "and the line tool is routed to again");
await clearLog();

// ---- set_color_from_line ---------------------------------------------------------------------------------------

same(await run("Sketchup.active_model.select_tool(TestTools::ColourTool.new)"), "true", "a colour tool is pushed");
const colours = await ev("draw");
same((colours.items ?? []).map((i) => i.color).join(","), "#ff0000,#00ff00,#0000ff,#000000,#800080", "x red, y green, z blue, a diagonal black, and an explicit colour wins");
same(await run("Sketchup.active_model.tools.pop_tool.class.name"), "TestTools::ColourTool", "pop it again");
await clearLog();

// ---- deactivation: the tool is deactivated when the editor's own selection is picked --------------------------

const before = deactivations;
same(await run("Sketchup.active_model.select_tool(nil)"), "true", "select_tool(nil) selects the editor's own tool");
same(deactivations - before, 1, "the host is told the tool is deactivated, once");
same(await log(), "deactivate,changed::0,state::0", "the line tool is deactivated; the observer saw the empty stack");
same(await run("Sketchup.active_model.tools.active_tool_name"), "", "no tool is active afterwards");
same(await run("Sketchup.active_model.tools.active_tool_id"), "0", "and the id is 0");
const oldPump = pumpId();
same(await k.ruby.dispatch(oldPump, ["mouse_move", { flags: 0, x: 1, y: 1, view: VIEW }]), "null", "once its tool is off the stack, its pump is forgotten: a later event gets no answer");
same(await run("Sketchup.active_model.select_tool(TestTools::QuitTool.new)"), "true", "a tool that leaves the stack by itself is pushed");
const quit = await ev("l_down", { flags: 1, x: 100, y: 400 });
same(quit.done, true, "its answer to the event that removed it says done");
same(await run("Sketchup.active_model.tools.active_tool_name"), "", "and the stack is empty again");
await clearLog();

// ---- an error in a tool method is reported, and the tool stays usable ------------------------------------------

same(await run("Sketchup.active_model.select_tool(TestTools::BadTool.new)"), "true", "a tool that raises is pushed");
const reportedBefore = k.reported.length;
const bad = await ev("l_down", { flags: 1, x: 100, y: 400 });
same(k.reported.length - reportedBefore, 1, "the error is reported once");
same(k.reported[k.reported.length - 1]?.cls, "ArgumentError", "with its class");
same(k.reported[k.reported.length - 1]?.message, "boom from the tool", "and its message");
same(bad.redraw, false, "the event answers normally");
same((await ev("mouse_move")).redraw, true, "and the tool still answers the next event");
same(JSON.stringify((await ev("bogus")).redraw), "false", "an event the pump does not know is answered, not raised");
same(k.reported[k.reported.length - 1]?.message?.includes("is not a tool event") ?? false, true, "and reported as not a tool event");
same(await run("Sketchup.active_model.select_tool(nil)"), "true", "the bad tool is cleared");

// With no drawing window the tool cannot be selected, and nothing changes.
const savedTools = k.side.tools;
k.side.tools = undefined;
const noWindow = await run("Sketchup.active_model.select_tool(TestTools::ShapesTool.new)");
ok(noWindow.startsWith("ERROR:") && noWindow.includes("there is no drawing window for the tool"), `a tool with no drawing window raises that error, got ${noWindow}`);
same(await run("Sketchup.active_model.tools.active_tool_name"), "", "and the stack is unchanged");
k.side.tools = savedTools;

// ---- the view: screen and model points, rays, the camera ---------------------------------------------------------

same(await run("$v = Sketchup.active_model.active_view; s = $v.screen_coords(Geom::Point3d.new(1, 0, 0)); [s.x.round(6), s.y.round(6)].join(',')"), "150.8,400.0", "screen_coords: one inch along x is 50.8 mm, 101.6 pixels at 2 px/mm");
same(await run("$v.screen_coords(Geom::Point3d.new(0, 1, 0)).y.round(6)"), "349.2", "one inch up the model is up the screen (smaller y)");
same(await run("r = $v.pickray(150.8, 400); [r[0].x.round(6), r[0].y.round(6), r[0].z, r[1].x, r[1].y, r[1].z].join(',')"), "1.0,0.0,0.0,0.0,0.0,-1.0", "pickray: the model point under the pixel, looking straight down");
same(await run("rt = $v.screen_coords($v.pickray(333, 222)[0]); [rt.x.round(6), rt.y.round(6)].join(',')"), "333.0,222.0", "screen_coords and pickray round trip");
same(await run("$v.pixels_to_model(10, Geom::Point3d.new(0, 0, 0)).round(9).to_s"), "0.196850394", "pixels_to_model: 10 pixels are 5 mm, 0.19685 inch");
same(await run("[0, 1, 2, 3].map { |i| $v.corner(i).join(',') }.join(';')"), "0,0;800,0;0,600;800,600", "the corners are top left, top right, bottom left, bottom right");
same(await run("[$v.vpwidth, $v.vpheight, $v.device_width].join(',')"), "800,600,800", "the view's size in pixels");
same(await run("c = $v.center; [c.x.round(6), c.y.round(6)].join(',')"), "5.905512,1.968504", "the centre of the view, in inches");
same(await run("cam = $v.camera; [cam.perspective?, cam.direction.z < 0, cam.zaxis.z.round(6), cam.xaxis.x.round(6), cam.fov].join(',')"), "false,true,1.0,1.0,35.0", "the plan camera looks straight down and is not perspective");
same(await run("$v.field_of_view"), "35.0", "its field of view is 35 degrees");
same(await run("$v.camera = Sketchup::Camera.new([1, 2, 3], [1, 2, 0], [0, 1, 0]); $v.camera.eye.z"), "3.0", "camera= stores the camera (the editor's view does not move)");
same(await run("$v.screen_coords(Geom::Point3d.new(1, 0, 0)).x.round(6)"), "150.8", "and the screen does not move with it");
const badCamera = await run("$v.camera = nil");
ok(badCamera.startsWith("ERROR:") && badCamera.includes("is not a Sketchup::Camera"), `a camera setter rejects what is not a camera, got ${badCamera}`);
same(await run("cc = Sketchup::Camera.new; cc.fov = 60; cc.perspective = true; cc.description = 'x'; [cc.fov, cc.perspective?, cc.description].join(',')"), "60.0,true,x", "a camera keeps its settings");
same(await run("$v.inputpoint(100, 400).position.x"), "0.0", "View#inputpoint picks at a pixel");
same(await run("Sketchup::Camera.new([1, 2, 3], [1, 2, 0], [0, 1, 0], true, 40.0).fov"), "40.0", "Camera.new takes perspective and a field of view after its three points");
same(await run("Sketchup::Style.new.name.inspect"), "nil", "a style can be made with no name");
same(await run("$v.camera = Sketchup::Camera.new([1, 2, 3], [1, 2, 0], [0, 1, 0]), 1; $v.camera.eye.z"), "3.0", "view.camera = camera, seconds sets the camera");
same(await run("$v.draw_text(Geom::Point3d.new(1, 1, 0), 'Hat', { color: 'red', size: 9 }); 'drawn'"), "drawn", "draw_text takes its options as one Hash, as well as keywords");
same(await run("$v.pixels_to_model(0, Geom::Point3d.new(0,0,0)).to_s"), "0.0", "zero pixels is zero inches");

// A point under a pixel, and a plain snap with no snap member, is the point on the ground plane.
snapOverride = null;
same(await run("$ip = Sketchup::InputPoint.new; $ip.pick(Sketchup.active_model.active_view, 608, 400); [$ip.position.x, $ip.position.y, $ip.tooltip, $ip.valid?, $ip.display?].join('|')"), "10.0|0.0||true|true", "a point with no snap gives the point under the pixel, no tooltip");
same(await run("$ip.degrees_of_freedom"), "3", "a free point has three degrees of freedom");
same(await run("$ip.edge.inspect"), "nil", "and is on no edge");

// ---- input points: snaps, tooltips, copy, clear ---------------------------------------------------------------

const lineId = k.doc.all()[0]!.id;
const kindsTooltips: [string, string][] = [["end", "Endpoint"], ["mid", "Midpoint"], ["center", "Center"], ["intersection", "Intersection"], ["edge", "On Edge"], ["", ""]];
for (const [kind, tip] of kindsTooltips) {
  snapOverride = { at: [254, 0, 0], kind, id: lineId };
  same(await run(`$ip = Sketchup::InputPoint.new; $ip.pick(Sketchup.active_model.active_view, 608, 400); $ip.tooltip`), tip, `a "${kind}" snap has the tooltip "${tip}"`);
}
snapOverride = { at: [254, 0, 0], kind: "end", id: lineId };
same(await run("$ip = Sketchup::InputPoint.new; $ip.pick(Sketchup.active_model.active_view, 608, 400); [$ip.position.x.round(6), $ip.position.y.round(6), $ip.edge.class.name, $ip.face.inspect].join('|')"), "10.0|0.0|Sketchup::Edge|nil", "an end snap is at the end in inches, on the edge it is in");
same(await run("$ip.degrees_of_freedom"), "1", "a point on an edge has one degree of freedom");
same(await run(`$ip.edge.equal?(Rodeo.entity_for_key("${lineId}"))`), "true", "the snapped edge is the drawing's own object for that id");
same(await run("$cp = Sketchup::InputPoint.new; $cp.copy!($ip); [$cp.valid?, $cp.position.x, $cp.edge.class.name, $cp == $ip].join('|')"), "true|10.0|Sketchup::Edge|true", "copy! takes the point, its edge and equality");
same(await run("$cp.clear; [$cp.valid?, $cp.position.x, $cp.degrees_of_freedom, $cp == $ip].join('|')"), "false|0.0|0|false", "clear makes it invalid, at the origin");
same(await run("Sketchup::InputPoint.new(Geom::Point3d.new(1, 2, 3)).position.to_a.join(',')"), "1.0,2.0,3.0", "an input point can start at a point");
same(await run("Sketchup::InputPoint.new.instance_path.inspect"), "nil", "and has no instance path");
same(await run("Sketchup::InputPoint.new.transformation.to_a.join(',').length > 0"), "true", "and a transformation");
snapOverride = null;

// ---- picks: what is under a pixel, a window, a box, a segment ---------------------------------------------------

pickResult = [lineId];
same(await run("$ph = Sketchup.active_model.active_view.pick_helper(608, 400, 4); $ph.do_pick"), "1", "do_pick counts what the page picks under the pixel");
same(pickCalls[pickCalls.length - 1]?.join(","), "608,400,4", "with the pixel and the aperture");
same(await run("$ph.best_picked.class.name"), "Sketchup::Edge", "the best pick is the edge, as an Edge");
same(await run("$ph.picked_edge.equal?($ph.best_picked) && $ph.element_at(0).equal?($ph.best_picked) && $ph.leaf_at(0).equal?($ph.best_picked)"), "true", "element_at, leaf_at and picked_edge give the same object");
same(await run("[$ph.picked_face.inspect, $ph.count, $ph.all_picked.length, $ph.picked_element.class.name].join('|')"), "nil|1|1|Sketchup::Edge", "no face is picked; the count and the list agree");
same(await run("[$ph.path_at(0).inspect, $ph.depth_at(0), $ph.transformation_at(0).class.name].join('|')"), "[]|0|Geom::Transformation", "a top-level pick has an empty path, depth 0, identity transform");
same(await run("$ph.element_at(5).inspect"), "nil", "an index past the picks is nil");
same(await run("$ph.test_point(Geom::Point3d.new(10, 0, 0), 608, 400, 0)"), "true", "test_point: the point is on the pixel");
same(await run("$ph.test_point(Geom::Point3d.new(0, 0, 0), 608, 400, 0)"), "false", "and a point far away is not");
same(await run("$ph.test_point(Geom::Point3d.new(10, 0, 0), 610, 400, 2)"), "true", "within the aperture it is");
same(await run("$ph.view.equal?(Sketchup.active_model.active_view)"), "true", "a pick helper knows its view");
same(await run("Sketchup.active_model.active_view.pick_helper.count"), "0", "a new pick helper has no picks");
const noPixel = await run("Sketchup.active_model.active_view.pick_helper.do_pick");
ok(noPixel.startsWith("ERROR:") && noPixel.includes("no pixel to pick"), `do_pick with no pixel is an error, got ${noPixel}`);

pickResult = [lineId, lineId];
same(await run("$ph2 = Sketchup::PickHelper.new; $ph2.init(608, 400, 0); $ph2.do_pick"), "2", "init sets the pixel; a pick can list two objects");
same(await run("$ph2.all_picked.length"), "2", "all_picked lists them");
pickResult = [lineId];

same(await run("win = Sketchup.active_model.active_view.pick_helper; win.window_pick(Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(800, 600, 0), Sketchup::PickHelper::PICK_CROSSING)"), "1", "window_pick counts what is picked in the window");
same(windowCalls[windowCalls.length - 1]?.join(","), "0,0,800,600,crossing", "crossing is sent as crossing, with the corners");
same(await run("Sketchup.active_model.active_view.pick_helper.window_pick(Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(800, 600, 0), Sketchup::PickHelper::PICK_INSIDE)"), "1", "and inside the same");
same(windowCalls[windowCalls.length - 1]?.join(","), "0,0,800,600,inside", "inside is sent as inside");
same(await run("bb = Geom::BoundingBox.new; bb.add(Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(10, 10, 0)); Sketchup.active_model.active_view.pick_helper.boundingbox_pick(bb, Sketchup::PickHelper::PICK_INSIDE)"), "1", "boundingbox_pick picks inside the box's screen rectangle");
same(windowCalls[windowCalls.length - 1]?.join(","), "100,-108,608,400,inside", "the rectangle is the box's eight corners on screen");

const segBefore = pickCalls.length;
same(await run("seg = Sketchup.active_model.active_view.pick_helper; seg.pick_segment(Geom::Point3d.new(100, 400, 0), Geom::Point3d.new(108, 400, 0))"), "1", "pick_segment picks along the pixels between two points, without repeats");
same(pickCalls.length - segBefore, 3, "and samples the segment three times (every 4 pixels)");
pickResult = [];

// ---- observers: the tool observer, the app observer through the pump, the selection observer -------------------

await clearLog();
same(await run("Sketchup.add_observer(TestTools::APP)"), "true", "an application observer is added");
same(await run("Sketchup.add_observer(TestTools::APP)"), "false", "adding it again says it is there");
const pump = k.side.observerPump;
ok(typeof pump === "number" && pump > 0, "the observer pump is handed to the editor at load time");
await k.ruby.dispatch(pump!, ["model", { kind: "open" }]);
await k.ruby.dispatch(pump!, ["model", { kind: "new" }]);
same(await log(), "open:Sketchup::Model,new:Sketchup::Model", "the page's model event reaches onOpenModel and onNewModel");
await clearLog();
same(await run("Sketchup.remove_observer(TestTools::APP)"), "true", "an application observer is removed");
same(await run("Sketchup.remove_observer(TestTools::APP)"), "false", "and removing it again says it is not there");
await k.ruby.dispatch(pump!, ["model", { kind: "open" }]);
same(await log(), "", "a removed observer is not told");

same(await run("Rodeo::Observers.add(:selection, nil, TestTools::SEL)"), "true", "a selection observer is registered by its family");
await k.ruby.dispatch(pump!, ["selection", {}]);
same(await log(), "bulk:Sketchup::Selection", "the page's selection event reaches onSelectionBulkChange");
same(await run("Rodeo::Observers.fire(:selection, nil, :onSelectionBulkChange, 1); Rodeo::Observers.count(:selection)"), "1", "Rodeo::Observers.fire calls the observers of a kind, and count reads them");
await clearLog();
let bogusThrew = false;
try {
  await k.ruby.dispatch(pump!, ["bogus", {}]);
} catch {
  bogusThrew = true;
}
ok(bogusThrew, "an unknown observer event is an error");

// The tools observer saw the stack change above; the add and the removal are all there is to check now.
same(await run("Sketchup.active_model.tools.remove_observer(TestTools::WatchTools.new)"), "false", "a tools observer that was never added is not removed");

done("tools");
