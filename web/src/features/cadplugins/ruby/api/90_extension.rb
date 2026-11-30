# Extensions: SketchupExtension, Sketchup.register_extension and Sketchup.extensions, the Ruby
# console object, and the licence API (which never says an extension is licensed).

# Registration loads an extension's main file at once, whatever load_on_start says: Rodeo keeps no
# record of what the user switched off, so every registered extension runs.
class SketchupExtension
  attr_reader :load_error

  def initialize(title, path)
    @name = title.to_s
    @path = path.to_s
    @description = ""
    @version = ""
    @creator = ""
    @copyright = ""
    @load_on_start = false
    @loaded = false
    @registered = false
    @load_error = nil
  end

  def name
    @name
  end

  def name=(name)
    @name = name.to_s
  end

  def description
    @description
  end

  def description=(description)
    @description = description.to_s
  end

  def version
    @version
  end

  def version=(version)
    @version = version.to_s
  end

  def creator
    @creator
  end

  def creator=(creator)
    @creator = creator.to_s
  end

  def copyright
    @copyright
  end

  def copyright=(copyright)
    @copyright = copyright.to_s
  end

  # The Extension Warehouse IDs are SketchUp's, not the extension's: an extension made here has none.
  def id
    ""
  end

  def version_id
    ""
  end

  # The folder the main file is in.
  def extension_path
    File.dirname(main_path)
  end

  def load_on_start?
    @load_on_start
  end

  def loaded?
    @loaded
  end

  def registered?
    @registered
  end

  # Loads the extension now. True when it is loaded.
  def check
    load_main unless @loaded
    announce
    @loaded
  end

  # SketchUp stops the extension at the next start. Rodeo can't take Ruby code back out of a running
  # session, so this clears the start flag and the extension keeps running until the session ends.
  def uncheck
    @load_on_start = false
    true
  end

  private

  # Called by Sketchup.register_extension.
  def registered!(load_on_start)
    @registered = true
    @load_on_start = load_on_start ? true : false
    Rodeo::Loading.add_extension(self)
    load_main unless @loaded
    announce
    true
  end

  # The main file: a path from the Plugins folder (without .rb), or an absolute path, as extensions give
  # it (many build it from __FILE__).
  def main_path
    @path.start_with?("/") ? @path : File.join(Rodeo::PLUGINS_DIR, @path)
  end

  # Requires the main file. A failure is kept in load_error and reported to the user; the other
  # extensions still load.
  def load_main
    Rodeo::Loading.require_feature(main_path)
    @loaded = true
    @load_error = nil
    true
  rescue Exception => e # rubocop:disable Lint/RescueException
    @loaded = false
    @load_error = e
    Rodeo.report(e)
    false
  end

  # Tells the page this extension is there, so it can list it in the Extension Manager.
  def announce
    Rodeo::Host.call(:extension_registered, @name, @version, @creator, @description, @loaded, main_path)
  end
end

module Sketchup
  def self.register_extension(extension, load_on_start = false)
    raise TypeError, "wrong argument type #{extension.class} (expected SketchupExtension)" unless extension.is_a?(SketchupExtension)

    extension.send(:registered!, load_on_start)
    true
  end

  # The registered extensions, by name, position or id.
  class ExtensionsManager
    def initialize(list)
      @list = list
    end

    def [](index_or_name)
      return @list[index_or_name] if index_or_name.is_a?(Integer)

      key = index_or_name.to_s
      @list.find { |extension| extension.name == key }
    end

    def count
      @list.size
    end

    def size
      @list.size
    end

    def length
      @list.size
    end

    def each(&block)
      return enum_for(:each) unless block

      @list.each(&block)
      self
    end

    def keys
      @list.map(&:name)
    end
  end

  def self.extensions
    ExtensionsManager.new(Rodeo::Loading.extensions)
  end

  # Licences. Rodeo can't check Extension Warehouse licences, so no extension is ever licensed here.
  module Licensing
    NOT_LICENSED = 0
    LICENSED = 1
    EXPIRED = 2
    TRIAL = 3
    TRIAL_EXPIRED = 4

    class ExtensionLicense
      def initialize(extension_id)
        @extension_id = extension_id
      end

      def licensed?
        false
      end

      def state
        NOT_LICENSED
      end

      def days_remaining
        0
      end

      def error_description
        "Rodeo can't check Extension Warehouse licences"
      end
    end

    def self.get_extension_license(extension_id)
      ExtensionLicense.new(extension_id.to_s)
    end
  end
end
