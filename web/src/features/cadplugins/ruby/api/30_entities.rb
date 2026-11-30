# Entities, the entity base classes and the helpers the other entity files share (api/31, api/32).
# SketchUp's Ruby counts lengths in inches, so the code here works in inches; the bridge and Rodeo's
# drawing are in millimetres (Rodeo.mm3 and Rodeo.inch_from_mm convert). One drawing object is one id
# in Rodeo. The Ruby objects of its parts (an Edge, a Vertex, a Loop, a Curve) are keyed from that id
# ("id/e0", "id/v2", "id/l0", "id/c"), so they keep their identity while the drawing object lives.
# Rodeo.rekey moves them all when Rodeo gives an object a new id (a reshape makes a new one).

module Rodeo
  PLANAR_TOLERANCE = 0.001 # inches: SketchUp's "Points are not planar" tolerance
  IDENTITY_MATRIX = [[1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]].freeze

  @objects = {} # key (a drawing id, or a key made from one) → the Ruby object
  @moved = {}   # an id the drawing object had → the id it has now
  @data = {}    # id → the editor's Ent hash, until the drawing changes
  @dirty = []   # groups with members not yet made into a drawing group (api/32)
  @quiet = 0    # above 0 while a group is taken apart: nothing seals in between
  @serial = 0

  class << self
    attr_reader :dirty
  end

  # ---- the drawing as the editor gives it ---------------------------------------------------------

  # The Ent hash of a drawing object (millimetres), or nil when there is no such object.
  def self.data(id)
    return nil if id.nil?
    return @data[id] if @data.key?(id)
    @data[id] = Host.call(:ent, id)
  end

  # Forgets what was read: call after anything changes the drawing.
  def self.changed!
    @data.clear
    nil
  end

  def self.serial
    @serial += 1
  end

  def self.resolve(id)
    id = @moved[id] while @moved.key?(id)
    id
  end

  # ---- points, vectors and matrices (inches, on plain arrays) -------------------------------------

  # A point or vector: anything that responds to to_a, as an array of three floats.
  def self.inch(p)
    p = p.position if p.is_a?(Sketchup::InputPoint) || p.is_a?(Sketchup::Vertex)
    raise TypeError, "nil is not a point" if p.nil?
    raise TypeError, "#{p.class} is not a point" unless p.respond_to?(:to_a)
    a = p.to_a
    [a[0].to_f, a[1].to_f, (a[2] || 0).to_f]
  end

  def self.inch_from_mm(v)
    [v[0].to_f / MM_PER_INCH, v[1].to_f / MM_PER_INCH, (v[2] || 0).to_f / MM_PER_INCH]
  end

  def self.mm3(v)
    [v[0] * MM_PER_INCH, v[1] * MM_PER_INCH, (v[2] || 0) * MM_PER_INCH]
  end

  def self.key3(p)
    p.map { |x| (x * 1_000_000).round }.join(",")
  end

  # Point3d when Geom is there, else the array; the same for vectors and bounding boxes.
  def self.pt(x, y, z = 0)
    defined?(::Geom::Point3d) ? ::Geom::Point3d.new(x, y, z) : [x, y, z]
  end

  def self.vec(x, y, z = 0)
    defined?(::Geom::Vector3d) ? ::Geom::Vector3d.new(x, y, z) : [x, y, z]
  end

  def self.bbox(min, max)
    return [min, max] unless defined?(::Geom::BoundingBox)
    box = ::Geom::BoundingBox.new
    box.add(pt(*min))
    box.add(pt(*max))
    box
  end

  def self.bounds_of(points)
    return (defined?(::Geom::BoundingBox) ? ::Geom::BoundingBox.new : []) if points.empty?
    min = (0..2).map { |i| points.map { |p| p[i] }.min }
    max = (0..2).map { |i| points.map { |p| p[i] }.max }
    bbox(min, max)
  end

  def self.vsub(a, b) = [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  def self.vadd(a, b) = [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
  def self.vscale(a, k) = [a[0] * k, a[1] * k, a[2] * k]
  def self.vdot(a, b) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  def self.vcross(a, b) = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  def self.vlen(a) = Math.sqrt(vdot(a, a))
  def self.vdist(a, b) = vlen(vsub(a, b))

  def self.vunit(a)
    l = vlen(a)
    l < 1e-12 ? [0.0, 0.0, 0.0] : vscale(a, 1.0 / l)
  end

  def self.same_point?(a, b)
    vdist(a, b) < 1e-9
  end

  # Newell's normal of a polygon: its length is twice the area, its direction follows the point order.
  def self.newell(pts)
    n = [0.0, 0.0, 0.0]
    pts.each_index do |i|
      p = pts[i]
      q = pts[(i + 1) % pts.length]
      n[0] += (p[1] - q[1]) * (p[2] + q[2])
      n[1] += (p[2] - q[2]) * (p[0] + q[0])
      n[2] += (p[0] - q[0]) * (p[1] + q[1])
    end
    n
  end

  # Two unit vectors across a normal, and the normal: the plane of a circle.
  def self.basis(normal)
    w = vunit(inch(normal))
    helper = w[0].abs < 0.9 ? [1.0, 0.0, 0.0] : [0.0, 1.0, 0.0]
    u = vunit(vcross(helper, w))
    [u, vcross(w, u), w]
  end

  # The points of a poly, a circle…: the points of a path are a drawing object's points as Ruby has them.
  def self.points_under(obj)
    if obj.is_a?(Sketchup::Group)
      obj.entities.to_a.flat_map { |e| points_under(e) }
    elsif obj.respond_to?(:points)
      obj.points
    elsif obj.respond_to?(:position_inch)
      [obj.position_inch]
    else
      []
    end
  end

  def self.near?(a, b) = (a - b).abs < 1e-9

  # A transformation as 4 rows of 4 numbers. SketchUp's to_a is 16 numbers, column by column.
  def self.matrix(tr)
    return IDENTITY_MATRIX.map(&:dup) if tr.nil?
    a = tr.to_a.map(&:to_f)
    raise ArgumentError, "a transformation has 16 numbers" unless a.length == 16
    Array.new(4) { |r| Array.new(4) { |c| a[c * 4 + r] } }
  end

  def self.apply(m, p)
    x, y, z = p
    Array.new(3) { |r| m[r][0] * x + m[r][1] * y + m[r][2] * z + m[r][3] }
  end

  def self.translation?(m)
    near?(m[0][0], 1) && near?(m[1][1], 1) && near?(m[2][2], 1) &&
      near?(m[0][1], 0) && near?(m[0][2], 0) && near?(m[1][0], 0) && near?(m[1][2], 0) && near?(m[2][0], 0) && near?(m[2][1], 0)
  end

  # Turns and scales in the plan only (z left alone).
  def self.plan?(m)
    near?(m[2][0], 0) && near?(m[2][1], 0) && near?(m[2][2], 1) && near?(m[0][2], 0) && near?(m[1][2], 0) && near?(m[2][3], 0)
  end

  # ---- colours and layers -------------------------------------------------------------------------

  # "#rrggbb" for a colour (a Sketchup::Color, a Material, an array of 0..255, a hex string); "bylayer" is left to the caller.
  def self.color_arg(x)
    return nil if x.nil?
    return color_arg(x.color) if !x.is_a?(String) && !x.is_a?(Array) && x.respond_to?(:color)
    if x.is_a?(String)
      s = x.strip.downcase
      return s if s.match?(/\A#\h{6}\z/)
      return "##{s}" if s.match?(/\A\h{6}\z/)
      # a material of the model by its name, then one of SketchUp's colour names ("red", "LightBlue")
      if respond_to?(:material_css)
        css = (material_css(x) rescue nil)
        return css if css
      end
      if defined?(::Sketchup::Color) && respond_to?(:css)
        named = (::Sketchup::Color.new(x) rescue nil)
        return css(named) if named
      end
      raise ArgumentError, "#{x.inspect} is not a colour"
    end
    a = x.respond_to?(:to_a) ? x.to_a : nil
    if a && a.length >= 3 && a[0, 3].all? { |v| v.is_a?(Numeric) }
      return format("#%02x%02x%02x", *a[0, 3].map { |v| v.to_i.clamp(0, 255) })
    end
    raise ArgumentError, "#{x.inspect} is not a colour"
  end

  # A material as `material=` takes it (the stub: a Material, a name of a material, a Color, or a colour name).
  # A name that is none of these gives no material and no error, as SketchUp ignores what it can't use.
  def self.material_arg(x)
    return color_arg(x) unless x.is_a?(String)
    begin
      color_arg(x)
    rescue ArgumentError
      nil
    end
  end

  def self.layer_name(v)
    return v if v.is_a?(String)
    return v.name if v.respond_to?(:name)
    raise TypeError, "#{v.class} is not a layer"
  end

  # The Sketchup::Layer (SketchUp's tag) of a drawing's layer name. A name with no layer reads as the default
  # layer, as SketchUp does: every entity has one.
  def self.layer_for(name)
    layers = Sketchup.active_model.layers
    layers[name.to_s] || layers[0]
  end

  # ---- the registry and what the editor's changes do to it -----------------------------------------

  def self.remember(key, obj)
    @objects[key] = obj
  end

  def self.lookup(key)
    @objects[key]
  end

  # The object for a key: the one already held (its identity is kept), else a new one from the block.
  def self.fetch(key, ents = nil)
    obj = @objects[key]
    if obj
      obj.__use_ents(ents)
      return obj
    end
    @objects[key] = yield
  end

  # The drawing object `old` is `new` now: moves its Ruby object and the parts keyed from it.
  def self.rekey(old, new)
    return new if old.nil? || new.nil? || old == new
    @moved[old] = new
    prefix = "#{old}/"
    keys = @objects.keys.select { |k| k == old || k.start_with?(prefix) }
    keys.each do |k|
      obj = @objects.delete(k)
      nk = k == old ? new : new + k[old.length..]
      @objects[nk] = obj
      obj.__rekeyed(nk, new)
    end
    changed!
    new
  end

  # Runs the block with the group's members taken out of it (see Group#__around); nothing seals inside.
  def self.quiet
    @quiet += 1
    yield
  ensure
    @quiet -= 1
  end

  def self.quiet?
    @quiet > 0
  end

  # Seals every group with changes (api/32). The host calls this at the end of each operation and each event.
  def self.flush
    return nil if quiet?
    @dirty.shift.__seal until @dirty.empty?
    nil
  end

  # Makes `block` run inside its owning group, which is taken apart while it runs (see Group#__around).
  def self.around(owner, &block)
    owner ? owner.__around(&block) : block.call
  end

  def self.erase_ids(ids)
    list = ids.compact.map { |i| resolve(i) }.uniq
    return nil if list.empty?
    Host.call(:ent_erase, list)
    changed!
    nil
  end

  def self.set_look(ids, look)
    list = ids.compact.map { |i| resolve(i) }.uniq
    return nil if list.empty?
    Host.call(:ent_look, list, look)
    changed!
    nil
  end

  def self.move_ids(ids, m)
    list = ids.compact.map { |i| resolve(i) }.uniq
    changed!
    Host.call(:ent_move, list, m[0][3] * MM_PER_INCH, m[1][3] * MM_PER_INCH, m[2][3] * MM_PER_INCH)
    nil
  end

  # A turn, scale or mirror in the plan: GuestDoc's affine (x' = a x + c y + e; y' = b x + d y + f), in millimetres.
  def self.plan_ids(ids, m)
    list = ids.compact.map { |i| resolve(i) }.uniq
    changed!
    Host.call(:ent_affine, list, [m[0][0], m[1][0], m[0][1], m[1][1], m[0][3] * MM_PER_INCH, m[1][3] * MM_PER_INCH])
    nil
  end

  # Gives a path object new points (inches) and closedness: a reshape, which makes a new id.
  def self.replace_path(drawing_id, pts, closed, owner = nil)
    around(owner) do
      id = resolve(drawing_id)
      nid = Host.call(:ent_reshape, id, { "kind" => "poly3d", "points" => pts.map { |p| mm3(p) }, "closed" => closed })
      changed!
      rekey(id, nid)
    end
    nil
  end

  # ---- reading the drawing's objects as SketchUp entities ------------------------------------------

  # The points (inches) and whether they close a path, for a line, poly, circle, arc or ellipse Ent.
  # A circle is 24 segments; an arc or ellipse gets about one segment per 15 degrees.
  def self.path_of(ent)
    kind = ent["kind"]
    case kind
    when "line"
      [[inch_from_mm(ent["a"]), inch_from_mm(ent["b"])], false]
    when "poly3d", "polyline"
      [(ent["points"] || []).map { |p| inch_from_mm(p) }, ent["closed"] ? true : false]
    when "circle", "arc", "ellipse"
      c = inch_from_mm(ent["center"])
      rx = ent["radius"].to_f / MM_PER_INCH
      ry = (ent["radiusY"] || ent["radius"]).to_f / MM_PER_INCH
      start = (ent["start"] || 0).to_f * Math::PI / 180
      sweep = kind == "circle" ? 360.0 : (ent["sweep"] || 360).to_f
      whole = kind == "circle" || sweep.abs >= 360 - 1e-9
      steps = whole ? 24 : [(24 * sweep.abs / 360.0).ceil, 1].max
      total = (whole ? 2 * Math::PI : sweep * Math::PI / 180)
      pts = (0..steps).map do |i|
        t = start + total * i / steps
        [c[0] + rx * Math.cos(t), c[1] + ry * Math.sin(t), c[2]]
      end
      whole ? [pts[0...steps], true] : [pts, false]
    else
      [[], false]
    end
  end

  def self.path_for(id)
    ent = data(resolve(id))
    ent ? path_of(ent) : [[], false]
  end

  # The Ruby objects for one drawing object: a Face for a closed poly, Edges for the segments of an
  # open one, and the matching class for each other kind. A list, since an open poly is several Edges.
  def self.expand(ent, ents = nil)
    return [] if ent.nil?
    id = ent["id"]
    case ent["kind"]
    when "line", "poly3d", "polyline", "circle", "arc", "ellipse"
      pts, closed = path_of(ent)
      if closed && (ent["kind"] == "poly3d" || ent["kind"] == "polyline")
        [fetch(id, ents) { Sketchup::Face.new(id, ents) }]
      else
        n = pts.length
        return [] if n < 2
        segs = closed ? n : n - 1
        (0...segs).map { |i| edge_for(id, i, n, closed, ents) }
      end
    when "text" then [fetch(id, ents) { Sketchup::Text.new(id, ents) }]
    when "point", "point3d" then [fetch(id, ents) { Sketchup::ConstructionPoint.new(id, ents) }]
    when "group" then [fetch(id, ents) { Sketchup::Group.new(id, ents) }]
    when "solid" then [fetch(id, ents) { Sketchup::Group.new(id, ents, true) }]
    when "insert" then [fetch(id, ents) { Sketchup::ComponentInstance.new(id, ents) }]
    when "image" then [fetch(id, ents) { Sketchup::Image.new(id, ents) }]
    else [fetch(id, ents) { Sketchup::Drawingelement.new(id, ents) }]
    end
  end

  # The Edge for segment i of an n-point path. An open two-point path is its own edge: keyed by its id.
  def self.edge_for(owner, i, n, closed, ents = nil)
    key = n == 2 && !closed ? owner : "#{owner}/e#{i}"
    fetch(key, ents) { Sketchup::Edge.new(key, ents, owner, i, n, closed) }
  end

  def self.vertex_for(owner, i, n, closed, ents = nil)
    key = "#{owner}/v#{i}"
    fetch(key, ents) { Sketchup::Vertex.new(key, ents, owner, i, n, closed) }
  end

  # The faces of a container (the root when nil): what Edge#faces and Vertex#faces search.
  def self.faces_in(ents)
    (ents || Sketchup.active_model.entities).to_a.grep(Sketchup::Face)
  end

  # Fresh Ruby objects for a list of inch points that are not in the drawing (a component definition's
  # records, a read-only mesh's triangles). They keep no identity between calls.
  # The Ruby object for a record of a component definition that is not a path (a point or text).
  def self.inline_special(ents, rec)
    if rec.key?("cpoint")
      [Sketchup::ConstructionPoint.new(nil, ents)]
    else
      [Sketchup::Text.new(nil, ents)]
    end
  end

  def self.inline_objects(ents, pts, closed)
    if closed && pts.length >= 3
      [Sketchup::Face.new(nil, ents, nil, pts)]
    else
      (0...(pts.length - 1)).map { |i| Sketchup::Edge.new(nil, ents, nil, i, 2, false, [pts[i], pts[i + 1]]) }
    end
  end

  # The triangles of a mesh solid as read-only faces, one face each (a solid's entities).
  def self.solid_faces(ents, owner)
    id = owner.rodeo_id
    return [] unless id
    tris = Host.call(:ent_triangles, id)
    (0...(tris.length / 9)).map do |t|
      pts = (0..2).map { |c| inch_from_mm(tris[t * 9 + c * 3, 3]) }
      Sketchup::Face.new(nil, ents, nil, pts)
    end
  end

  # Whether the points are on one plane (within PLANAR_TOLERANCE); raises when they are not.
  # Returns false when they are collinear (no plane to draw).
  def self.check_planar!(pts)
    n = newell(pts)
    return false if vlen(n) < 1e-12
    u = vunit(n)
    pts.each do |p|
      raise ArgumentError, "Points are not planar" if vdot(vsub(p, pts[0]), u).abs > PLANAR_TOLERANCE
    end
    true
  end

  # The points of a face as given to add_face: points, or edges (their starts), or a curve's edges.
  def self.face_points(args)
    items = args
    if args.length == 1
      a = args[0]
      items = if a.is_a?(Array)
                a
              elsif a.is_a?(Sketchup::Curve)
                a.edges
              else
                args
              end
    end
    items.map { |x| x.is_a?(Sketchup::Edge) ? x.start.position_inch : inch(x) }
  end

end

module Sketchup
  class AttributeDictionary
    include Enumerable

    attr_reader :name

    def initialize(name)
      @name = name
      @values = {}
    end

    def [](key)
      @values[key.to_s]
    end

    def []=(key, value)
      @values[key.to_s] = value
    end

    def key?(key)
      @values.key?(key.to_s)
    end

    def delete(key)
      @values.delete(key.to_s)
    end

    def keys
      @values.keys
    end

    def values
      @values.values
    end

    def length
      @values.length
    end
    alias size length

    def each(&block)
      @values.each_pair(&block)
    end

    def to_s
      @name
    end
  end

  class AttributeDictionaries
    include Enumerable

    def initialize
      @dictionaries = {}
    end

    def each(&block)
      @dictionaries.each_value(&block)
    end

    def length
      @dictionaries.length
    end
    alias size length

    def [](name)
      @dictionaries[name.to_s]
    end

    def add(name)
      @dictionaries[name] ||= AttributeDictionary.new(name)
    end

    def remove(name)
      @dictionaries.delete(name)
    end
  end

  # The base of every drawing object and part of one: identity, attributes, the look and the stored
  # Ruby-side values (which do not reach the drawing).
  class Entity
    include Rodeo::Attributes
    attr_reader :rodeo_id, :drawing_id

    def initialize(rodeo_id, ents = nil, drawing_id = rodeo_id)
      @rodeo_id = rodeo_id
      @drawing_id = drawing_id
      @ents = ents
      @attributes = nil
      @observers = []
      @material = nil
      @back_material = nil
      @hidden = false
      @visible = true
      @casts_shadows = true
      @receives_shadows = true
      @entity_id = nil
      @persistent_id = nil
    end

    # Called by Rodeo.rekey: the object has a new key and, when it is a drawing object, a new id.
    def __rekeyed(key, drawing)
      @rodeo_id = key
      @drawing_id = drawing if @drawing_id
    end

    def __use_ents(ents)
      @ents = ents if ents
    end

    # The Entities this object is in (the model's root when it is in none).
    def __container
      @ents || Sketchup.active_model.entities
    end

    def __owner_group
      @ents && @ents.owner
    end

    def ==(other)
      return true if equal?(other)
      other.is_a?(Entity) && !@rodeo_id.nil? && other.rodeo_id == @rodeo_id
    end

    def eql?(other)
      equal?(other)
    end

    def hash
      __id__.hash
    end

    def valid?
      return true if @drawing_id.nil?
      !Rodeo.data(@drawing_id).nil?
    end

    def deleted?
      !valid?
    end

    def entityID
      @entity_id ||= Rodeo.serial
    end

    def persistent_id
      @persistent_id ||= Rodeo.serial
    end

    def typename
      "Entity"
    end

    def model
      Sketchup.active_model
    end

    def parent
      __owner_group || Sketchup.active_model
    end

    def to_s
      "#<Sketchup::#{typename}:#{entityID}>"
    end

    def inspect
      to_s
    end

    def add_observer(observer)
      @observers << observer unless @observers.include?(observer)
      true
    end

    def remove_observer(observer)
      !@observers.delete(observer).nil?
    end

    def transform!(tr)
      __transform(Rodeo.matrix(tr))
      __container.__notify(:onElementModified, self)
      self
    end

    def __transform(_m)
      raise Rodeo::NotSupportedError, "a #{typename} can't be transformed yet"
    end
  end

  # A thing in the drawing with a look, a layer and a place: an Edge, Face, Group, text…
  class Drawingelement < Entity
    def typename
      "Drawingelement"
    end

    def erase!
      return nil unless @drawing_id

      ents = __container
      id = entityID
      Rodeo.erase_ids([@drawing_id])
      ents.__notify(:onElementRemoved, id)
      ents.__notify(:onEraseEntities)
      nil
    end

    def name
      d = Rodeo.data(@drawing_id)
      d ? d["name"].to_s : ""
    end

    def name=(value)
      Rodeo.set_look([@drawing_id], { "name" => value.to_s }) if @drawing_id
      value
    end

    def layer
      d = Rodeo.data(@drawing_id)
      Rodeo.layer_for(d ? d["layer"] : "Layer0")
    end

    def layer=(value)
      Rodeo.set_look([@drawing_id], { "layer" => Rodeo.layer_name(value) }) if @drawing_id
      value
    end

    def hidden?
      @hidden
    end

    def hidden=(value)
      @hidden = value ? true : false
    end

    def visible?
      @visible
    end

    def visible=(value)
      @visible = value ? true : false
    end

    def casts_shadows?
      @casts_shadows
    end

    def casts_shadows=(value)
      @casts_shadows = value ? true : false
    end

    def receives_shadows?
      @receives_shadows
    end

    def receives_shadows=(value)
      @receives_shadows = value ? true : false
    end

    def material
      @material
    end

    def material=(value)
      @material = value
      fill = value.nil? ? "bylayer" : Rodeo.material_arg(value)
      Rodeo.set_look([@drawing_id], { "fill" => fill }) if @drawing_id && fill
      value
    end

    def back_material
      @back_material
    end

    def back_material=(value)
      @back_material = value
    end

    def bounds
      pts = Rodeo.points_under(self)
      if pts.empty?
        b = Rodeo.data(@drawing_id)&.[]("bounds")
        pts = [[b[0].to_f / MM_PER_INCH, b[1].to_f / MM_PER_INCH, 0.0], [b[2].to_f / MM_PER_INCH, b[3].to_f / MM_PER_INCH, 0.0]] if b
      end
      Rodeo.bounds_of(pts)
    end

    def __transform(m)
      raise ArgumentError, "this #{typename} isn't in the drawing" if @drawing_id.nil?
      if Rodeo.translation?(m)
        Rodeo.move_ids([@drawing_id], m)
      elsif Rodeo.plan?(m)
        Rodeo.plan_ids([@drawing_id], m)
      else
        raise Rodeo::NotSupportedError, "turning a #{typename} out of the plan isn't supported yet"
      end
      nil
    end
  end

  # The entities of a model, a group or a component: what add_* makes, what erase and each read.
  # The root (Entities.new(nil)) is the active design layer. A group's entities are its members
  # (see api/32). A recorder is a component definition's list of shapes, which are not drawn.
  class Entities
    include Enumerable

    attr_reader :owner

    def initialize(owner = nil, recorder = nil)
      @owner = owner
      @recorder = recorder
    end

    # What is in this collection now, as Ruby objects.
    def list
      return @recorder.flat_map { |r| r.is_a?(Hash) ? Rodeo.inline_special(self, r) : Rodeo.inline_objects(self, r[0], r[1]) } if @recorder

      Rodeo.flush
      if @owner
        return [] if @owner.rodeo_id.nil?
        return Rodeo.solid_faces(self, @owner) if @owner.solid?

        Rodeo::Host.call(:ents, @owner.rodeo_id).flat_map { |e| Rodeo.expand(e, self) }
      else
        Rodeo::Host.call(:ents, nil).flat_map { |e| Rodeo.expand(e, self) }
      end
    end

    def to_a
      list
    end

    def each(_flags = {}, &block)
      return to_enum(:each) unless block

      list.each(&block)
      self
    end

    def length
      list.length
    end
    alias size length

    def count(*args, &block)
      return length if args.empty? && block.nil?

      super
    end

    def [](index)
      list[index]
    end

    def at(index)
      list[index]
    end

    def model
      Sketchup.active_model
    end

    def parent
      @owner || Sketchup.active_model
    end

    def active_section_plane
      nil
    end

    def add_line(*args)
      pts = args.length == 1 && args[0].is_a?(Array) ? args[0] : args
      raise ArgumentError, "a line needs two points" unless pts.length == 2

      __make(pts.map { |p| Rodeo.inch(p) }, false).first
    end

    def add_edges(*args)
      pts = args.length == 1 && args[0].is_a?(Array) ? args[0] : args
      raise ArgumentError, "edges need two points" if pts.length < 2

      __make(pts.map { |p| Rodeo.inch(p) }, false)
    end

    def add_curve(*args)
      add_edges(*args)
    end

    def add_face(*args)
      pts = Rodeo.face_points(args)
      pts.pop if pts.length > 1 && Rodeo.same_point?(pts.first, pts.last)
      return nil if pts.length < 3
      return nil unless Rodeo.check_planar!(pts)

      __make(pts, true).first
    end

    def add_circle(center, normal, radius, segments = 24)
      n = Integer(segments)
      raise ArgumentError, "a circle needs at least three segments" if n < 3

      c = Rodeo.inch(center)
      u, v, w = Rodeo.basis(normal)
      r = radius.to_f
      # A circle lying flat on the plan is drawn as the drawing's own circle (24 segments, one ArcCurve).
      if !@recorder && n == 24 && c[2].abs < 1e-12 && (Rodeo.vdot(w, [0.0, 0.0, 1.0]).abs - 1).abs < 1e-12
        id = place_new({ "kind" => "circle", "center" => Rodeo.mm3(c), "radius" => r * Rodeo::MM_PER_INCH })
        return Rodeo.expand(Rodeo.data(id), self)
      end
      pts = Array.new(n + 1) do |i|
        t = 2 * Math::PI * (i % n) / n
        Rodeo.vadd(c, Rodeo.vadd(Rodeo.vscale(u, r * Math.cos(t)), Rodeo.vscale(v, r * Math.sin(t))))
      end
      __make(pts, false)
    end

    def add_ngon(center, normal, radius, numsides = 24)
      n = Integer(numsides)
      raise ArgumentError, "an ngon needs at least three sides" if n < 3

      c = Rodeo.inch(center)
      u, v, _w = Rodeo.basis(normal)
      r = radius.to_f
      pts = Array.new(n + 1) do |i|
        t = 2 * Math::PI * (i % n) / n
        Rodeo.vadd(c, Rodeo.vadd(Rodeo.vscale(u, r * Math.cos(t)), Rodeo.vscale(v, r * Math.sin(t))))
      end
      __make(pts, false)
    end

    def add_arc(center, xaxis, normal, radius, start_angle, end_angle, segments = 24)
      n = Integer(segments)
      raise ArgumentError, "an arc needs at least one segment" if n < 1

      c = Rodeo.inch(center)
      u = Rodeo.vunit(Rodeo.inch(xaxis))
      w = Rodeo.vunit(Rodeo.inch(normal))
      v = Rodeo.vcross(w, u)
      r = radius.to_f
      s = start_angle.to_f
      sweep = end_angle.to_f - s
      sweep += 2 * Math::PI if sweep <= 0
      pts = Array.new(n + 1) do |i|
        t = s + sweep * i / n
        Rodeo.vadd(c, Rodeo.vadd(Rodeo.vscale(u, r * Math.cos(t)), Rodeo.vscale(v, r * Math.sin(t))))
      end
      __make(pts, false)
    end

    def add_cpoint(point)
      if @recorder
        @recorder << { "cpoint" => Rodeo.inch(point) }
        return Sketchup::ConstructionPoint.new(nil, self)
      end
      id = place_new({ "kind" => "point", "at" => Rodeo.mm3(Rodeo.inch(point)) })
      Rodeo.expand(Rodeo.data(id), self).first
    end

    # Stored as a 3D line from the point along the vector (a construction line has no end in the drawing).
    def add_cline(point, vector)
      raise Rodeo::NotSupportedError, "a construction line can't go in a component definition yet" if @recorder
      p = Rodeo.inch(point)
      v = Rodeo.inch(vector)
      raise ArgumentError, "the vector has no length" if Rodeo.vlen(v) < 1e-12

      id = place_new({ "kind" => "poly3d", "points" => [Rodeo.mm3(p), Rodeo.mm3(Rodeo.vadd(p, v))], "closed" => false })
      line = ConstructionLine.new(id, self)
      line.__set(p, v)
      Rodeo.remember(id, line)
      line
    end

    # The leader vector is not drawn yet.
    def add_text(text, point, _leader = nil)
      if @recorder
        @recorder << { "text" => text.to_s, "at" => Rodeo.inch(point) }
        return Sketchup::Text.new(nil, self)
      end
      id = place_new({ "kind" => "text", "at" => Rodeo.mm3(Rodeo.inch(point)), "text" => text.to_s, "height" => 2.5, "angle" => 0, "hAlign" => 1, "vAlign" => 1 })
      Rodeo.expand(Rodeo.data(id), self).first
    end

    def add_faces_from_mesh(mesh, _smooth = nil, material = nil, _back = nil)
      place_mesh(mesh, material)
      true
    end

    def fill_from_mesh(mesh, _weld = true, _smooth = nil, material = nil, _back = nil)
      place_mesh(mesh, material)
      true
    end

    def erase_entities(*items)
      items.flatten.flat_map { |e| e.is_a?(Entities) ? e.to_a : [e] }.each(&:erase!)
      nil
    end

    def clear!(_erase_descendants = true)
      to_a.each(&:erase!)
      nil
    end

    def transform_entities(tr, ents)
      m = Rodeo.matrix(tr)
      items = ents.is_a?(Entities) ? ents.to_a : Array(ents)
      items.each { |e| e.__transform(m) }
      nil
    end

    # One vector for each distinct point of the entities, in order; the poly paths move by them.
    def transform_by_vectors(sub_entities, vectors)
      items = sub_entities.is_a?(Entities) ? sub_entities.to_a : Array(sub_entities)
      vecs = vectors.map { |v| Rodeo.inch(v) }
      distinct = []
      items.each do |e|
        Rodeo.points_under(e).each { |p| distinct << p unless distinct.any? { |q| Rodeo.same_point?(q, p) } }
      end
      moves = {}
      distinct.each_with_index { |p, i| moves[Rodeo.key3(p)] = vecs[i] || [0.0, 0.0, 0.0] }
      done = {}
      items.each do |e|
        next unless e.is_a?(Edge) || e.is_a?(Face)
        next if e.drawing_id.nil? || done[e.drawing_id]

        done[e.drawing_id] = true
        pts, closed = Rodeo.path_for(e.drawing_id)
        moved = pts.map { |p| Rodeo.vadd(p, moves[Rodeo.key3(p)] || [0.0, 0.0, 0.0]) }
        Rodeo.replace_path(e.drawing_id, moved, closed, e.__owner_group)
      end
      self
    end

    def build
      yield EntitiesBuilder.new(self) if block_given?
      self
    end

    def active_entities
      self
    end

    # --- used by the entity classes and api/32 ---

    # Makes an open or closed poly from inch points: the Ruby objects it is (a Face, or its Edges).
    def __make(points, closed)
      if @recorder
        @recorder << [points.map(&:dup), closed]
        return Rodeo.inline_objects(self, points, closed)
      end
      # The drawing closes an open poly whose ends meet, which would make a face: a loop of edges is
      # drawn as separate lines instead (SketchUp's loop of edges with no face).
      if !closed && points.length >= 3 && Rodeo.same_point?(points.first, points.last)
        return points.each_cons(2).flat_map { |a, b| __make([a, b], false) }
      end
      check_writable!
      id = Rodeo::Host.call(:ent_add, { "kind" => "poly3d", "points" => points.map { |p| Rodeo.mm3(p) }, "closed" => closed }, {})
      placed(id)
      Rodeo.expand(Rodeo.data(id), self)
    end

    def placed(id)
      Rodeo.changed!
      @owner.__adopt(id) if @owner
      if Rodeo::Observers.count(:entities).positive?
        ent = Rodeo.expand(Rodeo.data(id), self).first
        __notify(:onElementAdded, ent) if ent
      end
      id
    end

    # Calls the EntitiesObserver methods of these entities (the observers are looked up only when there are some).
    def __notify(method, *args)
      Rodeo::Observers.fire(:entities, self, method, self, *args) if Rodeo::Observers.count(:entities).positive?
      nil
    end

    def add_observer(observer)
      Rodeo::Observers.add(:entities, self, observer)
    end

    def remove_observer(observer)
      Rodeo::Observers.remove(:entities, self, observer)
    end

    def place_new(ent, look = {})
      check_writable!
      id = Rodeo::Host.call(:ent_add, ent, look)
      placed(id)
    end

    # A mesh becomes a solid of read-only triangles (see Group#__from_mesh!). In a component definition its
    # polygons are recorded as faces, as the definition's own faces are.
    def place_mesh(mesh, material)
      color = Rodeo.material_arg(material)
      polys = mesh.polygons.map { |poly| poly.map { |i| Rodeo.inch(mesh.point_at(i.abs)) } }
      if @recorder
        polys.each { |pts| __make(pts, true) }
        return nil
      end
      check_writable!
      faces = polys.map { |pts| pts.flat_map { |p| Rodeo.mm3(p) } }
      look = {}
      look["fill"] = color if color
      id = place_new({ "kind" => "mesh", "faces" => faces }, look)
      Rodeo.expand(Rodeo.data(id), self).first&.__from_mesh!(color)
      id
    end

    def check_writable!
      raise ArgumentError, "the faces of a mesh can't be changed" if @owner && @owner.solid?
    end

    # One record of a component definition, drawn again in an instance (Entities#add_instance).
    def __replay_special(rec, m)
      if rec.key?("cpoint")
        add_cpoint(Rodeo.apply(m, rec["cpoint"]))
      elsif rec.key?("text")
        add_text(rec["text"], Rodeo.apply(m, rec["at"]))
      end
      nil
    end

    def __recorder
      @recorder
    end

    # Groups and instances are drawn in a group or in model space; a definition keeps faces, edges, points and text.
    def refuse_in_definition!
      raise Rodeo::NotSupportedError, "a group or an instance can't be put inside a component definition yet (faces, edges, points and text can)" if @recorder
    end
  end

  class EntitiesBuilder
    def initialize(entities)
      @entities = entities
    end

    def add_face(*args)
      @entities.add_face(*args)
    end

    def add_edge(a, b)
      @entities.add_line(a, b)
    end

    def add_edges(*points)
      @entities.add_edges(*points)
    end
  end
end
