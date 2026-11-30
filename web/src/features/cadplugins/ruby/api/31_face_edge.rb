# Face, Edge, Vertex, Loop, Curve and ArcCurve: the parts of a path. A closed poly is a Face; its
# edges, vertices and loop are made from its points. An open poly is a line of Edges that share one
# Curve. Nothing here is stored apart from the drawing, except the Ruby-side values (soft, smooth…).

module Rodeo
  # The Face-like or Edge-like objects of a drawing path can all be moved the same way.
  module PathTransform
    def __transform(m)
      raise Rodeo::NotSupportedError, "this #{typename} is not in the drawing" if @drawing_id.nil? || inline?

      if Rodeo.translation?(m)
        Rodeo.move_ids([@drawing_id], m)
      else
        kind = Rodeo.data(@drawing_id)&.[]("kind")
        if Rodeo.plan?(m) && %w[line polyline circle arc ellipse].include?(kind)
          Rodeo.plan_ids([@drawing_id], m)
        else
          pts, closed = Rodeo.path_for(@drawing_id)
          Rodeo.replace_path(@drawing_id, pts.map { |p| Rodeo.apply(m, p) }, closed, __owner_group)
        end
      end
      nil
    end
  end

  # Ear clipping in the plane of a polygon with normal n: index triples into pts.
  def self.triangulate(pts, n)
    k = (0..2).max_by { |i| n[i].abs }
    ax = (0..2).to_a - [k]
    xy = pts.map { |p| [p[ax[0]], p[ax[1]]] }
    area2 = (0...xy.length).sum { |i| j = (i + 1) % xy.length; xy[i][0] * xy[j][1] - xy[j][0] * xy[i][1] }
    sign = area2 >= 0 ? 1.0 : -1.0
    cross = ->(a, b, p) { (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) }
    inside = lambda do |p, a, b, c|
      s1 = cross.call(a, b, p)
      s2 = cross.call(b, c, p)
      s3 = cross.call(c, a, p)
      (s1 > 1e-12 && s2 > 1e-12 && s3 > 1e-12) || (s1 < -1e-12 && s2 < -1e-12 && s3 < -1e-12)
    end
    idx = (0...pts.length).to_a
    tris = []
    while idx.length > 3
      found = false
      idx.each_index do |t|
        i0 = idx[(t - 1) % idx.length]
        i1 = idx[t]
        i2 = idx[(t + 1) % idx.length]
        a = xy[i0]
        b = xy[i1]
        c = xy[i2]
        next unless sign * cross.call(a, b, c) > 1e-12
        next if idx.any? { |j| ![i0, i1, i2].include?(j) && inside.call(xy[j], a, b, c) }

        tris << [i0, i1, i2]
        idx.delete_at(t)
        found = true
        break
      end
      break unless found
    end
    tris << idx.dup if idx.length == 3
    tris
  end

  # Whether a polyline's points (a list of inch points) make a closed manifold: every edge used by two faces.
  def self.manifold?(polygons)
    uses = Hash.new(0)
    polygons.each do |poly|
      poly.each_index do |i|
        a = key3(poly[i])
        b = key3(poly[(i + 1) % poly.length])
        uses[a < b ? "#{a}|#{b}" : "#{b}|#{a}"] += 1
      end
    end
    !uses.empty? && uses.values.all? { |n| n == 2 }
  end
end

