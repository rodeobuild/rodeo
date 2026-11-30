# SketchUp's two windows for HTML: UI::HtmlDialog (2017+) and the older UI::WebDialog. The editor draws
# each one as a floating panel with the page inside a sandboxed frame (ui/htmlDialogView.ts). The page's
# JavaScript calls back through ONE kept proc per dialog: it takes the callback's name and its arguments
# as an array, and runs the block the plug-in added under that name. The HTML, the callbacks and the
# close blocks are kept here.

module Rodeo
  # What UI::HtmlDialog and UI::WebDialog share. A class that includes it calls dialog_setup first.
  module DialogWindow
    # The files beside an HTML file (and below its folder) that the page gets, in bytes, all together.
    FILE_BUDGET = 8 * 1024 * 1024

    # The page and the files it may refer to, read now: { "html", "files" => { relative path => base64 }, "base" }.
    def self.read_page(path)
      html = File.binread(path).force_encoding("UTF-8")
      folder = File.dirname(path)
      files = {}
      budget = 0
      Dir.glob(File.join(folder, "**", "*")).sort.each do |file|
        next unless File.file?(file)
        next if file == path

        size = File.size(file)
        next if budget + size > FILE_BUDGET

        budget += size
        files[file.delete_prefix("#{folder}/")] = [File.binread(file)].pack("m0")
      end
      { "html" => html, "files" => files, "base" => folder }
    end

    def dialog_setup(kind, props)
      @kind = kind
      @dialog_title = props.fetch(:dialog_title, "").to_s
      @preferences_key = props[:preferences_key]
      @width = props.fetch(:width, 250).to_i
      @height = props.fetch(:height, 250).to_i
      @left = props[:left]&.to_i
      @top = props[:top]&.to_i
      @min_width = props.fetch(:min_width, 0).to_i
      @min_height = props.fetch(:min_height, 0).to_i
      @max_width = props.fetch(:max_width, -1).to_i
      @max_height = props.fetch(:max_height, -1).to_i
      @resizable = props.fetch(:resizable, true) ? true : false
      @centre = false
      @source = nil
      @callbacks = {}
      @on_closed = nil
      @can_close = nil
      @action_context = Object.new
      # The dialog's number: the editor calls the proc kept under it for everything the page reports.
      @id = Rodeo.keep(proc { |name, args| dispatch_callback(name, args) })
    end

    # The arguments an HtmlDialog callback gets: an action context (unused by SketchUp too), then the page's values.
    def callback_arguments(args)
      [@action_context, *args]
    end

    def add_action_callback(callback_name, &block)
      return false unless block

      @callbacks[callback_name.to_s] = block
      true
    end

    def set_html(html_string)
      @source = { "html" => html_string.to_s, "files" => {}, "base" => "" }
      nil
    end

    def set_file(filename, path = nil)
      full = path && !filename.to_s.start_with?("/") ? File.join(path.to_s, filename.to_s) : filename.to_s
      @source = DialogWindow.read_page(full)
      nil
    end

    def set_url(url)
      @source = { "url" => url.to_s }
      nil
    end

    def visible?
      Rodeo::Host.call(:html_visible, @id) == true
    end

    def bring_to_front
      Rodeo::Host.call(:html_front, @id)
      nil
    end

    def close
      Rodeo::Host.call(:html_close, @id)
      nil
    end

    def set_can_close(&block)
      @can_close = block
      true
    end

    def set_size(width, height)
      @width = width.to_i
      @height = height.to_i
      place({ "width" => @width, "height" => @height })
      true
    end

    def set_position(left, top)
      @left = left.to_i
      @top = top.to_i
      @centre = false
      place({ "left" => @left, "top" => @top })
      true
    end

    def center
      @centre = true
      place({ "center" => true })
      true
    end

    # Runs the callback the page called (or the close blocks): the editor's kept proc calls this.
    def dispatch_callback(name, args)
      case name
      when "__closed"
        @on_closed&.call
        nil
      when "__can_close"
        return true unless @can_close

        @can_close.call ? true : false
      else
        block = @callbacks[name]
        block&.call(*callback_arguments(args))
        nil
      end
    end

    private

    def store_closed(block)
      @on_closed = block
      true
    end

    def place(rect)
      Rodeo::Host.call(:html_place, @id, rect)
      nil
    end

    def open_window(modal)
      Rodeo::Host.call(:html_open, @id, open_spec(modal))
      nil
    end

    def open_spec(modal)
      source = @source || { "html" => "" }
      {
        "title" => @dialog_title,
        "kind" => @kind,
        "callback" => @id,
        "html" => source["html"],
        "files" => source["files"] || {},
        "base" => source["base"],
        "url" => source["url"],
        "width" => @width,
        "height" => @height,
        "left" => @left,
        "top" => @top,
        "center" => @centre,
        "resizable" => @resizable,
        "modal" => modal,
        "min_width" => @min_width,
        "min_height" => @min_height,
        "max_width" => @max_width,
        "max_height" => @max_height
      }
    end
  end

