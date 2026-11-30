# UI::Command (an action a menu item or a toolbar button runs) and UI::Toolbar (a row of them), with
# the module calls that look toolbars up. The page keeps each toolbar's state (calls/ui.ts); the
# command's icons go over as data: URLs (Rodeo.icon_data_url).

# Toolbar states (UI::Toolbar#get_last_state).
TB_HIDDEN = 0
TB_VISIBLE = 1
TB_NEVER_SHOWN = -1

module UI
  class Command
    def initialize(menutext, &block)
      @menu_text = menutext.to_s
      @proc = block
      @validation = nil
      @tooltip = ""
      @status_bar_text = ""
      @small_icon = nil
      @large_icon = nil
      @extension = nil
    end

    attr_reader :proc
    attr_accessor :menu_text, :small_icon, :large_icon, :tooltip, :status_bar_text, :extension

    def set_validation_proc(&block)
      @validation = block
      nil
    end

    def get_validation_proc
      @validation
    end
  end

  class Toolbar
    include Enumerable

    # Toolbars by name: UI::Toolbar.new with a name that exists gives the same toolbar's object.
    def self.new(name)
      @objects ||= {}
      @objects[name.to_s] ||= allocate.tap { |toolbar| toolbar.send(:setup, name.to_s) }
    end

    def add_item(command)
      raise TypeError, "a toolbar takes a UI::Command" unless command.is_a?(UI::Command)

      @items << command
      Rodeo::Host.call(:toolbar_item, @name, {
        "label" => command.menu_text.to_s,
        "tooltip" => command.tooltip.to_s,
        "status" => command.status_bar_text.to_s,
        "handler" => Rodeo.keep_or_zero(command.proc),
        "validate" => Rodeo.keep_or_zero(command.get_validation_proc),
        "icon" => Rodeo.icon_data_url(command.small_icon)
      })
      self
    end

    def add_separator(*_args)
      @items << nil
      Rodeo::Host.call(:toolbar_separator, @name)
      self
    end

    # Each command; for a separator, the string "|" (as SketchUp yields it).
    def each
      return enum_for(:each) unless block_given?

      @items.each { |item| yield(item || "|") }
      nil
    end

    def count
      @items.length
    end

    def length
      @items.length
    end

    def size
      @items.length
    end

    def show
      Rodeo::Host.call(:toolbar_show, @name, true)
      nil
    end

    def hide
      Rodeo::Host.call(:toolbar_show, @name, false)
      nil
    end

    def restore
      Rodeo::Host.call(:toolbar_restore, @name)
      nil
    end

    def visible?
      Rodeo::Host.call(:toolbar_visible, @name) ? true : false
    end

    def get_last_state
      Rodeo::Host.call(:toolbar_last_state, @name).to_i
    end

    def name
      @name
    end

    private

    def setup(name)
      @name = name
      @items = []
      Rodeo::Host.call(:toolbar_define, name)
    end
  end

  def self.toolbar(name)
    Toolbar.new(name)
  end

  def self.toolbar_names
    Rodeo::Host.call(:toolbar_names)
  end

  def self.toolbar_visible?(name)
    Rodeo::Host.call(:toolbar_visible, name.to_s) ? true : false
  end

  def self.set_toolbar_visible(name, visible)
    Rodeo::Host.call(:toolbar_show, name.to_s, visible ? true : false) ? true : false
  end
end
