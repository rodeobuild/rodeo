// Checks the geometry, units and colour parts of the SketchUp API under Ruby: each case is one line of Ruby
// run in one kit, and its answer as text compared with what SketchUp gives. Run from web/:
//   npx tsx src/features/cadplugins/ruby/geom.check.ts
// Inches are the default units (the drawing gives no units call here), so `1.inch.to_s` is `1"`.

import { done, rubyKit, same } from "./rubyCheck.ts";

// [Ruby code, what it gives as text]. nil results are written with .inspect, since nil.to_s is "".
const CASES: [string, string][] = [
  // Length: units and formatting (inches by default)
  [`1.inch.to_s`, `1"`],
  [`1.5.inch.to_s`, `1.5"`],
  [`12.inch.to_s`, `12"`],
  [`1.feet.to_f`, `12.0`],
  [`1.feet.to_s`, `12"`],
  [`1.m.to_f.round(3).to_s`, `39.37`],
  [`25.4.mm == 1.inch`, `true`],
  [`1.yard.to_f`, `36.0`],
  [`1.mile.to_f`, `63360.0`],
  [`1.cm.to_f.round(4).to_s`, `0.3937`],
  [`1.km.to_f.round(1).to_s`, `39370.1`],
  [`2.5.m.to_s`, `98.425"`],
  [`1.0.to_mm.to_s`, `25.4`],
  [`25.4.to_mm.round(6).to_s`, `645.16`],
  [`1.0.to_m.round(4).to_s`, `0.0254`],
  [`100.to_feet.round(3).to_s`, `8.333`],
  [`36.to_yard.to_s`, `1.0`],
  [`1.5.to_l.to_s`, `1.5"`],
  [`90.degrees.round(4).to_s`, `1.5708`],
  [`Math::PI.radians.round(1).to_s`, `180.0`],
  [`1.radians.round(2).to_s`, `57.3`],
  [`Sketchup.format_length(10)`, `10"`],
  [`Sketchup.format_length(1.26, 1)`, `1.3"`],
  [`Sketchup.format_length(-0.0001)`, `0"`],
  [`Sketchup.format_area(144)`, `144in2`],
  [`Sketchup.format_angle(Math::PI)`, `180.0`],
  [`Sketchup.format_degrees(10)`, `10.0`],

  // Length: arithmetic and comparison
  [`(1.inch + 2).to_s`, `3"`],
  [`(1.inch * 2).to_s`, `2"`],
  [`(2 * 1.inch).to_s`, `2"`],
  [`(2.0 * 1.inch).to_s`, `2"`],
  [`(3.inch / 2).to_s`, `1.5"`],
  [`(3.inch / 1.inch)`, `3.0`],
  [`(5.inch - 2).to_s`, `3"`],
  [`(-1.inch).to_s`, `-1"`],
  [`(-1.inch).abs.to_s`, `1"`],
  [`(1.inch == 1.0005)`, `true`],
  [`(1.inch == 1.01)`, `false`],
  [`(1.inch == 1)`, `true`],
  [`(1.inch < 2)`, `true`],
  [`(1.inch <=> 1.0)`, `0`],
  [`(1.inch <=> 3.0)`, `-1`],
  [`1.inch.class.to_s`, `Length`],
  [`(1.inch + 1).to_f`, `2.0`],
  [`1.5.inch.to_i`, `1`],
  [`[1.inch, 2.inch].max.to_s`, `2"`],
  [`(1.inch.hash == 1.inch.hash)`, `true`],
  [`1.inch.eql?(1.inch)`, `true`],
  [`1.inch.inspect`, `Length(1)`],
  [`0.inch.zero?`, `true`],
  [`1.inch.zero?`, `false`],
  [`1.inch.to_l.class.to_s`, `Length`],

  // String#to_l and Sketchup.parse_length
  [`"10".to_l.to_s`, `10"`],
  [`%q(10").to_l.to_f`, `10.0`],
  [`%q(1'6").to_l.to_f`, `18.0`],
  [`%q(1' 6").to_l.to_f`, `18.0`],
  [`%q(1' 6 1/2").to_l.to_f`, `18.5`],
  [`%q(2.5m).to_l.to_f.round(3).to_s`, `98.425`],
  [`%q(250mm).to_l.to_f.round(3).to_s`, `9.843`],
  [`%q(30cm).to_l.to_f.round(3).to_s`, `11.811`],
  [`%q(1/2").to_l.to_f`, `0.5`],
  [`%q(~ 3.2mm).to_l.to_f.round(4).to_s`, `0.126`],
  [`%q(2,5m).to_l.to_f.round(3).to_s`, `98.425`],
  [`%q(1').to_l.to_f`, `12.0`],
  [`%q(-3").to_l.to_f`, `-3.0`],
  [`%q(3 ft).to_l.to_f`, `36.0`],
  [`%q(2 yards).to_l.to_f`, `72.0`],
  [`Sketchup.parse_length(%q(nonsense)).inspect`, `nil`],
  [`Sketchup.parse_length(%q(1.5")).to_s`, `1.5"`],
  [`begin; "hello".to_l; rescue ArgumentError => e; e.message; end`, `invalid length: "hello"`],

  // Numeric and Array as points and vectors
  [`[3, 4, 0].distance([0, 0, 0]).to_s`, `5"`],
  [`[1, 2, 3].x`, `1`],
  [`[1, 2, 3].z`, `3`],
  [`a = [1, 2, 3]; a.x = 7; a.inspect`, `[7, 2, 3]`],
  [`[1, 2, 3].dot([1, 1, 1]).to_s`, `6.0`],
  [`[1, 0, 0].cross([0, 1, 0]).inspect`, `Vector3d(0, 0, 1)`],
  [`[3, 4, 0].normalize.map { |v| v.round(6) + 0.0 }.inspect`, `[0.6, 0.8, 0.0]`],
  [`a = [3, 0, 0]; a.normalize!; a.map { |v| v.round(6) + 0.0 }.inspect`, `[1.0, 0.0, 0.0]`],
  [`[1, 1, 1].offset([1, 0, 0]).inspect`, `[2.0, 1.0, 1.0]`],
  [`[0, 0, 0].transform(Geom::Transformation.new([1, 2, 3])).inspect`, `[1.0, 2.0, 3.0]`],
  [`[1, 0, 0].on_line?([[0, 0, 0], [1, 0, 0]])`, `true`],
  [`[1, 2, 3].vector_to([4, 6, 3]).inspect`, `Vector3d(3, 4, 0)`],
  [`[0, 0, 5].distance_to_plane([0, 0, 1, 0]).to_s`, `5"`],
  [`[1, 2, 3].project_to_line([[0, 0, 0], [1, 0, 0]]).inspect`, `[1.0, 0.0, 0.0]`],
  [`[1, 2, 3].project_to_plane([[0, 0, 0], [0, 0, 1]]).inspect`, `[1.0, 2.0, 0.0]`],

  // Point3d
  [`Geom::Point3d.new.to_a.inspect`, `[0.0, 0.0, 0.0]`],
  [`Geom::Point3d.new(1, 2, 3).inspect`, `Point3d(1, 2, 3)`],
  [`Geom::Point3d.new(1, 2).to_a.inspect`, `[1.0, 2.0, 0.0]`],
  [`Geom::Point3d.new([4, 5, 6]).to_a.inspect`, `[4.0, 5.0, 6.0]`],
  [`Geom::Point3d.new(Geom::Point3d.new(7, 8, 9)).inspect`, `Point3d(7, 8, 9)`],
  [`Geom::Point3d.new(1, 2, 3).to_s`, `(1", 2", 3")`],
  [`Geom::Point3d.new(1.5, 0, 0).to_s`, `(1.5", 0", 0")`],
  [`Geom::Point3d.new(1, 2, 3).x.to_s`, `1.0`],
  [`Geom::Point3d.new(1, 2, 3).y.to_s`, `2.0`],
  [`Geom::Point3d.new(1, 2, 3).z.to_s`, `3.0`],
  [`Geom::Point3d.new(1, 2, 3)[2].to_s`, `3.0`],
  [`p = Geom::Point3d.new(1, 2, 3); p[0] = 9; p.inspect`, `Point3d(9, 2, 3)`],
  [`p = Geom::Point3d.new; p.x = 4; p.inspect`, `Point3d(4, 0, 0)`],
  [`Geom::Point3d.new(1, 2, 3).set!(4, 5, 6).inspect`, `Point3d(4, 5, 6)`],
  [`(Geom::Point3d.new(1, 2, 3) + Geom::Vector3d.new(1, 1, 1)).inspect`, `Point3d(2, 3, 4)`],
  [`(Geom::Point3d.new(5, 5, 5) - Geom::Point3d.new(1, 2, 3)).inspect`, `Vector3d(4, 3, 2)`],
  [`(Geom::Point3d.new(5, 5, 5) - Geom::Vector3d.new(1, 1, 1)).inspect`, `Point3d(4, 4, 4)`],
  [`Geom::Point3d.new(1, 2, 3) == Geom::Point3d.new(1.0005, 2, 3)`, `true`],
  [`Geom::Point3d.new(1, 2, 3) == Geom::Point3d.new(1.01, 2, 3)`, `false`],
  [`Geom::Point3d.new(0, 0, 0).distance(Geom::Point3d.new(3, 4, 0)).to_s`, `5"`],
  [`Geom::Point3d.new(0, 5, 0).distance_to_line([Geom::Point3d.new(0, 0, 0), Geom::Vector3d.new(1, 0, 0)]).to_s`, `5"`],
  [`Geom::Point3d.new(5, 3, 0).distance_to_line([Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(10, 0, 0)]).to_s`, `3"`],
  [`Geom::Point3d.new(1, 1, 7).distance_to_plane([Geom::Point3d.new(0, 0, 2), Geom::Vector3d.new(0, 0, 1)]).to_s`, `5"`],
  [`Geom::Point3d.new(0, 0, 7).distance_to_plane([0, 0, 1, -2]).to_s`, `5"`],
  [`Geom::Point3d.new(2, 0, 0).on_line?([Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(10, 0, 0)])`, `true`],
  [`Geom::Point3d.new(2, 2, 0).on_plane?([Geom::Point3d.new(0, 0, 0), Geom::Vector3d.new(0, 0, 1)])`, `true`],
  [`Geom::Point3d.new(3, 4, 0).project_to_line([Geom::Point3d.new(0, 0, 0), Geom::Vector3d.new(1, 0, 0)]).inspect`, `Point3d(3, 0, 0)`],
  [`Geom::Point3d.new(3, 4, 9).project_to_plane([Geom::Point3d.new(0, 0, 2), Geom::Vector3d.new(0, 0, 1)]).inspect`, `Point3d(3, 4, 2)`],
  [`Geom::Point3d.new(1, 1, 1).offset(Geom::Vector3d.new(1, 0, 0)).inspect`, `Point3d(2, 1, 1)`],
  [`Geom::Point3d.new(0, 0, 0).offset(Geom::Vector3d.new(0, 3, 0), 2).to_a.map { |v| v.round(6) + 0.0 }.inspect`, `[0.0, 2.0, 0.0]`],
  [`p = Geom::Point3d.new(0, 0, 0); p.offset!([1, 2, 3]); p.inspect`, `Point3d(1, 2, 3)`],
  [`Geom::Point3d.new(1, 1, 1).vector_to(Geom::Point3d.new(4, 5, 1)).inspect`, `Vector3d(3, 4, 0)`],
  [`p = Geom::Point3d.new(2, 0, 0); p.transform!(Geom::Transformation.new(Geom::Vector3d.new(1, 0, 0))); p.inspect`, `Point3d(3, 0, 0)`],
  [`Geom::Point3d.linear_combination(0.5, Geom::Point3d.new(0, 0, 0), 0.5, Geom::Point3d.new(2, 4, 6)).inspect`, `Point3d(1, 2, 3)`],
  [`begin; Geom::Point3d.new + Geom::Point3d.new; rescue TypeError => e; e.message; end`, `a Point3d can't be added to a Point3d`],
  [`Geom::Point3d.new(1, 2, 3).hash == Geom::Point3d.new(1, 2, 3).hash`, `true`],
  [`Geom::Point3d.new(1, 2, 3) < Geom::Point3d.new(2, 0, 0)`, `true`],
  [`pt = Geom::Point3d.new(1, 2, 3); c = pt.dup; c.x = 9; pt.x.to_s`, `1.0`],
  [`Geom::Point3d.new(1, 2, 3).clone.inspect`, `Point3d(1, 2, 3)`],
  [`Geom::Point3d.new(1, 2, 3).eql?(Geom::Point3d.new(1, 2, 3))`, `true`],

  // Vector3d
  [`Geom::Vector3d.new(3, 4, 0).length.to_s`, `5"`],
  [`v = Geom::Vector3d.new(3, 4, 0); v.length = 10; v.to_a.map { |c| c.round(6) + 0.0 }.inspect`, `[6.0, 8.0, 0.0]`],
  [`Geom::Vector3d.new(3, 4, 0).normalize.to_a.map { |c| c.round(6) + 0.0 }.inspect`, `[0.6, 0.8, 0.0]`],
  [`v = Geom::Vector3d.new(0, 0, 2); v.normalize!; v.inspect`, `Vector3d(0, 0, 1)`],
  [`Geom::Vector3d.new(0, 0, 1).unitvector?`, `true`],
  [`Geom::Vector3d.new(0, 0, 2).unitvector?`, `false`],
  [`Geom::Vector3d.new.valid?`, `false`],
  [`Geom::Vector3d.new(1, 0, 0).valid?`, `true`],
  [`Geom::Vector3d.new(1, 2, 3).dot(Geom::Vector3d.new(4, 5, 6)).to_s`, `32.0`],
  [`(Geom::Vector3d.new(1, 2, 3) % [1, 1, 1]).to_s`, `6.0`],
  [`Geom::Vector3d.new(1, 0, 0).cross(Geom::Vector3d.new(0, 1, 0)).inspect`, `Vector3d(0, 0, 1)`],
  [`(Geom::Vector3d.new(1, 0, 0) * Geom::Vector3d.new(0, 1, 0)).inspect`, `Vector3d(0, 0, 1)`],
  [`(Geom::Vector3d.new(1, 2, 3) * 2).inspect`, `Vector3d(2, 4, 6)`],
  [`(Geom::Vector3d.new(1, 2, 3) + Geom::Vector3d.new(1, 1, 1)).inspect`, `Vector3d(2, 3, 4)`],
  [`(Geom::Vector3d.new(1, 2, 3) - Geom::Vector3d.new(1, 1, 1)).inspect`, `Vector3d(0, 1, 2)`],
  [`Geom::Vector3d.new(1, 2, 3).reverse.inspect`, `Vector3d(-1, -2, -3)`],
  [`v = Geom::Vector3d.new(1, 2, 3); v.reverse!; v.inspect`, `Vector3d(-1, -2, -3)`],
  [`Geom::Vector3d.new(1, 0, 0).angle_between(Geom::Vector3d.new(0, 1, 0)).round(6).to_s`, `1.570796`],
  [`Geom::Vector3d.new(1, 0, 0).parallel?(Geom::Vector3d.new(-2, 0, 0))`, `true`],
  [`Geom::Vector3d.new(1, 0, 0).perpendicular?(Geom::Vector3d.new(0, 5, 0))`, `true`],
  [`Geom::Vector3d.new(1, 0, 0).samedirection?(Geom::Vector3d.new(-2, 0, 0))`, `false`],
  [`Geom::Vector3d.new(1, 0, 0).samedirection?(Geom::Vector3d.new(2, 0, 0))`, `true`],
  [`Geom::Vector3d.new(0, 0, 1).axes.map { |v| v.to_a.map { |c| c.round(6) + 0.0 } }.inspect`, `[[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]`],
  [`Geom::Vector3d.new(1, 2, 3).transform(Geom::Transformation.new(Geom::Vector3d.new(9, 9, 9))).inspect`, `Vector3d(1, 2, 3)`],
  [`Geom::Vector3d.linear_combination(2, Geom::Vector3d.new(1, 0, 0), 3, Geom::Vector3d.new(0, 1, 0)).inspect`, `Vector3d(2, 3, 0)`],
  [`Geom::Vector3d.new(1, 2, 3).to_s`, `(1", 2", 3")`],
  [`Geom::Vector3d.new(1, 2, 3) == Geom::Vector3d.new(1, 2, 3.0004)`, `true`],
  [`Geom::Vector3d.new(1, 2, 3)[1].to_s`, `2.0`],
  [`Geom::Vector3d.new(1.inch, 0, 0).x.to_s`, `1.0`],

  // Transformation: forms, column order and composition
  [`Geom::Transformation.new.identity?`, `true`],
  [`Geom::Transformation.new(Geom::Point3d.new(1, 2, 3)).to_a[12..14].inspect`, `[1.0, 2.0, 3.0]`],
  [`Geom::Transformation.new([1, 2, 3]).to_a[12..14].inspect`, `[1.0, 2.0, 3.0]`],
  [`Geom::Transformation.new(Geom::Vector3d.new(1, 2, 3)).origin.inspect`, `Point3d(1, 2, 3)`],
  [`Geom::Transformation.new(Array.new(16, 0)).to_a.uniq.inspect`, `[0.0]`],
  [`Geom::Transformation.new(2).to_a.values_at(0, 5, 10, 15).inspect`, `[2.0, 2.0, 2.0, 1.0]`],
  [`Geom::Transformation.new(Geom::Point3d.new(1, 2, 3)).origin.inspect`, `Point3d(1, 2, 3)`],
  [`(Geom::Transformation.rotation(Geom::Point3d.new, Geom::Vector3d.new(0, 0, 1), 90.degrees) * Geom::Point3d.new(1, 0, 0)).to_a.map { |v| v.round(6) + 0.0 }.inspect`, `[0.0, 1.0, 0.0]`],
  [`(Geom::Transformation.new(Geom::Point3d.new(1, 2, 3)) * Geom::Transformation.rotation(Geom::Point3d.new, Geom::Vector3d.new(0, 0, 1), 0.7)).identity?`, `false`],
  [`t = Geom::Transformation.new(Geom::Point3d.new(1, 2, 3)) * Geom::Transformation.rotation(Geom::Point3d.new, Geom::Vector3d.new(0, 0, 1), 0.7); (t * t.inverse).identity?`, `true`],
  [`t = Geom::Transformation.rotation(Geom::Point3d.new(1, 1, 1), Geom::Vector3d.new(1, 1, 0), 1.1); (t * t.inverse).identity?`, `true`],
  [`(Geom::Transformation.new(Geom::Point3d.new(1, 2, 3)).inverse * Geom::Point3d.new(1, 2, 3)).inspect`, `Point3d(0, 0, 0)`],
  [`t = Geom::Transformation.new(Geom::Point3d.new(1, 2, 3)); t.invert!; t.origin.inspect`, `Point3d(-1, -2, -3)`],
  [`t1 = Geom::Transformation.new(Geom::Point3d.new(10, 0, 0)); t2 = Geom::Transformation.rotation(Geom::Point3d.new, Geom::Vector3d.new(0, 0, 1), 90.degrees); (t1 * t2 * Geom::Point3d.new(1, 0, 0)).to_a.map { |v| v.round(6) + 0.0 }.inspect`, `[10.0, 1.0, 0.0]`],
  [`t1 = Geom::Transformation.new(Geom::Point3d.new(10, 0, 0)); t2 = Geom::Transformation.rotation(Geom::Point3d.new, Geom::Vector3d.new(0, 0, 1), 90.degrees); (t2 * t1 * Geom::Point3d.new(1, 0, 0)).to_a.map { |v| v.round(6) + 0.0 }.inspect`, `[0.0, 11.0, 0.0]`],
  [`Geom::Transformation.scaling(2).to_a.values_at(0, 5, 10).inspect`, `[2.0, 2.0, 2.0]`],
  [`(Geom::Transformation.scaling(Geom::Point3d.new(1, 1, 1), 2) * Geom::Point3d.new(2, 1, 1)).inspect`, `Point3d(3, 1, 1)`],
  [`(Geom::Transformation.scaling(1, 2, 3) * Geom::Point3d.new(1, 1, 1)).inspect`, `Point3d(1, 2, 3)`],
  [`(Geom::Transformation.scaling(Geom::Point3d.new(0, 0, 0), 1, 2, 3) * Geom::Vector3d.new(1, 1, 1)).inspect`, `Vector3d(1, 2, 3)`],
  [`Geom::Transformation.new(Geom::Point3d.new, Geom::Vector3d.new(0, 0, 1)).zaxis.inspect`, `Vector3d(0, 0, 1)`],
  [`Geom::Transformation.new(Geom::Point3d.new(1, 2, 3), Geom::Vector3d.new(1, 0, 0), Geom::Vector3d.new(0, 1, 0)).zaxis.inspect`, `Vector3d(0, 0, 1)`],
  [`Geom::Transformation.new(Geom::Point3d.new(1, 2, 3), Geom::Vector3d.new(1, 0, 0), Geom::Vector3d.new(0, 1, 0)).origin.inspect`, `Point3d(1, 2, 3)`],
  [`t = Geom::Transformation.new(Geom::Vector3d.new(0, 1, 0), Geom::Vector3d.new(-1, 0, 0), Geom::Vector3d.new(0, 0, 1), Geom::Point3d.new(5, 5, 5)); (t * Geom::Point3d.new(1, 0, 0)).inspect`, `Point3d(5, 6, 5)`],
  [`Geom::Transformation.axes(Geom::Point3d.new(1, 1, 1), Geom::Vector3d.new(1, 0, 0), Geom::Vector3d.new(0, 1, 0), Geom::Vector3d.new(0, 0, 1)).origin.inspect`, `Point3d(1, 1, 1)`],
  [`Geom::Transformation.new(Geom::Point3d.new, Geom::Vector3d.new(1, 0, 0), 0.5).rotx.round(6).to_s`, `0.5`],
  [`Geom::Transformation.new(Geom::Point3d.new, Geom::Vector3d.new(0, 0, 1), 0.3).rotz.round(6).to_s`, `0.3`],
  [`Geom::Transformation.rotation(Geom::Point3d.new, Geom::Vector3d.new(0, 1, 0), 0.2).roty.round(6).to_s`, `0.2`],
  [`Geom::Transformation.scaling(3).xscale.to_s`, `3.0`],
  [`Geom::Transformation.new(1.0) == Geom::Transformation.new(1)`, `true`],
  [`Geom::Transformation.interpolate(Geom::Transformation.new(Geom::Point3d.new(0, 0, 0)), Geom::Transformation.new(Geom::Point3d.new(10, 0, 0)), 0.5).origin.inspect`, `Point3d(5, 0, 0)`],
  [`(Geom::Transformation.new(Geom::Point3d.new(1, 2, 3)) * [1, 1, 1]).inspect`, `[2.0, 3.0, 4.0]`],
  [`begin; Geom::Transformation.new * 5; rescue TypeError => e; e.message; end`, `a Transformation multiplies a Transformation, Point3d, Vector3d or Array`],
  [`t = Geom::Transformation.new; t.set!(Geom::Point3d.new(4, 5, 6)); t.origin.inspect`, `Point3d(4, 5, 6)`],
  [`Geom::Transformation.new(Geom::Transformation.new(Geom::Point3d.new(1, 2, 3))).origin.inspect`, `Point3d(1, 2, 3)`],
  [`begin; Geom::Transformation.new(1, 2, 3, 4, 5); rescue ArgumentError => e; e.message; end`, `wrong number of arguments (given 5, expected 0..4)`],

  // BoundingBox
  [`Geom::BoundingBox.new.empty?`, `true`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3], [4, 5, 6]); b.min.inspect`, `Point3d(1, 2, 3)`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3], [4, 5, 6]); b.max.inspect`, `Point3d(4, 5, 6)`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3], [4, 5, 6]); [b.width.to_s, b.height.to_s, b.depth.to_s].inspect`, `["3\\"", "3\\"", "3\\""]`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3], [4, 5, 6]); b.center.inspect`, `Point3d(2.5, 3.5, 4.5)`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3], [4, 5, 6]); b.diagonal.to_s`, `5.196"`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3], [4, 5, 6]); (0..7).map { |i| b.corner(i).to_a.map(&:to_i).join(",") }.join(" ")`, `1,2,3 4,2,3 1,5,3 4,5,3 1,2,6 4,2,6 1,5,6 4,5,6`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3], [4, 5, 6]); [b.contains?([2, 3, 4]), b.contains?([9, 9, 9])].inspect`, `[true, false]`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3], [4, 5, 6]); b2 = Geom::BoundingBox.new; b2.add([3, 3, 3], [10, 10, 10]); x = b.intersect(b2); [x.min.inspect, x.max.inspect].inspect`, `["Point3d(3, 3, 3)", "Point3d(4, 5, 6)"]`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3], [4, 5, 6]); b3 = Geom::BoundingBox.new; b3.add([10, 10, 10]); b.intersect(b3).valid?`, `false`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3], [4, 5, 6]); b2 = Geom::BoundingBox.new; b2.add([3, 3, 3], [10, 10, 10]); b4 = Geom::BoundingBox.new; b4.add(b); b4.add(b2); b4.max.inspect`, `Point3d(10, 10, 10)`],
  [`Geom::BoundingBox.new.valid?`, `false`],
  [`b = Geom::BoundingBox.new; b.add([1, 2, 3]); b.clear; b.empty?`, `true`],
  [`Geom::BoundingBox.new.add([0, 0, 0]).valid?`, `true`],

  // PolygonMesh (indexes from 1)
  [`m = Geom::PolygonMesh.new; a = m.add_point([0, 0, 0]); b = m.add_point([1, 0, 0]); c = m.add_point([0, 0, 0]); [a, b, c].inspect`, `[1, 2, 1]`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.add_polygon(1, 2, 3).to_s`, `1`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.add_polygon(1, 2, 3); m.polygons.inspect`, `[[1, 2, 3]]`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.add_polygon(1, 2, 3); m.add_polygon([-1, 2, 3]).to_s`, `2`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.add_polygon(1, 2, 3); m.add_polygon([-1, 2, 3]); m.polygon_at(2).inspect`, `[-1, 2, 3]`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.add_polygon(1, 2, 3); m.point_at(2).inspect`, `Point3d(1, 0, 0)`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.add_polygon(1, 2, 3); m.point_at(-2).inspect`, `Point3d(1, 0, 0)`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.point_at(4).inspect`, `nil`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.point_index(Geom::Point3d.new(0, 1, 0)).to_s`, `3`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.point_index([9, 9, 9]).to_s`, `0`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.add_polygon(1, 2, 3); m.add_polygon(1, 2, 3); [m.count_points, m.count_polygons].inspect`, `[3, 2]`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.add_polygon(1, 2, 3); m.polygon_points_at(1).map { |p| p.to_a }.inspect`, `[[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.add_polygon(1, 2, 3); m.set_point(3, [5, 5, 5]); m.point_at(3).inspect`, `Point3d(5, 5, 5)`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.set_uv(1, Geom::Point3d.new(0.5, 0.25, 0), true); m.uv_at(1, true).inspect`, `Point3d(0.5, 0.25, 0)`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.set_uv(1, Geom::Point3d.new(0.5, 0.25, 0), true); m.uvs(true).inspect`, `[Point3d(0.5, 0.25, 0), Point3d(0, 0, 0)]`],
  [`m = Geom::PolygonMesh.new; m.add_polygon(Geom::Point3d.new(0,0,0), Geom::Point3d.new(1,0,0), Geom::Point3d.new(0,1,0)); [m.count_points, m.polygons.inspect].inspect`, `[3, "[[1, 2, 3]]"]`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); m.add_polygon(Geom::Point3d.new(1,0,0), Geom::Point3d.new(0,1,0), Geom::Point3d.new(0,0,0)); m.count_points`, `3`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.uv_at(1, true).inspect`, `nil`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.normal_at(1).inspect`, `nil`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.transform!(Geom::Transformation.new(Geom::Point3d.new(1, 1, 1))); m.point_at(1).inspect`, `Point3d(1, 1, 1)`],
  [`begin; Geom::PolygonMesh.new.add_polygon(1, 2); rescue ArgumentError => e; e.message; end`, `a polygon needs at least three points`],
  [`m = Geom::PolygonMesh.new; m.add_point([0, 0, 0]); m.add_point([1, 0, 0]); m.add_point([0, 1, 0]); begin; m.add_polygon(1, 2, 99); rescue ArgumentError => e; e.message; end`, `point index 99 is out of range`],

  // Module functions on lines and planes
  [`Geom.intersect_line_line([[0, 0, 0], [1, 0, 0]], [[0, 0, 0], [0, 1, 0]]).inspect`, `Point3d(0, 0, 0)`],
  [`Geom.intersect_line_line([[0, 0, 0], [1, 0, 0]], [[0, 1, 0], [1, 0, 0]]).inspect`, `nil`],
  [`Geom.intersect_line_line([[0, 0, 0], [1, 0, 0]], [[0, 0, 5], [0, 1, 0]]).inspect`, `nil`],
  [`Geom.intersect_line_line([Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(2, 2, 0)], [Geom::Point3d.new(2, 0, 0), Geom::Point3d.new(0, 2, 0)]).inspect`, `Point3d(1, 1, 0)`],
  [`Geom.intersect_line_plane([[0, 0, 5], [0, 0, -1]], [[0, 0, 0], [0, 0, 1]]).inspect`, `Point3d(0, 0, 0)`],
  [`Geom.intersect_line_plane([[0, 0, 5], [1, 0, 0]], [[0, 0, 0], [0, 0, 1]]).inspect`, `nil`],
  [`Geom.intersect_plane_plane([[0, 0, 0], [0, 0, 1]], [[0, 0, 0], [1, 0, 0]]).last.inspect`, `Vector3d(0, 1, 0)`],
  [`Geom.intersect_plane_plane([[0, 0, 0], [0, 0, 1]], [[0, 0, 5], [0, 0, 1]]).inspect`, `nil`],
  [`Geom.closest_points([[0, 0, 0], [1, 0, 0]], [[0, 5, -3], [0, 0, 1]]).map(&:inspect).inspect`, `["Point3d(0, 0, 0)", "Point3d(0, 5, 0)"]`],
  [`Geom.closest_points([[0, 0, 0], [1, 0, 0]], [[0, 5, 0], [1, 0, 0]]).inspect`, `nil`],
  [`f = Geom.fit_plane_to_points([[0, 0, 2], [1, 0, 2], [0, 1, 2], [1, 1, 2]]); [f[0].abs.round(6), f[1].abs.round(6), f[2].abs.round(6), f[3].abs.round(6)].inspect`, `[0.0, 0.0, 1.0, 2.0]`],
  [`Geom.linear_combination(1, Geom::Point3d.new(1, 1, 1), 2, Geom::Point3d.new(1, 0, 0)).inspect`, `Point3d(3, 1, 1)`],
  [`sq = [Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(4, 0, 0), Geom::Point3d.new(4, 4, 0), Geom::Point3d.new(0, 4, 0)]; Geom.point_in_polygon_2D(Geom::Point3d.new(2, 2, 0), sq, false).to_s`, `true`],
  [`sq = [Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(4, 0, 0), Geom::Point3d.new(4, 4, 0), Geom::Point3d.new(0, 4, 0)]; Geom.point_in_polygon_2D(Geom::Point3d.new(5, 2, 0), sq, false).to_s`, `false`],
  [`sq = [Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(4, 0, 0), Geom::Point3d.new(4, 4, 0), Geom::Point3d.new(0, 4, 0)]; [Geom.point_in_polygon_2D(Geom::Point3d.new(4, 2, 0), sq, true), Geom.point_in_polygon_2D(Geom::Point3d.new(4, 2, 0), sq, false)].inspect`, `[true, false]`],
  [`sq = [Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(4, 0, 0), Geom::Point3d.new(4, 4, 0), Geom::Point3d.new(0, 4, 0)]; Geom.tesselate(sq).length.to_s`, `6`],
  [`sq = [Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(4, 0, 0), Geom::Point3d.new(4, 4, 0), Geom::Point3d.new(0, 4, 0)]; t = Geom.tesselate(sq); (0...t.length / 3).sum { |i| a, b, c = t[3 * i, 3].map(&:to_a); ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs / 2.0 }.to_s`, `16.0`],
  [`ell = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]].map { |x, y| Geom::Point3d.new(x, y, 0) }; t = Geom.tesselate(ell.reverse); (0...t.length / 3).sum { |i| a, b, c = t[3 * i, 3].map(&:to_a); ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs / 2.0 }.to_s`, `12.0`],
  [`begin; Geom.tesselate([Geom::Point3d.new(0, 0, 0), Geom::Point3d.new(1, 0, 0), Geom::Point3d.new(0, 1, 0)], [Geom::Point3d.new(0, 0, 0)]); rescue ArgumentError => e; e.message; end`, `holes are not supported by tesselate yet`],

  // Point2d, Vector2d, Bounds2d, Transformation2d
  [`Geom::Point2d.new(1, 2).inspect`, `Point2d(1, 2)`],
  [`(Geom::Point2d.new(1, 2) + Geom::Vector2d.new(1, 1)).inspect`, `Point2d(2, 3)`],
  [`Geom::Point2d.new(0, 0).distance(Geom::Point2d.new(3, 4)).to_s`, `5"`],
  [`Geom::Vector2d.new(3, 4).length.to_s`, `5"`],
  [`Geom::Vector2d.new(3, 4).normalize.inspect`, `Vector2d(0.6, 0.8)`],
  [`Geom::Vector2d.new(1, 2).dot(Geom::Vector2d.new(3, 4)).to_s`, `11.0`],
  [`b = Geom::Bounds2d.new; b.add(Geom::Point2d.new(1, 2), Geom::Point2d.new(4, 6)); b.width.to_s`, `3"`],
  [`b = Geom::Bounds2d.new; b.add(Geom::Point2d.new(1, 2), Geom::Point2d.new(4, 6)); b.height.to_s`, `4"`],
  [`b = Geom::Bounds2d.new; b.add(Geom::Point2d.new(1, 2), Geom::Point2d.new(4, 6)); b.max.inspect`, `Point2d(4, 6)`],
  [`b = Geom::Bounds2d.new; b.add(Geom::Point2d.new(1, 2), Geom::Point2d.new(4, 6)); b.contains?(Geom::Point2d.new(2, 3)).to_s`, `true`],
  [`(Geom::Transformation2d.rotation(Geom::Point2d.new(0, 0), Math::PI / 2) * Geom::Point2d.new(1, 0)).to_a.map { |v| v.round(6) + 0.0 }.inspect`, `[0.0, 1.0]`],
  [`(Geom::Transformation2d.rotation(Geom::Point2d.new(1, 1), Math::PI / 2) * Geom::Point2d.new(2, 1)).to_a.map { |v| v.round(6) + 0.0 }.inspect`, `[1.0, 2.0]`],
  [`(Geom::Transformation2d.translation(Geom::Vector2d.new(2, 3)) * Geom::Point2d.new(1, 1)).inspect`, `Point2d(3, 4)`],
  [`(Geom::Transformation2d.scaling(2) * Geom::Point2d.new(1, 1)).inspect`, `Point2d(2, 2)`],

  // LatLong and UTM (no conversion between them)
  [`Geom::LatLong.new(40.017, 105.283).to_s`, `(40.017, 105.283)`],
  [`Geom::LatLong.new([1.5, 2]).to_a.inspect`, `[1.5, 2.0]`],
  [`Geom::LatLong.new.latitude.to_s`, `0.0`],
  [`Geom::UTM.new(13, "T", 475849.4, 4429682.7).zone_number.to_s`, `13`],
  [`Geom::UTM.new([13, "T", 1.0, 2.0]).to_a.inspect`, `[13, "T", 1.0, 2.0]`],

  // Sketchup::Color
  [`Sketchup::Color.new("Red").to_a.inspect`, `[255, 0, 0, 255]`],
  [`Sketchup::Color.new("#00ff00").to_s`, `Color(0, 255, 0, 255)`],
  [`Sketchup::Color.new(255, 128, 0).to_s`, `Color(255, 128, 0, 255)`],
  [`Sketchup::Color.new(255, 128, 0, 64).alpha.to_s`, `64`],
  [`Sketchup::Color.new([1, 2, 3]).to_a.inspect`, `[1, 2, 3, 255]`],
  [`Sketchup::Color.new(0x0000FF).to_s`, `Color(255, 0, 0, 255)`],
  [`Sketchup::Color.new(0xFF0000).to_s`, `Color(0, 0, 255, 255)`],
  [`Sketchup::Color.new(0x0000FF).to_i.to_s`, `255`],
  [`Sketchup::Color.new("red") == Sketchup::Color.new(255, 0, 0)`, `true`],
  [`Sketchup::Color.new("RebeccaPurple").to_s`, `Color(102, 51, 153, 255)`],
  [`Sketchup::Color.new(1, 2, 3).blend(Sketchup::Color.new(11, 12, 13), 0.5).to_s`, `Color(6, 7, 8, 255)`],
  [`Sketchup::Color.names.include?("Red").to_s`, `true`],
  [`c = Sketchup::Color.new(1, 2, 3); c.red = 300; c.red.to_s`, `255`],
  [`Sketchup::Color.new(1, 2, 3).to_s`, `Color(1, 2, 3, 255)`],
  [`Sketchup::Color.new(1, 2, 3) == Sketchup::Color.new(1, 2, 4)`, `false`],
  [`begin; Sketchup::Color.new("nosuch"); rescue ArgumentError => e; e.message; end`, `"nosuch" is not a colour name`],
  [`Rodeo.css(Sketchup::Color.new(255, 128, 0))`, `#ff8000`],
  [`Rodeo.color_from_css("#0a0b0c").to_s`, `Color(10, 11, 12, 255)`],
  [`begin; Rodeo.color_from_css("red"); rescue ArgumentError => e; e.message; end`, `"red" is not a #rrggbb colour`],

  // Lengths in metres, millimetres, feet and inches (the drawing's units), set and then put back to inches
  [`Rodeo.length_format = {unit: "mm"}; 1.inch.to_s`, `25.4mm`],
  [`Rodeo.length_format = {unit: "mm"}; Sketchup.format_length(1.5)`, `38.1mm`],
  [`Rodeo.length_format = {unit: "mm"}; Sketchup.format_length(1, 3)`, `25.4mm`],
  [`Rodeo.length_format = {unit: "mm"}; 1.m.to_s`, `1000mm`],
  [`Rodeo.length_format = {unit: "cm"}; 1.inch.to_s`, `2.54cm`],
  [`Rodeo.length_format = {unit: "m"}; 1.m.to_s`, `1m`],
  [`Rodeo.length_format = {unit: "ft", architectural: true}; 18.inch.to_s`, `1' 6"`],
  [`Rodeo.length_format = {unit: "ft", architectural: true}; 6.inch.to_s`, `6"`],
  [`Rodeo.length_format = {unit: "ft", architectural: true}; 12.inch.to_s`, `1'`],
  [`Rodeo.length_format = {unit: "ft", architectural: true}; 18.5.inch.to_s`, `1' 6.5"`],
  [`Rodeo.length_format = {unit: "ft"}; 18.inch.to_s`, `1.5'`],
  [`begin; Rodeo.length_format = {unit: "parsec"}; rescue ArgumentError => e; e.message; end`, `unknown length unit "parsec"`],
  [`Rodeo.length_format = {unit: "in"}; 1.inch.to_s`, `1"`]
];

