# Attribute dictionaries of the model itself, held in Ruby. String keys; a nil value deletes the key.
# (Rodeo::Attributes, below, is shared by Entity, Layer, Material, Page and ComponentDefinition.)
# The attribute dictionaries of an entity (SketchUp's Entity methods), held Ruby-side for each object. Entity,
# ComponentDefinition, Layer, Material and Page have them.
module Rodeo
  module Attributes
    def attribute_dictionaries
      @attributes && @attributes.length > 0 ? @attributes : nil
    end

    def attribute_dictionary(name, create = false)
      @attributes ||= Sketchup::AttributeDictionaries.new
      found = @attributes[name]
      return found if found

      create ? @attributes.add(name.to_s) : nil
    end

    def set_attribute(dictionary, key, value)
      attribute_dictionary(dictionary, true)[key.to_s] = value
    end

    def get_attribute(dictionary, key, default = nil)
      d = attribute_dictionary(dictionary)
      return default if d.nil? || !d.key?(key)

      d[key]
    end

    def delete_attribute(dictionary, key = nil)
      d = attribute_dictionary(dictionary)
      return nil if d.nil?

      if key.nil?
        @attributes.remove(dictionary.to_s)
        nil
      else
        d.delete(key)
      end
    end
  end
end

module Rodeo
  # The nearest face a ray meets among entities (and, through groups and instances, their entities), as
  # [distance, point, path] or nil. tr is the transformation of the groups above (nil for none).
  def self.ray_first(ents, path, tr, o, d, best)
    ents.to_a.each do |e|
      if e.is_a?(Sketchup::Face)
        m = tr ? matrix(tr) : nil
        pts = e.points.map { |p| m ? apply(m, p) : p }
        next if pts.length < 3

        n = vunit(newell(pts))
        triangulate(pts, n).each do |tri|
          t, point = ray_tri(o, d, pts[tri[0]], pts[tri[1]], pts[tri[2]])
          next if t.nil? || (best && best[0] <= t)

          best = [t, point, path + [e]]
        end
      elsif e.is_a?(Sketchup::Group)
        child = e.respond_to?(:transformation) ? e.transformation : nil
        child_tr = tr && child ? tr * child : (child || tr)
        best = ray_first(e.entities, path + [e], child_tr, o, d, best)
      end
    end
    best
  end

  # Möller-Trumbore: the distance along d and the point where the ray from o meets triangle abc, or nil.
  def self.ray_tri(o, d, a, b, c)
    e1 = vsub(b, a)
    e2 = vsub(c, a)
    p = vcross(d, e2)
    det = vdot(e1, p)
    return nil if det.abs < 1e-12

    inv = 1.0 / det
    s = vsub(o, a)
    u = vdot(s, p) * inv
    return nil if u.negative? || u > 1
    q = vcross(s, e1)
    v = vdot(d, q) * inv
    return nil if v.negative? || u + v > 1
    t = vdot(e2, q) * inv
    return nil if t.negative?

    [t, vadd(o, vscale(d, t))]
  end

  module DictionaryBehaviour
    include Enumerable

    def [](key)
      (@values ||= {})[key.to_s]
    end

    def []=(key, value)
      values = (@values ||= {})
      if value.nil?
        values.delete(key.to_s)
      else
        values[key.to_s] = value
      end
      value
    end

    def has_key?(key)
      (@values ||= {}).key?(key.to_s)
    end
    alias key? has_key?
    alias include? has_key?

    def delete_key(key)
      (@values ||= {}).delete(key.to_s)
    end

    def keys
      (@values ||= {}).keys
    end

    def values
      (@values ||= {}).values
    end

    def each(&block)
      return enum_for(:each) unless block
      (@values ||= {}).each(&block)
      self
    end

    def length
      (@values ||= {}).length
    end
    alias size length
    alias count length
  end

  # SketchUp's AttributeDictionary is used instead when the entities side defines it.
  class ModelDictionary
    include DictionaryBehaviour
    attr_reader :name

    def initialize(name)
      @name = name.to_s
      @values = {}
    end
  end
