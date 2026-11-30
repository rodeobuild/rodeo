# The Sketchup module's own functions and constants: the version and the platform, the status bar,
# undo, the console, the view and tool stand-ins the model hands out, and the unit and status constants.

# The status-bar positions (SketchUp's constants). The numbers are this layer's own.
SB_PROMPT = 0 unless defined?(SB_PROMPT)
SB_VCB_LABEL = 1 unless defined?(SB_VCB_LABEL)
SB_VCB_VALUE = 2 unless defined?(SB_VCB_VALUE)

module Rodeo
  # The view the model gives when Sketchup::View is not defined: it accepts the view calls and does nothing.
  class ViewStub
    def invalidate(*_args)
      self
    end

    def refresh(*_args)
      self
    end

    def zoom_extents(*_args)
      self
    end

    def zoom(*_args)
      self
    end
  end

end

module Sketchup
  # Length units and formats (SketchUp's Length constants), with the numbers UnitsOptions uses. They are
  # added to the class the geometry side defines; they are not added twice.
  LENGTH_CONSTANTS = {
    "Inches" => 0, "Feet" => 1, "Millimeter" => 2, "Centimeter" => 3, "Meter" => 4,
    "Decimal" => 0, "Architectural" => 1, "Engineering" => 2, "Fractional" => 3,
  }.freeze

  LENGTH_CONSTANTS.each do |const, value|
    target = defined?(Sketchup::Length) ? Sketchup::Length : nil
    next if target.nil? || target.const_defined?(const, false)
    target.const_set(const, value)
  end

  def self.version
    "24.0.553"
  end

  def self.version_number
    2400553
  end

  def self.app_name
    "SketchUp"
  end

  def self.is_pro?
    true
  end

  def self.platform
    :platform_osx
  end

  def self.os_language
    "en"
  end

  def self.get_locale
    "en-US"
  end

  def self.is_online
    true
  end

  def self.debug_mode?
    @debug_mode ? true : false
  end

  def self.debug_mode=(value)
    @debug_mode = value ? true : false
  end

  # Status bar. The page shows it when it has a status line; a check without one gets nothing.
  def self.set_status_text(text, position = SB_PROMPT)
    kind = case position
      when SB_VCB_LABEL then "vcb_label"
      when SB_VCB_VALUE then "vcb_value"
      else "prompt"
      end
    Rodeo::Host.call(:status, kind, text.to_s)
    text
  end

  def self.status_text=(text)
    set_status_text(text, SB_PROMPT)
  end

  def self.vcb_label=(text)
    set_status_text(text, SB_VCB_LABEL)
  end

  def self.vcb_value=(value)
    set_status_text(value.to_s, SB_VCB_VALUE)
  end

  def self.undo
    Rodeo::Host.call(:undo)
    Rodeo::Observers.fire(:model, active_model, :onTransactionUndo, active_model)
    nil
  end

  def self.redo
    Rodeo::Host.call(:redo)
    nil
  end

  # Only the undo and redo menu actions do anything; every other action is not known here, so false.
  def self.send_action(action)
    case action.to_s
    when "editUndo:"
      undo
      true
    when "editRedo:"
      self.redo
      true
    else
      false
    end
  end

  def self.file_new(*_args)
    nil
  end

  # Opening files is the editor's own: nothing is opened from here.
  def self.open_file(*_args)
    false
  end

  def self.template
    ""
  end

  def self.template_dir
    ""
  end

  def self.temp_dir
    "/tmp"
  end

  def self.break_edges?
    false
  end

  def self.fix_shadow_strings?
    false
  end

  def self.quit
    nil
  end

  def self.focus
    nil
  end

  def self.beep
    UI.beep if defined?(UI) && UI.respond_to?(:beep)
    nil
  end

  # A file name SketchUp accepts: not empty, no path characters, at most 255 characters.
  def self.is_valid_filename?(name)
    text = name.to_s
    !text.empty? && text.length <= 255 && text !~ %r{[/\\:*?"<>|]}
  end

  # Nothing is saved as a thumbnail, and the window size is the editor's own.
  def self.save_thumbnail(_skp_filename, _img_filename)
    false
  end

  def self.resize_viewport(*_args)
    false
  end
end

module Sketchup
  # The model's axes (the sketch axes): an origin and three axes, which set changes. Held Ruby-side.
  class Axes
    attr_reader :origin, :xaxis, :yaxis, :zaxis

    def initialize
      @origin = Geom::Point3d.new(0, 0, 0)
      @xaxis = Geom::Vector3d.new(1, 0, 0)
      @yaxis = Geom::Vector3d.new(0, 1, 0)
      @zaxis = Geom::Vector3d.new(0, 0, 1)
    end

    def axes
      [@xaxis, @yaxis, @zaxis]
    end

    def set(origin, xaxis, yaxis, zaxis)
      @origin = Geom::Point3d.new(*Rodeo.xyz_of(origin))
      @xaxis = Geom::Vector3d.new(*Rodeo.xyz_of(xaxis))
      @yaxis = Geom::Vector3d.new(*Rodeo.xyz_of(yaxis))
      @zaxis = Geom::Vector3d.new(*Rodeo.xyz_of(zaxis))
      self
    end

    def to_a
      [@origin, @xaxis, @yaxis, @zaxis]
    end

    def transformation
      Geom::Transformation.axes(@origin, @xaxis, @yaxis, @zaxis)
    end

    # The ground plane of the axes: the plane through the origin with the z axis as its normal, as [a, b, c, d].
    def sketch_plane
      n = @zaxis.to_a
      o = @origin.to_a
      [n[0], n[1], n[2], -(n[0] * o[0] + n[1] * o[1] + n[2] * o[2])]
    end
  end

  # The base class a file importer subclasses: description, file_extension, id, supports_options?, do_options and
  # load_file are the subclass's. Sketchup.register_importer records it with the editor.
  class Importer
    ImportSuccess = 0
    ImportCanceled = 1
    ImportFail = 2
    ImportFileNotFound = 3
  end

  # The separators a locale uses; this editor's numbers are always written with a point and a comma.
  module RegionalSettings
    def self.decimal_separator
      "."
    end

    def self.list_separator
      ","
    end
  end

  def self.register_importer(importer)
    info = {
      "id" => (importer.id rescue nil).to_s,
      "description" => (importer.description rescue nil).to_s,
      "extension" => (importer.file_extension rescue nil).to_s,
    }
    (Rodeo.importers << importer)
    Rodeo::Host.call(:importer_register, info)
    true
  end
end

module Rodeo
  # The importers extensions registered this session (kept so they are not collected).
  def self.importers
    @importers ||= []
  end
end