module Sketchup
  # The planar polygon a closed poly is. Its edges, vertices and loop are keyed from its drawing id.
  class Face < Drawingelement
    include Rodeo::PathTransform

    PointUnknown = 0
    PointInside = 1
    PointOutside = 2
    PointOnVertex = 4
    PointOnEdge = 8
    PointOnFace = 16

    def initialize(rodeo_id, ents = nil, drawing_id = rodeo_id, inline = nil)
      super(rodeo_id, ents, drawing_id)
      @inline = inline
    end

    def typename
      "Face"
    end

    def inline?
      !@inline.nil?
    end

    def valid?
      inline? ? true : super
    end

    def points
      return @inline.map(&:dup) if inline?

      Rodeo.path_for(@drawing_id)[0]
    end

    def vertices
      n = points.length
      (0...n).map { |i| vertex_at(i, n) }
    end

    def edges
      n = points.length
      (0...n).map do |i|
        if inline?
          pts = points
          Edge.new(nil, @ents, nil, i, n, true, [pts[i], pts[(i + 1) % n]])
        else
          Rodeo.edge_for(@drawing_id, i, n, true, @ents)
        end
      end
    end

    def loops
      [outer_loop]
    end

    def outer_loop
      key = "#{@drawing_id}/l0"
      return Loop.new(nil, @ents, self) if inline?

      Rodeo.fetch(key, @ents) { Loop.new(key, @ents, self) }
    end

    def normal
      Rodeo.vec(*Rodeo.vunit(Rodeo.newell(points)))
    end

    def plane
      pts = points
      n = Rodeo.vunit(Rodeo.newell(pts))
      [n[0], n[1], n[2], -Rodeo.vdot(n, pts[0])]
    end

    def area(transformation = nil)
      pts = points
      pts = pts.map { |p| Rodeo.apply(Rodeo.matrix(transformation), p) } if transformation
      Rodeo.vlen(Rodeo.newell(pts)) / 2.0
    end

    def bounds
      Rodeo.bounds_of(points)
    end

    # Reverses the point order: the front becomes the back. Returns the face.
    def reverse!
      raise ArgumentError, "a mesh's faces can't be reversed" if inline?

      Rodeo.replace_path(@drawing_id, points.reverse, true, __owner_group)
      self
    end

    # A face of a mesh that this run made: the mesh is erased and its triangles are added as ordinary faces in its
    # place (with its fill), and this face becomes the triangle with the same corners. The other triangles
    # stay where they are, as drawn faces. Only meshes made in this run come here; a solid from the drawing
    # still refuses.
    def __unmesh!
      owner = __owner_group
      mine = points
      ents = owner.__container
      fill = owner.__from_mesh[:fill]
      tris = owner.entities.to_a.grep(Face).map(&:points)
      Rodeo.erase_ids([owner.drawing_id])
      made = tris.map { |pts| ents.__make(pts, true).first }
      made.each { |f| f.material = fill } if fill
      twin = made.find { |f| __same_loop?(f.points, mine) }
      raise ArgumentError, "a mesh's face can't be pushed" unless twin

      @inline = nil
      @rodeo_id = twin.rodeo_id
      @drawing_id = twin.drawing_id
      @ents = ents
      @material = fill
      Rodeo.remember(@rodeo_id, self)
      self
    end

    # Makes the prism: the face moves by distance along its normal and each edge gets a side face.
    # With copy the face stays where it is and a moved copy is added.
    def pushpull(distance, copy = false)
      __unmesh! if inline? && __owner_group.respond_to?(:__from_mesh) && __owner_group.__from_mesh
      d = distance.to_f
      rec = inline? ? __container.__recorder : nil
      raise ArgumentError, "a mesh's faces can't be pushed" if inline? && rec.nil?
      return nil if d.abs < 1e-12

      pts = points
      n = Rodeo.vunit(Rodeo.newell(pts))
      moved = pts.map { |p| Rodeo.vadd(p, Rodeo.vscale(n, d)) }
      sides = __prism_sides(pts, moved)
      cap = d < 0 ? moved.reverse : moved
      # the base is the face where it started; its front must face away from the solid, so it turns over when pushed up
      base = d > 0 ? pts.reverse : pts
      ents = __container
      if rec
        # a face of a component definition: its record is changed and the new faces are added as records
        keep, added = copy ? [base, cap] : [cap, base]
        i = rec.index { |r| r.is_a?(Array) && __same_loop?(r[0], pts) }
        raise ArgumentError, "this face is not in its component definition" if i.nil?

        rec[i] = [keep.map(&:dup), true]
        @inline = keep.map(&:dup)
        ents.__make(added, true)
        sides.each { |quad| ents.__make(quad, true) }
        return nil
      end
      owner = __owner_group
      Rodeo.around(owner) do
        if copy
          # the original stays and is the box's base; the copy is the top
          Rodeo.replace_path(@drawing_id, base, true, owner)
          ents.__make(cap, true)
        else
          # the held face becomes the top (as in SketchUp), and a new face is left where it started
          Rodeo.replace_path(@drawing_id, cap, true, owner)
          ents.__make(base, true)
        end
        sides.each { |quad| ents.__make(quad, true) }
      end
      nil
    end

    # The side quads of a prism over pts (moved along the normal), each turned to face away from the middle.
    def __prism_sides(pts, moved)
      all = pts + moved
      centre = Rodeo.vscale(all.inject([0.0, 0.0, 0.0]) { |acc, p| Rodeo.vadd(acc, p) }, 1.0 / all.length)
      pts.each_index.map do |i|
        j = (i + 1) % pts.length
        quad = [pts[i], pts[j], moved[j], moved[i]]
        qn = Rodeo.newell(quad)
        qc = Rodeo.vscale(quad.inject([0.0, 0.0, 0.0]) { |acc, p| Rodeo.vadd(acc, p) }, 0.25)
        Rodeo.vdot(qn, Rodeo.vsub(qc, centre)) < 0 ? quad.reverse : quad
      end
    end

    # Whether two loops of inch points have the same corners (in any order).
    def __same_loop?(a, b)
      a.length == b.length && b.all? { |p| a.any? { |q| Rodeo.same_point?(p, q) } }
    end

    # Sweeps the face along a path of edges (SketchUp's follow me). The path's points are the stations; the profile
    # is moved to each station, and each segment gets a side quad per profile edge. Partly: the profile is moved, not
    # turned, so the bends of the path leave gaps instead of mitred corners; a curve is its segments. The face stays at
    # the start and a copy closes the far end. Returns true, or false when the path has no length.
    def followme(path)
      edges = path.respond_to?(:edges) ? path.edges : Array(path)
      return false if edges.empty?

      stations = [edges[0].start.position_inch]
      edges.each { |e| stations << e.end.position_inch }
      q0 = stations[0]
      profile = points
      rings = stations.map do |q|
        s = Rodeo.vsub(q, q0)
        profile.map { |p| Rodeo.vadd(p, s) }
      end
      return false if rings.last.zip(profile).all? { |a, b| Rodeo.same_point?(a, b) }

      sides = []
      (0...rings.length - 1).each do |i|
        a = rings[i]
        b = rings[i + 1]
        profile.each_index do |j|
          k = (j + 1) % profile.length
          sides << [a[j], a[k], b[k], b[j]]
        end
      end
      all = rings.flatten(1)
      centre = Rodeo.vscale(all.inject([0.0, 0.0, 0.0]) { |acc, p| Rodeo.vadd(acc, p) }, 1.0 / all.length)
      sides = sides.map do |quad|
        qn = Rodeo.newell(quad)
        qc = Rodeo.vscale(quad.inject([0.0, 0.0, 0.0]) { |acc, p| Rodeo.vadd(acc, p) }, 0.25)
        Rodeo.vdot(qn, Rodeo.vsub(qc, centre)) < 0 ? quad.reverse : quad
      end
      ents = __container
      owner = __owner_group
      Rodeo.around(owner) do
        ents.__make(rings.last, true)
        sides.each { |quad| ents.__make(quad, true) }
      end
      true
    end

    # Where a point is against the face: PointOnVertex, PointOnEdge, PointInside, PointOutside.
    def classify_point(point)
      p = Rodeo.inch(point)
      pts = points
      n = Rodeo.vunit(Rodeo.newell(pts))
      return PointOutside if Rodeo.vdot(Rodeo.vsub(p, pts[0]), n).abs > Rodeo::PLANAR_TOLERANCE
      return PointOnVertex if pts.any? { |v| Rodeo.vdist(v, p) < Rodeo::PLANAR_TOLERANCE }
      pts.each_index do |i|
        return PointOnEdge if segment_distance(p, pts[i], pts[(i + 1) % pts.length]) < Rodeo::PLANAR_TOLERANCE
      end
      inside_polygon?(p, pts, n) ? PointInside : PointOutside
    end

    # A Geom::PolygonMesh of the face, triangulated.
    def mesh(_flags = 0)
      raise Rodeo::NotSupportedError, "Geom::PolygonMesh is not here yet" unless defined?(::Geom::PolygonMesh)

      pts = points
      mesh = ::Geom::PolygonMesh.new
      pts.each { |p| mesh.add_point(Rodeo.pt(*p)) }
      Rodeo.triangulate(pts, Rodeo.newell(pts)).each { |t| mesh.add_polygon(t[0] + 1, t[1] + 1, t[2] + 1) }
      mesh
    end

    # The faces of this container that share a point with this one, this one included.
    def all_connected
      faces = Rodeo.faces_in(@ents)
      connected = [self]
      queue = [self]
      until queue.empty?
        f = queue.shift
        faces.each do |g|
          next if connected.include?(g)
          next unless f.points.any? { |p| g.points.any? { |q| Rodeo.same_point?(p, q) } }

          connected << g
          queue << g
        end
      end
      connected
    end

    # Whether a and b (inch points) are neighbours in this face's point list.
    def adjacent?(a, b)
      pts = points
      n = pts.length
      i = pts.index { |p| Rodeo.same_point?(p, a) }
      j = pts.index { |p| Rodeo.same_point?(p, b) }
      return false unless i && j

      d = (i - j).abs
      d == 1 || d == n - 1
    end

    # Whether the face runs from b to a (the edge a→b is reversed in it).
    def reversed_segment?(a, b)
      pts = points
      n = pts.length
      i = pts.index { |p| Rodeo.same_point?(p, a) }
      j = pts.index { |p| Rodeo.same_point?(p, b) }
      return false unless i && j

      i == (j + 1) % n
    end

    def vertex_at(i, n)
      if inline?
        Vertex.new(nil, @ents, nil, i, n, true, points[i])
      else
        Rodeo.vertex_for(@drawing_id, i, n, true, @ents)
      end
    end

    private

    def segment_distance(p, a, b)
      ab = Rodeo.vsub(b, a)
      t = Rodeo.vdot(Rodeo.vsub(p, a), ab) / [Rodeo.vdot(ab, ab), 1e-300].max
      t = t.clamp(0.0, 1.0)
      Rodeo.vdist(p, Rodeo.vadd(a, Rodeo.vscale(ab, t)))
    end

    def inside_polygon?(p, pts, n)
      k = (0..2).max_by { |i| n[i].abs }
      ax = (0..2).to_a - [k]
      x = p[ax[0]]
      y = p[ax[1]]
      inside = false
      j = pts.length - 1
      pts.each_index do |i|
        xi = pts[i][ax[0]]
        yi = pts[i][ax[1]]
        xj = pts[j][ax[0]]
        yj = pts[j][ax[1]]
        if (yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi
          inside = !inside
        end
        j = i
      end
      inside
    end
  end

  # A line of an open poly, or one side of a closed one. Keyed "id/e<i>" (or "id" for an open
  # two-point path, which is its own edge). Its ends are Vertex objects of the same path.
  class Edge < Drawingelement
    include Rodeo::PathTransform

    attr_reader :index, :count

    def initialize(rodeo_id, ents = nil, drawing_id = rodeo_id, index = 0, count = 2, closed = false, inline = nil)
      super(rodeo_id, ents, drawing_id)
      @index = index
      @count = count
      @closed = closed
      @inline = inline
      @soft = false
      @smooth = false
      @hidden_edge = false
    end

    def typename
      "Edge"
    end

    def inline?
      !@inline.nil?
    end

    def valid?
      return true if inline?

      super && (@count > 0)
    end

    def points
      return @inline.map(&:dup) if inline?

      pts, = Rodeo.path_for(@drawing_id)
      n = pts.length
      if @closed
        [pts[@index], pts[(@index + 1) % n]]
      else
        [pts[@index], pts[@index + 1]]
      end
    end

    def start
      return Vertex.new(nil, @ents, nil, @index, @count, @closed, @inline[0]) if inline?

      Rodeo.vertex_for(@drawing_id, @index, @count, @closed, @ents)
    end

    def end
      return Vertex.new(nil, @ents, nil, @index, @count, @closed, @inline[1]) if inline?

      j = @closed ? (@index + 1) % @count : @index + 1
      Rodeo.vertex_for(@drawing_id, j, @count, @closed, @ents)
    end

    def vertices
      [self.start, self.end]
    end

    def other_vertex(vertex)
      vertex == self.start ? self.end : self.start
    end

    def length
      a, b = points
      Rodeo.vdist(a, b)
    end

    def line
      a, b = points
      [Rodeo.pt(*a), Rodeo.vec(*Rodeo.vunit(Rodeo.vsub(b, a)))]
    end

    def faces
      a, b = points
      Rodeo.faces_in(@ents).select { |f| f.adjacent?(a, b) }
    end

    def used_by?(face)
      a, b = points
      face.is_a?(Face) && face.adjacent?(a, b)
    end

    def reversed_in?(face)
      a, b = points
      face.is_a?(Face) && face.reversed_segment?(a, b)
    end

    def common_face(other)
      faces.find { |f| other.used_by?(f) }
    end

    # The curve this edge is part of: nil for a line by itself; an ArcCurve for a circle, arc or ellipse.
    def curve
      return nil if inline?
      return Rodeo.curve_for(@drawing_id, @ents) if %w[arc circle ellipse].include?(Rodeo.data(@drawing_id)&.[]("kind"))
      return nil if @closed # a face's edges are on no curve
      return nil if @count == 2 # a line by itself

      Rodeo.curve_for(@drawing_id, @ents)
    end

    def explode_curve
      c = curve
      c ? c.edges : []
    end

    def find_faces
      0
    end

    def soft?
      @soft
    end

    def soft=(value)
      @soft = value ? true : false
    end

    def smooth?
      @smooth
    end

    def smooth=(value)
      @smooth = value ? true : false
    end

    def hidden?
      @hidden_edge
    end

    def hidden=(value)
      @hidden_edge = value ? true : false
    end
  end

  # A corner of a path: its position, and the edges and faces that meet there.
  class Vertex < Entity
    attr_reader :index

    def initialize(rodeo_id, ents = nil, drawing_id = rodeo_id, index = 0, count = 0, closed = false, inline_position = nil)
      super(rodeo_id, ents, drawing_id)
      @index = index
      @count = count
      @closed = closed
      @inline_position = inline_position
    end

    def typename
      "Vertex"
    end

    def position_inch
      return @inline_position.dup if @inline_position

      Rodeo.path_for(@drawing_id)[0][@index]
    end

    def position
      Rodeo.pt(*position_inch)
    end

    def edges
      return [] if @inline_position

      n = @count
      idx = if @closed
              [(@index - 1) % n, @index]
            else
              [@index > 0 ? @index - 1 : nil, @index < n - 1 ? @index : nil].compact
            end
      idx.map { |i| Rodeo.edge_for(@drawing_id, i, n, @closed, @ents) }
    end

    def faces
      p = position_inch
      owned = @closed && !@inline_position ? [Rodeo.fetch(@drawing_id, @ents) { Face.new(@drawing_id, @ents) }] : []
      others = Rodeo.faces_in(@ents).select { |f| f.points.any? { |q| Rodeo.same_point?(q, p) } }
      (owned + others).uniq
    end

    def loops
      faces.map(&:outer_loop)
    end

    def common_edge(other)
      edges.find { |e| other.edges.include?(e) }
    end

    def used_by?(edge)
      edge.vertices.include?(self)
    end
  end

  # The boundary of a face. A face has one outer loop.
  class Loop < Entity
    def initialize(rodeo_id, ents, face)
      super(rodeo_id, ents, face.drawing_id)
      @face = face
    end

    def typename
      "Loop"
    end

    def vertices
      @face.vertices
    end

    def edges
      @face.edges
    end

    def outer?
      true
    end

    def face
      @face
    end

    def convex?
      pts = @face.points
      n = Rodeo.vunit(Rodeo.newell(pts))
      signs = pts.each_index.map do |i|
        a = pts[i]
        b = pts[(i + 1) % pts.length]
        c = pts[(i + 2) % pts.length]
        Rodeo.vdot(Rodeo.vcross(Rodeo.vsub(b, a), Rodeo.vsub(c, b)), n)
      end
      signs.all? { |s| s >= -1e-12 } || signs.all? { |s| s <= 1e-12 }
    end

    def valid?
      @face.valid?
    end
  end

  # A poly of segments: the Curve that its Edges share. Keyed "id/c".
  class Curve < Entity
    def initialize(rodeo_id, ents, drawing_id)
      super(rodeo_id, ents, drawing_id)
    end

    def typename
      "Curve"
    end

    def closed?
      Rodeo.path_for(@drawing_id)[1]
    end

    def edges
      pts, closed = Rodeo.path_for(@drawing_id)
      n = pts.length
      segs = closed ? n : n - 1
      (0...segs).map { |i| Rodeo.edge_for(@drawing_id, i, n, closed, @ents) }
    end

    def vertices
      pts, closed = Rodeo.path_for(@drawing_id)
      (0...pts.length).map { |i| Rodeo.vertex_for(@drawing_id, i, pts.length, closed, @ents) }
    end

    def first_edge
      edges.first
    end

    def last_edge
      edges.last
    end

    def count_edges
      edges.length
    end

    def each_edge(&block)
      edges.each(&block)
      self
    end

    def length
      edges.sum(&:length)
    end
  end

  # A circle, arc or ellipse as a curve: its centre, radius and angles.
  class ArcCurve < Curve
    def typename
      "ArcCurve"
    end

    def center
      Rodeo.pt(*Rodeo.inch_from_mm(Rodeo.data(@drawing_id)["center"]))
    end

    def radius
      Rodeo.data(@drawing_id)["radius"].to_f / Rodeo::MM_PER_INCH
    end

    def normal
      Rodeo.vec(0.0, 0.0, 1.0)
    end

    def xaxis
      Rodeo.vec(1.0, 0.0, 0.0)
    end

    def yaxis
      Rodeo.vec(0.0, 1.0, 0.0)
    end

    def plane
      c = Rodeo.inch_from_mm(Rodeo.data(@drawing_id)["center"])
      [0.0, 0.0, 1.0, -c[2]]
    end

    def start_angle
      (Rodeo.data(@drawing_id)["start"] || 0).to_f * Math::PI / 180
    end

    def end_angle
      ent = Rodeo.data(@drawing_id)
      sweep = ent["kind"] == "circle" ? 360.0 : (ent["sweep"] || 360).to_f
      start_angle + sweep * Math::PI / 180
    end
  end
end

module Rodeo
  # The curve of an open poly or a circle-like object, keyed "id/c".
  def self.curve_for(id, ents = nil)
    kind = data(resolve(id))&.[]("kind")
    key = "#{id}/c"
    if %w[circle arc ellipse].include?(kind)
      fetch(key, ents) { Sketchup::ArcCurve.new(key, ents, id) }
    else
      fetch(key, ents) { Sketchup::Curve.new(key, ents, id) }
    end
  end
end
