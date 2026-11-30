# Scenes (Sketchup::Pages, Page), styles, the rendering and shadow settings, the drawing's options
# (Sketchup::OptionsManager, OptionsProvider) and the component definitions list. Pages, styles
# settings and the other providers are kept in Ruby for the session and shown nowhere yet. The
# UnitsOptions are read from the drawing's units through Rodeo::Host.call(:units).

module Sketchup
  class Page
    include Comparable
    include Rodeo::Attributes

    attr_reader :name

    def initialize(name, flags)
      @name = name
      @flags = flags
      @label = name
      @description = ""
      @transition_time = 1.0
      @delay_time = 0.0
    end

    def label
      @label
    end

    def label=(value)
      @label = value.to_s
    end

    def description
      @description
    end

    def description=(value)
      @description = value.to_s
    end

    def transition_time
      @transition_time
    end

    def transition_time=(seconds)
      @transition_time = Float(seconds)
    end

    def delay_time
      @delay_time
    end

    def delay_time=(seconds)
      @delay_time = Float(seconds)
    end

    # Rodeo has no camera saved in a scene yet.
    def camera
      nil
    end

    # Takes the flags a scene keeps: which parts of the drawing it stores.
    def update(flags = Pages::PAGE_USE_ALL)
      @flags = flags.to_i
      Rodeo::Observers.fire(:pages, nil, :onContentsModified, Sketchup.active_model.pages)
      true
    end

    def use_camera?
      @flags & Pages::PAGE_USE_CAMERA != 0
    end

    def use_hidden_objects?
      @flags & Pages::PAGE_USE_HIDDEN_OBJECTS != 0
    end

    def use_hidden_layers?
      @flags & Pages::PAGE_USE_HIDDEN_LAYERS != 0
    end

    def use_active_layers?
      @flags & Pages::PAGE_USE_ACTIVE_LAYERS != 0
    end

    def use_style?
      @flags & Pages::PAGE_USE_STYLE != 0
    end

    def use_shadow_info?
      @flags & Pages::PAGE_USE_SHADOW_INFO != 0
    end

    def use_rendering_options?
      @flags & Pages::PAGE_USE_RENDERING_OPTIONS != 0
    end

    def use_axes?
      @flags & Pages::PAGE_USE_AXES != 0
    end

    def <=>(other)
      return nil unless other.is_a?(Page)
      name <=> other.name
    end

    def ==(other)
      other.is_a?(Page) && other.equal?(self)
    end
  end

  class Pages
    include Enumerable

    # The flag bits a page stores. The numbers are this plug-in layer's own: SketchUp's are not checked.
    PAGE_USE_CAMERA = 1
    PAGE_USE_HIDDEN_OBJECTS = 2
    PAGE_USE_HIDDEN_LAYERS = 4
    PAGE_USE_ACTIVE_LAYERS = 8
    PAGE_USE_STYLE = 16
    PAGE_USE_SHADOW_INFO = 32
    PAGE_USE_RENDERING_OPTIONS = 64
    PAGE_USE_AXES = 128
    PAGE_USE_ALL = 255

    def initialize
      @list = []
      @selected = nil
    end

    def add(name = nil, flags = PAGE_USE_ALL, index = size)
      page = Page.new(unique_name(name.nil? ? "Scene #{size + 1}" : name.to_s), flags.to_i)
      @list.insert([[index.to_i, 0].max, size].min, page)
      Rodeo::Observers.fire(:pages, nil, :onElementAdded, self, page)
      page
    end

    def [](index_or_name)
      case index_or_name
      when Integer then @list[index_or_name]
      when String, Symbol then @list.find { |p| p.name == index_or_name.to_s }
      else raise TypeError, "#{index_or_name.inspect} is not an index or a name"
      end
    end

    def each(&block)
      return enum_for(:each) unless block
      @list.each(&block)
      self
    end

    def count
      @list.length
    end
    alias length count
    alias size count

    def erase(page)
      return nil unless @list.any? { |p| p.equal?(page) }
      @list.reject! { |p| p.equal?(page) }
      @selected = nil if @selected.equal?(page)
      Rodeo::Observers.fire(:pages, nil, :onContentsModified, self)
      nil
    end

    def selected_page
      @selected
    end

    def selected_page=(page)
      return @selected = nil if page.nil?
      raise ArgumentError, "that page is not in this model" unless @list.any? { |p| p.equal?(page) }
      @selected = page
    end

    # Scenes are not played in the editor yet, so this does nothing.
    def show_frame_at(_seconds)
      nil
    end

    def unique_name(base)
      taken = @list.map(&:name)
      return base unless taken.include?(base)
      n = 1
      n += 1 while taken.include?("#{base}#{n}")
      "#{base}#{n}"
    end

    def add_observer(observer)
      Rodeo::Observers.add(:pages, nil, observer)
    end

    def remove_observer(observer)
      Rodeo::Observers.remove(:pages, nil, observer)
    end
  end

  # The one style of the drawing. Styles are not applied to the drawing yet.
  class Style
    attr_reader :name

    def initialize(name = nil)
      @name = name
      @description = ""
    end

    def description
      @description
    end

    def description=(value)
      @description = value.to_s
    end

    def ==(other)
      other.is_a?(Style) && other.equal?(self)
    end
  end

  class Styles
    include Enumerable

    # SketchUp applies the edits to the selected style; nothing here draws from a style, so this only reports success.
    def update_selected_style
      true
    end

    def initialize
      @list = [Style.new("Default Style")]
      @selected = @list.first
    end

    def active_style
      @selected
    end

    def selected_style
      @selected
    end

    def selected_style=(style)
      raise ArgumentError, "that style is not in this model" unless @list.any? { |s| s.equal?(style) }
      @selected = style
    end

    def [](arg)
      case arg
      when Integer then @list[arg]
      when String, Symbol then @list.find { |s| s.name == arg.to_s }
      else raise TypeError, "#{arg.inspect} is not an index or a name"
      end
    end

    def each(&block)
      return enum_for(:each) unless block
      @list.each(&block)
      self
    end

    def count
      @list.length
    end
    alias length count
    alias size count

    # Styles can't be added yet: the drawing has its one style.
    def add_style(*_args)
      false
    end

    def remove_style(_style)
      false
    end

    def purge_unused
      0
    end
  end

  # Rendering settings with SketchUp's keys. The starting values are this plug-in layer's own choices
  # (SketchUp's were not checked); the values are kept, not drawn with.
  class RenderingOptions
    include Enumerable

    COLOUR_KEYS = %w[AmbientOcclusionColor BackgroundColor BandColor ConstructionColor FaceBackColor FaceFrontColor FogColor ForegroundColor GroundColor HighlightColor HorizonColor LockedColor SectionActiveColor SectionDefaultCutColor SectionDefaultFillColor SectionInactiveColor SkyColor].freeze
    FLAG_KEYS = %w[AmbientOcclusion DisplayColorByLayer DisplayDims DisplayFog DisplayInstanceAxes DisplaySectionCuts DisplaySectionPlanes DisplaySketchAxes DisplayText DisplayWatermarks DrawBackEdges DrawDepthQue DrawGround DrawHidden DrawHorizon DrawLineEnds DrawProfilesOnly DrawSilhouettes DrawUnderground ExtendLines FogUseBkColor HideConstructionGeometry InactiveHidden InstanceHidden JitterEdges ModelTransparency ROPDrawHiddenGeometry ROPDrawHiddenObjects SectionCutDrawEdges SectionCutFilled ShowViewName Texture TransparencySort].freeze
    NUMBER_KEYS = %w[AmbientOcclusionDistance AmbientOcclusionIntensity AmbientOcclusionMultiplier DepthQueWidth EdgeColorMode EdgeDisplayMode EdgeType FaceColorMode FogEndDist FogStartDist GroundTransparency InactiveFade InstanceFade LineEndWidth LineExtension MaterialTransparency RenderMode SectionCutWidth SilhouetteWidth].freeze

    def initialize
      @values = {}
      COLOUR_KEYS.each { |k| @values[k] = Sketchup::Color.new(0xc0c0c0) }
      @values["BackgroundColor"] = Sketchup::Color.new(0xffffff)
      @values["ForegroundColor"] = Sketchup::Color.new(0x000000)
      @values["FaceFrontColor"] = Sketchup::Color.new(0xffffff)
      FLAG_KEYS.each { |k| @values[k] = false }
      %w[DisplayDims DisplayInstanceAxes DisplaySketchAxes DisplaySectionCuts DisplayText DisplayWatermarks DrawGround DrawHorizon DrawSilhouettes SectionCutDrawEdges SectionCutFilled TransparencySort Texture FogUseBkColor].each { |k| @values[k] = true }
      NUMBER_KEYS.each { |k| @values[k] = 0.0 }
      @values["RenderMode"] = 0
      @values["EdgeColorMode"] = 0
      @values["FaceColorMode"] = 0
      @values["EdgeDisplayMode"] = 0
      @values["EdgeType"] = 1.0
      @values["LineEndWidth"] = 1.0
      @values["SilhouetteWidth"] = 1.0
      @values["SectionCutWidth"] = 1.0
      @values["FogEndDist"] = 1.0
      @values["InactiveFade"] = 0.5
      @values["InstanceFade"] = 0.5
      @values["AmbientOcclusionDistance"] = 1.0
      @values["AmbientOcclusionIntensity"] = 0.5
      @values["AmbientOcclusionMultiplier"] = 1.0
      @values["DepthQueWidth"] = 1.0
    end

    # The value under a key, nil when there is no such key.
    def [](key)
      @values[key.to_s]
    end

    # Only SketchUp's keys can be set.
    def []=(key, value)
      name = key.to_s
      raise KeyError, "#{name} is not a rendering option" unless @values.key?(name)
      @values[name] = value
    end

    def keys
      @values.keys
    end

    def each(&block)
      return enum_for(:each) unless block
      @values.each(&block)
      self
    end

    def count
      @values.length
    end
    alias length count
    alias size count
  end

  # The shadow settings of the drawing. Times and the sun's position are not worked out yet: the
  # values are kept as set.
  class ShadowInfo
    include Enumerable

    DEFAULTS = {
      "City" => "", "Country" => "", "DaylightSavings" => false, "DayOfYear" => 172, "Dark" => 20, "Light" => 60,
      "DisplayNorth" => false, "DisplayOnAllFaces" => true, "DisplayOnGroundPlane" => true, "DisplayShadows" => false,
      "EdgesCastShadows" => false, "Latitude" => 0.0, "Longitude" => 0.0, "NorthAngle" => 0.0, "ShadowTime" => 12.0,
      "TZOffset" => 0.0, "UseSunForAllShading" => false,
    }.freeze

    def initialize
      @values = DEFAULTS.dup
    end

    # Unknown keys raise KeyError, as SketchUp's do. SunDirection is worked out from the date, the time and the
    # latitude (the sun's position, with no north angle): a unit vector towards the sun, Z up.
    def [](key)
      name = key.to_s
      return sun_direction if name == "SunDirection"
      raise KeyError, "#{name} is not a shadow setting" unless @values.key?(name)
      @values[name]
    end

    def sun_direction
      lat = @values["Latitude"].to_f * Math::PI / 180
      decl = 23.45 * Math::PI / 180 * Math.sin(2 * Math::PI / 365 * (@values["DayOfYear"].to_f - 81))
      hour_angle = 15.0 * (@values["ShadowTime"].to_f - 12.0) * Math::PI / 180
      x = -Math.cos(decl) * Math.sin(hour_angle)
      y = Math.cos(lat) * Math.sin(decl) - Math.sin(lat) * Math.cos(decl) * Math.cos(hour_angle)
      z = Math.cos(lat) * Math.cos(decl) * Math.cos(hour_angle) + Math.sin(lat) * Math.sin(decl)
      Geom::Vector3d.new(x, y, z)
    end

    def []=(key, value)
      name = key.to_s
      raise KeyError, "#{name} is not a shadow setting" unless DEFAULTS.key?(name)
      @values[name] = value
    end

    def keys
      @values.keys
    end

    def each(&block)
      return enum_for(:each) unless block
      @values.each(&block)
      self
    end

    def count
      @values.length
    end
    alias length count
    alias size count
  end

  # One named set of options: SketchUp's OptionsProvider. A provider given a block reads its values from
  # the block each time (UnitsOptions reads the drawing's units); the keys it locks can't be set.
  class OptionsProvider
    include Enumerable

    attr_reader :name

    def add_observer(observer)
      Rodeo::Observers.add(:options, self, observer)
    end

    def remove_observer(observer)
      Rodeo::Observers.remove(:options, self, observer)
    end

    def initialize(name, locked: [], &live)
      @name = name
      @stored = {}
      @locked = locked
      @live = live
    end

    def [](key)
      values[key.to_s]
    end

    def []=(key, value)
      raise ArgumentError, "#{key} is read from the drawing's units and can't be set here" if @locked.include?(key.to_s)
      @stored[key.to_s] = value
    end

    def keys
      values.keys
    end

    def each(&block)
      return enum_for(:each) unless block
      values.each(&block)
      self
    end

    def count
      values.length
    end
    alias length count
    alias size count

    private

    def values
      base = @live ? @live.call : {}
      base.merge(@stored)
    end
  end

  # SketchUp's unit codes for UnitsOptions "LengthUnit" (0 inches, 1 feet, 2 mm, 3 cm, 4 m). Kilometres
  # have no SketchUp code and are given as metres.
  UNITS_LENGTH_UNIT = { "in" => 0, "ft" => 1, "mm" => 2, "cm" => 3, "m" => 4, "km" => 4 }.freeze

  def self.units_options_values
    units = Rodeo::Host.call(:units)
    unit = units["unit"].to_s
    precision = defined?(Rodeo::DEFAULT_PRECISION) ? Rodeo::DEFAULT_PRECISION.fetch(unit, 3) : 3
    {
      "LengthUnit" => UNITS_LENGTH_UNIT.fetch(unit, 0),
      "LengthFormat" => units["architectural"] ? 1 : 0,
      "LengthPrecision" => precision,
      "AnglePrecision" => 0,
      "LengthSnapEnabled" => true,
      "SuppressUnitsDisplay" => false,
    }
  end

  class OptionsManager
    include Enumerable

    def initialize
      @providers = {
        "UnitsOptions" => OptionsProvider.new("UnitsOptions", locked: %w[LengthUnit LengthFormat]) { Sketchup.units_options_values },
        "PrintOptions" => OptionsProvider.new("PrintOptions"),
        "PageOptions" => OptionsProvider.new("PageOptions"),
        "SlideshowOptions" => OptionsProvider.new("SlideshowOptions"),
        "NamedOptions" => OptionsProvider.new("NamedOptions"),
      }
    end

    def [](name)
      @providers[name.to_s]
    end

    def each(&block)
      return enum_for(:each) unless block
      @providers.values.each(&block)
      self
    end

    def count
      @providers.length
    end
    alias length count
    alias size count
  end

  # The component definitions of the drawing (SketchUp's DefinitionList). One object per name.
  class DefinitionList
    include Enumerable

    def initialize
      @held = {}
    end

    # A new definition, named uniquely; it is held here until it has geometry.
    def add(name)
      definition = wrap(unique_name(name.to_s))
      Rodeo::Observers.fire(:definitions, nil, :onComponentAdded, self, definition)
      definition
    end

    def add_observer(observer)
      Rodeo::Observers.add(:definitions, nil, observer)
    end

    def remove_observer(observer)
      Rodeo::Observers.remove(:definitions, nil, observer)
    end

    def [](arg)
      case arg
      when Integer then names[arg] && wrap(names[arg])
      when String, Symbol then names.include?(arg.to_s) ? wrap(arg.to_s) : nil
      else raise TypeError, "#{arg.inspect} is not an index or a name"
      end
    end

    def each(&block)
      return enum_for(:each) unless block
      names.each { |n| block.call(wrap(n)) }
      self
    end

    def count
      names.length
    end
    alias length count
    alias size count

    def unique_name(name)
      taken = names
      return name unless taken.include?(name)
      n = 1
      n += 1 while taken.include?("#{name}#{n}")
      "#{name}#{n}"
    end

    # Nothing counts as unused yet, so nothing is purged.
    def purge_unused
      0
    end

    private

    # The drawing's symbols and the ones held here, each once.
    def names
      (Rodeo::Host.call(:blocks).map { |b| b["name"] } + @held.keys).uniq
    end

    def wrap(name)
      raise Rodeo::NotSupportedError, "the component definition class is not loaded" unless defined?(Sketchup::ComponentDefinition)
      @held[name] ||= Sketchup::ComponentDefinition.new(name)
    end
  end
end
