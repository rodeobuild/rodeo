# GPL-3.0-or-later
# Finds Rodeo's converter and runs it. The search order is the same as the Blender add-on's: a converter
# inside this extension, the path in the preferences, `rodeo` on the PATH, then npx when Node 22 or later
# is installed. NOT YET RUN INSIDE SKETCHUP.

require 'open3'
require 'rbconfig'

module RodeoImport
  PACKAGE = '@rodeo.build/cli'
  INSTALL_HINT = "Rodeo's converter was not found. Install Node 22 or later (nodejs.org), then run " \
                 'npm install -g @rodeo.build/cli, or set the converter\'s path under Extensions › Rodeo CAD Import.'
  # SketchUp on a Mac is often started from the Dock, without the shell's PATH
  EXTRA_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', File.join(Dir.home, '.local/bin')].freeze

  class ConverterMissing < StandardError; end
  class ConverterFailed < StandardError; end

  Converter = Struct.new(:argv, :source, :where)

  # The bin/<platform> folder for this computer, or nil.
  def self.platform_dir
    host = RbConfig::CONFIG['host_os']
    cpu = RbConfig::CONFIG['host_cpu']
    if host =~ /darwin/
      cpu =~ /arm64|aarch64/ ? 'macos-arm64' : 'macos-x64'
    elsif host =~ /mswin|mingw|cygwin/
      'windows-x64'
    elsif host =~ /linux/
      cpu =~ /aarch64|arm64/ ? 'linux-arm64' : 'linux-x64'
    end
  end

  def self.binary_name
    RbConfig::CONFIG['host_os'] =~ /mswin|mingw|cygwin/ ? 'rodeo.exe' : 'rodeo'
  end

  def self.search_path(extra = true)
    parts = [ENV['PATH'].to_s]
    parts.concat(EXTRA_DIRS) if extra
    parts.reject(&:empty?).join(File::PATH_SEPARATOR)
  end

  # The first executable called name on the search path, or nil.
  def self.which(name, path)
    exts = RbConfig::CONFIG['host_os'] =~ /mswin|mingw|cygwin/ ? ENV.fetch('PATHEXT', '.EXE').split(';') : ['']
    path.split(File::PATH_SEPARATOR).each do |dir|
      exts.each do |ext|
        candidate = File.join(dir, name + ext)
        return candidate if File.file?(candidate) && File.executable?(candidate)
      end
    end
    nil
  end

  def self.node_version(node)
    out, _status = Open3.capture2(node, '--version')
    out[/\Av(\d+)/, 1].to_i
  rescue SystemCallError
    0
  end

  def self.find_node(path)
    node = which('node', path)
    node if node && node_version(node) >= 22
  end

  # bundle_dir and search exist so the check can test each step; normally they are left to the defaults.
  def self.find_converter(preferred = '', search: nil, bundle_dir: File.join(__dir__, 'bin'))
    path = search || search_path
    folder = platform_dir
    if folder
      shipped = File.join(bundle_dir, folder, binary_name)
      return Converter.new([shipped], 'bundled', shipped) if File.file?(shipped)
    end

    preferred = File.expand_path(preferred.to_s.strip) unless preferred.to_s.strip.empty?
    unless preferred.to_s.empty?
      raise ConverterMissing, "No converter at #{preferred}. Set the right path under Extensions › Rodeo CAD Import." unless File.file?(preferred)
      if preferred.end_with?('.mjs', '.js')
        node = find_node(path)
        raise ConverterMissing, "The converter is a .mjs file and needs Node 22 or later. #{INSTALL_HINT}" unless node
        return Converter.new([node, preferred], 'preference', preferred)
      end
      return Converter.new([preferred], 'preference', preferred)
    end

    on_path = which('rodeo', path)
    return Converter.new([on_path], 'PATH', on_path) if on_path

    node = find_node(path)
    if node
      npx = which('npx', path) || File.join(File.dirname(node), 'npx')
      return Converter.new([npx, '-y', PACKAGE], 'npx', PACKAGE) if File.file?(npx)
    end

    raise ConverterMissing, INSTALL_HINT
  end

  # Runs the converter with the given input and output and returns nil, or raises ConverterFailed with its own text.
  def self.convert(converter, input, output)
    out, err, status = Open3.capture3(*converter.argv, 'convert', input, output, '--quiet')
    return if status.success? && File.file?(output)
    text = err.to_s.strip
    text = out.to_s.strip if text.empty?
    raise ConverterFailed, (text.empty? ? "The converter stopped with exit code #{status.exitstatus}." : text[-1500..] || text)
  end
end