end

module Sketchup
  def self.active_model
    @active_model ||= Model.new
  end

  class Model
    def initialize
      @operation_marks = []
      @dictionaries = {}
      @description = ""
    end

    # ---- the parts of the model --------------------------------------------------------------------

    def entities
      @entities ||= Entities.new(nil)
    end

    # The entities being edited: those of the innermost group or instance on the active path, else the model's.
    def active_entities
      path = @active_path
      path && !path.empty? ? path.last.entities : entities
    end

    def selection
      @selection ||= Selection.new(self)
    end

    def layers
      @layers ||= Layers.new
    end

    def tags
      layers
    end

    def active_layer
      index = Rodeo::Host.call(:layer_current)
      index.nil? ? nil : Layer.for_index(index)
    end

    def active_layer=(layer)
      raise TypeError, "#{layer.inspect} is not a layer" unless layer.is_a?(Layer)
      raise ArgumentError, "that layer has been removed" if layer.deleted?
      Rodeo::Host.call(:layer_current_set, layer.index)
      Rodeo::Observers.fire(:layers, nil, :onCurrentLayerChanged, layers, layer)
      layer
    end

    def materials
      @materials ||= Materials.new
    end

    def definitions
      @definitions ||= DefinitionList.new
    end

    def pages
      @pages ||= Pages.new
    end

    def styles
      @styles ||= Styles.new
    end

    def options
      @options ||= OptionsManager.new
    end

    def rendering_options
      @rendering_options ||= RenderingOptions.new
    end

    def shadow_info
      @shadow_info ||= ShadowInfo.new
    end

    def active_path
      @active_path && !@active_path.empty? ? @active_path.dup : nil
    end

    # Enters the groups and instances of the path for editing, outermost first; nil or [] leaves them all.
    def active_path=(path)
      list = path.nil? ? [] : Array(path)
      list.each do |e|
        raise TypeError, "#{e.class} is not a group or a component instance" unless e.is_a?(Sketchup::Group)
      end
      @active_path = list
      Rodeo::Observers.fire(:model, self, :onActivePathChanged, self)
      list
    end

    def active_view
      @active_view ||= defined?(Sketchup::View) ? Sketchup::View.new : Rodeo::ViewStub.new
    end

    def tools
      @tools ||= Sketchup::Tools.new
    end

    # The tool is pushed on the tool stack, as SketchUp's Tools#push_tool does.
    def select_tool(tool)
      tools.push_tool(tool)
    end

    def close_active
      false
    end

    # A model is not closed from an extension (SketchUp answers false too).
    def close(*_args)
      false
    end

    # The transformation an edited group or component is shown with: none here, so the identity.
    def edit_transform
      Geom::Transformation.new
    end

    def axes
      @axes ||= Sketchup::Axes.new
    end

    # The first face a ray hits, as [point, path] (the path: the groups it is in, then the face), or nil. The ray is an
    # origin and a direction, in inches. Tests the faces of the model's entities and of the groups and instances in them,
    # as the drawing has them (a mesh is its triangles). The wysiwyg flag is not used: hidden faces are tested too.
    def raytest(ray, _wysiwyg = true)
      origin = Rodeo.xyz_of(ray[0])
      dir = Rodeo.xyz_of(ray[1])
      raise ArgumentError, "the ray has no direction" if Rodeo.len3(dir) < 1e-12

      hit = Rodeo.ray_first(entities, [], nil, origin, dir, nil)
      hit && [Geom::Point3d.new(*hit[1]), hit[2]]
    end

    # ---- the document ------------------------------------------------------------------------------

    def title
      base = name.sub(/\.skp\z/i, "")
      base.empty? ? "Untitled" : base
    end

    def name
      @name || Rodeo::Host.call(:document)["name"].to_s
    end

    def name=(value)
      @name = value.to_s
    end

    def path
      Rodeo::Host.call(:document)["path"].to_s
    end

    def modified?
      Rodeo::Host.call(:document)["modified"] == true
    end

    def description
      @description
    end

    def description=(value)
      @description = value.to_s
    end

    def guid
      @guid ||= format("%08x-%04x-%04x-%04x-%012x", rand(2**32), rand(2**16), rand(2**12) | 0x4000, rand(2**14) | 0x8000, rand(2**48))
    end

    def valid?
      true
    end

    def georeferenced?
      false
    end

    def get_product_family
      0
    end

    def mipmapping?
      false
    end

    # Saving, exporting and importing are the editor's own: they do nothing here and say so with false.
    def save(*_args)
      false
    end

    def save_as(*_args)
      false
    end

    def save_copy(*_args)
      false
    end

    def export(*_args)
      false
    end

    def import(*_args)
      false
    end

    # The extents of everything in the drawing: a Geom::BoundingBox (empty when there is nothing).
    def bounds
      raise Rodeo::NotSupportedError, "Geom::BoundingBox is not loaded" unless defined?(Geom::BoundingBox)
      box = Geom::BoundingBox.new
      extent = Rodeo::Host.call(:bounds)
      if extent
        box.add(Geom::Point3d.new(*extent[0, 3].map { |v| Rodeo.to_inch(v) }))
        box.add(Geom::Point3d.new(*extent[3, 3].map { |v| Rodeo.to_inch(v) }))
      end
      box
    end

    def number_faces
      Rodeo::Host.call(:faces_count).to_i
    end

    # ---- operations (undo) -------------------------------------------------------------------------
    # Only the outermost pair makes an undo step: the editor is asked to begin at the first start and to
    # end at the matching outermost commit. Each level keeps its own mark, so an inner abort takes back
    # only what that inner operation changed.

    def start_operation(_name = "", _disable_ui = false, _next_transparent = false, _transparent = false)
      @operation_marks.push(Rodeo::Host.call(:undo_begin))
      Rodeo::Observers.fire(:model, self, :onTransactionStart, self)
      true
    end

    def commit_operation
      return false if @operation_marks.empty?
      Rodeo.flush if Rodeo.respond_to?(:flush)
      mark = @operation_marks.pop
      Rodeo::Host.call(:undo_end, mark) if @operation_marks.empty?
      Rodeo::Observers.fire(:model, self, :onTransactionCommit, self)
      true
    end

    def abort_operation
      return false if @operation_marks.empty?
      mark = @operation_marks.pop
      Rodeo::Host.call(:undo_abort, mark)
      Rodeo::Observers.fire(:model, self, :onTransactionAbort, self)
      true
    end

    # ---- attribute dictionaries --------------------------------------------------------------------

    def attribute_dictionaries
      @dictionaries.values
    end

    def attribute_dictionary(name, create = false)
      key = name.to_s
      return @dictionaries[key] if @dictionaries.key?(key)
      return nil unless create
      @dictionaries[key] = if defined?(Sketchup::AttributeDictionary)
        Sketchup::AttributeDictionary.new(key)
      else
        Rodeo::ModelDictionary.new(key)
      end
    end

    def get_attribute(dictname, key, defaultvalue = nil)
      dict = attribute_dictionary(dictname)
      value = dict && dict[key]
      value.nil? ? defaultvalue : value
    end

    def set_attribute(dictname, key, value)
      attribute_dictionary(dictname, true)[key] = value
      value
    end

    def delete_attribute(dictname, key = nil)
      dict = attribute_dictionary(dictname)
      return nil unless dict
      return @dictionaries.delete(dictname.to_s) if key.nil?

      dict.delete_key(key)
    end

    # ---- observers (fired by the model's own transactions; see Rodeo::Observers) ----------------

    def add_observer(observer)
      Rodeo::Observers.add(:model, self, observer)
    end

    def remove_observer(observer)
      Rodeo::Observers.remove(:model, self, observer)
    end
  end
end
