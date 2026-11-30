# Sketchup::View (the view the tools draw in) and Sketchup::Camera (a plan camera worked out from the view).
#
# The editor draws the plan canvas; this file works out where things are on it. A view state is the
# editor's own: scale (screen pixels per millimetre), originX and originY (the screen pixel of the model's
# 0,0; model +y is up the screen, so y grows upwards in the model and downwards on the screen), width and
# height. It comes with every tool event (Rodeo.current_view_state) or from the host (view_state).
#
# Drawing calls are not drawn here: they are recorded as display items (kind, space, points in millimetres
# for model space or pixels for screen space, colour, width, dash) and the tool pump hands them to the page
# as its answer (api/41_tools.rb). Setters that would change the editor's own view (zoom, camera,
# animation, refresh timing) are stored or do nothing, and each says so.

GL_POINTS = 0 unless defined?(GL_POINTS)
GL_LINES = 1 unless defined?(GL_LINES)
GL_LINE_LOOP = 2 unless defined?(GL_LINE_LOOP)
GL_LINE_STRIP = 3 unless defined?(GL_LINE_STRIP)
GL_TRIANGLES = 4 unless defined?(GL_TRIANGLES)
GL_TRIANGLE_STRIP = 5 unless defined?(GL_TRIANGLE_STRIP)
GL_TRIANGLE_FAN = 6 unless defined?(GL_TRIANGLE_FAN)
GL_QUADS = 7 unless defined?(GL_QUADS)
GL_QUAD_STRIP = 8 unless defined?(GL_QUAD_STRIP)
GL_POLYGON = 9 unless defined?(GL_POLYGON)

module Rodeo
  # The view state of the event being handled (set by the tool pump), or nil outside one.
  class << self
    attr_accessor :current_view_state
  end

  # Colours and points as the items carry them.
  module ViewDraw
    LINE_MODES = {
      GL_LINES => :lines, GL_LINE_STRIP => :strip, GL_LINE_LOOP => :loop, GL_POINTS => :points,
    }.freeze

    # Points given as arguments, or as arrays of them (nested), flattened to one list. An array whose first
    # element is a number is one point (x, y or x, y, z).
    def self.flatten_points(args)
      args.flat_map do |a|
        a.is_a?(Array) && !a.first.is_a?(Numeric) ? flatten_points(a) : [a]
      end
    end

    # A Sketchup::Color, a colour name, a number, or an array of channels, as a Color; nil for nil.
    def self.color_of(value)
      case value
      when nil then nil
      when Sketchup::Color then value
      when String then Sketchup::Color.new(value)
      when Array then Sketchup::Color.new(*value)
      when Integer then Sketchup::Color.new(value)
      else raise TypeError, "#{value.class} is not a colour"
      end
    end

    # The colour as the page gets it: "#rrggbb" and alpha from 0 to 1.
    def self.css_of(color)
      [Rodeo.css(color), color.alpha / 255.0]
    end

    # The screen point (pixels) of a point given as x, y (Point2d, Point3d or an array of two or three).
    def self.pixel_pair(p)
      a = p.respond_to?(:to_a) ? p.to_a : p
      [a[0].to_f, a[1].to_f]
    end
  end

  # The recorded drawing of one tool event: what the view was asked to draw, the invalidation mark and the
  # tooltip. The pump takes it when the event ends.
  class FrameRecord
    attr_reader :items
    attr_accessor :invalidated, :tooltip

    def initialize
      @items = []
      @invalidated = false
      @tooltip = nil
    end
  end
end