const k = await rubyKit();
// the cases are written for inches; the kit's drawing is in millimetres, which the last cases look at
await k.run('Rodeo.length_format = { unit: "in" }');

// Every case runs, so one run shows all that differ.
const failures: string[] = [];
for (const [code, want] of CASES) {
  try {
    same(await k.run(code), want, code);
  } catch (err) {
    failures.push(err instanceof Error ? err.message : String(err));
  }
}
if (failures.length > 0) {
  throw new Error(`${failures.length} of ${CASES.length} cases differ:\n${failures.join("\n")}`);
}

// The units the drawing gives: a host call that isn't there means inches, and a missing call is not an error.
same(await k.run(`Rodeo.length_format = nil; Rodeo.length_format[:unit]`), `in`, "with no units call the drawing is in inches");

same(await k.run("[ORIGIN.to_a, X_AXIS.to_a, Y_AXIS.to_a, Z_AXIS.to_a, IDENTITY.identity?].inspect"), "[[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0], true]", "the top-level origin, axes and identity");
// in the drawing's own units: millimetres here, and feet and inches in a drawing of those
same(await k.run('Rodeo.length_format = nil; Rodeo.instance_variable_set(:@length_format, nil); 1.inch.to_s'), "25.4mm", "a length shows in the drawing's millimetres");
{
  const ft = await rubyKit({ units: "ftin" });
  same(await ft.run("18.inch.to_s"), `1' 6"`, "and in feet and inches in a drawing of those");
}
// Lengths are numbers to Ruby: Math, Float(), sums, modulo, rounding, points, boxes and input points take them
same(await k.run("Math.sqrt(4.inch).to_s"), "2.0", "Math.sqrt takes a Length");
same(await k.run("Float(4.inch).to_s"), "4.0", "Float() takes a Length");
same(await k.run("[1.inch, 2.inch].sum.to_f.to_s"), "3.0", "Array#sum adds Lengths");
same(await k.run("(7.inch % 4).to_f.to_s"), "3.0", "a Length takes a modulo");
same(await k.run("[1.5.inch.floor, 1.5.inch.ceil].inspect"), "[1, 2]", "floor and ceil of a Length are whole numbers");
same(await k.run("7.inch.divmod(2).map(&:to_f).inspect"), "[3.0, 1.0]", "divmod of a Length");
same(await k.run("[1.inch.nan?, 1.inch.finite?, 1.inch.is_a?(Numeric), 1.inch.integer?].inspect"), "[false, true, true, false]", "a Length is a Numeric");
same(await k.run("bb = Geom::BoundingBox.new; bb.add([1.inch, 2.inch, 3.inch]); bb.max.to_a.inspect"), "[1.0, 2.0, 3.0]", "a bounding box takes an array of Lengths");
same(await k.run("Geom::Point3d.new(1.inch, 2.inch, 3.inch).to_a.inspect"), "[1.0, 2.0, 3.0]", "a point takes Lengths");
same(await k.run("Geom::Point3d.new(0, 0, 0).offset([1, 0, 0], 2.inch).to_a.inspect"), "[2.0, 0.0, 0.0]", "offset takes a Length");
same(await k.run("Geom::Point3d.new(Sketchup::InputPoint.new([1, 2, 3])).to_a.inspect"), "[1.0, 2.0, 3.0]", "an input point is a point");
same(await k.run("Geom::Point3d.new(0, 0, 0).distance(Sketchup::InputPoint.new([0, 0, 2])).to_f.to_s"), "2.0", "the distance to an input point");
same(await k.run("f = Sketchup.active_model.entities.add_face([0, 0, 0], [1, 0, 0], [0, 1, 0]); Geom::Point3d.new(f.vertices[1]).to_a.inspect"), "[1.0, 0.0, 0.0]", "a vertex is a point");
// a zero vector normalizes to itself; the sun's direction is a unit vector (ShadowInfo's SunDirection)
same(await k.run("Geom::Vector3d.new(0, 0, 0).normalize.to_a.inspect"), "[0.0, 0.0, 0.0]", "a zero vector normalizes to itself");
same(await k.run("Sketchup.active_model.shadow_info['SunDirection'].class.name"), "Geom::Vector3d", "SunDirection is a vector");
same(await k.run("(Sketchup.active_model.shadow_info['SunDirection'].length.to_f).round(6).to_s"), "1.0", "and a unit one");
done("geom");
