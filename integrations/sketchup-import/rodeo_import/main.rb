# GPL-3.0-or-later
# Rodeo CAD Import for SketchUp: registers File › Import entries for the CAD kinds the converter reads,
# and an Extensions menu item that sets the converter's path. The file is converted to a .skp with
# Rodeo's converter and placed in the model as one component, at the origin. NOT YET RUN INSIDE SKETCHUP.

require 'sketchup.rb'
require 'tmpdir'
require 'fileutils'
require_relative 'converter'

module RodeoImport
  # the kinds registered in File › Import; the converter reads more (rodeo formats lists them), SketchUp
  # gets one importer for each, so the list is kept to the common CAD and BIM kinds
  KINDS = %w[rvt pln pla tpl vwx sta dwg dxf dgn ifc 3dm ndw step stp iges igs sat].freeze
  PREF_SECTION = 'RodeoImport'.freeze
  PREF_KEY = 'converter_path'.freeze

  class Importer < Sketchup::Importer
    def initialize(kind)
      @kind = kind
      super()
    end

    def description
      "CAD file via Rodeo (*.#{@kind})"
    end

    def file_extension
      ".#{@kind}"
    end

    def id
      "rodeo_import_#{@kind}"
    end

    def supports_options?
      false
    end

    # Called by SketchUp with the chosen file. Returns true when the file came in.
    def load_file(file_path, _status)
      RodeoImport.import_file(file_path)
    end
  end

  def self.preferred_converter
    Sketchup.read_default(PREF_SECTION, PREF_KEY, '')
  end

  # Converts file_path with Rodeo, places the result as a component at the origin, and reports errors in a dialog.
  def self.import_file(file_path)
    converter = RodeoImport.find_converter(preferred_converter)
    stem = File.basename(file_path, '.*')
    work = Dir.mktmpdir('rodeo-sketchup-')
    skp = File.join(work, "#{stem}.skp")
    begin
      RodeoImport.convert(converter, file_path, skp)
      model = Sketchup.active_model
      model.start_operation('Import CAD file via Rodeo', true)
      definition = model.definitions.load(skp)
      model.active_entities.add_instance(definition, Geom::Transformation.new)
      model.commit_operation
      true
    rescue ConverterMissing, ConverterFailed => e
      UI.messagebox("Rodeo could not import #{File.basename(file_path)}:\n\n#{e.message}")
      false
    rescue StandardError => e
      Sketchup.active_model.abort_operation rescue nil
      UI.messagebox("Rodeo could not place #{File.basename(file_path)} in the model:\n\n#{e.message}")
      false
    ensure
      FileUtils.rm_rf(work)
    end
  end

  # Extensions › Rodeo CAD Import › Set converter…: an open dialog that stores the path in SketchUp's preferences.
  def self.set_converter_path
    path = UI.openpanel('Choose the rodeo command (a binary or rodeo.mjs)', '', 'Rodeo converter|*')
    return unless path
    Sketchup.write_default(PREF_SECTION, PREF_KEY, path)
    UI.messagebox("Rodeo will use #{path}")
  end

  unless file_loaded?(__FILE__)
    KINDS.each { |kind| Sketchup.register_importer(Importer.new(kind)) }
    menu = UI.menu('Extensions')
    submenu = menu.add_submenu('Rodeo CAD Import')
    submenu.add_item('Set converter…') { RodeoImport.set_converter_path }
    file_loaded(__FILE__)
  end
end
