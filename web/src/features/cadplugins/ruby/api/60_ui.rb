# The UI module, except the HTML dialogs (61_htmldialog.rb): message boxes, input boxes, file panels,
# menus and context menus, notifications, timers, and the few window calls a plug-in makes.
# What the page shows goes through Rodeo::Host (00_host.rb); the page side is calls/ui.ts. Toolbars and
# commands are in 62_toolbar_command.rb.

require "fileutils"

# Message box types (SketchUp's values as Windows gives them).
MB_OK = 0
MB_OKCANCEL = 1
MB_ABORTRETRYIGNORE = 2
MB_YESNOCANCEL = 3
MB_YESNO = 4
MB_RETRYCANCEL = 5
MB_MULTILINE = 4096

# Answers from a message box.
IDOK = 1
IDCANCEL = 2
IDABORT = 3
IDRETRY = 4
IDIGNORE = 5
IDYES = 6
IDNO = 7

# Menu item states a validation proc returns (the page reads them as flags).
MF_ENABLED = 0
MF_GRAYED = 1
MF_DISABLED = 2
MF_CHECKED = 8
MF_UNCHECKED = 0

module UI
  MENU_NAMES = %w[File Edit View Camera Draw Tools Window Extensions Help Developer Procedures].freeze
  INSPECTOR_NAMES = ["EntityInfo", "Materials", "Components", "Styles", "Layers", "Scenes", "Soften Edges", "Shadow Info"].freeze
  ICON_TYPES = {
    ".svg" => "image/svg+xml", ".png" => "image/png", ".jpg" => "image/jpeg",
    ".jpeg" => "image/jpeg", ".gif" => "image/gif", ".bmp" => "image/bmp"
  }.freeze
  ICON_LIMIT = 256 * 1024

  # ---- message boxes and sounds ----------------------------------------------------------------

  def self.messagebox(message, type = MB_OK, title = "")
    Rodeo::Host.ask(:messagebox, message.to_s, type.to_i, title.to_s).to_i
  end

  def self.beep
    nil
  end

  def self.play_sound(filename)
    nil
  end

  # ---- input boxes ------------------------------------------------------------------------------

  # UI.inputbox(prompts, defaults, list, title), also (prompts, defaults, title) and shorter forms.
  # Each value comes back as the type of its default. A number that doesn't read as one is refused
  # with a message box, and the box is shown again with what was typed.
  def self.inputbox(prompts, defaults = [], list = [], title = "")
    if list.is_a?(String)
      title = list
      list = []
    end
    prompts = Array(prompts).map(&:to_s)
    defaults = Array(defaults)
    lists = prompts.each_index.map { |i| Array(list)[i].to_s }
    values = prompts.each_index.map { |i| input_text(defaults[i]) }
    loop do
      answer = Rodeo::Host.ask(:inputbox, prompts, values, lists, title.to_s)
      return false if answer.nil?

      converted = []
      bad = nil
      answer.each_with_index do |text, i|
        result = convert_input(text.to_s, defaults[i])
        if result.nil?
          bad = i
          break
        end
        converted << result
      end
      return converted if bad.nil?

      UI.messagebox("Please enter a valid value for #{prompts[bad]}.", MB_OK, title.to_s)
      values = answer.map(&:to_s)
    end
  end

  def self.input_text(default)
    default.nil? ? "" : default.to_s
  end
  private_class_method :input_text

  # The value typed, as the type of its default; nil when it doesn't read as that type.
  def self.convert_input(text, default)
    if defined?(Sketchup::Length) && default.is_a?(Sketchup::Length)
      return nil unless "".respond_to?(:to_l)

      begin
        return text.to_l
      rescue ArgumentError
        return nil
      end
    end
    case default
    when Integer
      text.strip.match?(/\A[-+]?\d+\z/) ? text.strip.to_i : nil
    when Float
      begin
        Float(text.strip)
      rescue ArgumentError
        nil
      end
    else
      text
    end
  end
  private_class_method :convert_input

  # ---- file panels -----------------------------------------------------------------------------

  def self.openpanel(title = "", directory = nil, filename_or_filter = nil)
    panel_path("open", title, directory, filename_or_filter)
  end

  def self.savepanel(title = "", directory = nil, filename = nil)
    panel_path("save", title, directory, filename)
  end

  # UI.select_directory(title:, directory:, select_multiple:), also with a hash.
  def self.select_directory(options = {}, **named)
    opts = options.to_h.merge(named)
    path = panel_path("directory", opts[:title], opts[:directory], nil)
    return path unless opts[:select_multiple]

    path.nil? ? nil : [path]
  end

  # The page picks the file; an opened file's bytes are written into Ruby's file system first, so the
  # plug-in can read it. A save panel gives a path only; the plug-in writes the file itself.
  def self.panel_path(kind, title, directory, filter)
    answer = Rodeo::Host.ask(:file_panel, kind, title.to_s, directory.to_s, filter.to_s)
    return nil if answer.nil?

    path = answer["path"].to_s
    unless answer["bytes"].nil?
      FileUtils.mkdir_p(File.dirname(path))
      File.binwrite(path, answer["bytes"].to_s.unpack1("m"))
    end
    path
  end
  private_class_method :panel_path

  # ---- menus ------------------------------------------------------------------------------------

  # The menu with SketchUp's name (any case; "Plugins" is "Extensions" as it was renamed in 2015).
  def self.menu(name = "Extensions")
    canonical = menu_name(name)
    (@menus ||= {})[canonical] ||= Sketchup::Menu.new(canonical, [], :bar)
  end

  def self.menu_name(name)
    text = name.to_s
    return "Extensions" if text.casecmp?("Plugins")

    found = MENU_NAMES.find { |n| n.casecmp?(text) }
    raise ArgumentError, "unknown menu name: #{text}" if found.nil?

    found
  end
  private_class_method :menu_name

  # Handlers added with UI.add_context_menu_handler. The first one registers the builder the page
  # runs on each right click: it clears the context menu and calls every handler with a fresh menu.
  def self.add_context_menu_handler(&block)
    raise ArgumentError, "a block is needed" if block.nil?

    (@context_handlers ||= []) << block
    Rodeo::Host.call(:context_menu_builder, Rodeo.keep(method(:build_context_menu))) if @context_handlers.length == 1
    @context_handlers.length
  end

  def self.build_context_menu
    Rodeo::Host.call(:context_clear)
    menu = Sketchup::Menu.new("context", [], :context)
    (@context_handlers || []).each { |handler| handler.call(menu) }
    nil
  end
  private_class_method :build_context_menu

  # ---- notifications ----------------------------------------------------------------------------

  class Notification
    attr_accessor :message, :icon_name, :icon_tooltip

    def initialize(extension, message = nil, icon_name = nil, icon_tooltip = nil)
      @extension = extension
      @message = message
      @icon_name = icon_name
      @icon_tooltip = icon_tooltip
      @accept_title = nil
      @accept_block = nil
      @dismiss_title = nil
      @dismiss_block = nil
    end

    def on_accept(title, &block)
      @accept_title = title.to_s
      @accept_block = block
      nil
    end

    def on_dismiss(title, &block)
      @dismiss_title = title.to_s
      @dismiss_block = block
      nil
    end

    # Shows the notification; the page calls back with "accept" or "dismiss". Without a page nothing is
    # shown, and this still returns true.
    def show
      buttons = {}
      buttons["accept"] = @accept_title unless @accept_block.nil?
      buttons["dismiss"] = @dismiss_title unless @dismiss_block.nil?
      accept = @accept_block
      dismiss = @dismiss_block
      answer = Rodeo.keep(proc { |which|
        (which.to_s == "accept" ? accept : dismiss)&.call
        nil
      })
      Rodeo::Host.call(:notify, @message.to_s, buttons, answer)
      true
    end
  end

  # ---- timers -----------------------------------------------------------------------------------

  # Calls the block after `seconds` (again and again when `repeat`). The page owns the clock; the
  # id is what stop_timer takes.
  def self.start_timer(seconds, repeat = false, &block)
    raise ArgumentError, "a block is needed" if block.nil?

    Rodeo::Host.call(:timer_start, Rodeo.keep(block), (seconds.to_f * 1000).round, repeat ? true : false).to_i
  end

  def self.stop_timer(id)
    Rodeo::Host.call(:timer_stop, id.to_i)
    nil
  end

  # ---- windows, cursors and pages (only what SketchUp's own screen shows) -----------------------

  # Opens a web address in the browser. Only http and https; anything else gives false.
  def self.openURL(url)
    Rodeo::Host.call(:open_url, url.to_s) ? true : false
  end

  # A cursor is kept in a table and its id returned; nothing is shown (set_cursor is a no-op).
  def self.create_cursor(path, hot_x, hot_y)
    raise RangeError, "the hot spot must not be negative" if hot_x.to_i.negative? || hot_y.to_i.negative?

    (@cursors ||= []) << { path: path.to_s, x: hot_x.to_i, y: hot_y.to_i }
    id = @cursors.length
    Rodeo::Host.call(:cursor_define, id, Rodeo.cursor_data_url(path), hot_x.to_i, hot_y.to_i)
    id
  end

  # Makes a cursor the one the active tool wants (the tool pump gives it to the page). True when the cursor exists.
  def self.set_cursor(cursor_id)
    known = cursor_id.is_a?(Integer) && cursor_id.between?(1, (@cursors || []).length)
    Rodeo.tool_cursor = cursor_id if known && Rodeo.respond_to?(:tool_cursor=)
    known
  end

  def self.inspector_names
    INSPECTOR_NAMES.dup
  end

  def self.show_inspector(name)
    INSPECTOR_NAMES.include?(name.to_s)
  end

  def self.show_preferences(page_name = nil)
    true
  end

  def self.show_model_info(page_name = nil)
    true
  end

  def self.show_extension_manager
    nil
  end

  def self.refresh_inspectors
    nil
  end

  def self.refresh_toolbars
    nil
  end

  # SketchUp lists its pages here; we list none.
  def self.model_info_pages
    []
  end

  def self.preferences_pages
    []
  end

  def self.scale_factor(*_args)
    1.0
  end

