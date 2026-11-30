# Lengths, as SketchUp counts them: every length is in inches (a Float), and Length is its own
# class that behaves as a Float (since Ruby 2 a Float can't be subclassed). Also the unit conversions on
# Numeric, parsing lengths from text, formatting them for the user, and the Array extensions that let an
# array of three numbers act as a point or a vector.

module Rodeo
  # Inches per unit. Lengths are compared with TOLERANCE (in Geom's file).
  INCH_PER_UNIT = {
    "in" => 1.0,
    "ft" => 12.0,
    "yd" => 36.0,
    "mile" => 63_360.0,
    "mm" => 1.0 / 25.4,
    "cm" => 1.0 / 2.54,
    "m" => 1.0 / 0.0254,
    "km" => 1.0 / 0.0000254
  }.freeze

  # Digits after the point when the user has not chosen a precision.
  DEFAULT_PRECISION = { "in" => 3, "ft" => 3, "mm" => 1, "cm" => 2, "m" => 3, "km" => 3 }.freeze

  # The mark that follows a number in each unit.
  UNIT_MARK = { "in" => "\"", "ft" => "'", "mm" => "mm", "cm" => "cm", "m" => "m", "km" => "km", "yd" => "yd", "mile" => "mi" }.freeze

  # How the drawing's lengths are shown: { unit:, precision:, architectural: }. Read from the editor's
  # units once (Rodeo::Host.call(:units) answers a unit name); when the editor has no such call, inches.
  def self.length_format
    @length_format ||= normalize_format(
      begin
        answer = Host.call(:units)
        architectural = answer.is_a?(Hash) && answer["architectural"] == true
        answer = answer["unit"] if answer.is_a?(Hash)
        INCH_PER_UNIT.key?(answer.to_s) ? { unit: answer.to_s, architectural: architectural } : { unit: "in" }
      rescue HostError
        { unit: "in" }
      end
    )
  end

  def self.length_format=(hash)
    @length_format = normalize_format(hash)
  end

  def self.normalize_format(hash)
    hash ||= {}
    unit = (hash[:unit] || hash["unit"] || "in").to_s
    raise ArgumentError, "unknown length unit #{unit.inspect}" unless INCH_PER_UNIT.key?(unit)
    precision = hash[:precision] || hash["precision"]
    architectural = !!(hash[:architectural] || hash["architectural"])
    { unit: unit, precision: precision && precision.to_i, architectural: architectural }
  end

  # A number with exactly `digits` decimals and the trailing zeros taken off ("1.500" is "1.5").
  def self.number_text(value, digits)
    text = format("%.#{digits.to_i}f", value)
    text = text.sub(/\.?0+\z/, "") if text.include?(".")
    text == "-0" ? "0" : text
  end

  # Feet and inches as an architect writes them: 18 inches is 1' 6", 6 inches is 6".
  def self.architectural_text(inches, digits)
    sign = inches.negative? ? "-" : ""
    total = inches.abs.round(digits.to_i)
    feet = (total / 12.0).floor
    rest = (total - feet * 12.0).round(digits.to_i)
    inch_text = number_text(rest, digits)
    return "#{sign}#{inch_text}\"" if feet.zero?
    return "#{sign}#{feet}'" if rest.zero?
    "#{sign}#{feet}' #{inch_text}\""
  end

  # A length in inches as the drawing's units show it. `precision` overrides the decimals.
  def self.format_length_inches(inches, precision = nil)
    fmt = length_format
    unit = fmt[:unit]
    digits = precision || fmt[:precision] || DEFAULT_PRECISION[unit]
    return architectural_text(inches.to_f, digits) if unit == "ft" && fmt[:architectural]
    value = inches.to_f / INCH_PER_UNIT[unit]
    "#{number_text(value, digits)}#{UNIT_MARK[unit]}"
  end

  # Parses a length typed by a person into inches, or nil when it isn't one.
  # Accepts: 10, 10", 1'6", 1' 6 1/2", 1/2", 2.5m, 250mm, 30cm, 3 ft, 2,5m (comma as the point), ~ 3.2mm.
  def self.parse_length_inches(text)
    s = text.to_s.strip.sub(/\A~\s*/, "").gsub(/(\d),(\d)/, '\1.\2').strip
    return nil if s.empty?
    sign = 1.0
    if s.start_with?("-")
      sign = -1.0
      s = s.sub(/\A-\s*/, "")
    end
    number = '(\d+(?:\.\d+)?(?:\s+\d+\/\d+)?|\d+\/\d+)'
    if (m = s.match(/\A#{number}\s*'\s*(.*)\z/))
      feet = inch_part(m[1])
      rest = m[2].strip.sub(/\s*"\z/, "").strip
      inches = rest.empty? ? 0.0 : inch_part(rest)
      return nil if feet.nil? || inches.nil?
      return sign * (feet * 12.0 + inches)
    end
    if (m = s.match(/\A#{number}\s*(\"|in|inch|inches|ft|feet|yd|yards?|mile|miles|mm|cm|km|m)?\z/))
      value = inch_part(m[1])
      return nil if value.nil?
      unit = { "\"" => "in", "inch" => "in", "inches" => "in", "feet" => "ft", "yards" => "yd", "yard" => "yd", "miles" => "mile" }.fetch(m[2].to_s) { m[2].to_s }
      unit = "in" if unit.empty?
      return sign * value * INCH_PER_UNIT.fetch(unit)
    end
    nil
  end

  # "6", "6.5", "6 1/2" or "1/2" as a number (no unit); nil when it isn't one.
  def self.inch_part(text)
    t = text.to_s.strip
    if (m = t.match(/\A(\d+(?:\.\d+)?)(?:\s+(\d+)\/(\d+))?\z/))
      return nil if m[3] && m[3].to_f.zero?
      return m[1].to_f + (m[2] ? m[2].to_f / m[3].to_f : 0.0)
    end
    if (m = t.match(/\A(\d+)\/(\d+)\z/))
      return nil if m[2].to_f.zero?
      return m[1].to_f / m[2].to_f
    end
    nil
  end
end

# A length in inches. Arithmetic with numbers (inches) gives a Length; comparison allows SketchUp's
# tolerance of 0.001 inch for equality.
# A Numeric subclass, so Math functions, Float(), Integer#* and the rest take it as a number (SketchUp's
# Length is one too: a Float in behaviour).
class Length < Numeric
  include Comparable

  def initialize(inches = 0.0)
    @inches = inches.to_f
  end

  def to_f
    @inches
  end

  def to_i
    @inches.to_i
  end

  def to_r
    @inches.to_r
  end

  def integer?
    false
  end

  def nan? = @inches.nan?
  def finite? = @inches.finite?
  def infinite? = @inches.infinite?

  def %(other)
    Length.new(@inches % other.to_f)
  end
  alias modulo %

  def **(other)
    Length.new(@inches**other.to_f)
  end

  def divmod(other)
    q, r = @inches.divmod(other.to_f)
    [q, Length.new(r)]
  end

  # Whole numbers when no digits are given, as Float does; a Length with digits.
  def floor(digits = 0) = digits.zero? ? @inches.floor : Length.new(@inches.floor(digits))
  def ceil(digits = 0) = digits.zero? ? @inches.ceil : Length.new(@inches.ceil(digits))
  def truncate(digits = 0) = digits.zero? ? @inches.truncate : Length.new(@inches.truncate(digits))

  def to_l
    self
  end

  def to_s
    Rodeo.format_length_inches(@inches)
  end

  def inspect
    "Length(#{Rodeo.plain_number(@inches)})"
  end

  def hash
    @inches.round(3).hash
  end

  def eql?(other)
    self == other
  end

  def ==(other)
    return false unless other.is_a?(Length) || other.is_a?(Numeric)
    (self <=> other).zero?
  end

  def <=>(other)
    return nil unless other.is_a?(Length) || other.is_a?(Numeric)
    diff = @inches - other.to_f
    return 0 if diff.abs < Rodeo::TOLERANCE
    diff.negative? ? -1 : 1
  end

  def +(other)
    Length.new(@inches + other.to_f)
  end

  def -(other)
    Length.new(@inches - other.to_f)
  end

  # Length times a number is a Length; times a Length (inches squared) is also a Length here, because
  # SketchUp's documented behaviour for that is not written down (see the report).
  def *(other)
    Length.new(@inches * other.to_f)
  end

  # Length over a number is a Length; over a Length it is the plain ratio.
  def /(other)
    return @inches / other.to_f if other.is_a?(Length)
    Length.new(@inches / other.to_f)
  end

  def -@
    Length.new(-@inches)
  end

  def +@
    self
  end

  def abs
    Length.new(@inches.abs)
  end

  def zero?
    @inches.abs < Rodeo::TOLERANCE
  end

  def positive?
    @inches > Rodeo::TOLERANCE
  end

  def negative?
    @inches < -Rodeo::TOLERANCE
  end

  def round(digits = 0)
    Length.new(@inches.round(digits))
  end

  # So `2 * length` and `2.0 + length` work: the number becomes a Length first.
  def coerce(other)
    [Length.new(other), self]
  end
end

# The name some of Rodeo's own files reach it by.
module Sketchup
  Length = ::Length unless const_defined?(:Length, false)
end

class Numeric
  # Unit constructors: each gives a Length of this many units.
  def inch = Sketchup::Length.new(to_f)
  def feet = Sketchup::Length.new(to_f * 12.0)
  def yard = Sketchup::Length.new(to_f * 36.0)
  def mile = Sketchup::Length.new(to_f * 63_360.0)
  def mm = Sketchup::Length.new(to_f / 25.4)
  def cm = Sketchup::Length.new(to_f / 2.54)
  def m = Sketchup::Length.new(to_f / 0.0254)
  def km = Sketchup::Length.new(to_f / 0.0000254)

  # This number of inches as other units (Float).
  def to_inch = to_f
  def to_feet = to_f / 12.0
  def to_yard = to_f / 36.0
  def to_mile = to_f / 63_360.0
  def to_mm = to_f * 25.4
  def to_cm = to_f * 2.54
  def to_m = to_f * 0.0254
  def to_km = to_f * 0.0000254

  # This number, taken as inches, as a Length.
  def to_l = Sketchup::Length.new(to_f)

  # Degrees to radians (SketchUp's naming: 90.degrees is Math::PI / 2).
  def degrees = to_f * Math::PI / 180.0

  # Radians to degrees (90.radians is about 5156.6).
  def radians = to_f * 180.0 / Math::PI
end

class String
  # A length typed as text (see Rodeo.parse_length_inches); ArgumentError when it isn't one.
  def to_l
    inches = Rodeo.parse_length_inches(self)
    raise ArgumentError, "invalid length: #{inspect}" if inches.nil?
    Sketchup::Length.new(inches)
  end
end

module Sketchup
  # Text for a length, in the drawing's units.
  def self.format_length(length, precision = nil)
    Rodeo.format_length_inches(length.to_f, precision)
  end

  # A length as text, or nil when it can't be read.
  def self.parse_length(string)
    inches = Rodeo.parse_length_inches(string)
    inches.nil? ? nil : Length.new(inches)
  end

  # An area given in square inches, as text in the drawing's units (12m2 for twelve square metres).
  def self.format_area(square_inches)
    fmt = Rodeo.length_format
    unit = fmt[:unit]
    digits = fmt[:precision] || Rodeo::DEFAULT_PRECISION[unit]
    value = square_inches.to_f / Rodeo::INCH_PER_UNIT[unit]**2
    "#{Rodeo.number_text(value, digits)}#{unit}2"
  end

  # An angle given in radians, as degrees with one decimal ("180.0" for Math::PI).
  def self.format_angle(radians)
    format("%.1f", radians.to_f * 180.0 / Math::PI)
  end

  # A number of degrees as a Float (SketchUp: the same as to_f).
  def self.format_degrees(degrees)
    degrees.to_f
  end
end

module Rodeo
  # A number as Ruby would print it in a point or vector: 1 for 1.0, 1.5 for 1.5.
  def self.plain_number(value)
    v = value.to_f
    v == v.round && v.abs < 1e15 ? v.round.to_s : v.to_s
  end
end

class Array
  # The array as a point or a vector (SketchUp adds these to Array so [1, 2, 3] works where a point is wanted).
  def x = self[0]
  def y = self[1]
  def z = self[2]
  def x=(value)
    self[0] = value
  end
  def y=(value)
    self[1] = value
  end
  def z=(value)
    self[2] = value
  end

  def distance(point) = Geom::Point3d.new(self).distance(point)
  def distance_to_line(line) = Geom::Point3d.new(self).distance_to_line(line)
  def distance_to_plane(plane) = Geom::Point3d.new(self).distance_to_plane(plane)
  def dot(other) = Geom::Vector3d.new(self).dot(other)
  def cross(other) = Geom::Vector3d.new(self).cross(other)
  def normalize = Geom::Vector3d.new(self).normalize.to_a
  def normalize!
    replace(Geom::Vector3d.new(self).normalize.to_a)
    self
  end
  def offset(vector, length = nil) = Geom::Point3d.new(self).offset(vector, length).to_a
  def offset!(vector, length = nil)
    replace(Geom::Point3d.new(self).offset(vector, length).to_a)
    self
  end
  def on_line?(line) = Geom::Point3d.new(self).on_line?(line)
  def on_plane?(plane) = Geom::Point3d.new(self).on_plane?(plane)
  def project_to_line(line) = Geom::Point3d.new(self).project_to_line(line).to_a
  def project_to_plane(plane) = Geom::Point3d.new(self).project_to_plane(plane).to_a
  def transform(transformation) = Geom::Point3d.new(self).transform(transformation).to_a
  def transform!(transformation)
    replace(Geom::Point3d.new(self).transform(transformation).to_a)
    self
  end
  def vector_to(point) = Geom::Point3d.new(self).vector_to(point)
end
