# GPL-3.0-or-later
# Checks the SketchUp extension's converter code without SketchUp: the converter search order, and a
# conversion through the converter to a .skp that reads back. Run it with:
#
#   ruby integrations/sketchup-import/check.rb <converter> <public .skp or .3dm model>
#
# NOT YET RUN INSIDE SKETCHUP: the component placement and the File › Import dialog are not checked here.

require 'tmpdir'
require 'fileutils'
require 'open3'
require_relative 'rodeo_import/converter'

converter_arg, model = ARGV
abort 'usage: ruby check.rb <converter> <model>' unless converter_arg && model
converter_arg = File.expand_path(converter_arg)
model = File.expand_path(model)

$failures = 0
def check(label, ok, detail = '')
  $failures += 1 unless ok
  puts "#{ok ? 'PASS' : 'FAIL'}  #{label}#{!ok && detail != '' ? "  (#{detail})" : ''}"
end

work = Dir.mktmpdir('rodeo-sketchup-check-')
begin
  RM = RodeoImport
  none = File.join(work, 'none')
  Dir.mkdir(none)

  # 1. a converter inside the extension
  bundle = File.join(work, 'bundle')
  folder = RM.platform_dir
  FileUtils.mkdir_p(File.join(bundle, folder))
  FileUtils.cp(converter_arg, File.join(bundle, folder, RM.binary_name))
  File.chmod(0o755, File.join(bundle, folder, RM.binary_name))
  got = RM.find_converter('', search: '', bundle_dir: bundle)
  check('search 1: a converter inside the extension comes first', got.source == 'bundled', got.source)

  # 2. the preference
  got = RM.find_converter(converter_arg, search: '', bundle_dir: none)
  check('search 2: the preference is used', got.source == 'preference', got.source)

  # 3. rodeo on the PATH
  path_dir = File.join(work, 'path')
  Dir.mkdir(path_dir)
  FileUtils.cp(converter_arg, File.join(path_dir, 'rodeo'))
  File.chmod(0o755, File.join(path_dir, 'rodeo'))
  got = RM.find_converter('', search: path_dir, bundle_dir: none)
  check('search 3: rodeo on the PATH', got.source == 'PATH', got.source)

  # 4. nothing found: the install message
  empty = File.join(work, 'empty')
  Dir.mkdir(empty)
  begin
    RM.find_converter('', search: empty, bundle_dir: none)
    check('search 4: nothing found raises', false, 'a converter was found')
  rescue RM::ConverterMissing => e
    check('search 4: nothing found gives the install message', e.message.include?('npm install -g @rodeo.build/cli'))
  end

  # 5. a preference that points nowhere is reported, not skipped
  begin
    RM.find_converter(File.join(work, 'nowhere', 'rodeo'), search: path_dir, bundle_dir: none)
    check('search 5: a wrong preference path is reported', false, 'no error')
  rescue RM::ConverterMissing => e
    check('search 5: a wrong preference path is reported', e.message.start_with?('No converter at'))
  end

  # the conversion half: to .skp and .3dm, and back through the converter's info
  converter = RM.find_converter(converter_arg, search: '', bundle_dir: none)
  %w[skp 3dm].each do |ext|
    out = File.join(work, "out.#{ext}")
    begin
      RM.convert(converter, model, out)
      check("convert: #{ext} written", File.size(out) > 0)
      info, status = Open3.capture2(*converter.argv, 'info', out)
      check("convert: the #{ext} reads back with rodeo info", status.success? && info.include?('triangles'), info[0, 120])
    rescue RM::ConverterFailed => e
      check("convert: #{ext} written", false, e.message[0, 200])
    end
  end

  # a file the converter cannot read: its own text comes back
  bad = File.join(work, 'bad.ifc')
  File.write(bad, "not an IFC file\n")
  begin
    RM.convert(converter, bad, File.join(work, 'bad.skp'))
    check('corrupt file: the converter refuses', false, 'it converted')
  rescue RM::ConverterFailed => e
    check('corrupt file: the converter refuses with its own text', e.message.strip != '', e.message)
  end
ensure
  FileUtils.rm_rf(work)
end

puts "#{$failures.zero? ? 'all checks passed' : "#{$failures} failed"}"
exit($failures.zero? ? 0 : 1)
