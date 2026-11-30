# Sketchup::InputPoint (where a tool's click or move lands, snapped to what is under it) and
# Sketchup::PickHelper (what is under a pixel, or a window or a segment of pixels).
#
# Both ask the editor: a snap is the host call snap_point (the page's snapPoint, or the plain point under the
# pixel), and a pick is pick_at / pick_window (the page's pickAt, pickWindow). The objects they hand back are the
# Ruby objects of the drawing (Rodeo.entity_for_key), so an edge found by a pick is the same object as the one
# the extension made.

module Rodeo
  # The Ruby object of a drawing object, or of one of its parts (a key such as "id/e0"). The object is made when
  # there is none yet; nil when the drawing has no such object. A part key that is not made yet gives the
  # first object of its drawing object.
  def self.entity_for_key(key)
    return nil if key.nil?

    found = lookup(key)
    return found if found

    expand(data(key.to_s.split("/").first)).first
  end
end

module Sketchup
  class InputPoint
    # The tooltip SketchUp shows for each kind of snap.
    TOOLTIPS = {
      "end" => "Endpoint",
      "mid" => "Midpoint",
      "center" => "Center",
      "intersection" => "Intersection",
      "edge" => "On Edge",
    }.freeze

    def initialize(point = nil)
      @valid = false
      @position = nil
      @kind = ""
      @tooltip = ""
      @edge = @face = @vertex = nil
      unless point.nil?
        @position = Geom::Point3d.new(*Rodeo.xyz_of(point))
        @valid = true
      end
    end

    # Picks the input point under a pixel: the snap the editor gives (the point, its kind and the object it is on),
    # or, when `other` is given, the same with that input point as the start of an inference.
    def pick(view, x, y, _other = nil)
      answer = Rodeo::Host.call(:snap_point, x.to_i, y.to_i)
      @position = Geom::Point3d.new(*Rodeo.point_inch(answer["at"]))
      @valid = true
      @kind = answer["kind"].to_s
      @tooltip = TOOLTIPS.fetch(@kind, "")
      target = Rodeo.entity_for_key(answer["id"])
      @edge = target.is_a?(Sketchup::Edge) ? target : nil
      @face = target.is_a?(Sketchup::Face) ? target : nil
      @vertex = answer["vertex"] ? Rodeo.entity_for_key(answer["vertex"]) : nil
      self
    end

    def position
      @position || Geom::Point3d.new(0.0, 0.0, 0.0)
    end

    def valid?
      @valid
    end

    def display?
      @valid
    end

    # Records a small square at the input point (SketchUp draws its cursor marker like this).
    def draw(view)
      return self unless @valid

      p = view.screen_coords(position)
      s = 4
      view.draw2d(GL_LINE_LOOP, [[p.x - s, p.y - s], [p.x + s, p.y - s], [p.x + s, p.y + s], [p.x - s, p.y + s]])
      self
    end

    def tooltip
      @tooltip
    end

    def copy!(other)
      raise TypeError, "#{other.class} is not an InputPoint" unless other.is_a?(InputPoint)

      @valid = other.valid?
      @position = other.valid? ? Geom::Point3d.new(*other.position.to_a) : nil
      @kind = other.instance_variable_get(:@kind)
      @tooltip = other.tooltip
      @edge = other.edge
      @face = other.face
      @vertex = other.vertex
      self
    end

    def clear
      @valid = false
      @position = nil
      @kind = ""
      @tooltip = ""
      @edge = @face = @vertex = nil
      self
    end

    def face
      @face
    end

    def edge
      @edge
    end

    def vertex
      @vertex
    end

    # The number of nested containers the point is in: none here (the editor's drawing is flat).
    def depth
      0
    end

    # 0 on a vertex, 1 on an edge, 2 on a face, 3 for a free point, 0 when there is no point.
    def degrees_of_freedom
      return 0 unless @valid
      return 0 if @vertex
      return 1 if @edge
      return 2 if @face

      3
    end

    def transformation
      Geom::Transformation.new
    end

    # The path of the instances the point is in: none (the drawing has no instance path here).
    def instance_path
      nil
    end

    def ==(other)
      return false unless other.is_a?(InputPoint) && other.valid? == valid?
      return true unless valid?

      Rodeo.near3?(position.to_a, other.position.to_a)
    end
  end

  class PickHelper
    PICK_INSIDE = 0 unless const_defined?(:PICK_INSIDE, false)
    PICK_CROSSING = 1 unless const_defined?(:PICK_CROSSING, false)

    def initialize(view = nil, x = nil, y = nil, aperture = 0)
      @view = view || Sketchup.active_model.active_view
      @x = x && x.to_i
      @y = y && y.to_i
      @aperture = aperture.to_i
      @picks = []
    end

    def view
      @view
    end

    # Sets the pixel the next pick looks at, and forgets the last pick.
    def init(x, y, aperture = 0)
      @x = x.to_i
      @y = y.to_i
      @aperture = aperture.to_i
      @picks = []
      nil
    end

    # Picks what is under the pixel (within the aperture, in pixels): the count of what was picked, topmost first.
    def do_pick(x = nil, y = nil, aperture = nil)
      px = x.nil? ? @x : x
      py = y.nil? ? @y : y
      raise ArgumentError, "no pixel to pick: give do_pick a position or call init first" if px.nil? || py.nil?

      ids = Rodeo::Host.call(:pick_at, px.to_i, py.to_i, (aperture.nil? ? @aperture : aperture).to_i)
      @picks = ids.map { |id| Rodeo.entity_for_key(id) }.compact
      count
    end

    def count
      @picks.length
    end

    def all_picked
      @picks.dup
    end

    def best_picked
      @picks.first
    end

    def picked_face
      @picks.find { |e| e.is_a?(Sketchup::Face) }
    end

    def picked_edge
      @picks.find { |e| e.is_a?(Sketchup::Edge) }
    end

    def picked_element
      @picks.first
    end

    def element_at(index)
      @picks[index]
    end

    def leaf_at(index)
      @picks[index]
    end

    # The instances the element is in, outermost first: none, since the drawing has no instances in paths here.
    def path_at(index)
      return nil unless @picks[index]

      []
    end

    def depth_at(index)
      @picks[index] ? 0 : nil
    end

    def transformation_at(index)
      @picks[index] ? Geom::Transformation.new : nil
    end

    # Picks along the pixel line from one point to another (each point a screen position): the objects under it.
    def pick_segment(start_point, end_point)
      a = screen_pair(start_point)
      b = screen_pair(end_point)
      steps = [((Math.hypot(b[0] - a[0], b[1] - a[1]) / 4.0).ceil), 1].max
      seen = {}
      @picks = []
      (0..steps).each do |i|
        t = i.to_f / steps
        ids = Rodeo::Host.call(:pick_at, (a[0] + (b[0] - a[0]) * t).round, (a[1] + (b[1] - a[1]) * t).round, @aperture)
        ids.each do |id|
          next if seen[id]

          seen[id] = true
          entity = Rodeo.entity_for_key(id)
          @picks << entity if entity
        end
      end
      count
    end

    # Whether a model point's screen position is within the aperture (pixels) of the pixel given.
    def test_point(point, x, y, aperture = 0)
      sc = @view.screen_coords(point)
      Math.hypot(sc.x - x.to_f, sc.y - y.to_f) <= aperture.to_f
    end

    # Picks the objects inside (PICK_INSIDE) or crossing (PICK_CROSSING) a window between two screen positions.
    def window_pick(start_point, end_point, pick_type)
      a = screen_pair(start_point)
      b = screen_pair(end_point)
      ids = Rodeo::Host.call(:pick_window, a[0].round, a[1].round, b[0].round, b[1].round, pick_type == PICK_CROSSING ? "crossing" : "inside")
      @picks = ids.map { |id| Rodeo.entity_for_key(id) }.compact
      count
    end

    # Picks inside or crossing the screen rectangle a bounding box covers (its eight corners in the view).
    def boundingbox_pick(bounding_box, pick_type, _transformation = nil)
      lo = bounding_box.min.to_a
      hi = bounding_box.max.to_a
      corners = [0, 1].repeated_permutation(3).map do |bits|
        Geom::Point3d.new(*[0, 1, 2].map { |i| bits[i].zero? ? lo[i] : hi[i] })
      end
      pixels = corners.map { |c| screen_pair(@view.screen_coords(c)) }
      xs = pixels.map(&:first)
      ys = pixels.map(&:last)
      window_pick(Geom::Point3d.new(xs.min, ys.min, 0.0), Geom::Point3d.new(xs.max, ys.max, 0.0), pick_type)
    end

    private

    def screen_pair(point)
      a = point.respond_to?(:to_a) ? point.to_a : point
      [a[0].to_f, a[1].to_f]
    end
  end
end
