# The Geom module: points, vectors, transformations, bounding boxes, polygon meshes, latitude and longitude,
# and the functions on lines and planes (intersections, closest points, plane fitting, triangulation).
# Everything is in inches (Floats), as SketchUp's Ruby counts it. Lines are [point, vector] or [point, point];
# planes are [point, normal] or [a, b, c, d] (a x + b y + c z + d = 0). Pure Ruby: no host calls.

module Rodeo
  # Two coordinates closer than this many inches are equal (SketchUp's tolerance).
  TOLERANCE = 0.001

  # The x, y, z of a point, vector or array of three numbers, as Floats (a missing one is 0).
  def self.xyz_of(value)
    # An input point or a vertex is the point it is at (SketchUp takes both wherever a point goes).
    value = value.position if value.is_a?(Sketchup::InputPoint) || value.is_a?(Sketchup::Vertex)
    if value.nil? || value.is_a?(Numeric) || value.is_a?(String) || !value.respond_to?(:to_a)
      raise TypeError, "#{value.class} can't be used as a point or a vector"
    end
    a = value.to_a
    [a[0].to_f, a[1].to_f, (a[2] || 0).to_f]
  end

  # The coordinates for a constructor: nothing, x, y, x y z, an array, or another point or vector.
  def self.xyz_new(args)
    case args.size
    when 0 then [0.0, 0.0, 0.0]
    when 1 then xyz_of(args[0])
    when 2 then [args[0].to_f, args[1].to_f, 0.0]
    when 3 then args.map(&:to_f)
    else raise ArgumentError, "wrong number of arguments (given #{args.size}, expected 0..3)"
    end
  end

  # Plain float maths on three-element arrays.
  def self.add3(a, b) = [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
  def self.sub3(a, b) = [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  def self.mul3(a, s) = [a[0] * s, a[1] * s, a[2] * s]
  def self.dot3(a, b) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  def self.cross3(a, b) = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  def self.len3(a) = Math.sqrt(dot3(a, a))
  def self.unit3_or_zero(a) = len3(a).zero? ? a.map(&:to_f) : unit3(a)

  def self.unit3(a)
    l = len3(a)
    raise ZeroDivisionError, "a zero-length vector can't be normalized" if l.zero?
    mul3(a, 1.0 / l)
  end

  # Equal within the tolerance on each axis.
  def self.near3?(a, b, tol = TOLERANCE) = (0..2).all? { |i| (a[i] - b[i]).abs < tol }

  # A line as [origin, direction], both arrays of Floats. A second Point3d means the line runs to it.
  def self.line_of(line)
    raise TypeError, "a line is [point, vector] or [point, point]" unless line.is_a?(Array) && line.size == 2
    origin = xyz_of(line[0])
    direction = line[1].is_a?(Geom::Point3d) ? sub3(xyz_of(line[1]), origin) : xyz_of(line[1])
    [origin, direction]
  end

  # A plane as [point, normal]: [a, b, c, d] gives the normal (a, b, c) and a point on the plane.
  def self.plane_of(plane)
    raise TypeError, "a plane is [point, normal] or [a, b, c, d]" unless plane.is_a?(Array)
    if plane.size == 4 && plane.all? { |v| v.is_a?(Numeric) }
      a, b, c, d = plane.map(&:to_f)
      normal = [a, b, c]
      nn = dot3(normal, normal)
      raise ArgumentError, "a plane needs a normal" if nn.zero?
      return [mul3(normal, -d / nn), normal]
    end
    raise ArgumentError, "a plane is [point, normal] or [a, b, c, d]" unless plane.size == 2
    [xyz_of(plane[0]), xyz_of(plane[1])]
  end

  # Column-major 4x4 matrices (16 Floats, as Transformation#to_a gives them).
  def self.mat_identity = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]

  def self.rows_of(a) = Array.new(4) { |i| Array.new(4) { |j| a[4 * j + i].to_f } }

  def self.flat_of(m) = Array.new(16) { |k| m[k % 4][k / 4] }

  def self.mat_mul(a, b)
    ra = rows_of(a)
    rb = rows_of(b)
    flat_of(Array.new(4) { |i| Array.new(4) { |j| (0..3).sum { |k| ra[i][k] * rb[k][j] } } })
  end

  # Applies the matrix to a point (w = 1) or a vector (w = 0).
  def self.mat_apply(a, p, w)
    x, y, z = p
    Array.new(3) { |i| a[i] * x + a[4 + i] * y + a[8 + i] * z + a[12 + i] * w }
  end

  # The inverse of a matrix by Gauss-Jordan elimination with partial pivoting.
  def self.mat_inverse(a)
    m = rows_of(a)
    inv = rows_of(mat_identity)
    4.times do |c|
      piv = (c...4).max_by { |r| m[r][c].abs }
      raise ArgumentError, "the transformation can't be inverted (it flattens space)" if m[piv][c].abs < 1e-12
      m[c], m[piv] = m[piv], m[c]
      inv[c], inv[piv] = inv[piv], inv[c]
      d = m[c][c]
      m[c] = m[c].map { |v| v / d }
      inv[c] = inv[c].map { |v| v / d }
      4.times do |r|
        next if r == c
        f = m[r][c]
        m[r] = Array.new(4) { |k| m[r][k] - f * m[c][k] }
        inv[r] = Array.new(4) { |k| inv[r][k] - f * inv[c][k] }
      end
    end
    flat_of(inv)
  end

  # A 4x4 from a 3x3 linear part (rows) and a translation.
  def self.mat_from_rows(r3, t)
    flat_of([[r3[0][0], r3[0][1], r3[0][2], t[0]], [r3[1][0], r3[1][1], r3[1][2], t[1]], [r3[2][0], r3[2][1], r3[2][2], t[2]], [0.0, 0.0, 0.0, 1.0]])
  end

  def self.mat_translation(t) = mat_from_rows([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], t)

  # Rotation of `angle` radians about a unit axis through the origin (Rodrigues' formula).
  def self.rotation_rows(axis, angle)
    x, y, z = unit3(axis)
    c = Math.cos(angle)
    s = Math.sin(angle)
    t = 1.0 - c
    [[c + x * x * t, x * y * t - z * s, x * z * t + y * s],
     [x * y * t + z * s, c + y * y * t, y * z * t - x * s],
     [x * z * t - y * s, y * z * t + x * s, c + z * z * t]]
  end

  # A matrix that moves `about` to where it is, applies `inner`, and moves back.
  def self.mat_about(about, inner)
    mat_mul(mat_translation(about), mat_mul(inner, mat_translation(mul3(about, -1.0))))
  end

  # Triangulation of a planar loop (ear clipping), for Geom.tesselate.
  def self.ear_clip(points3, holes = [])
    raise ArgumentError, "holes are not supported by tesselate yet" unless holes.empty?
    pts = points3.map { |p| xyz_of(p) }
    n = [0.0, 0.0, 0.0]
    pts.each_with_index { |p, i| n = add3(n, cross3(p, pts[(i + 1) % pts.size])) }
    drop = (0..2).max_by { |i| n[i].abs }
    keep = (0..2).reject { |i| i == drop }
    poly = pts.map { |p| [p[keep[0]], p[keep[1]]] }
    area2 = poly.each_index.sum { |i| poly[i][0] * poly[(i + 1) % poly.size][1] - poly[(i + 1) % poly.size][0] * poly[i][1] }
    order = area2 < 0 ? (0...pts.size).to_a.reverse : (0...pts.size).to_a
    ring = order.dup
    tris = []
    guard = 0
    while ring.size > 3 && guard < 100_000
      guard += 1
      clipped = false
      ring.each_index do |k|
        a, b, c = ring[(k - 1) % ring.size], ring[k], ring[(k + 1) % ring.size]
        pa, pb, pc = poly[a], poly[b], poly[c]
        cross = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0])
        next unless cross > 1e-12
        inside = ring.any? do |q|
          next false if [a, b, c].include?(q)
          pq = poly[q]
          d1 = (pb[0] - pa[0]) * (pq[1] - pa[1]) - (pb[1] - pa[1]) * (pq[0] - pa[0])
          d2 = (pc[0] - pb[0]) * (pq[1] - pb[1]) - (pc[1] - pb[1]) * (pq[0] - pb[0])
          d3 = (pa[0] - pc[0]) * (pq[1] - pc[1]) - (pa[1] - pc[1]) * (pq[0] - pc[0])
          d1 >= 0 && d2 >= 0 && d3 >= 0
        end
        next if inside
        tris << [a, b, c]
        ring.delete_at(k)
        clipped = true
        break
      end
      break unless clipped
    end
    tris << ring.dup if ring.size == 3
    tris.flat_map { |t| t.map { |i| points3[i] } }
  end
