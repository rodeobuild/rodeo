# Ruby 3.2 removed these names; plug-ins written for older Rubies still use them.
TRUE = true unless defined?(TRUE)
FALSE = false unless defined?(FALSE)
NIL = nil unless defined?(NIL)

# Loading plug-ins and their files, as SketchUp does: the files SketchUp ships that extensions require
# by name, the Plugins folder on the load path, require/load of encrypted files (refused with a clear
# LoadError), the support-file lookups, the saved settings (read_default/write_default), and the
# file_loaded guards old scripts use. Loaded before the other API files (after 00_host.rb).

module Rodeo
  # Where SketchUp keeps the files it ships. Extensions require "sketchup.rb" and "extensions.rb" and
  # expect them to exist; the API they stand for is in the other files of api/, so these are empty.
  TOOLS_DIR = "/rodeo/tools"
  PLUGINS_DIR = "/plugins"
  RESOURCES_DIR = "/rodeo/resources"

  module Loading
    # Ruby's own require/load/require_relative, kept so the wrappers below can call them.
    NATIVE_REQUIRE = ::Kernel.instance_method(:require)
    NATIVE_LOAD = ::Kernel.instance_method(:load)

    ENCRYPTED_EXTENSIONS = [".rbe", ".rbs"].freeze

    @loaded_files = {}
    @separated_menus = {}
    @extensions = []
    @plugins_disabled = false

    class << self
      # ---- require / load ---------------------------------------------------------------------------

      def require_feature(name)
        NATIVE_REQUIRE.bind_call(self, name)
      rescue LoadError => e
        raise_if_encrypted(name, e)
      end

      def load_file(file, wrap = false)
        NATIVE_LOAD.bind_call(self, file, wrap)
      rescue LoadError => e
        raise_if_encrypted(file, e)
      end

      # `require_relative` resolves against the file that called it, so the caller's path is worked out here.
      def require_relative_to(name, caller_location)
        raise LoadError, "cannot infer basepath" unless caller_location

        require_feature(File.expand_path(name.to_s, File.dirname(caller_location.path)))
      end

      # SketchUp's Sketchup.load: like load, and also tries the name with .rb added.
      def sketchup_load(path)
        name = path.to_s
        hit = [name, "#{name}.rb"].find { |candidate| File.file?(candidate) }
        return load_file(hit) if hit

        load_file(name)
      end

      # A load that found nothing, but an encrypted file of that name is there, is refused with a clear
      # message. The encrypted file is never read. Any other LoadError is raised as Ruby raised it.
      def raise_if_encrypted(name, error)
        raise error unless encrypted_for?(name)

        raise LoadError, "#{name} is encrypted (.rbe/.rbs): Rodeo doesn't run encrypted Ruby"
      end

      def encrypted_for?(name)
        text = name.to_s
        return File.file?(text) if ENCRYPTED_EXTENSIONS.any? { |ext| text.end_with?(ext) }

        stems = text.start_with?("/") ? [text] : $LOAD_PATH.map { |dir| File.join(dir.to_s, text) }
        stems.any? do |stem|
          base = stem.end_with?(".rb") ? stem[0...-3] : stem
          ENCRYPTED_EXTENSIONS.any? { |ext| File.file?(base + ext) }
        end
      end

      # ---- file_loaded guards ---------------------------------------------------------------------

      def file_loaded?(filename)
        @loaded_files.key?(File.expand_path(filename.to_s))
      end

      def file_loaded(filename)
        @loaded_files[File.expand_path(filename.to_s)] = true
      end

      # add_separator_to_menu adds the separator the first time it is asked for each menu.
      def separator_once(menu_name)
        # UI.menu gives the same menu object for the same menu (Plugins is Extensions), so the object is the key
        menu = UI.menu(menu_name)
        return nil if @separated_menus[menu]

        @separated_menus[menu] = true
        menu.add_separator
      end

      # ---- the Plugins folder ---------------------------------------------------------------------

      # A folder given to find_support_file: relative to the Plugins folder, where "Plugins" (or
      # "Plugins/x") names that folder itself, as SketchUp reads it.
      def plugins_dir(directory)
        rest = directory.to_s.sub(%r{\A/*Plugins(/|\z)}, "").sub(%r{\A/+}, "")
        rest.empty? ? PLUGINS_DIR : File.join(PLUGINS_DIR, rest)
      end

      # ---- extensions registered this session -----------------------------------------------------

      def extensions
        @extensions
      end

      def add_extension(extension)
        @extensions << extension unless @extensions.any? { |known| known.equal?(extension) }
        extension
      end

      def plugins_disabled
        @plugins_disabled
      end

      def plugins_disabled=(value)
        @plugins_disabled = value ? true : false
      end
    end
  end
end

# The folder SketchUp's own files are in: empty files that extensions can require by name.
Dir.mkdir(Rodeo::TOOLS_DIR) unless Dir.exist?(Rodeo::TOOLS_DIR)
%w[sketchup extensions langhandler].each do |name|
  path = File.join(Rodeo::TOOLS_DIR, "#{name}.rb")
  File.write(path, "") unless File.exist?(path)
end
$LOAD_PATH.unshift(Rodeo::TOOLS_DIR) unless $LOAD_PATH.include?(Rodeo::TOOLS_DIR)
$LOAD_PATH << Rodeo::PLUGINS_DIR unless $LOAD_PATH.include?(Rodeo::PLUGINS_DIR)

# require, load and require_relative: the same as Ruby's, with an encrypted file refused clearly.
# Only a failure takes the extra look; a load that works costs nothing more.
module Kernel
  private

  def require(name)
    Rodeo::Loading.require_feature(name)
  end

  def load(file, wrap = false)
    Rodeo::Loading.load_file(file, wrap)
  end

  def require_relative(name)
    Rodeo::Loading.require_relative_to(name, caller_locations(1, 1)&.first)
  end
end

module Sketchup
  # Like Kernel#require; the path may leave out .rb.
  def self.require(path)
    Rodeo::Loading.require_feature(path)
  end

  def self.load(path)
    Rodeo::Loading.sketchup_load(path)
  end

  # The file's full path under the Plugins folder (or the folder given, which may be a folder name
  # or "Plugins/..."), or false when there is none, as SketchUp returns.
  def self.find_support_file(filename, directory = "")
    path = File.join(Rodeo::Loading.plugins_dir(directory), filename.to_s)
    File.exist?(path) ? path : false
  end

  # Every file of the given extension in the folder, as paths.
  def self.find_support_files(filename, directory = "")
    ext = filename.to_s.sub(/\A\./, "")
    Dir.glob(File.join(Rodeo::Loading.plugins_dir(directory), "*.#{ext}")).sort
  end

  # The file in Rodeo's resources folder, or nil when it isn't there.
  def self.get_resource_path(filename)
    path = File.join(Rodeo::RESOURCES_DIR, filename.to_s)
    File.exist?(path) ? path : nil
  end

  # SketchUp's settings files: Rodeo has none, so every key gives the default the extension asked for.
  def self.get_datfile_info(_key, default_value)
    default_value
  end

  def self.get_i18n_datfile_info(_key, default_value)
    default_value
  end

  def self.plugins_disabled?
    Rodeo::Loading.plugins_disabled
  end

  def self.plugins_disabled=(enabled)
    Rodeo::Loading.plugins_disabled = enabled
  end

  # An extension's saved settings. A value is kept as JSON text, so strings, numbers, booleans,
  # nil, arrays and hashes come back as they went in. Missing gives the default.
  def self.read_default(section, variable, default = nil)
    raw = Rodeo::Host.call(:default_read, section.to_s, variable.to_s)
    raw.nil? ? default : JSON.parse(raw.to_s)[0]
  end

  def self.write_default(section, variable, value)
    Rodeo::Host.call(:default_write, section.to_s, variable.to_s, JSON.generate([value]))
    true
  end
end

# The Ruby console object. Loaded before api/24, which therefore leaves this one in place. Writing goes
# to the Ruby output (Kernel#puts); the console window is the page's own, so show, hide and clear do
# nothing there and return true, as SketchUp's do.
module Sketchup
  class Console
    def write(text)
      Kernel.puts(text.to_s)
      nil
    end

    def print(*items)
      items.each { |item| Kernel.puts(item.to_s) }
      nil
    end

    def puts(*items)
      Kernel.puts(*items)
      nil
    end

    def show
      true
    end

    def hide
      true
    end

    def clear
      true
    end
  end
end

SKETCHUP_CONSOLE = Sketchup::Console.new unless defined?(SKETCHUP_CONSOLE)

# The old-style helpers scripts still call at top level.
def file_loaded?(filename)
  Rodeo::Loading.file_loaded?(filename)
end

def file_loaded(filename)
  Rodeo::Loading.file_loaded(filename)
  true
end

# Requires every .rb file in a folder (given as a path, or as a name under the Plugins folder).
# SketchUp also puts the folder on the load path; so does this.
def require_all(dirname)
  dir = dirname.to_s.start_with?("/") ? dirname.to_s : File.join(Rodeo::PLUGINS_DIR, dirname.to_s)
  $LOAD_PATH.unshift(dir) unless $LOAD_PATH.include?(dir)
  Dir.glob(File.join(dir, "*.rb")).sort.each { |path| require path }
  true
end

# The deprecated top-level form of UI.inputbox. Without UI.inputbox this fails naming UI.inputbox.
def inputbox(*args, &block)
  UI.inputbox(*args, &block)
end

def add_separator_to_menu(menu_name)
  Rodeo::Loading.separator_once(menu_name)
end

# SketchUp's Ruby always has a temporary folder (Dir.mktmpdir, Tempfile). In Rodeo's file system /tmp is
# not writable by the stdlib's test (its mode bits are empty and chmod is not implemented), so
# Dir.tmpdir raises "could not find a temporary directory". The stdlib loads now, and Dir.tmpdir is pinned
# to /tmp, which is where the files go.
require "tmpdir"
class << Dir
  def tmpdir = "/tmp"
end