end

module Rodeo
  CURSOR_TYPES = { ".png" => "image/png", ".svg" => "image/svg+xml" }.freeze
  CURSOR_LIMIT = 64 * 1024

  # The data: URL of a cursor image (png or svg, 64 KB at most), or nil.
  def self.cursor_data_url(path)
    file = path.to_s
    mime = CURSOR_TYPES[File.extname(file).downcase]
    return nil if mime.nil? || !File.file?(file) || File.size(file) > CURSOR_LIMIT

    "data:#{mime};base64,#{[File.binread(file)].pack("m0")}"
  end

  # The data: URL for an icon file, or nil when it can't be shown (a PDF, a missing or too big file).
  def self.icon_data_url(path)
    return nil if path.nil? || path.to_s.empty?

    file = path.to_s
    mime = UI::ICON_TYPES[File.extname(file).downcase]
    return nil if mime.nil? || !File.file?(file) || File.size(file) > UI::ICON_LIMIT

    "data:#{mime};base64,#{[File.binread(file)].pack("m0")}"
  end

  # The kept proc number of a block, or 0 when there is none.
  def self.keep_or_zero(block)
    block.nil? ? 0 : keep(block)
  end
end

module Sketchup
  # A menu. Its target says where items go:
  #   :bar      a top-level menu of the menu bar (UI.menu): items are recorded for the page's menus;
  #   :context  the context menu being built on a right click: items are recorded for the page's context menu;
  #   :collect  a menu on its own, not shown anywhere (a tool's getMenu fills one): only `entries` keeps the items.
  # Every item is also kept in `entries` (an array of hashes: "id", "label", "path", "handler", "validate"; a separator
  # has a nil "label" and handler 0). Submenus share their parent's entries.
  class Menu
    attr_reader :entries

    def initialize(name = "context", path = [], target = :collect, entries = [])
      @name = name.to_s
      @path = path
      @target = target
      @entries = entries
    end

    # A label with a block, or a UI::Command (its menu text, proc and validation proc). Returns the item's id.
    def add_item(label_or_command, &block)
      if label_or_command.is_a?(UI::Command)
        command = label_or_command
        label = command.menu_text.to_s
        handler = Rodeo.keep_or_zero(command.proc)
        validate = Rodeo.keep_or_zero(command.get_validation_proc)
      else
        label = label_or_command.to_s
        handler = Rodeo.keep_or_zero(block)
        validate = 0
      end
      id = case @target
           when :context then Rodeo::Host.call(:context_item, @path, label, handler, validate).to_i
           when :bar then Rodeo::Host.call(:menu_item, @name, @path, label, handler, validate).to_i
           else @entries.length + 1
           end
      @entries << { "id" => id, "label" => label, "path" => @path, "handler" => handler, "validate" => validate }
      id
    end

    def add_submenu(label)
      Sketchup::Menu.new(@name, @path + [label.to_s], @target, @entries)
    end

    def add_separator
      case @target
      when :context then Rodeo::Host.call(:context_separator, @path)
      when :bar then Rodeo::Host.call(:menu_separator, @name, @path)
      end
      @entries << { "id" => nil, "label" => nil, "path" => @path, "handler" => 0, "validate" => 0 }
      nil
    end

    # Sets the proc that says the item's state: the flags MF_ENABLED or MF_GRAYED or MF_DISABLED, with
    # MF_CHECKED or MF_UNCHECKED, added together.
    def set_validation_proc(item_id, &block)
      raise ArgumentError, "a block is needed" if block.nil?

      key = Rodeo.keep(block)
      entry = @entries.find { |e| e["id"] == item_id.to_i }
      if @target == :collect
        raise ArgumentError, "there is no menu item #{item_id}" if entry.nil?

        entry["validate"] = key
      else
        Rodeo::Host.call(:menu_validate, item_id.to_i, key)
        entry["validate"] = key unless entry.nil?
      end
      nil
    end
  end
end