end

module UI
  class HtmlDialog
    include Rodeo::DialogWindow

    STYLE_DIALOG = 1
    STYLE_WINDOW = 2
    STYLE_UTILITY = 3
    # The browser's own versions are not known to Ruby here.
    CEF_VERSION = nil
    CHROME_VERSION = nil

    def initialize(properties = {})
      props = properties.to_h.transform_keys(&:to_sym)
      dialog_setup("html", props)
      @style = props.fetch(:style, STYLE_DIALOG)
    end

    def show
      if visible?
        bring_to_front
      else
        open_window(false)
      end
      nil
    end

    # Unlike WebDialog's, this one waits: the Ruby that called it goes on only once the dialog is closed.
    def show_modal
      if visible?
        bring_to_front
      else
        open_window(true)
      end
      Rodeo::Host.ask(:html_wait_closed, @id)
      nil
    end

    def set_on_closed(&block)
      store_closed(block)
    end

    def execute_script(script)
      Rodeo::Host.call(:html_script, @id, script.to_s)
      nil
    end

    def get_size
      visible? ? [@width, @height] : nil
    end

    def get_position
      visible? && @left && @top ? [@left, @top] : nil
    end
  end

  class WebDialog
    include Rodeo::DialogWindow

    POSITIONAL = %i[dialog_title scrollable preferences_key width height left top resizable].freeze

    def initialize(*args)
      props = if args.length == 1 && args.first.is_a?(Hash)
                args.first.to_h.transform_keys(&:to_sym)
              else
                POSITIONAL.each_with_index.each_with_object({}) { |(key, i), h| h[key] = args[i] if i < args.length }
              end
      dialog_setup("web", props)
    end

    # A WebDialog's callbacks get the dialog and the parameters from the page's skp: link, as one string.
    def callback_arguments(args)
      [self, args.empty? ? "" : args.first.to_s]
    end

    def show(&block)
      __present(&block)
    end

    # Opens the window without calling #show, so a subclass that overrides #show and calls this does not loop.
    def show_modal(&block)
      __present(&block)
    end

    def __present(&block)
      if visible?
        bring_to_front
      else
        open_window(false)
      end
      block&.call(self)
      nil
    end

    def set_on_close(&block)
      store_closed(block)
    end

    def execute_script(script)
      Rodeo::Host.call(:html_script, @id, script.to_s)
      true
    end

    def get_element_value(element_id)
      Rodeo::Host.ask(:html_get_value, @id, element_id.to_s).to_s
    end

    def min_width = @min_width
    def min_width=(value)
      @min_width = value.to_i
    end

    def min_height = @min_height
    def min_height=(value)
      @min_height = value.to_i
    end

    def max_width = @max_width
    def max_width=(value)
      @max_width = value.to_i
    end

    def max_height = @max_height
    def max_height=(value)
      @max_height = value.to_i
    end

    # Only changes the look of the window's own bar, which the editor draws differently: nothing here.
    def set_background_color(_color)
      nil
    end

    def navigation_buttons_enabled=(value)
      value
    end

    # The page is always kept to its own sandbox, so there is nothing to make fuller.
    def set_full_security
      self
    end

    def set_size(width, height)
      @width = width.to_i
      @height = height.to_i
      place({ "width" => @width, "height" => @height })
      nil
    end

    def set_position(left, top)
      @left = left.to_i
      @top = top.to_i
      @centre = false
      place({ "left" => @left, "top" => @top })
      nil
    end
  end
end