end

module Geom
  # A position in inches.
  class Point3d
    def initialize(*args)
      @x, @y, @z = Rodeo.xyz_new(args)
    end

    def x = @x
    def y = @y
    def z = @z
    def x=(value)
      @x = value.to_f
    end
    def y=(value)
      @y = value.to_f
    end
    def z=(value)
      @z = value.to_f
    end

    def [](index)
      to_a[index]
    end

    def []=(index, value)
      case index
      when 0 then self.x = value
      when 1 then self.y = value
      when 2 then self.z = value
      else raise IndexError, "index #{index} is out of range for a point"
      end
    end

    def set!(*args)
      @x, @y, @z = Rodeo.xyz_new(args)
      self
    end

    def to_a = [@x, @y, @z]

    def to_s
      "(#{Rodeo.format_length_inches(@x)}, #{Rodeo.format_length_inches(@y)}, #{Rodeo.format_length_inches(@z)})"
    end

    def inspect = "Point3d(#{Rodeo.plain_number(@x)}, #{Rodeo.plain_number(@y)}, #{Rodeo.plain_number(@z)})"

    def ==(other)
      other.is_a?(Point3d) && Rodeo.near3?(to_a, other.to_a)
    end
    alias eql? ==

    def hash = to_a.map { |v| v.round(3) }.hash

    # Lexicographic order on x, then y, then z, equal within the tolerance (SketchUp's documented order is not written down).
    def <(other)
      o = Rodeo.xyz_of(other)
      a = to_a
      (0..2).each do |i|
        d = a[i] - o[i]
        return d < 0 if d.abs >= Rodeo::TOLERANCE
      end
      false
    end

    def +(vector)
      raise TypeError, "a Point3d can't be added to a Point3d" if vector.is_a?(Point3d)
      Point3d.new(*Rodeo.add3(to_a, Rodeo.xyz_of(vector)))
    end

    # Point minus point is the vector between them (from the other point to this one); point minus vector is a point.
    def -(other)
      if other.is_a?(Vector3d)
        Point3d.new(*Rodeo.sub3(to_a, other.to_a))
      else
        Vector3d.new(*Rodeo.sub3(to_a, Rodeo.xyz_of(other)))
      end
    end

    def distance(other)
      Sketchup::Length.new(Rodeo.len3(Rodeo.sub3(Rodeo.xyz_of(other), to_a)))
    end

    # The closest point on a line, and the distance to it.
    def project_to_line(line)
      origin, dir = Rodeo.line_of(line)
      t = Rodeo.dot3(Rodeo.sub3(to_a, origin), dir) / Rodeo.dot3(dir, dir)
      Point3d.new(*Rodeo.add3(origin, Rodeo.mul3(dir, t)))
    end

    def distance_to_line(line)
      Sketchup::Length.new(Rodeo.len3(Rodeo.sub3(to_a, project_to_line(line).to_a)))
    end

    # The closest point on a plane.
    def project_to_plane(plane)
      point, normal = Rodeo.plane_of(plane)
      n = Rodeo.unit3(normal)
      d = Rodeo.dot3(Rodeo.sub3(to_a, point), n)
      Point3d.new(*Rodeo.sub3(to_a, Rodeo.mul3(n, d)))
    end

    def distance_to_plane(plane)
      point, normal = Rodeo.plane_of(plane)
      Sketchup::Length.new((Rodeo.dot3(Rodeo.sub3(to_a, point), normal) / Rodeo.len3(normal)).abs)
    end

    def on_line?(line) = distance_to_line(line).to_f < Rodeo::TOLERANCE

    def on_plane?(plane) = distance_to_plane(plane).to_f < Rodeo::TOLERANCE

    # Moves by the vector; with a length, the vector is scaled to that length first.
    def offset(vector, length = nil)
      v = Rodeo.xyz_of(vector)
      v = Rodeo.mul3(Rodeo.unit3(v), length.to_f) unless length.nil?
      Point3d.new(*Rodeo.add3(to_a, v))
    end

    def offset!(vector, length = nil)
      set!(*offset(vector, length).to_a)
    end

    def transform(transformation)
      Point3d.new(*Rodeo.mat_apply(transformation.to_a, to_a, 1.0))
    end

    def transform!(transformation)
      set!(*transform(transformation).to_a)
    end

    def vector_to(point)
      Vector3d.new(*Rodeo.sub3(Rodeo.xyz_of(point), to_a))
    end

    # The point w1 * p1 + w2 * p2 (p1 and p2 may be points or vectors; the result is a point).
    def self.linear_combination(w1, p1, w2, p2)
      Point3d.new(*Rodeo.add3(Rodeo.mul3(Rodeo.xyz_of(p1), w1.to_f), Rodeo.mul3(Rodeo.xyz_of(p2), w2.to_f)))
    end
  end

  # A direction and length in inches.
  class Vector3d
    def initialize(*args)
      @x, @y, @z = Rodeo.xyz_new(args)
    end

    def x = @x
    def y = @y
    def z = @z
    def x=(value)
      @x = value.to_f
    end
    def y=(value)
      @y = value.to_f
    end
    def z=(value)
      @z = value.to_f
    end

    def [](index)
      to_a[index]
    end

    def []=(index, value)
      case index
      when 0 then self.x = value
      when 1 then self.y = value
      when 2 then self.z = value
      else raise IndexError, "index #{index} is out of range for a vector"
      end
    end

    def set!(*args)
      @x, @y, @z = Rodeo.xyz_new(args)
      self
    end

    def to_a = [@x, @y, @z]

    def to_s
      "(#{Rodeo.format_length_inches(@x)}, #{Rodeo.format_length_inches(@y)}, #{Rodeo.format_length_inches(@z)})"
    end

    def inspect = "Vector3d(#{Rodeo.plain_number(@x)}, #{Rodeo.plain_number(@y)}, #{Rodeo.plain_number(@z)})"

    def ==(other)
      other.is_a?(Vector3d) && Rodeo.near3?(to_a, other.to_a)
    end
    alias eql? ==

    def hash = to_a.map { |v| v.round(3) }.hash

    def length = Sketchup::Length.new(Rodeo.len3(to_a))

    # Sets the length, keeping the direction.
    def length=(value)
      n = Rodeo.unit3(to_a)
      set!(*Rodeo.mul3(n, value.to_f))
    end

    # A zero vector normalizes to itself (no error), as SketchUp's does.
    def normalize = Vector3d.new(*Rodeo.unit3_or_zero(to_a))

    def normalize!
      set!(*Rodeo.unit3_or_zero(to_a))
    end

    def unitvector? = (Rodeo.len3(to_a) - 1.0).abs < Rodeo::TOLERANCE

    def valid? = Rodeo.len3(to_a) > 0.0

    def dot(other) = Rodeo.dot3(to_a, Rodeo.xyz_of(other))

    def %(other) = dot(other)

    # The cross product with a vector, or the vector scaled by a number.
    def *(other)
      return Vector3d.new(*Rodeo.mul3(to_a, other.to_f)) if other.is_a?(Numeric)
      Vector3d.new(*Rodeo.cross3(to_a, Rodeo.xyz_of(other)))
    end

    def cross(other) = Vector3d.new(*Rodeo.cross3(to_a, Rodeo.xyz_of(other)))

    def +(other)
      return Point3d.new(*Rodeo.add3(to_a, other.to_a)) if other.is_a?(Point3d)
      Vector3d.new(*Rodeo.add3(to_a, Rodeo.xyz_of(other)))
    end

    def -(other)
      Vector3d.new(*Rodeo.sub3(to_a, Rodeo.xyz_of(other)))
    end

    def reverse = Vector3d.new(*Rodeo.mul3(to_a, -1.0))

    def reverse!
      set!(*Rodeo.mul3(to_a, -1.0))
    end

    def angle_between(other)
      o = Rodeo.xyz_of(other)
      c = Rodeo.dot3(to_a, o) / (Rodeo.len3(to_a) * Rodeo.len3(o))
      Math.acos(c.clamp(-1.0, 1.0))
    end

    def parallel?(other)
      Rodeo.len3(Rodeo.cross3(to_a, Rodeo.xyz_of(other))) < 1e-9 * Rodeo.len3(to_a) * Rodeo.len3(Rodeo.xyz_of(other))
    end

    def perpendicular?(other)
      Rodeo.dot3(to_a, Rodeo.xyz_of(other)).abs < 1e-9 * Rodeo.len3(to_a) * Rodeo.len3(Rodeo.xyz_of(other))
    end

    def samedirection?(other)
      parallel?(other) && dot(other) > 0
    end

    # Three perpendicular unit axes with this vector as the third (the z axis). The first two follow the
    # AutoCAD arbitrary-axis rule (x is Y crossed with z, or Z crossed with z when z is nearly vertical);
    # SketchUp's exact rule is not written down, so this is a stand-in until it is checked.
    def axes
      z = Rodeo.unit3(to_a)
      base = z[0].abs < 1.0 / 64 && z[1].abs < 1.0 / 64 ? [0.0, 1.0, 0.0] : [0.0, 0.0, 1.0]
      x = Rodeo.unit3(Rodeo.cross3(base, z))
      y = Rodeo.cross3(z, x)
      [Vector3d.new(*x), Vector3d.new(*y), Vector3d.new(*z)]
    end

    def transform(transformation)
      Vector3d.new(*Rodeo.mat_apply(transformation.to_a, to_a, 0.0))
    end

    def transform!(transformation)
      set!(*transform(transformation).to_a)
    end

    # The w1 * v1 + w2 * v2 (the result is a vector).
    def self.linear_combination(w1, v1, w2, v2)
      Vector3d.new(*Rodeo.add3(Rodeo.mul3(Rodeo.xyz_of(v1), w1.to_f), Rodeo.mul3(Rodeo.xyz_of(v2), w2.to_f)))
    end
  end

  # A position in the plane, in inches.
  class Point2d
    def initialize(*args)
      case args.size
      when 0 then @x = @y = 0.0
      when 1
        a = args[0].to_a
        @x = a[0].to_f
        @y = a[1].to_f
      when 2 then @x, @y = args[0].to_f, args[1].to_f
      else raise ArgumentError, "wrong number of arguments (given #{args.size}, expected 0..2)"
      end
    end

    def x = @x
    def y = @y
    def x=(value)
      @x = value.to_f
    end
    def y=(value)
      @y = value.to_f
    end
    def [](index) = to_a[index]
    def to_a = [@x, @y]
    def to_s = "(#{Rodeo.format_length_inches(@x)}, #{Rodeo.format_length_inches(@y)})"
    def inspect = "Point2d(#{Rodeo.plain_number(@x)}, #{Rodeo.plain_number(@y)})"

    def ==(other) = other.is_a?(Point2d) && (@x - other.x).abs < Rodeo::TOLERANCE && (@y - other.y).abs < Rodeo::TOLERANCE

    def +(vector) = Point2d.new(@x + vector.x, @y + vector.y)
    def -(other)
      other.is_a?(Vector2d) ? Point2d.new(@x - other.x, @y - other.y) : Vector2d.new(@x - other.x, @y - other.y)
    end

    def distance(other) = Sketchup::Length.new(Math.hypot(@x - other.x, @y - other.y))
    def vector_to(other) = Vector2d.new(other.x - @x, other.y - @y)
  end

  # A direction in the plane, in inches.
  class Vector2d
    def initialize(*args)
      case args.size
      when 0 then @x = @y = 0.0
      when 1
        a = args[0].to_a
        @x = a[0].to_f
        @y = a[1].to_f
      when 2 then @x, @y = args[0].to_f, args[1].to_f
      else raise ArgumentError, "wrong number of arguments (given #{args.size}, expected 0..2)"
      end
    end

    def x = @x
    def y = @y
    def x=(value)
      @x = value.to_f
    end
    def y=(value)
      @y = value.to_f
    end
    def [](index) = to_a[index]
    def to_a = [@x, @y]
    def to_s = "(#{Rodeo.format_length_inches(@x)}, #{Rodeo.format_length_inches(@y)})"
    def inspect = "Vector2d(#{Rodeo.plain_number(@x)}, #{Rodeo.plain_number(@y)})"

    def ==(other) = other.is_a?(Vector2d) && (@x - other.x).abs < Rodeo::TOLERANCE && (@y - other.y).abs < Rodeo::TOLERANCE

    def length = Sketchup::Length.new(Math.hypot(@x, @y))
    def dot(other) = @x * other.x + @y * other.y
    def +(other) = Vector2d.new(@x + other.x, @y + other.y)
    def -(other) = Vector2d.new(@x - other.x, @y - other.y)
    def reverse = Vector2d.new(-@x, -@y)
    def normalize
      l = Math.hypot(@x, @y)
      raise ZeroDivisionError, "a zero-length vector can't be normalized" if l.zero?
      Vector2d.new(@x / l, @y / l)
    end
  end

  # A 4x4 affine transformation, stored as 16 Floats column by column, as SketchUp's to_a gives them:
  # a[12], a[13], a[14] are the translation. Applied to a point (w = 1) or a vector (w = 0).
  class Transformation
    # The 16 numbers for the arguments: nothing (identity), a number (uniform scale), a transformation or 16
    # numbers (copy), a point or vector or array of three (translation), (origin, zaxis), (origin, xaxis, yaxis),
    # (point, axis, angle) for a rotation, or (xaxis, yaxis, zaxis, origin).
    def self.from_args(args)
      case args.size
      when 0 then Rodeo.mat_identity
      when 1 then from_one(args[0])
      when 2
        origin = Rodeo.xyz_of(args[0])
        z = Rodeo.unit3(Rodeo.xyz_of(args[1]))
        x, y, = Vector3d.new(*z).axes.map(&:to_a)
        frame(x, y, z, origin)
      when 3
        if args[2].is_a?(Numeric)
          Rodeo.mat_about(Rodeo.xyz_of(args[0]), Rodeo.mat_from_rows(Rodeo.rotation_rows(Rodeo.xyz_of(args[1]), args[2].to_f), [0.0, 0.0, 0.0]))
        else
          x = Rodeo.unit3(Rodeo.xyz_of(args[1]))
          y0 = Rodeo.unit3(Rodeo.xyz_of(args[2]))
          z = Rodeo.unit3(Rodeo.cross3(x, y0))
          frame(x, Rodeo.cross3(z, x), z, Rodeo.xyz_of(args[0]))
        end
      when 4 then frame(Rodeo.xyz_of(args[0]), Rodeo.xyz_of(args[1]), Rodeo.xyz_of(args[2]), Rodeo.xyz_of(args[3]))
      else raise ArgumentError, "wrong number of arguments (given #{args.size}, expected 0..4)"
      end
    end

    def self.from_one(arg)
      case arg
      when Numeric
        s = arg.to_f
        Rodeo.flat_of([[s, 0.0, 0.0, 0.0], [0.0, s, 0.0, 0.0], [0.0, 0.0, s, 0.0], [0.0, 0.0, 0.0, 1.0]])
      when Transformation then arg.to_a
      when Array
        if arg.size == 16 && arg.all? { |v| v.is_a?(Numeric) }
          arg.map(&:to_f)
        else
          Rodeo.mat_translation(Rodeo.xyz_of(arg))
        end
      when Point3d, Vector3d then Rodeo.mat_translation(arg.to_a)
      else raise TypeError, "a Transformation can't be made from #{arg.class}"
      end
    end

    # The matrix whose columns are x, y, z and whose translation is the origin.
    def self.frame(x, y, z, origin)
      [x[0], x[1], x[2], 0.0, y[0], y[1], y[2], 0.0, z[0], z[1], z[2], 0.0, origin[0], origin[1], origin[2], 1.0]
    end

    def self.from_flat(a)
      t = allocate
      t.instance_variable_set(:@a, a)
      t
    end

    def initialize(*args)
      @a = Transformation.from_args(args)
    end

    def self.translation(vector) = new(vector)

    def self.rotation(point, vector, angle) = new(point, vector, angle)

    # scaling(s), scaling(point, s), scaling(xs, ys, zs), scaling(point, xs, ys, zs), all about the origin unless a point is given.
    def self.scaling(*args)
      about = args.size == 2 || args.size == 4 ? Rodeo.xyz_of(args.shift) : [0.0, 0.0, 0.0]
      xs, ys, zs = args.size == 1 ? [args[0], args[0], args[0]] : args
      diag = [[xs.to_f, 0.0, 0.0], [0.0, ys.to_f, 0.0], [0.0, 0.0, zs.to_f]]
      from_flat(Rodeo.mat_about(about, Rodeo.mat_from_rows(diag, [0.0, 0.0, 0.0])))
    end

    # The transformation with these axes and origin (given in that order).
    def self.axes(origin, xaxis, yaxis, zaxis) = new(xaxis, yaxis, zaxis, origin)

    # Each of the 16 numbers blended by the weight (0 gives t1, 1 gives t2). Rotations are not slerped (a basic blend).
    def self.interpolate(t1, t2, weight)
      w = weight.to_f
      a = t1.to_a
      b = t2.to_a
      from_flat(Array.new(16) { |k| a[k] + (b[k] - a[k]) * w })
    end

    def to_a = @a.dup

    def set!(*args)
      @a = Transformation.from_args(args)
      self
    end

    def *(other)
      case other
      when Transformation then Transformation.from_flat(Rodeo.mat_mul(@a, other.to_a))
      when Point3d then Point3d.new(*Rodeo.mat_apply(@a, other.to_a, 1.0))
      when Vector3d then Vector3d.new(*Rodeo.mat_apply(@a, other.to_a, 0.0))
      when Array
        raise TypeError, "an Array times a Transformation must be a point of three numbers" unless other.size == 3
        Rodeo.mat_apply(@a, Rodeo.xyz_of(other), 1.0)
      else raise TypeError, "a Transformation multiplies a Transformation, Point3d, Vector3d or Array"
      end
    end

    def inverse = Transformation.from_flat(Rodeo.mat_inverse(@a))

    def invert!
      @a = Rodeo.mat_inverse(@a)
      self
    end

    def identity?
      Rodeo.mat_identity.each_index.all? { |k| (@a[k] - Rodeo.mat_identity[k]).abs < 1e-9 }
    end

    def ==(other)
      other.is_a?(Transformation) && @a.each_index.all? { |k| (@a[k] - other.to_a[k]).abs < 1e-9 }
    end

    def origin = Point3d.new(@a[12], @a[13], @a[14])
    def xaxis = Vector3d.new(@a[0], @a[1], @a[2])
    def yaxis = Vector3d.new(@a[4], @a[5], @a[6])
    def zaxis = Vector3d.new(@a[8], @a[9], @a[10])

    # The rotation angles (radians) about x, y and z, read from the matrix (a basic decomposition).
    def rotx = Math.atan2(rows[2][1], rows[2][2])
    def roty = Math.atan2(-rows[2][0], Math.sqrt(rows[2][1]**2 + rows[2][2]**2))
    def rotz = Math.atan2(rows[1][0], rows[0][0])

    def xscale = Math.sqrt(@a[0]**2 + @a[1]**2 + @a[2]**2)
    def yscale = Math.sqrt(@a[4]**2 + @a[5]**2 + @a[6]**2)
    def zscale = Math.sqrt(@a[8]**2 + @a[9]**2 + @a[10]**2)

    def to_s = "Transformation(#{@a.map { |v| Rodeo.plain_number(v) }.join(', ')})"
    def inspect = to_s

    private

    def rows = Rodeo.rows_of(@a)
  end

  # Affine 2D transformations as 3x3 matrices, column-major (nine Floats, the third column is the translation).
  class Transformation2d
    def initialize(*args)
      @m = if args.empty?
             [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
           elsif args.size == 1 && args[0].is_a?(Vector2d)
             Transformation2d.translation(args[0]).to_a
           elsif args.size == 1 && args[0].is_a?(Transformation2d)
             args[0].to_a
           elsif args.size == 1 && args[0].is_a?(Array) && args[0].size == 9
             args[0].map(&:to_f)
           else
             raise ArgumentError, "Transformation2d.new takes nothing, a Vector2d, a Transformation2d or 9 numbers"
           end
    end

    def self.translation(vector)
      new_from([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, vector.x.to_f, vector.y.to_f, 1.0])
    end

    def self.rotation(point, angle)
      c = Math.cos(angle.to_f)
      s = Math.sin(angle.to_f)
      mv = [c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0]
      about = mul2([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, point.x.to_f, point.y.to_f, 1.0], mv)
      new_from(mul2(about, [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, -point.x.to_f, -point.y.to_f, 1.0]))
    end

    # scaling(s) or scaling(xs, ys)
    def self.scaling(*args)
      xs, ys = args.size == 1 ? [args[0].to_f, args[0].to_f] : [args[0].to_f, args[1].to_f]
      new_from([xs, 0.0, 0.0, 0.0, ys, 0.0, 0.0, 0.0, 1.0])
    end

    def self.new_from(m)
      t = allocate
      t.instance_variable_set(:@m, m)
      t
    end

    def self.mul2(a, b)
      Array.new(9) { |k| i = k % 3; j = k / 3; (0..2).sum { |q| a[3 * q + i] * b[3 * j + q] } }
    end

    def mul2(a, b) = Transformation2d.mul2(a, b)

    def to_a = @m.dup

    def *(other)
      case other
      when Transformation2d then Transformation2d.new_from(mul2(@m, other.to_a))
      when Point2d
        Point2d.new(*apply(other.x, other.y, 1.0))
      when Vector2d
        Vector2d.new(*apply(other.x, other.y, 0.0))
      else raise TypeError, "a Transformation2d multiplies a Transformation2d, Point2d or Vector2d"
      end
    end

    def apply(x, y, w)
      [@m[0] * x + @m[3] * y + @m[6] * w, @m[1] * x + @m[4] * y + @m[7] * w]
    end

    def identity? = @m.each_with_index.all? { |v, k| (v - ([0, 4, 8].include?(k) ? 1.0 : 0.0)).abs < 1e-9 }
  end

  # A rectangle in the plane (min and max corners), empty until a point is added.
  class Bounds2d
    def initialize(*args)
      @min = [Float::INFINITY, Float::INFINITY]
      @max = [-Float::INFINITY, -Float::INFINITY]
      return if args.empty?
      other = args[0]
      return unless other.is_a?(Bounds2d)
      add(other.min, other.max) if other.valid?
    end

    def add(*points)
      points.each do |p|
        if p.is_a?(Bounds2d)
          next unless p.valid?
          add(p.min, p.max)
        elsif p.is_a?(Array) && !p.empty? && !p.first.is_a?(Numeric)
          add(*p)
        else
          xy = p.to_a
          @min = [[@min[0], xy[0].to_f].min, [@min[1], xy[1].to_f].min]
          @max = [[@max[0], xy[0].to_f].max, [@max[1], xy[1].to_f].max]
        end
      end
      self
    end

    def min = Point2d.new(*@min)
    def max = Point2d.new(*@max)
    def width = Sketchup::Length.new(valid? ? @max[0] - @min[0] : 0.0)
    def height = Sketchup::Length.new(valid? ? @max[1] - @min[1] : 0.0)
    def valid? = @min[0] <= @max[0] && @min[1] <= @max[1]
    def empty? = !valid?

    def contains?(point)
      valid? && point.x >= @min[0] && point.x <= @max[0] && point.y >= @min[1] && point.y <= @max[1]
    end

    def clear
      initialize
    end
  end

  # Three-dimensional bounds, in inches. Empty until something is added.
  class BoundingBox
    def initialize
      @min = [Float::INFINITY, Float::INFINITY, Float::INFINITY]
      @max = [-Float::INFINITY, -Float::INFINITY, -Float::INFINITY]
    end

    # Points, arrays of three numbers, arrays of points, or other bounding boxes (added whole).
    def add(*items)
      items.each do |item|
        if item.is_a?(BoundingBox)
          next unless item.valid?
          add(item.min, item.max)
        elsif item.is_a?(Array) && !item.empty? && !item.first.is_a?(Numeric)
          add(*item)
        else
          p = Rodeo.xyz_of(item)
          @min = (0..2).map { |i| [@min[i], p[i]].min }
          @max = (0..2).map { |i| [@max[i], p[i]].max }
        end
      end
      self
    end

    def clear
      initialize
    end

    def min = Point3d.new(*@min)
    def max = Point3d.new(*@max)
    def valid? = (0..2).all? { |i| @min[i] <= @max[i] }
    def empty? = !valid?

    def center
      return Point3d.new(0, 0, 0) unless valid?
      Point3d.new(*(0..2).map { |i| (@min[i] + @max[i]) / 2.0 })
    end

    def width = Sketchup::Length.new(valid? ? @max[0] - @min[0] : 0.0)
    def height = Sketchup::Length.new(valid? ? @max[1] - @min[1] : 0.0)
    def depth = Sketchup::Length.new(valid? ? @max[2] - @min[2] : 0.0)

    def diagonal
      Sketchup::Length.new(valid? ? Rodeo.len3(Rodeo.sub3(@max, @min)) : 0.0)
    end

    # Corners 0 to 7 in SketchUp's order: bit 0 picks x, bit 1 picks y, bit 2 picks z (0 is the min corner, 7 the max).
    def corner(index)
      raise ArgumentError, "corner index must be 0 to 7" unless (0..7).include?(index)
      c = (0..2).map { |i| index[i].zero? ? @min[i] : @max[i] }
      Point3d.new(*c)
    end

    def contains?(item)
      return false unless valid?
      if item.is_a?(BoundingBox)
        return false unless item.valid?
        return contains?(item.min) && contains?(item.max)
      end
      p = Rodeo.xyz_of(item)
      (0..2).all? { |i| p[i] >= @min[i] && p[i] <= @max[i] }
    end

    # The box where this one and the other overlap (empty when they don't).
    def intersect(other)
      box = BoundingBox.new
      return box unless valid? && other.valid?
      omin = other.min.to_a
      omax = other.max.to_a
      lo = (0..2).map { |i| [@min[i], omin[i]].max }
      hi = (0..2).map { |i| [@max[i], omax[i]].min }
      box.add(lo, hi) if (0..2).all? { |i| lo[i] <= hi[i] }
      box
    end
  end

  # A mesh of points and polygons. Indexes start at 1. A negative index in a polygon marks the edge that
  # leads from that point as hidden, as SketchUp does.
  class PolygonMesh
    def initialize(*_ignored)
      @points = []
      @polygons = []
      @uvs = { true => {}, false => {} }
    end

    # The index of the point, adding it unless an equal point is already there (then its index).
    def add_point(point)
      p = Rodeo.xyz_of(point)
      found = @points.index { |q| Rodeo.near3?(q.to_a, p, 1e-9) }
      return found + 1 if found
      @points << Point3d.new(*p)
      @points.size
    end

    # The polygon from point indexes or Point3d objects (a Point3d is added, or found, and its index used),
    # given as one array or as arguments. Returns its index.
    def add_polygon(*args)
      items = args.size == 1 && args[0].is_a?(Array) ? args[0] : args
      indexes = items.map { |item| item.is_a?(Integer) ? item : add_point(item) }
      raise ArgumentError, "a polygon needs at least three points" if indexes.size < 3
      indexes.each do |i|
        raise ArgumentError, "point index #{i} is out of range" if i.zero? || i.abs > @points.size
      end
      @polygons << indexes
      @polygons.size
    end

    def points = @points.dup
    def polygons = @polygons.map(&:dup)
    def count_points = @points.size
    def count_polygons = @polygons.size

    def point_at(index)
      return nil unless index.abs.between?(1, @points.size)
      @points[index.abs - 1]
    end

    # The index of the point (equal within the tolerance), or 0 when there is none.
    def point_index(point)
      p = Rodeo.xyz_of(point)
      found = @points.index { |q| Rodeo.near3?(q.to_a, p) }
      found ? found + 1 : 0
    end

    # The point indexes of the polygon as stored (negative where an edge is hidden), or nil.
    def polygon_at(index)
      return nil unless index.abs.between?(1, @polygons.size)
      @polygons[index.abs - 1].dup
    end

    def polygon_points_at(index)
      poly = polygon_at(index)
      return nil unless poly
      poly.map { |i| @points[i.abs - 1] }
    end

    def set_point(index, point)
      raise ArgumentError, "point index #{index} is out of range" unless index.abs.between?(1, @points.size)
      @points[index.abs - 1] = Point3d.new(*Rodeo.xyz_of(point))
      true
    end

    # UV coordinates for a point, for the front or the back. The point is a Point3d (only x and y are used).
    def set_uv(index, uvq, front = true)
      raise ArgumentError, "point index #{index} is out of range" unless index.abs.between?(1, @points.size)
      @uvs[front ? true : false][index.abs] = Point3d.new(*Rodeo.xyz_of(uvq))
      true
    end

    def uv_at(index, front = true)
      @uvs[front ? true : false][index.abs]
    end

    # The UV coordinates for each point index that has one, in index order.
    def uvs(front = true)
      table = @uvs[front ? true : false]
      # A point never given a UV reads as (0, 0, 0), as SketchUp's dense UV table does (not nil).
      (1..@points.size).map { |i| table[i] || Point3d.new(0, 0, 0) }
    end

    # Vertex normals exist only on meshes read from faces (SketchUp's PolygonMeshNormals flag), which this
    # mesh never is, so there is none: nil, as SketchUp gives for a mesh without normals.
    def normal_at(index)
      nil
    end

    def transform!(transformation)
      @points = @points.map { |p| p.transform(transformation) }
      true
    end
  end

  # Latitude and longitude, in degrees.
  class LatLong
    def initialize(*args)
      if args.empty?
        @lat = @long = 0.0
      elsif args.size == 1 && args[0].respond_to?(:to_a)
        a = args[0].to_a
        @lat = a[0].to_f
        @long = a[1].to_f
      elsif args.size == 2
        @lat = args[0].to_f
        @long = args[1].to_f
      else
        raise ArgumentError, "a LatLong is (latitude, longitude), an array of two, or nothing"
      end
    end

    def latitude = @lat
    def longitude = @long
    def to_a = [@lat, @long]
    def to_s = "(#{Rodeo.plain_number(@lat)}, #{Rodeo.plain_number(@long)})"
    def inspect = "LatLong#{to_s}"
  end

  # A position in the Universal Transverse Mercator grid: zone number, zone letter, easting and northing in metres.
  # Conversion to and from LatLong is not done (not written here yet).
  class UTM
    def initialize(*args)
      if args.empty?
        @zone = 0
        @letter = ""
        @x = @y = 0.0
      elsif args.size == 1 && args[0].respond_to?(:to_a) && !args[0].is_a?(Numeric)
        a = args[0].to_a
        @zone, @letter, @x, @y = a[0].to_i, a[1].to_s, a[2].to_f, a[3].to_f
      elsif args.size == 4
        @zone, @letter, @x, @y = args[0].to_i, args[1].to_s, args[2].to_f, args[3].to_f
      else
        raise ArgumentError, "a UTM is (zone, letter, x, y), an array of four, or nothing"
      end
    end

    def zone_number = @zone
    def zone_letter = @letter
    def x = @x
    def y = @y
    def to_a = [@zone, @letter, @x, @y]
    def to_s = "#{@zone}#{@letter} #{Rodeo.plain_number(@x)} #{Rodeo.plain_number(@y)}"
    def inspect = "UTM(#{to_s})"
  end

  # The point where two lines cross, or nil when they are parallel or do not meet.
  def self.intersect_line_line(line1, line2)
    o1, d1 = Rodeo.line_of(line1)
    o2, d2 = Rodeo.line_of(line2)
    closest = closest_on_lines(o1, d1, o2, d2)
    return nil if closest.nil?
    p1, p2 = closest
    return nil unless Rodeo.len3(Rodeo.sub3(p1, p2)) < Rodeo::TOLERANCE
    Point3d.new(*Rodeo.mul3(Rodeo.add3(p1, p2), 0.5))
  end

  # The two closest points on two infinite lines, or nil when they are parallel.
  def self.closest_points(line1, line2)
    o1, d1 = Rodeo.line_of(line1)
    o2, d2 = Rodeo.line_of(line2)
    pair = closest_on_lines(o1, d1, o2, d2)
    pair && pair.map { |p| Point3d.new(*p) }
  end

  def self.closest_on_lines(o1, d1, o2, d2)
    a = Rodeo.dot3(d1, d1)
    b = Rodeo.dot3(d1, d2)
    c = Rodeo.dot3(d2, d2)
    w = Rodeo.sub3(o1, o2)
    d = Rodeo.dot3(d1, w)
    e = Rodeo.dot3(d2, w)
    denom = a * c - b * b
    return nil if denom.abs < 1e-12 * a * c
    s = (b * e - c * d) / denom
    t = (a * e - b * d) / denom
    [Rodeo.add3(o1, Rodeo.mul3(d1, s)), Rodeo.add3(o2, Rodeo.mul3(d2, t))]
  end

  # The point where a line meets a plane, or nil when the line is parallel to the plane.
  def self.intersect_line_plane(line, plane)
    o, d = Rodeo.line_of(line)
    p0, n = Rodeo.plane_of(plane)
    denom = Rodeo.dot3(d, n)
    return nil if denom.abs < 1e-12 * Rodeo.len3(d) * Rodeo.len3(n)
    t = Rodeo.dot3(Rodeo.sub3(p0, o), n) / denom
    Point3d.new(*Rodeo.add3(o, Rodeo.mul3(d, t)))
  end

  # The line where two planes meet, as [point, vector], or nil when they are parallel.
  def self.intersect_plane_plane(plane1, plane2)
    p1, n1 = Rodeo.plane_of(plane1)
    p2, n2 = Rodeo.plane_of(plane2)
    dir = Rodeo.cross3(n1, n2)
    return nil if Rodeo.len3(dir) < 1e-12 * Rodeo.len3(n1) * Rodeo.len3(n2)
    c1 = Rodeo.dot3(n1, p1)
    c2 = Rodeo.dot3(n2, p2)
    n1n1 = Rodeo.dot3(n1, n1)
    n2n2 = Rodeo.dot3(n2, n2)
    n1n2 = Rodeo.dot3(n1, n2)
    k = n1n1 * n2n2 - n1n2 * n1n2
    point = Rodeo.add3(Rodeo.mul3(n1, (c1 * n2n2 - c2 * n1n2) / k), Rodeo.mul3(n2, (c2 * n1n1 - c1 * n1n2) / k))
    [Point3d.new(*point), Vector3d.new(*dir)]
  end

  # The linear combination w1 * a + w2 * b of two points or two vectors, the class of the first.
  def self.linear_combination(weight1, pt_or_vect1, weight2, pt_or_vect2)
    sum = Rodeo.add3(Rodeo.mul3(Rodeo.xyz_of(pt_or_vect1), weight1.to_f), Rodeo.mul3(Rodeo.xyz_of(pt_or_vect2), weight2.to_f))
    pt_or_vect1.is_a?(Vector3d) ? Vector3d.new(*sum) : Point3d.new(*sum)
  end

  # The plane [a, b, c, d] through at least three points, by least squares (the normal is the direction of least spread).
  def self.fit_plane_to_points(*args)
    pts = args.size == 1 && args[0].is_a?(Array) ? args[0] : args
    raise ArgumentError, "a plane needs at least three points" if pts.size < 3
    xyz = pts.map { |p| Rodeo.xyz_of(p) }
    centre = xyz.reduce([0.0, 0.0, 0.0]) { |acc, p| Rodeo.add3(acc, p) }.map { |v| v / xyz.size }
    cov = Array.new(3) { Array.new(3, 0.0) }
    xyz.each do |p|
      d = Rodeo.sub3(p, centre)
      3.times { |i| 3.times { |j| cov[i][j] += d[i] * d[j] } }
    end
    normal = smallest_eigenvector(cov)
    d = -Rodeo.dot3(normal, centre)
    [normal[0], normal[1], normal[2], d]
  end

  # The eigenvector of the smallest eigenvalue of a symmetric 3x3 matrix (Jacobi rotations).
  def self.smallest_eigenvector(m)
    a = m.map(&:dup)
    v = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
    40.times do
      p, q = [[0, 1], [0, 2], [1, 2]].max_by { |i, j| a[i][j].abs }
      break if a[p][q].abs < 1e-14
      theta = (a[q][q] - a[p][p]) / (2.0 * a[p][q])
      t = (theta >= 0 ? 1.0 : -1.0) / (theta.abs + Math.sqrt(theta * theta + 1.0))
      c = 1.0 / Math.sqrt(t * t + 1.0)
      s = t * c
      3.times do |k|
        akp = a[k][p]
        akq = a[k][q]
        a[k][p] = c * akp - s * akq
        a[k][q] = s * akp + c * akq
      end
      3.times do |k|
        apk = a[p][k]
        aqk = a[q][k]
        a[p][k] = c * apk - s * aqk
        a[q][k] = s * apk + c * aqk
      end
      3.times do |k|
        vkp = v[k][p]
        vkq = v[k][q]
        v[k][p] = c * vkp - s * vkq
        v[k][q] = s * vkp + c * vkq
      end
    end
    idx = (0..2).min_by { |i| a[i][i] }
    Rodeo.unit3([v[0][idx], v[1][idx], v[2][idx]])
  end

  # Whether a point is inside a polygon (its x and y only). A point on the border gives check_border.
  def self.point_in_polygon_2D(point, polygon, check_border)
    px = point.x.to_f
    py = point.y.to_f
    pts = polygon.map { |p| [p.x.to_f, p.y.to_f] }
    n = pts.size
    on_edge = (0...n).any? do |i|
      a = pts[i]
      b = pts[(i + 1) % n]
      cross = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])
      len = Math.hypot(b[0] - a[0], b[1] - a[1])
      within = px >= [a[0], b[0]].min - Rodeo::TOLERANCE && px <= [a[0], b[0]].max + Rodeo::TOLERANCE &&
               py >= [a[1], b[1]].min - Rodeo::TOLERANCE && py <= [a[1], b[1]].max + Rodeo::TOLERANCE
      len > 0 && cross.abs / len < Rodeo::TOLERANCE && within
    end
    return check_border if on_edge
    inside = false
    j = n - 1
    n.times do |i|
      xi, yi = pts[i]
      xj, yj = pts[j]
      inside = !inside if (yi > py) != (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi
      j = i
    end
    inside
  end

  # Triangles (three points each, as Point3d) that cover a planar polygon, with any holes given as more loops.
  # Ear clipping; holes are not supported yet and raise ArgumentError.
  def self.tesselate(polygon_loop_points, *inner_loop_points)
    Rodeo.ear_clip(polygon_loop_points.map { |p| Point3d.new(*Rodeo.xyz_of(p)) }, inner_loop_points)
  end
end

# The constants SketchUp defines at the top level for the origin, the axes and the identity.
ORIGIN = Geom::Point3d.new(0, 0, 0) unless defined?(ORIGIN)
X_AXIS = Geom::Vector3d.new(1, 0, 0) unless defined?(X_AXIS)
Y_AXIS = Geom::Vector3d.new(0, 1, 0) unless defined?(Y_AXIS)
Z_AXIS = Geom::Vector3d.new(0, 0, 1) unless defined?(Z_AXIS)
IDENTITY = Geom::Transformation.new unless defined?(IDENTITY)
ORIGIN_2D = Geom::Point2d.new(0, 0) if defined?(Geom::Point2d) && !defined?(ORIGIN_2D)
X_AXIS_2D = Geom::Vector2d.new(1, 0) if defined?(Geom::Vector2d) && !defined?(X_AXIS_2D)
Y_AXIS_2D = Geom::Vector2d.new(0, 1) if defined?(Geom::Vector2d) && !defined?(Y_AXIS_2D)
IDENTITY_2D = Geom::Transformation2d.new if defined?(Geom::Transformation2d) && !defined?(IDENTITY_2D)
