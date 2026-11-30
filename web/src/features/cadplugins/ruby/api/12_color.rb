# Sketchup::Color: red, green, blue and alpha from 0 to 255. Made from a name (the standard CSS and X11 colour
# names, any case), r, g, b and an optional alpha, an array, a "#rrggbb" string, or an integer 0xBBGGRR
# (red in the low byte, as SketchUp counts it). Also the hex text that the bridge uses for colours.

module Sketchup
  class Color
    # The CSS named colours (the X11 names that CSS also uses), lower case, as "rrggbb".
    NAMED = {
      "aliceblue" => "f0f8ff", "antiquewhite" => "faebd7", "aqua" => "00ffff", "aquamarine" => "7fffd4",
      "azure" => "f0ffff", "beige" => "f5f5dc", "bisque" => "ffe4c4", "black" => "000000",
      "blanchedalmond" => "ffebcd", "blue" => "0000ff", "blueviolet" => "8a2be2", "brown" => "a52a2a",
      "burlywood" => "deb887", "cadetblue" => "5f9ea0", "chartreuse" => "7fff00", "chocolate" => "d2691e",
      "coral" => "ff7f50", "cornflowerblue" => "6495ed", "cornsilk" => "fff8dc", "crimson" => "dc143c",
      "cyan" => "00ffff", "darkblue" => "00008b", "darkcyan" => "008b8b", "darkgoldenrod" => "b8860b",
      "darkgray" => "a9a9a9", "darkgreen" => "006400", "darkgrey" => "a9a9a9", "darkkhaki" => "bdb76b",
      "darkmagenta" => "8b008b", "darkolivegreen" => "556b2f", "darkorange" => "ff8c00", "darkorchid" => "9932cc",
      "darkred" => "8b0000", "darksalmon" => "e9967a", "darkseagreen" => "8fbc8f", "darkslateblue" => "483d8b",
      "darkslategray" => "2f4f4f", "darkslategrey" => "2f4f4f", "darkturquoise" => "00ced1", "darkviolet" => "9400d3",
      "deeppink" => "ff1493", "deepskyblue" => "00bfff", "dimgray" => "696969", "dimgrey" => "696969",
      "dodgerblue" => "1e90ff", "firebrick" => "b22222", "floralwhite" => "fffaf0", "forestgreen" => "228b22",
      "fuchsia" => "ff00ff", "gainsboro" => "dcdcdc", "ghostwhite" => "f8f8ff", "gold" => "ffd700",
      "goldenrod" => "daa520", "gray" => "808080", "grey" => "808080", "green" => "008000",
      "greenyellow" => "adff2f", "honeydew" => "f0fff0", "hotpink" => "ff69b4", "indianred" => "cd5c5c",
      "indigo" => "4b0082", "ivory" => "fffff0", "khaki" => "f0e68c", "lavender" => "e6e6fa",
      "lavenderblush" => "fff0f5", "lawngreen" => "7cfc00", "lemonchiffon" => "fffacd", "lightblue" => "add8e6",
      "lightcoral" => "f08080", "lightcyan" => "e0ffff", "lightgoldenrodyellow" => "fafad2", "lightgray" => "d3d3d3",
      "lightgreen" => "90ee90", "lightgrey" => "d3d3d3", "lightpink" => "ffb6c1", "lightsalmon" => "ffa07a",
      "lightseagreen" => "20b2aa", "lightskyblue" => "87cefa", "lightslategray" => "778899", "lightslategrey" => "778899",
      "lightsteelblue" => "b0c4de", "lightyellow" => "ffffe0", "lime" => "00ff00", "limegreen" => "32cd32",
      "linen" => "faf0e6", "magenta" => "ff00ff", "maroon" => "800000", "mediumaquamarine" => "66cdaa",
      "mediumblue" => "0000cd", "mediumorchid" => "ba55d3", "mediumpurple" => "9370db", "mediumseagreen" => "3cb371",
      "mediumslateblue" => "7b68ee", "mediumspringgreen" => "00fa9a", "mediumturquoise" => "48d1cc", "mediumvioletred" => "c71585",
      "midnightblue" => "191970", "mintcream" => "f5fffa", "mistyrose" => "ffe4e1", "moccasin" => "ffe4b5",
      "navajowhite" => "ffdead", "navy" => "000080", "oldlace" => "fdf5e6", "olive" => "808000",
      "olivedrab" => "6b8e23", "orange" => "ffa500", "orangered" => "ff4500", "orchid" => "da70d6",
      "palegoldenrod" => "eee8aa", "palegreen" => "98fb98", "paleturquoise" => "afeeee", "palevioletred" => "db7093",
      "papayawhip" => "ffefd5", "peachpuff" => "ffdab9", "peru" => "cd853f", "pink" => "ffc0cb",
      "plum" => "dda0dd", "powderblue" => "b0e0e6", "purple" => "800080", "rebeccapurple" => "663399",
      "red" => "ff0000", "rosybrown" => "bc8f8f", "royalblue" => "4169e1", "saddlebrown" => "8b4513",
      "salmon" => "fa8072", "sandybrown" => "f4a460", "seagreen" => "2e8b57", "seashell" => "fff5ee",
      "sienna" => "a0522d", "silver" => "c0c0c0", "skyblue" => "87ceeb", "slateblue" => "6a5acd",
      "slategray" => "708090", "slategrey" => "708090", "snow" => "fffafa", "springgreen" => "00ff7f",
      "steelblue" => "4682b4", "tan" => "d2b48c", "teal" => "008080", "thistle" => "d8bfd8",
      "tomato" => "ff6347", "turquoise" => "40e0d0", "violet" => "ee82ee", "wheat" => "f5deb3",
      "white" => "ffffff", "whitesmoke" => "f5f5f5", "yellow" => "ffff00", "yellowgreen" => "9acd32"
    }.freeze

    # The names a colour can be made from, capitalised as SketchUp lists them.
    def self.names
      NAMED.keys.map(&:capitalize)
    end

    def initialize(*args)
      @red, @green, @blue, @alpha = Color.parts(args)
    end

    # [red, green, blue, alpha] from the constructor's arguments.
    def self.parts(args)
      case args.size
      when 1
        arg = args[0]
        case arg
        when Color then [arg.red, arg.green, arg.blue, arg.alpha]
        when Integer
          raise ArgumentError, "a colour number is 0x000000 to 0xFFFFFF" unless arg.between?(0, 0xFFFFFF)
          [arg & 0xFF, (arg >> 8) & 0xFF, (arg >> 16) & 0xFF, 255]
        when String then from_text(arg)
        when Array then parts(arg)
        else raise TypeError, "a Color can't be made from #{arg.class}"
        end
      when 3, 4
        values = args.map { |v| clamp_channel(v) }
        [values[0], values[1], values[2], values[3] || 255]
      when 0 then [0, 0, 0, 255]
      else raise ArgumentError, "wrong number of arguments (given #{args.size}, expected 1, 3 or 4)"
      end
    end

    def self.clamp_channel(value)
      raise TypeError, "a colour value is a number" unless value.is_a?(Numeric)
      value.round.clamp(0, 255)
    end

    def self.from_text(text)
      s = text.strip
      if s.start_with?("#")
        return hex_parts(s) || raise(ArgumentError, "#{text.inspect} is not a #rrggbb colour")
      end
      hex = NAMED[s.downcase]
      raise ArgumentError, "#{text.inspect} is not a colour name" unless hex
      hex_parts("##{hex}")
    end

    def self.hex_parts(text)
      m = text.match(/\A#([0-9a-fA-F]{6})\z/)
      return nil unless m
      h = m[1]
      [h[0, 2].to_i(16), h[2, 2].to_i(16), h[4, 2].to_i(16), 255]
    end

    def red = @red
    def green = @green
    def blue = @blue
    def alpha = @alpha

    def red=(value)
      @red = Color.clamp_channel(value)
    end
    def green=(value)
      @green = Color.clamp_channel(value)
    end
    def blue=(value)
      @blue = Color.clamp_channel(value)
    end
    def alpha=(value)
      @alpha = Color.clamp_channel(value)
    end

    def to_a = [@red, @green, @blue, @alpha]

    # The colour as 0xBBGGRR, the number the constructor takes.
    def to_i = @red | (@green << 8) | (@blue << 16)

    def to_s = "Color(#{@red}, #{@green}, #{@blue}, #{@alpha})"
    def inspect = to_s

    def ==(other)
      other.is_a?(Color) && to_a == other.to_a
    end
    alias eql? ==

    def hash = to_a.hash

    # The colour a weight of the way from this one to the other (0 is this colour, 1 is the other).
    def blend(color, weight)
      w = weight.to_f
      mixed = to_a.each_index.map { |i| (to_a[i] * (1.0 - w) + color.to_a[i] * w).round.clamp(0, 255) }
      Color.new(*mixed)
    end
  end
end

module Rodeo
  # The colour as "#rrggbb" for the bridge (alpha is left out).
  def self.css(color)
    r, g, b = color.to_a
    format("#%02x%02x%02x", r, g, b)
  end

  # A "#rrggbb" colour from the bridge as a Sketchup::Color.
  def self.color_from_css(text)
    parts = Sketchup::Color.hex_parts(text.to_s)
    raise ArgumentError, "#{text.inspect} is not a #rrggbb colour" unless parts
    Sketchup::Color.new(*parts)
  end
end
