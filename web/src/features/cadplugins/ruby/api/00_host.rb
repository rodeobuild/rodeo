# Rodeo's side of every Ruby plug-in: the bridge to the editor (Rodeo::Host), the procs the editor
# calls back later (menu items, timers, dialog callbacks), and loading the installed plug-ins.
# The SketchUp API in the other files of this folder is written on top of this one.

require "js"
require "json"

module Rodeo
  MM_PER_INCH = 25.4

  class HostError < StandardError; end

  # Raised where SketchUp has something Rodeo can't do yet. A StandardError, so an extension's own
  # `rescue => e` catches it as it would any failure (Ruby's NotImplementedError is a ScriptError,
  # which a plain rescue lets through).
  class NotSupportedError < StandardError; end

  # Calls into the editor. Arguments and answers cross as JSON, so they are numbers, strings,
  # booleans, nil, arrays and hashes with string keys.
  module Host
    BRIDGE = JS.global[:__rodeoHost]

    # A call the editor answers at once.
    def self.call(name, *args)
      unwrap(name, BRIDGE.call(:call, name.to_s, JSON.generate(args)).to_s)
    end

    # A call that waits for the user (a dialog, a pick). Only works while the editor is running Ruby
    # for an event (Rodeo.dispatch) or loading plug-ins, which is always the case for plug-in code.
    def self.ask(name, *args)
      unwrap(name, BRIDGE.call(:ask, name.to_s, JSON.generate(args)).await.to_s)
    end

    def self.unwrap(name, raw)
      out = JSON.parse(raw)
      raise HostError, out["err"].to_s if out.key?("err")
      out["ok"]
    end
  end

  @kept = {}
  @next_kept = 0

  # Keeps a proc (or anything with #call) for the editor to call later; its number.
  def self.keep(callable)
    @next_kept += 1
    @kept[@next_kept] = callable
    @next_kept
  end

  def self.forget(id)
    @kept.delete(id.to_i)
    nil
  end

  def self.kept(id)
    @kept[id.to_i]
  end

  # The editor calls a kept proc: `json` is its arguments as a JSON array. What the proc gives goes
  # back as JSON (null when it can't be written as JSON). An error is reported to the user and raised.
  def self.dispatch(id, json)
    target = @kept[id.to_i]
    return "null" unless target
    args = JSON.parse(json.to_s)
    boundary
    result = target.call(*args)
    boundary
    begin
      JSON.generate(result)
    rescue StandardError
      "null"
    end
  rescue Exception => e # rubocop:disable Lint/RescueException
    report(e)
    raise
  end

  # Between the editor's calls into Ruby the drawing may have changed under it (the user drew, undid,
  # opened another drawing), and what Ruby left half-made must be finished: what Ruby remembers of the
  # drawing is dropped, and groups with new contents are made in the drawing (api/30_entities.rb).
  def self.boundary
    flush if respond_to?(:flush)
    changed! if respond_to?(:changed!)
    nil
  rescue StandardError => e
    report(e)
    nil
  end

  # Tells the user of an error a plug-in raised.
  def self.report(error)
    # a message that isn't valid text (a file read in the wrong encoding) is cleaned up, or the report itself would fail
    message = error.message.to_s.dup.force_encoding("UTF-8").scrub("?")
    Host.call(:report, error.class.name.to_s, message, (error.backtrace || []).first(12).map { |line| line.to_s.scrub("?") })
  rescue StandardError
    nil
  end

  # Loads every plug-in: each .rb file directly in /plugins, by name, as SketchUp loads its Plugins
  # folder. One that fails is reported and the rest still load. The names that loaded.
  def self.load_plugins
    loaded = []
    Dir.glob("/plugins/*.rb").sort.each do |path|
      begin
        require path
        loaded << File.basename(path)
      rescue Exception => e # rubocop:disable Lint/RescueException
        report(e)
      end
    end
    boundary
    JSON.generate(loaded)
  end

  # Lengths cross the bridge in millimetres; SketchUp's Ruby counts in inches.
  def self.to_mm(inches)
    inches.to_f * MM_PER_INCH
  end

  def self.to_inch(mm)
    mm.to_f / MM_PER_INCH
  end

  # A point (anything with x, y, z or to_a) as millimetres for the bridge, and back as an array of inches.
  def self.point_mm(point)
    a = point.to_a
    [to_mm(a[0] || 0), to_mm(a[1] || 0), to_mm(a[2] || 0)]
  end

  def self.point_inch(mm)
    [to_inch(mm[0] || 0), to_inch(mm[1] || 0), to_inch(mm[2] || 0)]
  end
end
