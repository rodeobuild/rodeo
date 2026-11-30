# Sketchup::Materials and Sketchup::Material. Rodeo has no named materials yet, so these live in Ruby for
# the session and act through colours: a material's colour is what Rodeo.material_css gives the entities
# side for `material=`. A texture's file path is kept, but nothing is shown with it.

module Rodeo
  # The "#rrggbb" of a colour given as a Sketchup::Color, a colour name or number, or an array of
  # red, green and blue. Nil for anything else.
  def self.css_of_colour(value)
    return nil if value.nil?
    color = value.is_a?(Sketchup::Color) ? value : Sketchup::Color.new(value)
    css(color)
  rescue ArgumentError, TypeError
    nil
  end

  # The "#rrggbb" a material, a colour or a material's name gives, or nil. A "#rrggbb" text is itself.
  def self.material_css(value)
    case value
    when Sketchup::Material then value.css
    when String
      found = Sketchup.active_model.materials[value]
      return found.css if found
      value.match?(/\A#\h{6}\z/) ? value.downcase : nil
    when nil then nil
    else css_of_colour(value)
    end
  end
end

module Sketchup
  class Materials
    include Enumerable

    def initialize
      @list = []
      @current = nil
    end

    def add(name)
      material = Material.new(unique_name(name.to_s))
      @list << material
      Rodeo::Observers.fire(:materials, nil, :onMaterialAdd, self, material)
      material
    end

    # By position or by name (exact).
    def [](arg)
      case arg
      when Integer then @list[arg]
      when String, Symbol then @list.find { |m| m.name == arg.to_s }
      else raise TypeError, "#{arg.inspect} is not an index or a name"
      end
    end

    def at(arg)
      self[arg]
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

    def current
      @current
    end

    def current=(material)
      raise TypeError, "#{material.inspect} is not a material" unless material.nil? || material.is_a?(Material)
      @current = material
      Rodeo::Observers.fire(:materials, nil, :onMaterialSetCurrent, self, material)
      material
    end

    def remove(material)
      return false unless @list.any? { |m| m.equal?(material) }
      @list.reject! { |m| m.equal?(material) }
      @current = nil if @current.equal?(material)
      Rodeo::Observers.fire(:materials, nil, :onMaterialRemove, self, material)
      true
    end

    # Nothing counts as used yet (no material is tracked on drawing objects), so nothing is purged.
    def purge_unused
      0
    end

    # The name, or the name with the lowest number after it that no material has.
    def unique_name(name)
      taken = @list.map(&:name)
      return name unless taken.include?(name)
      n = 1
      n += 1 while taken.include?("#{name}#{n}")
      "#{name}#{n}"
    end

    def add_observer(observer)
      Rodeo::Observers.add(:materials, nil, observer)
    end

    def remove_observer(observer)
      Rodeo::Observers.remove(:materials, nil, observer)
    end
  end

  class Material
    include Comparable
    include Rodeo::Attributes

    attr_reader :name

    def initialize(name)
      @name = name
      @css = "#ffffff"
      @alpha = 1.0
      @texture = nil
    end

    def name=(value)
      text = value.to_s
      raise ArgumentError, "material name can't be empty" if text.empty?
      @name = text
      changed
    end

    def display_name
      @name
    end

    # The colour as "#rrggbb" for the entities side.
    def css
      @css
    end

    def color
      Rodeo.color_from_css(@css)
    end

    def color=(value)
      css = Rodeo.css_of_colour(value)
      raise ArgumentError, "#{value.inspect} is not a colour" unless css
      @css = css
      changed
      value
    end

    def alpha
      @alpha
    end

    def alpha=(value)
      number = Float(value)
      raise ArgumentError, "alpha must be between 0.0 and 1.0" unless number.between?(0.0, 1.0)
      @alpha = number
      changed
      value
    end

    def use_alpha?
      @alpha < 1.0
    end

    # The file path of the texture, or nil. Nothing is drawn with it yet.
    def texture
      @texture
    end

    def texture=(arg)
      raise TypeError, "a texture is given as a file path" unless arg.is_a?(String)
      @texture = arg
      changed
      arg
    end

    # MaterialsObserver's onMaterialChange, for this material.
    def changed
      Rodeo::Observers.fire(:materials, nil, :onMaterialChange, Sketchup.active_model.materials, self)
    end

    # 0 for a colour and 1 for a texture, as SketchUp numbers a material's kind here.
    def materialType
      @texture ? 1 : 0
    end

    def colorize_type
      0
    end

    def colorize_deltas
      [0.0, 0.0, 0.0, 0.0]
    end

    def write_thumbnail(_path, _max_size)
      false
    end

    def <=>(other)
      return nil unless other.is_a?(Material)
      name <=> other.name
    end

    def ==(other)
      other.is_a?(Material) && other.equal?(self)
    end
  end
end