module Sketchup
  class View
    CORNER_TOP_LEFT = 0 unless const_defined?(:CORNER_TOP_LEFT, false)
    CORNER_TOP_RIGHT = 1 unless const_defined?(:CORNER_TOP_RIGHT, false)
    CORNER_BOTTOM_LEFT = 2 unless const_defined?(:CORNER_BOTTOM_LEFT, false)
    CORNER_BOTTOM_RIGHT = 3 unless const_defined?(:CORNER_BOTTOM_RIGHT, false)

    def initialize
      @record = Rodeo::FrameRecord.new
      @drawing_color = Sketchup::Color.new(0, 0, 0)
      @line_width = 1
      @line_stipple = ""
      @inference_locked = false
      @animation = nil
      @camera = nil
    end

    # ---- the view state and the conversions --------------------------------------------------------

    # The view state: the tool event's, or the editor's current one.
    def view_state
      Rodeo.current_view_state || Rodeo::Host.call(:view_state)
    end

    def model
      Sketchup.active_model
    end

    def vpwidth
      view_state["width"].to_i
    end

    def vpheight
      view_state["height"].to_i
    end

    def device_width
      vpwidth
    end

    def device_height
      vpheight
    end

    # The centre of the view as a model point (inches, on the ground plane).
    def center
      pixels_to_point(vpwidth / 2.0, vpheight / 2.0)
    end

    # The screen position of a corner of the view (pixels): [x, y], with the corner index the constants name.
    def corner(index)
      w = vpwidth
      h = vpheight
      case index
      when CORNER_TOP_LEFT then [0, 0]
      when CORNER_TOP_RIGHT then [w, 0]
      when CORNER_BOTTOM_LEFT then [0, h]
      when CORNER_BOTTOM_RIGHT then [w, h]
      else raise ArgumentError, "#{index} is not a view corner (0 to 3)"
      end
    end

    # The screen position (pixels) of a model point, as a Geom::Point3d whose x and y are pixels.
    def screen_coords(point)
      s = view_state
      mm = Rodeo.point_mm(point)
      Geom::Point3d.new(s["originX"].to_f + s["scale"].to_f * mm[0], s["originY"].to_f - s["scale"].to_f * mm[1], 0.0)
    end

    # The model point (inches, z 0) under a screen pixel.
    def pixels_to_point(x, y)
      s = view_state
      scale = s["scale"].to_f
      mx = (x.to_f - s["originX"].to_f) / scale
      my = (s["originY"].to_f - y.to_f) / scale
      Geom::Point3d.new(Rodeo.to_inch(mx), Rodeo.to_inch(my), 0.0)
    end

    # The length, in inches, that a number of screen pixels is at the depth of a point.
    def pixels_to_model(pixels, _point = nil)
      Rodeo.to_inch(pixels.to_f / view_state["scale"].to_f)
    end

    # A ray through a pixel: [origin, direction]. The origin is the model point under the pixel at z 0, and the
    # direction is straight down (a plan view looks down the model's z axis).
    def pickray(x, y)
      [pixels_to_point(x, y), Geom::Vector3d.new(0, 0, -1)]
    end

    # The input point under a pixel, picked into `inputpoint` (or a new one).
    def inputpoint(x, y, inputpoint = nil)
      ip = inputpoint || Sketchup::InputPoint.new
      ip.pick(self, x, y)
    end

    def pick_helper(x = nil, y = nil, aperture = 0)
      helper = Sketchup::PickHelper.new(self)
      helper.init(x, y, aperture) if x && y
      helper
    end

    # Guesses the entity under a pixel (the one a pick finds first); nil when there is none.
    def guess_target(x = nil, y = nil)
      return nil if x.nil? || y.nil?
      pick_helper(x, y, 0).best_picked
    end

    # ---- the page: invalidation, tooltip, inference -------------------------------------------------

    def invalidate
      @record.invalidated = true
      self
    end

    # Marks a frame as wanted; the page draws it on its next pass, so nothing is drawn here now.
    def refresh
      invalidate
    end

    def tooltip=(text)
      @record.tooltip = text.to_s
    end

    # Locks the inference to the input points given (their directions); with none, the lock is released.
    def lock_inference(*inputpoints)
      @inference_locked = inputpoints.compact.any?
      self
    end

    def inference_locked?
      @inference_locked ? true : false
    end

    # ---- drawing: each call records one display item --------------------------------------------

    def drawing_color=(color)
      @drawing_color = Rodeo::ViewDraw.color_of(color) || @drawing_color
    end

    def line_width=(width)
      @line_width = width.to_f
    end

    def line_stipple=(pattern)
      @line_stipple = pattern.to_s
    end

    # Sets the drawing colour from a line: red, green or blue along the x, y or z axis, else black (or the colour given).
    def set_color_from_line(first, last, color = nil)
      a = Rodeo.xyz_of(first.respond_to?(:position) ? first.position : first)
      b = Rodeo.xyz_of(last.respond_to?(:position) ? last.position : last)
      d = Rodeo.sub3(b, a)
      len = Rodeo.len3(d)
      axis = len > 0 ? d.map { |v| v.abs / len } : [0, 0, 0]
      named =
        if axis[0] > 1 - 1e-9 then Sketchup::Color.new(255, 0, 0)
        elsif axis[1] > 1 - 1e-9 then Sketchup::Color.new(0, 255, 0)
        elsif axis[2] > 1 - 1e-9 then Sketchup::Color.new(0, 0, 255)
        else Rodeo::ViewDraw.color_of(color) || Sketchup::Color.new(0, 0, 0)
        end
      @drawing_color = named
      self
    end

    # draw(mode, *points, **options): model points (Point3d or arrays of inches).
    def draw(mode, *points, **_options)
      pts = Rodeo::ViewDraw.flatten_points(points).map { |p| Rodeo.point_mm(p) }
      emit(mode, "model", pts)
      self
    end

    # draw2d(mode, *points): screen points in pixels.
    def draw2d(mode, *points, **_options)
      pts = Rodeo::ViewDraw.flatten_points(points).map { |p| Rodeo::ViewDraw.pixel_pair(p) }
      emit(mode, "screen", pts)
      self
    end

    def draw_line(p1, p2)
      draw(GL_LINES, [p1, p2])
    end

    def draw_lines(*points)
      draw(GL_LINES, *points)
    end

    def draw_polyline(*points)
      draw(GL_LINE_STRIP, *points)
    end

    # Points in model space, drawn as SketchUp draws them: size in pixels and the style number.
    def draw_points(points, size = 6, style = 3, color = "black")
      pts = Rodeo::ViewDraw.flatten_points([points]).map { |p| Rodeo.point_mm(p) }
      css, alpha = Rodeo::ViewDraw.css_of(Rodeo::ViewDraw.color_of(color))
      record(kind: "points", space: "model", pts: pts, color: css, alpha: alpha, width: @line_width, dash: "", size: size.to_i, style: style.to_i)
      self
    end

    # Text at a model point. Options: :color (a colour), :size (points). Other options are accepted and not used.
    # The options are keywords or one Hash after the text (SketchUp takes both).
    def draw_text(point, text, options = nil, **keywords)
      opts = (options || {}).to_h.merge(keywords)
      css, alpha = Rodeo::ViewDraw.css_of(Rodeo::ViewDraw.color_of(opts[:color]) || @drawing_color)
      record(kind: "text", space: "model", pts: [Rodeo.point_mm(point)], text: text.to_s, size: opts[:size], color: css, alpha: alpha, width: @line_width, dash: "")
      self
    end

    # ---- the frame: taken by the tool pump -----------------------------------------------------------

    # Starts a frame: nothing recorded yet, no mark for a new frame. Used by the pump (not SketchUp's API).
    def __begin_frame
      @record = Rodeo::FrameRecord.new
      self
    end

    # What the frame recorded: the items, the redraw mark and the tooltip set. Used by the pump.
    def __end_frame
      @record
    end

    # ---- the camera, animation and the editor's own view (stored or left to the editor) ----------

    # The plan camera: above the view's centre, looking straight down, not perspective. Stored changes to it
    # (camera=) are kept on the view only, they do not move the editor's view.
    def camera
      @camera || Sketchup::Camera.from_view(self)
    end

    # `view.camera = camera, seconds` (a transition) assigns the pair: the camera is the first of it.
    def camera=(camera)
      camera = camera[0] if camera.is_a?(Array) && camera[0].is_a?(Sketchup::Camera)
      raise TypeError, "#{camera.class} is not a Sketchup::Camera" unless camera.is_a?(Sketchup::Camera)
      @camera = camera
    end

    def field_of_view
      camera.fov
    end

    def field_of_view=(fov)
      camera.fov = fov
    end

    # Stored only: nothing animates in the editor.
    def animation=(animation)
      @animation = animation
    end

    # Nothing animates; the frame is not shown: returns self as SketchUp does.
    def show_frame(_delay = nil)
      self
    end

    # Stored only: the editor does its own redraws.
    def dynamic=(value)
      @dynamic = value ? true : false
    end

    # No timing is measured here: both return 0.0.
    def average_refresh_time
      0.0
    end

    def last_refresh_time(*_args)
      0.0
    end

    # The editor does not zoom from a tool: returns self, changes nothing.
    def zoom(*_args)
      self
    end

    def zoom_extents
      self
    end

    def add_observer(observer)
      Rodeo::Observers.add(:view, self, observer)
    end

    def remove_observer(observer)
      Rodeo::Observers.remove(:view, self, observer)
    end

    private

    # Records one item (points in the given space). Lines, strips, loops, points and polygons are the kinds the
    # page draws; triangles, quads, fans and strips are turned into polygons here.
    def emit(mode, space, pts)
      common = { space: space, color: nil, alpha: nil, width: @line_width, dash: @line_stipple }
      css, alpha = Rodeo::ViewDraw.css_of(@drawing_color)
      common[:color] = css
      common[:alpha] = alpha
      case mode
      when GL_POINTS
        record(common.merge(kind: "points", pts: pts))
      when GL_LINES
        record(common.merge(kind: "lines", pts: pts.first(pts.length - pts.length % 2)))
      when GL_LINE_STRIP
        record(common.merge(kind: "strip", pts: pts))
      when GL_LINE_LOOP
        record(common.merge(kind: "loop", pts: pts))
      when GL_TRIANGLES
        pts.each_slice(3) { |tri| record(common.merge(kind: "polygon", pts: tri)) if tri.length == 3 }
      when GL_TRIANGLE_STRIP
        (0..pts.length - 3).each do |i|
          tri = i.even? ? [pts[i], pts[i + 1], pts[i + 2]] : [pts[i + 1], pts[i], pts[i + 2]]
          record(common.merge(kind: "polygon", pts: tri))
        end
      when GL_TRIANGLE_FAN
        (1..pts.length - 2).each { |i| record(common.merge(kind: "polygon", pts: [pts[0], pts[i], pts[i + 1]])) }
      when GL_QUADS
        pts.each_slice(4) { |quad| record(common.merge(kind: "polygon", pts: quad)) if quad.length == 4 }
      when GL_QUAD_STRIP
        (0..pts.length - 4).step(2) do |i|
          record(common.merge(kind: "polygon", pts: [pts[i], pts[i + 1], pts[i + 3], pts[i + 2]]))
        end
      when GL_POLYGON
        record(common.merge(kind: "polygon", pts: pts)) if pts.length >= 3
      else
        raise ArgumentError, "#{mode.inspect} is not a drawing mode (GL_POINTS and the others)"
      end
    end

    def record(item)
      @record.items << item
    end
  end

  # The camera of a view: where it is, what it looks at, which way is up. Built from the view state (see
  # View#camera) or made with new. Setters change this object only: they are stored, and they do not move
  # the editor's view.
  class Camera
    DEFAULT_FOV = 35.0

    def self.from_view(view)
      s = view.view_state
      scale = s["scale"].to_f
      height_in = Rodeo.to_inch(view.vpheight / scale)
      center = view.center
      eye = Geom::Point3d.new(center.x, center.y, [height_in, 1.0].max)
      camera = new(eye, Geom::Point3d.new(center.x, center.y, 0.0), Geom::Vector3d.new(0, 1, 0))
      camera.instance_variable_set(:@height, height_in)
      camera.instance_variable_set(:@image_width, view.vpwidth)
      camera.instance_variable_set(:@image_height, view.vpheight)
      camera
    end

    # Camera.new, Camera.new(eye, target, up) or Camera.new(eye, target, up, perspective, fov).
    def initialize(eye = nil, target = nil, up = nil, perspective = nil, fov = nil)
      @eye = Geom::Point3d.new(*Rodeo.xyz_of(eye || [0, 0, 1]))
      @target = Geom::Point3d.new(*Rodeo.xyz_of(target || [0, 0, 0]))
      @up = Geom::Vector3d.new(*Rodeo.xyz_of(up || [0, 1, 0]))
      @perspective = perspective.nil? ? false : perspective ? true : false
      @fov = fov.nil? ? DEFAULT_FOV : fov.to_f
      @height = 1.0
      @image_width = 0
      @image_height = 0
      @description = ""
    end

    def eye
      @eye
    end

    def target
      @target
    end

    def up
      @up
    end

    def set(eye, target, up)
      @eye = Geom::Point3d.new(*Rodeo.xyz_of(eye))
      @target = Geom::Point3d.new(*Rodeo.xyz_of(target))
      @up = Geom::Vector3d.new(*Rodeo.xyz_of(up))
      self
    end

    def direction
      Geom::Vector3d.new(*Rodeo.sub3(@target.to_a, @eye.to_a))
    end

    def zaxis
      Geom::Vector3d.new(*Rodeo.unit3(Rodeo.mul3(direction.to_a, -1.0)))
    end

    def xaxis
      Geom::Vector3d.new(*Rodeo.unit3(Rodeo.cross3(@up.to_a, zaxis.to_a)))
    end

    def yaxis
      Geom::Vector3d.new(*Rodeo.cross3(zaxis.to_a, xaxis.to_a))
    end

    def perspective?
      @perspective
    end

    def perspective=(value)
      @perspective = value ? true : false
    end

    def fov
      @fov
    end

    def fov=(degrees)
      @fov = degrees.to_f
    end

    def fov_is_height?
      false
    end

    def is_2d?
      false
    end

    def height
      @height
    end

    def height=(value)
      @height = value.to_f
    end

    def image_width
      @image_width
    end

    def image_width=(value)
      @image_width = value.to_i
    end

    def aspect_ratio
      @image_height.to_i.zero? ? 0.0 : @image_width.to_f / @image_height
    end

    def aspect_ratio=(value)
      @image_height = @image_width.to_f / value.to_f unless value.to_f.zero?
    end

    # The focal length in millimetres for the field of view, as a 36 mm wide film gives it.
    def focal_length
      18.0 / Math.tan(@fov * Math::PI / 360.0)
    end

    def focal_length=(value)
      @fov = 2.0 * Math.atan(18.0 / value.to_f) * 180.0 / Math::PI
    end

    def description
      @description
    end

    def description=(text)
      @description = text.to_s
    end
  end
end
