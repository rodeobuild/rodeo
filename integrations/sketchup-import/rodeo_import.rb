# GPL-3.0-or-later
# Rodeo CAD Import for SketchUp: the loader. SketchUp runs this file from its Plugins folder and the
# extension's own code is in rodeo_import/main.rb. NOT YET RUN INSIDE SKETCHUP.

require 'sketchup.rb'
require 'extensions.rb'

module RodeoImport
  EXTENSION = SketchupExtension.new('Rodeo CAD Import', 'rodeo_import/main')
  EXTENSION.description = 'Open Revit, Archicad, Vectorworks and other CAD files in SketchUp through Rodeo\'s converter.'
  EXTENSION.version = '0.1.0'
  EXTENSION.creator = 'Rodeo'
  EXTENSION.copyright = 'GPL-3.0-or-later'
  Sketchup.register_extension(EXTENSION, true)
end
