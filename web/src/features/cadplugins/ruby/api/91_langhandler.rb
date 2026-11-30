# LanguageHandler: an extension's translated strings, read from the .strings files in its Resources folder.

class LanguageHandler
  # The locale folders looked in, in order.
  LOCALES = %w[en-US en].freeze

  # What a .strings file is made of. Comments are skipped; a quoted string, a bare word, "=", ";" and "+"
  # are kept, and anything else is one token of its own, so a broken line can be skipped to its ";".
  TOKEN = %r{
    \s+ | //[^\n]* | /\*.*?\*/ |
    "((?:[^"\\]|\\.)*)" |
    ([^\s"=;+/]+) |
    (=) | (;) | (\+) | (.)
  }mx

  ESCAPES = { "n" => "\n", "t" => "\t", "r" => "\r", "0" => "\0" }.freeze

  attr_reader :strings

  def initialize(filename)
    @filename = filename.to_s
    origin = caller_locations(1, 1)&.first
    @roots = LanguageHandler.resource_roots(origin&.path)
    @path = LanguageHandler.find_in(@roots, @filename)
    @strings = @path ? LanguageHandler.parse(File.binread(@path)) : {}
  end

  # The translation of a key, or the key itself when it has none.
  def [](key)
    @strings.fetch(key.to_s, key)
  end

  def GetString(key)
    self[key]
  end

  # The path of a file in the Resources folder for the language, or nil when it isn't there. With no
  # name, the path of the .strings file itself.
  def resource_path(file = nil)
    return @path if file.nil?

    LanguageHandler.find_in(@roots, file.to_s)
  end

  # The Resources folders above the file that asked, nearest first.
  def self.resource_roots(from)
    return [] unless from

    roots = []
    dir = File.dirname(from)
    loop do
      candidate = File.join(dir, "Resources")
      roots << candidate if File.directory?(candidate)
      parent = File.dirname(dir)
      break if parent == dir

      dir = parent
    end
    roots
  end

  # The first file of that name in a locale folder of the nearest Resources folder that has one.
  def self.find_in(roots, file)
    roots.each do |root|
      LOCALES.each do |locale|
        candidate = File.join(root, locale, file)
        return candidate if File.file?(candidate)
      end
    end
    nil
  end

  # The strings in a .strings file: UTF-8 (with or without a byte-order mark) or UTF-16 with its mark.
  def self.parse(bytes)
    text = decode(bytes.b)
    strings = {}
    tokens = []
    text.scan(TOKEN) do |quoted, word, equals, semi, plus, other|
      if quoted then tokens << [:text, unescape(quoted)]
      elsif word then tokens << [:text, word]
      elsif equals then tokens << [:equals]
      elsif semi then tokens << [:semi]
      elsif plus then tokens << [:plus]
      elsif other && other !~ /\A\s\z/ then tokens << [:other]
      end
    end

    i = 0
    while i < tokens.length
      key = tokens[i]
      i += 1
      next if key[0] == :semi
      unless key[0] == :text && tokens[i]&.first == :equals
        i = skip_statement(tokens, i)
        next
      end
      i += 1
      value = []
      ok = false
      while tokens[i]&.first == :text
        value << tokens[i][1]
        i += 1
        if tokens[i]&.first == :plus
          i += 1
          next
        end
        ok = tokens[i]&.first == :semi
        break
      end
      if ok
        strings[key[1]] = value.join
        i += 1
      else
        i = skip_statement(tokens, i)
      end
    end
    strings
  end

  # Moves past the next ";" (the end of a statement that didn't parse).
  def self.skip_statement(tokens, i)
    i += 1 until i >= tokens.length || tokens[i].first == :semi
    i + 1
  end

  def self.decode(bytes)
    if bytes.start_with?("\xFF\xFE".b)
      utf16(bytes.byteslice(2, bytes.bytesize - 2), "v*")
    elsif bytes.start_with?("\xFE\xFF".b)
      utf16(bytes.byteslice(2, bytes.bytesize - 2), "n*")
    elsif bytes.start_with?("\xEF\xBB\xBF".b)
      bytes.byteslice(3, bytes.bytesize - 3).force_encoding("UTF-8")
    else
      bytes.dup.force_encoding("UTF-8")
    end
  end

  # UTF-16 code units (little or big endian, as the pack format says) as UTF-8 text.
  def self.utf16(bytes, pack_format)
    units = bytes.unpack(pack_format)
    points = []
    i = 0
    while i < units.length
      unit = units[i]
      low = units[i + 1]
      if unit.between?(0xD800, 0xDBFF) && low&.between?(0xDC00, 0xDFFF)
        points << (0x10000 + ((unit - 0xD800) << 10) + (low - 0xDC00))
        i += 2
      else
        points << unit
        i += 1
      end
    end
    points.pack("U*")
  end

  # Escapes inside a quoted string: \n \t \r \0, \uXXXX and \UXXXX, and any other \x is x.
  def self.unescape(raw)
    raw.gsub(/\\(?:[uU]([0-9a-fA-F]{4})|(.))/m) do
      match = Regexp.last_match
      match[1] ? [match[1].hex].pack("U") : ESCAPES.fetch(match[2], match[2])
    end
  end
end
