# Groups, component instances and definitions, and the other kinds of drawing object (text,
# construction points and lines, images). A Rodeo group can only be made from existing objects, so a
# group made with entities.add_group is a list of members until it is sealed: Rodeo.flush (or any
# read of its entities) makes the drawing group. Members added to a group are drawn at the top
# level first and listed in the group until then.

module Sketchup
  # A group of drawing objects. Its entities are its members; its own transformation is always the
  # identity, since a Rodeo group holds world coordinates. Ruby-made groups start pending (no id).
  class Group < Drawingelement
    attr_reader :rodeo_id

    # The group becomes an instance of a new component definition that holds its faces and edges (SketchUp returns the
    # instance). The members are copied into the definition, the group is erased, and the instance is drawn in its place
    # with the group's transformation.
    def to_component
      raise ArgumentError, "a solid can't be made into a component" if @solid

      defn = ComponentDefinition.new(name)
      entities.to_a.each do |e|
        if e.is_a?(Face)
          defn.entities.__make(e.points, true)
        elsif e.is_a?(Edge)
          defn.entities.__make([e.start.position_inch, e.end.position_inch], false)
        end
      end
      tr = transformation
      ents = __container
      erase!
      ents.add_instance(defn, tr)
    end

    def initialize(rodeo_id, ents = nil, solid = false)
      super(rodeo_id, ents, rodeo_id)
      @solid = solid
      @added = []   # members not yet in the drawing group: drawing ids, or Groups
      @loose = []   # members taken out of the sealed group while it is changed
      @stale = nil  # the id the group had before it was taken apart
      @erased = false
      @name = nil
      @locked = false
      @description = ""
      @entities_obj = nil
      @definition = nil
      @look = {}            # what the extension set on the group (name, layer, fill): applied at every seal
      @was_selected = false # the group was selected when it was taken apart: selected again after the seal
    end

    def typename
      "Group"
    end

    def solid?
      @solid
    end

    # Set on the solid a mesh became (add_faces_from_mesh in this run): its faces may be pushed, which takes the
    # solid apart into ordinary faces first (see Face#__unmesh!). The fill the mesh was given is kept.
    def __from_mesh!(fill)
      @from_mesh = { fill: fill }
      self
    end

    def __from_mesh
      @from_mesh
    end

    def valid?
      return !@erased if @drawing_id.nil? && @rodeo_id.nil?

      super
    end

    def entities
      @entities_obj ||= Entities.new(self)
    end

    def name
      @name || super
    end

    # The name the extension set is kept on this object: the drawing may show another (a class has the name).
    def name=(value)
      @name = value.to_s
      __look("name", @name)
      value
    end

    def layer
      return Rodeo.layer_for(@look.fetch("layer", "Layer0")) unless @drawing_id

      super
    end

    def layer=(value)
      __look("layer", Rodeo.layer_name(value))
      value
    end

    def material=(value)
      @material = value
      fill = value.nil? ? "bylayer" : Rodeo.material_arg(value)
      __look("fill", fill) if fill
      value
    end

    # Sets a look on the drawing group now, and keeps it for each later seal.
    def __look(key, value)
      @look[key] = value
      Rodeo.set_look([@drawing_id], { key => value }) if @drawing_id
      value
    end

    def locked?
      @locked
    end

    def locked=(value)
      @locked = value ? true : false
    end

    def description
      @description
    end

    def description=(value)
      @description = value.to_s
    end

    def definition
      @definition ||= ComponentDefinition.new(name)
    end

    def make_unique
      self
    end

    def transformation
      defined?(::Geom::Transformation) ? ::Geom::Transformation.new : Rodeo::IDENTITY_MATRIX.flatten
    end

    def transformation=(tr)
      __transform(Rodeo.matrix(tr))
      nil
    end

    def move!(tr)
      transform!(tr)
    end

    def bounds
      Rodeo.bounds_of(Rodeo.points_under(self))
    end

    def local_bounds
      bounds
    end

    def copy(*_args)
      __seal
      raise ArgumentError, "this group is not in the drawing yet" if @rodeo_id.nil?

      ids = Rodeo::Host.call(:ent_copy, [@rodeo_id], 0, 0)
      Rodeo.changed!
      copy_obj = Rodeo.expand(Rodeo.data(ids[0]), nil).first
      @ents&.placed(ids[0]) if @ents&.owner
      copy_obj
    end

    # The group's members, taken apart: a list of Ruby objects (api/32, "explode").
    def explode
      __seal
      if @rodeo_id.nil?
        members = @added.map { |m| m.is_a?(Group) ? m.rodeo_id : Rodeo.resolve(m) }.compact
        @added = []
        Rodeo.dirty.delete(self)
        @erased = true
        return members.flat_map { |id| Rodeo.expand(Rodeo.data(id), @ents) }
      end
      old = @rodeo_id
      kids = Rodeo::Host.call(:ent_ungroup, [old])
      Rodeo.changed!
      @rodeo_id = nil
      @drawing_id = nil
      @erased = true
      kids.flat_map { |k| Rodeo.expand(Rodeo.data(k), @ents) }
    end

    def erase!
      if @rodeo_id.nil? && @drawing_id.nil?
        members = @added.map { |m| m.is_a?(Group) ? m.rodeo_id : Rodeo.resolve(m) }.compact
        Rodeo.erase_ids(members)
        @added = []
        Rodeo.dirty.delete(self)
        @ents.owner.__drop(self) if @ents && @ents.owner
        @erased = true
        return nil
      end
      super
    end

    def volume
      polys = polygons_under(self)
      return -1.0 unless Rodeo.manifold?(polys)

      total = 0.0
      polys.each do |poly|
        n = Rodeo.newell(poly)
        tris = Rodeo.triangulate(poly, n)
        tris.each do |t|
          a, b, c = t.map { |i| poly[i] }
          total += Rodeo.vdot(a, Rodeo.vcross(b, c)) / 6.0
        end
      end
      total.abs
    end

    def manifold?
      Rodeo.manifold?(polygons_under(self))
    end

    # ---- used by the entity files and Entities ----

    # The drawing id. A pending group with members is sealed first, so selection.add(group) and every
    # other reader of the id gets the group that is in the drawing. Not inside a quiet (reshaping) block.
    def drawing_id
      __seal if @rodeo_id.nil? && @stale.nil? && !Rodeo.quiet?
      @drawing_id
    end

    # The members as ids for a pending group's seal, or nil until it has a drawing id.
    def __sealed_id
      @rodeo_id
    end

    # Notes whether the group is selected before it is taken apart (its id is about to change).
    def __note_selection(id)
      return if id.nil?

      ids = Rodeo::Host.call(:selection).map { |d| d["id"] }
      @was_selected = id if !@was_selected && ids.include?(id)
    end

    # Puts the group back in the selection under its new id, if it was selected before.
    def __restore_selection(new_id)
      old = @was_selected
      return unless old

      @was_selected = false
      ids = Rodeo::Host.call(:selection).map { |d| d["id"] }
      Rodeo::Host.call(:selection_set, ids.reject { |i| i == old } | [new_id])
    end

    def __adopt(member)
      @added << member unless @added.include?(member)
      Rodeo.dirty << self unless Rodeo.dirty.include?(self)
      member
    end

    def __take(item)
      member = item.is_a?(Group) ? item : item.drawing_id
      __adopt(member) if member
    end

    def __drop(member)
      @added.delete(member)
      Rodeo.dirty.delete(self) if @added.empty? && @loose.empty?
    end

    # Runs the block with the group taken apart, so its members can be reshaped (which makes new ids).
    # Inside an outer call the group is already apart; a pending group's members are loose already.
    def __around
      return yield if @stale || @rodeo_id.nil?

      old = @rodeo_id
      result = nil
      Rodeo.quiet do
        __note_selection(old)
        @loose.concat(Rodeo::Host.call(:ent_ungroup, [old]))
        Rodeo.changed!
        @stale = old
        @rodeo_id = nil
        @drawing_id = nil
        result = yield
      end
      __seal
      result
    end

    # Makes the drawing group of the members: the taken-apart ones and the ones added since.
    def __seal
      return if @added.empty? && @loose.empty?

      old = @rodeo_id || @stale
      if @rodeo_id
        __note_selection(@rodeo_id)
        @loose.concat(Rodeo::Host.call(:ent_ungroup, [@rodeo_id]))
        @rodeo_id = nil
        @drawing_id = nil
        Rodeo.changed!
      end
      members = (@loose + @added).map do |m|
        if m.is_a?(Group)
          m.__seal
          m.rodeo_id
        else
          Rodeo.resolve(m)
        end
      end
      members = members.compact.uniq.select { |id| Rodeo.data(id) }
      @loose = []
      @added = []
      @stale = nil
      Rodeo.dirty.delete(self)
      return nil if members.empty?

      new_id = Rodeo::Host.call(:ent_group, members)
      Rodeo.changed!
      if old && Rodeo.lookup(old).equal?(self)
        Rodeo.rekey(old, new_id)
      else
        @rodeo_id = new_id
        @drawing_id = new_id
        Rodeo.remember(new_id, self)
      end
      Rodeo.set_look([new_id], @look) unless @look.empty?
      __restore_selection(new_id)
      new_id
    end

    def __rekeyed(key, drawing)
      @rodeo_id = key
      @drawing_id = drawing
    end

    def __transform(m)
      if @solid
        return super
      end
      kids = entities.to_a
      return nil if kids.empty?

      __around { kids.each { |k| k.__transform(m) } }
      nil
    end

    private

    def polygons_under(obj)
      if obj.is_a?(Group)
        obj.entities.to_a.flat_map { |e| polygons_under(e) }
      elsif obj.respond_to?(:points) && obj.is_a?(Face)
        [obj.points]
      else
        []
      end
    end
  end

  # A group that is an instance of a component definition: drawn as a group, with the definition's
  # shapes transformed into it.
  class ComponentInstance < Group
    def typename
      "ComponentInstance"
    end

    def definition
      @definition ||= ComponentDefinition.new("")
    end

    def definition=(value)
      @definition = value
    end

    def transformation
      @instance_transformation || super
    end

    def transform!(tr)
      @instance_transformation = tr
      super
    end

    # A copy of the definition for this instance alone (its shapes are copied, its instances are not).
    def make_unique
      copy = ComponentDefinition.new(definition.name)
      definition.__records.each { |rec| copy.__records << (rec.is_a?(Hash) ? rec.dup : [rec[0].map(&:dup), rec[1]]) }
      @definition = copy
      self
    end

    def __set_definition(defn, tr)
      @definition = defn
      @instance_transformation = tr
      @name = defn.name
      __look("name", @name)
    end
  end

  # A component definition: its entities are recorded shapes that instances draw (see
  # Entities#add_instance). A definition is not in the model's definitions list yet.
  class ComponentDefinition
    include Rodeo::Attributes
    attr_reader :name

    def initialize(name)
      @name = name.to_s
      @records = []
      @instances = []
      @description = ""
      @guid = nil
    end

    def name=(value)
      @name = value.to_s
    end

    def entities
      @entities ||= Entities.new(nil, @records)
    end

    def __records
      @records
    end

    def __instances
      @instances
    end

    def instances
      @instances.select(&:valid?)
    end

    def count_instances
      instances.length
    end

    def bounds
      pts = @records.flat_map { |pts, _closed| pts }
      Rodeo.bounds_of(pts)
    end

    def description
      @description
    end

    def description=(value)
      @description = value.to_s
    end

    def group?
      false
    end

    def image?
      false
    end

    def insertion_point
      Rodeo.pt(0.0, 0.0, 0.0)
    end

    def behavior
      ComponentBehavior.new
    end

    def guid
      @guid ||= "rodeo-#{Rodeo.serial}"
    end

    def valid?
      true
    end
  end

  # The behaviour flags of a component definition: all off (none of them does anything here).
  class ComponentBehavior
    def always_face_camera?
      false
    end

    def cuts_opening?
      false
    end

    def is2d?
      false
    end

    def shadows_face_sun?
      false
    end

    def snapto
      0
    end
  end

  # A text note in the drawing.
  class Text < Drawingelement
    def typename
      "Text"
    end

    def text
      Rodeo.data(@drawing_id)["text"].to_s
    end

    def text=(value)
      change_text({ "text" => value.to_s })
      value
    end

    def point
      Rodeo.pt(*position_inch)
    end

    def point=(value)
      change_text({ "at" => Rodeo.mm3(Rodeo.inch(value)) })
      value
    end

    def position_inch
      Rodeo.inch_from_mm(Rodeo.data(@drawing_id)["at"])
    end

    def height
      Rodeo.data(@drawing_id)["height"].to_f / Rodeo::MM_PER_INCH
    end

    private

    # Gives the note its new text or place (Rodeo reshapes the text in place).
    def change_text(changes)
      d = Rodeo.data(@drawing_id)
      ent = {
        "kind" => "text",
        "at" => d["at"],
        "text" => d["text"],
        "height" => d["height"],
        "angle" => d["angle"] || 0,
        "hAlign" => d["hAlign"] || 1,
        "vAlign" => d["vAlign"] || 1,
      }.merge(changes)
      nid = Rodeo::Host.call(:ent_reshape, Rodeo.resolve(@drawing_id), ent)
      Rodeo.changed!
      Rodeo.rekey(@drawing_id, nid)
    end
  end

  # A point in the drawing (a construction point in SketchUp).
  class ConstructionPoint < Drawingelement
    def typename
      "ConstructionPoint"
    end

    def position
      Rodeo.pt(*position_inch)
    end

    def position_inch
      Rodeo.inch_from_mm(Rodeo.data(@drawing_id)["at"])
    end
  end

  # A line stored as a 3D line from a point along a vector. It has no end in the drawing.
  class ConstructionLine < Drawingelement
    def typename
      "ConstructionLine"
    end

    def __set(position, direction)
      @position = position
      @direction = direction
    end

    def position
      Rodeo.pt(*(@position || Rodeo.path_for(@drawing_id)[0][0]))
    end

    def direction
      Rodeo.vec(*(@direction || Rodeo.vsub(*Rodeo.path_for(@drawing_id)[0].reverse)))
    end

    def start
      position
    end

    def end
      p = @position || Rodeo.path_for(@drawing_id)[0][0]
      d = @direction || Rodeo.vsub(*Rodeo.path_for(@drawing_id)[0].reverse)
      Rodeo.pt(*Rodeo.vadd(p, d))
    end
  end

  # An image in the drawing: its bounds and name only.
  class Image < Drawingelement
    def typename
      "Image"
    end
  end
