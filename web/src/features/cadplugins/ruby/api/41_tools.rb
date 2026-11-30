# Custom tools: Sketchup::Tools (the tool stack of a model), the tool pump that carries the page's mouse and
# keyboard events to the tool, and the flag and key constants. A tool is any object the extension hands to
# Sketchup.active_model.select_tool; SketchUp calls the methods it defines (Sketchup::Tool documents them).
#
# The page owns the mouse. When a tool is active, the page dispatches each event to ONE kept proc, the tool
# pump, with (event, payload). The pump calls the tool's method for that event (only if the tool defines it)
# and answers with what changed: { redraw, items?, tooltip?, cursor?, menu?, extents?, vcb_enabled?, done? }.
# The items are the display calls the tool made during that event (api/40_view_camera.rb).
#
# Status-bar text (Sketchup.status_text=, vcb_label=, vcb_value=) is sent to the page at once by the
# `status` host call during the same event; the answer does not repeat it.

# ---- flags and keys --------------------------------------------------------------------------------
# The modifier roles are the ones the Tool stub documents: Shift constrains, Option (Alt) on Mac is the copy key,
# Command on Mac is the alternate key. The numbers are this layer's own (see the report).

MK_LBUTTON = 0x0001 unless defined?(MK_LBUTTON)
MK_RBUTTON = 0x0002 unless defined?(MK_RBUTTON)
MK_SHIFT = 0x0004 unless defined?(MK_SHIFT)
MK_CONTROL = 0x0008 unless defined?(MK_CONTROL)
MK_MBUTTON = 0x0010 unless defined?(MK_MBUTTON)
MK_ALT = 0x0020 unless defined?(MK_ALT)
MK_COMMAND = 0x0040 unless defined?(MK_COMMAND)

VK_BACK = 0x08 unless defined?(VK_BACK)
VK_TAB = 0x09 unless defined?(VK_TAB)
VK_RETURN = 0x0D unless defined?(VK_RETURN)
VK_SHIFT = 0x10 unless defined?(VK_SHIFT)
VK_CONTROL = 0x11 unless defined?(VK_CONTROL)
VK_MENU = 0x12 unless defined?(VK_MENU)
VK_ALT = 0x12 unless defined?(VK_ALT)
VK_ESCAPE = 0x1B unless defined?(VK_ESCAPE)
VK_SPACE = 0x20 unless defined?(VK_SPACE)
VK_PRIOR = 0x21 unless defined?(VK_PRIOR)
VK_NEXT = 0x22 unless defined?(VK_NEXT)
VK_END = 0x23 unless defined?(VK_END)
VK_HOME = 0x24 unless defined?(VK_HOME)
VK_LEFT = 0x25 unless defined?(VK_LEFT)
VK_UP = 0x26 unless defined?(VK_UP)
VK_RIGHT = 0x27 unless defined?(VK_RIGHT)
VK_DOWN = 0x28 unless defined?(VK_DOWN)
VK_INSERT = 0x2D unless defined?(VK_INSERT)
VK_DELETE = 0x2E unless defined?(VK_DELETE)
VK_COMMAND = 0x5B unless defined?(VK_COMMAND)

CONSTRAIN_MODIFIER_KEY = VK_SHIFT unless defined?(CONSTRAIN_MODIFIER_KEY)
CONSTRAIN_MODIFIER_MASK = MK_SHIFT unless defined?(CONSTRAIN_MODIFIER_MASK)
COPY_MODIFIER_KEY = VK_ALT unless defined?(COPY_MODIFIER_KEY)
COPY_MODIFIER_MASK = MK_ALT unless defined?(COPY_MODIFIER_MASK)
ALT_MODIFIER_KEY = VK_COMMAND unless defined?(ALT_MODIFIER_KEY)
ALT_MODIFIER_MASK = MK_COMMAND unless defined?(ALT_MODIFIER_MASK)

