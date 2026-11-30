# Sketchup::Selection (the editor's selection, read and set through Rodeo::Host) and Sketchup::Layers /
# Sketchup::Layer (the drawing's classes: SketchUp's layers, or tags, are Rodeo's classes). A layer
# object is one per class: the same class always gives the same Ruby object.

module Sketchup
  # The selection in front. Every read asks the editor, so it is always the current one.
  class Selection
    include Enumerable

    def initialize(model)
      @model = model
    end

    def model
      @model
    end

    def add(*args)
      given = entity_ids(args)
      before = current_ids
      set_ids(before | given)
      fire_each(:onSelectionAdded, given.uniq - before)
      self
    end

    def remove(*args)
      drop = entity_ids(args)
      before = current_ids
      set_ids(before.reject { |id| drop.include?(id) })
      fire_each(:onSelectionRemoved, before & drop)
      self
    end

    def toggle(*args)
      ids = current_ids
      added = []
      removed = []
      entity_ids(args).uniq.each do |id|
        if ids.include?(id)
          ids.delete(id)
          removed << id
        else
          ids << id
          added << id
        end
      end
      set_ids(ids)
      fire_each(:onSelectionAdded, added)
      fire_each(:onSelectionRemoved, removed)
      self
    end

    def clear
      had = !current_ids.empty?
      set_ids([])
      Rodeo::Observers.fire(:selection, nil, :onSelectionCleared, self) if had
      self
    end

    def contains?(entity)
      current_ids.include?(entity_ids([entity]).first)
    end
    alias include? contains?

    def each(&block)
      return enum_for(:each) unless block
      entities.each(&block)
      self
    end

    def [](index)
      entities[index]
    end

    def at(index)
      entities[index]
    end

    def first
      entities.first
    end

    def count(*_args)
      current_ids.length
    end
    alias length count
    alias size count
    alias nitems count

    def empty?
      current_ids.empty?
    end

    def to_a
      entities
    end

    # Takes the first entity out of the selection and gives it back.
    def shift
      first = entities.first
      remove(first) if first
      first
    end

    # One curve (an arc, circle or ellipse) and nothing else. 3D curves are drawn as many-sided lines
    # here, so they are not reported as curves.
    def is_curve?
      kinds = descriptors.map { |d| d["kind"] }
      kinds.length == 1 && %w[arc circle ellipse].include?(kinds.first)
    end

    # One closed 3D polygon (a face) and nothing else.
    def is_surface?
      list = descriptors
      list.length == 1 && list.first["kind"] == "poly3d" && list.first["closed"] == true
    end

    def single_object?
      current_ids.length == 1
    end

    # Selects every top-level object on the active design layer that is not selected now.
    def invert
      now = current_ids
      all = Rodeo::Host.call(:active_ids)
      set_ids(all.reject { |id| now.include?(id) })
      Rodeo::Observers.fire(:selection, nil, :onSelectionBulkChange, self)
      self
    end

    def add_observer(observer)
      Rodeo::Observers.add(:selection, nil, observer)
    end

    def remove_observer(observer)
      Rodeo::Observers.remove(:selection, nil, observer)
    end

    private

    # SelectionObserver's onSelectionAdded / onSelectionRemoved, once per entity the ids give. Nothing is
    # done when no observer is registered; an error in an observer is reported and does not stop the change.
    def fire_each(method, ids)
      return if ids.empty? || Rodeo::Observers.count(:selection).zero?
      ids.each do |id|
        Selection.expand(id).each { |entity| Rodeo::Observers.fire(:selection, nil, method, self, entity) }
      rescue StandardError => e
        Rodeo.report(e)
      end
    end

    def descriptors
      Rodeo::Host.call(:selection)
    end

    def current_ids
      descriptors.map { |d| d["id"] }
    end

    def set_ids(ids)
      Rodeo::Host.call(:selection_set, ids)
    end

    # The Ruby objects for the selected drawing objects, made the way the entities side makes them for a list.
    def entities
      current_ids.flat_map { |id| Selection.expand(id) }
    end

    def self.expand(id)
      raise Rodeo::NotSupportedError, "the entities side is not loaded" unless Rodeo.respond_to?(:expand)
      record = Rodeo::Host.call(:ent, id)
      record ? Rodeo.expand(record, Sketchup.active_model.entities) : []
    end

    def entity_ids(args)
      args.flatten.map do |item|
        raise TypeError, "#{item.inspect} is not a Sketchup::Entity" unless item.is_a?(Sketchup::Entity)
        item.respond_to?(:drawing_id) ? item.drawing_id : item.rodeo_id
      end
    end
  end

  # One class of the drawing. Its state is read from the editor each time it is asked.
  class Layer
    include Comparable
    include Rodeo::Attributes
    @registry = {}
    @page_behaviors = {}

    class << self
      attr_reader :registry, :page_behaviors

      # The one Layer object for a class index.
      def for_index(index)
        @registry[index] ||= new(index)
      end
    end

    attr_reader :index

    def initialize(index)
      @index = index
    end

    def row
      Rodeo::Host.call(:layers).find { |r| r["index"] == @index }
    end

    def deleted?
      row.nil?
    end

    def name
      found = row
      raise ArgumentError, "that layer has been removed" if found.nil?
      found["name"] == "None" ? "Layer0" : found["name"]
    end
    alias display_name name

    def name=(value)
      text = value.to_s
      raise ArgumentError, "layer name can't be empty" if text.empty?
      Rodeo::Host.call(:layer_set, @index, { "rename" => text })
      changed
      text
    end

    def visible?
      found = row
      raise ArgumentError, "that layer has been removed" if found.nil?
      found["visible"] == true
    end

    def visible=(value)
      Rodeo::Host.call(:layer_set, @index, { "visible" => value ? true : false })
      changed
      value
    end

    # The layer's colour, black when it has no pen colour.
    def color
      Rodeo.color_from_css(row&.fetch("pen", nil) || "#000000")
    end

    def color=(value)
      css = Rodeo.css(Sketchup::Color.new(value))
      Rodeo::Host.call(:layer_set, @index, { "pen" => css })
      changed
      value
    end

    def page_behavior
      Layer.page_behaviors.fetch(@index, 0)
    end

    def page_behavior=(value)
      Layer.page_behaviors[@index] = value.to_i
    end

    # Layer folders are not in Rodeo, so every layer is at the top.
    def folder
      nil
    end

    # Rodeo has no line styles to give: nil.
    def line_style
      nil
    end

    def ==(other)
      other.is_a?(Layer) && other.index == @index
    end

    # LayersObserver's onLayerChanged, for this layer.
    def changed
      Rodeo::Observers.fire(:layers, nil, :onLayerChanged, Sketchup.active_model.layers, self)
    end

    def <=>(other)
      return nil unless other.is_a?(Layer)
      name.casecmp(other.name)
    end

    def hash
      @index.hash
    end

    def eql?(other)
      self == other
    end
  end

  class Layers
    include Enumerable

    def initialize
      @unique_taken = []
    end

    def count
      rows.length
    end
    alias length count
    alias size count

    def each(&block)
      return enum_for(:each) unless block
      rows.each { |r| block.call(Layer.for_index(r["index"])) }
      self
    end

    # By position (layers[0] is the default layer, Rodeo's "None") or by name. "Layer0" and "Untagged"
    # both answer the default layer.
    def [](index_or_name)
      case index_or_name
      when Integer
        r = rows[index_or_name]
        r && Layer.for_index(r["index"])
      when String, Symbol
        wanted = index_or_name.to_s
        wanted = "None" if wanted == "Layer0" || wanted == "Untagged"
        r = rows.find { |row| row["name"].casecmp?(wanted) }
        r && Layer.for_index(r["index"])
      else
        raise TypeError, "#{index_or_name.inspect} is not an index or a name"
      end
    end

    def at(index_or_name)
      self[index_or_name]
    end

    # A layer of this name, made if there is none. An existing one is given back, not a second copy.
    def add(name = nil)
      text = name.nil? ? unique_name("Layer") : name.to_s
      raise ArgumentError, "layer name can't be empty" if text.empty?
      before = rows.map { |r| r["index"] }
      layer = Layer.for_index(Rodeo::Host.call(:layer_ensure, text))
      Rodeo::Observers.fire(:layers, nil, :onLayerAdded, self, layer) unless before.include?(layer.index)
      layer
    end

    # A name no layer has: the base name, then the base name with the lowest number that is free after it.
    def unique_name(base = "Layer")
      taken = rows.map { |r| r["name"].downcase }
      return base unless taken.include?(base.to_s.downcase)
      n = 1
      n += 1 while taken.include?("#{base} #{n}".downcase)
      "#{base} #{n}"
    end

    # Layers are not removed by plug-ins here yet (Rodeo's classes are kept), so nothing is purged.
    def purge_unused
      0
    end

    def add_observer(observer)
      Rodeo::Observers.add(:layers, nil, observer)
    end

    def remove_observer(observer)
      Rodeo::Observers.remove(:layers, nil, observer)
    end

    private

    def rows
      Rodeo::Host.call(:layers)
    end
  end
end