end

module Sketchup
  class Entities
    # A group made from nothing: its members are added to it afterwards (see Group).
    def add_group(*args)
      refuse_in_definition!
      list = args.length == 1 && args[0].is_a?(Array) ? args[0] : args
      group = Group.new(nil, self)
      list.each { |item| group.__take(item) }
      placed_group = group
      @owner.__adopt(placed_group) if @owner
      Rodeo.dirty << group unless Rodeo.dirty.include?(group)
      placed_group
    end

    # A component instance: the definition's shapes drawn, transformed, into a new group.
    def add_instance(definition, transformation = nil)
      refuse_in_definition!
      raise TypeError, "add_instance needs a component definition" unless definition.is_a?(ComponentDefinition)

      inst = ComponentInstance.new(nil, self)
      inst.__set_definition(definition, transformation)
      m = Rodeo.matrix(transformation)
      definition.__records.each do |rec|
        if rec.is_a?(Hash)
          inst.entities.__replay_special(rec, m)
        else
          inst.entities.__make(rec[0].map { |p| Rodeo.apply(m, p) }, rec[1])
        end
      end
      @owner.__adopt(inst) if @owner
      Rodeo.dirty << inst unless Rodeo.dirty.include?(inst)
      definition.__instances << inst
      inst
    end
  end
end

module Sketchup
  # Dimensions are drawn by SketchUp; nothing here creates one. They exist so that plug-ins can test for them and read
  # the arrow constants.
  class Dimension < Drawingelement
    ARROW_CLOSED = 1
    ARROW_DOT = 2
    ARROW_NONE = 3
    ARROW_OPEN = 4
    ARROW_SLASH = 5

    def typename
      "Dimension"
    end
  end

  class DimensionLinear < Dimension; end

  class DimensionRadial < Dimension; end
end