module Rodeo
  # One tool on the stack: its id, the tool, and the number of the kept pump that routes the page's events to it.
  ToolEntry = Struct.new(:id, :tool, :pump)

  # The cursor a tool asked for (its onSetCursor), as the page shows it. Set by Rodeo.tool_cursor=.
  class << self
    attr_accessor :tool_cursor
  end

  # Runs a tool's method. An error is reported to the user, and the tool stays on the stack.
  def self.guarded
    yield
    nil
  rescue StandardError => e
    report(e)
    nil
  end

  # The menu a tool's getMenu fills: a Sketchup::Menu when that class exists (made with no arguments it
  # only collects its items, for the page to show), else a plain collector with the same methods.
  def self.context_menu_class
    return @context_menu_class if @context_menu_class
    return @context_menu_class = Sketchup::Menu if defined?(Sketchup::Menu)

    @context_menu_class = Class.new(Object) do
      attr_reader :entries

      def initialize(entries = [], path = [])
        @entries = entries
        @path = path
      end

      def add_item(label, &block)
        @entries << { "label" => label.to_s, "path" => @path, "handler" => block ? Rodeo.keep(block) : 0 }
        @entries.length
      end

      def add_submenu(label)
        self.class.new(@entries, @path + [label.to_s])
      end

      def add_separator
        @entries << { "label" => nil, "path" => @path, "handler" => 0 }
        nil
      end
    end
  end

  # The kept proc the page dispatches for one tool: call(event, payload) answers the event.
  class ToolPump
    # The mouse events that carry flags, x, y and the view, and the tool method each one calls.
    MOUSE_METHODS = {
      "mouse_move" => :onMouseMove,
      "l_down" => :onLButtonDown,
      "l_up" => :onLButtonUp,
      "l_double" => :onLButtonDoubleClick,
      "r_down" => :onRButtonDown,
      "r_up" => :onRButtonUp,
      "m_down" => :onMButtonDown,
      "m_up" => :onMButtonUp,
    }.freeze

    def initialize(tools, entry)
      @tools = tools
      @entry = entry
    end

    def call(event, payload = {})
      payload = {} unless payload.is_a?(Hash)
      view = Sketchup.active_model.active_view
      view.__begin_frame
      @extra = {}
      @tool = @entry.tool
      previous = Rodeo.current_view_state
      Rodeo.current_view_state = payload["view"] if payload["view"].is_a?(Hash)
      begin
        dispatch(event.to_s, payload, view)
      rescue StandardError => e
        Rodeo.report(e)
      ensure
        Rodeo.current_view_state = previous
      end
      answer(view)
    end

    private

    def dispatch(event, payload, view)
      flags = payload["flags"].to_i
      x = payload["x"].to_i
      y = payload["y"].to_i
      if (name = MOUSE_METHODS[event])
        send_tool(name, flags, x, y, view)
        return
      end
      case event
      when "key_down" then send_tool(:onKeyDown, payload["key"].to_i, payload["repeat"].to_i, flags, view)
      when "key_up" then send_tool(:onKeyUp, payload["key"].to_i, payload["repeat"].to_i, flags, view)
      when "cancel" then send_tool(:onCancel, payload["reason"].to_i, view)
      when "return" then send_tool(:onReturn, view)
      when "user_text" then send_tool(:onUserText, payload["text"].to_s, view)
      when "enter" then send_tool(:onMouseEnter, view)
      when "leave" then send_tool(:onMouseLeave, view)
      when "wheel" then send_tool(:onMouseWheel, flags, payload["delta"].to_i, x, y, view)
      when "draw" then send_tool(:draw, view)
      when "resume" then send_tool(:resume, view)
      when "suspend" then send_tool(:suspend, view)
      when "menu"
        menu = Rodeo.context_menu_class.new
        send_tool(:getMenu, menu, flags, x, y, view)
        @extra["menu"] = menu.entries unless menu.entries.empty?
      when "cursor"
        send_tool(:onSetCursor)
        @extra["cursor"] = Rodeo.tool_cursor unless Rodeo.tool_cursor.nil?
      when "extents"
        box = @tool.respond_to?(:getExtents) ? @tool.getExtents : nil
        @extra["extents"] = box_mm(box)
      when "vcb"
        enabled = @tool.respond_to?(:enableVCB?) && @tool.enableVCB?
        @extra["vcb_enabled"] = enabled ? true : false
      else
        raise ArgumentError, "#{event.inspect} is not a tool event"
      end
    end

    # The tool's method, if it defines one: a method it does not define is skipped.
    def send_tool(name, *args)
      return unless @tool.respond_to?(name)

      @tool.public_send(name, *args)
    end

    # The extent of a bounding box as [min, max] in millimetres; nil when there is none or it is empty.
    def box_mm(box)
      return nil unless box.respond_to?(:valid?) && box.valid?

      [Rodeo.point_mm(box.min), Rodeo.point_mm(box.max)]
    end

    def answer(view)
      record = view.__end_frame
      out = { "redraw" => record.invalidated ? true : false }
      out["items"] = record.items unless record.items.empty?
      out["tooltip"] = record.tooltip unless record.tooltip.nil?
      out.merge!(@extra)
      out["done"] = true unless @tools.on_stack?(@entry)
      out
    end
  end
end

module Sketchup
  # The tool stack of a model (SketchUp's Tools). Pushing a tool activates it, and the tool it covers is
  # deactivated (it stays on the stack). Popping deactivates the popped tool and resumes the one under it.
  # Model#select_tool(nil) clears the stack: the editor's own selection tool is active again.
  class Tools
    def initialize
      @stack = []
      @next_id = 1
    end

    def model
      Sketchup.active_model
    end

    # Pushes a tool and activates it; true when done. Raises when the editor has no drawing window for a tool
    # (then nothing changes).
    def push_tool(tool)
      if tool.nil?
        clear_stack
        return true
      end

      entry = Rodeo::ToolEntry.new(@next_id, tool, nil)
      @next_id += 1
      entry.pump = Rodeo.keep(Rodeo::ToolPump.new(self, entry))
      begin
        Rodeo::Host.call(:tool_activate, entry.pump, tool_name(tool))
      rescue StandardError
        Rodeo.forget(entry.pump)
        raise
      end
      if (under = top_entry)
        Rodeo.guarded { under.tool.deactivate(view) if under.tool.respond_to?(:deactivate) }
      end
      @stack.push(entry)
      Rodeo.guarded { tool.activate if tool.respond_to?(:activate) }
      notify_changed(entry)
      true
    end

    # Pops the active tool, deactivated, and returns it. The tool under it is resumed. nil when there is none.
    def pop_tool
      entry = @stack.pop
      return nil unless entry

      Rodeo.guarded { entry.tool.deactivate(view) if entry.tool.respond_to?(:deactivate) }
      Rodeo.forget(entry.pump)
      if (above = top_entry)
        Rodeo::Host.call(:tool_activate, above.pump, tool_name(above.tool))
        Rodeo.guarded { above.tool.resume(view) if above.tool.respond_to?(:resume) }
      else
        Rodeo::Host.call(:tool_deactivate)
      end
      notify_changed(above)
      entry.tool
    end

    def active_tool
      top_entry&.tool
    end

    def active_tool_id
      top_entry ? top_entry.id : 0
    end

    def active_tool_name
      top_entry ? tool_name(top_entry.tool) : ""
    end

    def add_observer(observer)
      Rodeo::Observers.add(:tools, self, observer)
    end

    def remove_observer(observer)
      Rodeo::Observers.remove(:tools, self, observer)
    end

    # Whether an entry is still on the stack (the pump answers "done" once it is not).
    def on_stack?(entry)
      @stack.any? { |e| e.equal?(entry) }
    end

    private

    def top_entry
      @stack.last
    end

    def view
      Sketchup.active_model.active_view
    end

    def tool_name(tool)
      tool.class.name.to_s
    end

    def clear_stack
      return if @stack.empty?

      top = @stack.last
      @stack.each { |e| Rodeo.forget(e.pump) }
      @stack = []
      Rodeo.guarded { top.tool.deactivate(view) if top.tool.respond_to?(:deactivate) }
      Rodeo::Host.call(:tool_deactivate)
      notify_changed(nil)
    end

    # ToolsObserver: onActiveToolChanged on every change, and onToolStateChanged with state 1 when a tool is
    # activated and 0 when it is deactivated (this layer's own codes, SketchUp's are not published).
    def notify_changed(entry)
      name = entry ? tool_name(entry.tool) : ""
      id = entry ? entry.id : 0
      Rodeo::Observers.fire(:tools, self, :onActiveToolChanged, self, name, id)
      Rodeo::Observers.fire(:tools, self, :onToolStateChanged, self, name, id, entry ? 1 : 0)
    end
  end
end
