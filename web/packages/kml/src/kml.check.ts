// Checks the KML and KMZ readers under Node. Run from web/:
//   npx tsx packages/kml/src/kml.check.ts
// The built-in cases are hand-written KML: folders and their names, a placemark's name, description
// (CDATA), styleUrl and ExtendedData, each geometry kind, MultiGeometry and the non-conformant
// wrappers, gx:Track and gx:MultiTrack, a model left out, a KMZ built in memory, and the files that
// must be refused. The round trip writes a drawing with Rodeo's KML writer (write.ts) and reads
// it back: the same triangles, in the same folders and placemarks. With KML_SAMPLES=<folder> it reads
// every .kml and .kmz in that folder and prints one row per file; GDAL's count comes from
// `ogrinfo -so -al` when that runs, else from the JSON named by GDAL_COUNTS.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { kmlDocument } from "./write.ts";
import { readKml, readKmz } from "./read.ts";
import type { Shapefile } from "@rodeo.build/shapefile";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** Whether reading `text` throws an Error whose message has `what`. */
function refuses(text: string, what: string): boolean {
  try {
    readKml(text, "t");
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(what);
  }
}

const kmlText = (body: string, root = `<kml xmlns="http://www.opengis.net/kml/2.2">${body}</kml>`): string => `<?xml version="1.0" encoding="UTF-8"?>\n${root}`;

/** A stored (uncompressed) zip of the named files, with the local and central headers the reader walks. */
function zip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const data = enc.encode(text);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    parts.push(local);
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);
    offset += local.length;
  }
  const cdBytes = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, cdBytes, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of all) {
    out.set(a, at);
    at += a.length;
  }
  return out;
}

// the kinds and attributes of a placemark's geometry, from a KML of hand-written placemarks
{
  const text = kmlText(`<Document><name>Doc</name>
    <Folder><name>Site</name>
      <Placemark>
        <name>Tree A</name>
        <description><![CDATA[<b>Oak</b> & ash]]></description>
        <styleUrl>#green</styleUrl>
        <ExtendedData>
          <Data name="height"><value>12.5</value></Data>
          <SchemaData schemaUrl="#s"><SimpleData name="species">Oak</SimpleData></SchemaData>
        </ExtendedData>
        <Point><coordinates>-1.5,51.2,30</coordinates></Point>
      </Placemark>
      <Folder><name>Inner</name>
        <Placemark><name>Road</name><LineString><coordinates>-1.6,51.2 -1.61,51.21 -1.62,51.22</coordinates></LineString></Placemark>
      </Folder>
    </Folder>
    <Placemark><name>Ring</name><LinearRing><coordinates>0,0 1,0 1,1 0,0</coordinates></LinearRing></Placemark>
  </Document>`);
  const r = readKml(text, "site");
  const names = r.sets.map((s) => s.name);
  check(JSON.stringify(names) === JSON.stringify(["site points", "site lines"]), `points and lines sets by kind: ${names.join(", ")}`);
  check(r.features === 3 && r.noGeometry === 0, "three placemarks read, none without geometry");
  const pts = r.sets[0];
  const field = (set: Shapefile, n: string) => set.fields.findIndex((f) => f.name === n);
  const row = pts.rows[0];
  check(row[field(pts, "name")] === "Tree A" && row[field(pts, "styleUrl")] === "#green", "name and styleUrl are attributes");
  check(row[field(pts, "description")] === "<b>Oak</b> & ash", "the description's CDATA is kept as text");
  check(row[field(pts, "folder")] === "Site" && row[field(pts, "height")] === "12.5", "the folder path is the folder names above, and Data values are text");
  check(row[field(pts, "species")] === "Oak", "SchemaData SimpleData values are attributes");
  check(pts.features[0]?.kind === "point" && pts.features[0].points[0].x === -1.5 && pts.features[0].points[0].y === 51.2, "a point's longitude is x, latitude y; altitude not used");
  check(r.notes.some((n) => n.startsWith("positions with an altitude") && n.endsWith(": 1")), "the altitude is counted in the notes");
  const lines = r.sets[1];
  check(lines.features.length === 2 && lines.rows[0][field(lines, "folder")] === "Site / Inner", "a line under two folders: the path joins the names with a slash");
  const ring = lines.features[1];
  check(ring?.kind === "line" && ring.parts[0].length === 4, "a LinearRing on its own is a line, closing point kept");
  check(lines.crs?.name === "WGS 84" && lines.crs?.geographic === true, "KML is WGS 84 longitude and latitude");
}

// polygons with holes, the winding turned as the shapefile reader turns it, MultiGeometry split by kind
{
  const text = kmlText(`<Placemark><name>Lake</name><Polygon>
      <outerBoundaryIs><LinearRing><coordinates>0,0 0,4 4,4 4,0 0,0</coordinates></LinearRing></outerBoundaryIs>
      <innerBoundaryIs><LinearRing><coordinates>1,1 3,1 3,3 1,3 1,1</coordinates></LinearRing></innerBoundaryIs>
    </Polygon></Placemark>
    <Placemark><name>Both</name><MultiGeometry>
      <Point><coordinates>9,9</coordinates></Point>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>10,10 11,10 11,11 10,10</coordinates></LinearRing></outerBoundaryIs></Polygon>
      <LineString><coordinates>5,5 6,6</coordinates></LineString>
    </MultiGeometry></Placemark>`);
  const r = readKml(text, "p");
  const poly = r.sets.find((s) => s.name === "p polygons");
  const first = poly?.features[0];
  if (first?.kind !== "polygon") throw new Error("expected a polygon set");
  // the outer is clockwise (negative), the hole anticlockwise
  const area = (ring: { x: number; y: number }[]) => ring.reduce((a, p, i) => a + (ring[(i + ring.length - 1) % ring.length].x - p.x) * (ring[(i + ring.length - 1) % ring.length].y + p.y), 0);
  check(first.polygons[0].outer.length === 4 && first.polygons[0].holes.length === 1, "a polygon: its outer ring without the closing point, one hole");
  check(area(first.polygons[0].outer) < 0 && area(first.polygons[0].holes[0]) > 0, "outers clockwise, holes anticlockwise");
  check(r.sets.map((s) => s.name).join() === "p points,p lines,p polygons", `a MultiGeometry is split by kind: ${r.sets.map((s) => s.name).join(", ")}`);
  const both = r.sets.filter((s) => s.rows.some((row) => row.includes("Both")));
  check(both.length === 3, "the MultiGeometry's three kinds each give a record carrying its name");
}

// gx: tracks, the non-conformant wrappers, prefixes, whitespace, models, no geometry, and walked folders
{
  const text = kmlText(`<Document xmlns:gx="http://www.google.com/kml/ext/2.2">
    <Placemark><name>Track</name><gx:Track><gx:when>2020-01-01T00:00:00Z</gx:when><gx:coord>-1.0 51.0 10</gx:coord><gx:coord>-1.1 51.1 12</gx:coord></gx:Track></Placemark>
    <Placemark><name>Multi track</name><gx:MultiTrack><gx:Track><gx:coord>0 0</gx:coord><gx:coord>1 1</gx:coord></gx:Track><gx:Track><gx:coord>2 2</gx:coord><gx:coord>3 3</gx:coord></gx:Track></gx:MultiTrack></Placemark>
    <Placemark><name>Wrapped</name><MultiPolygon><Polygon><outerBoundaryIs><LinearRing><coordinates>0,0 0,1 1,1 0,0</coordinates></LinearRing></outerBoundaryIs></Polygon></MultiPolygon></Placemark>
    <Placemark><name>Spaced</name><LineString><coordinates>
        7.0, 8.0
        9.0 ,10.0
      </coordinates></LineString></Placemark>
    <Placemark><name>Model</name><Model><Location><longitude>1</longitude><latitude>2</latitude></Location><Link><href>m.dae</href></Link></Model></Placemark>
    <Placemark><name>Empty</name><description>no place</description></Placemark>
    <NetworkLink><name>remote</name><Link><href>http://example.invalid/x.kml</href></Link></NetworkLink>
    <GroundOverlay><name>sheet</name><LatLonBox><north>1</north><south>0</south><east>1</east><west>0</west></LatLonBox></GroundOverlay>
  </Document>`);
  const r = readKml(text, "g");
  const sets = Object.fromEntries(r.sets.map((s) => [s.name, s]));
  check(sets["g lines"]?.features.length === 3 && sets["g polygons"]?.features.length === 2, "tracks as lines (Track, MultiTrack, a spaced LineString), the wrapped polygon and the ground overlay's footprint");
  const multi = sets["g lines"].features[1];
  check(multi?.kind === "line" && multi.parts.length === 2, "a gx:MultiTrack: two track parts in one feature");
  const track = sets["g lines"].features[0];
  check(track?.kind === "line" && track.parts[0].length === 2 && track.parts[0][1].x === -1.1, "gx:coord values are space-separated and read in order");
  const spaced = sets["g lines"].features[2];
  check(spaced?.kind === "line" && spaced.parts[0][1].x === 9 && spaced.parts[0][1].y === 10, "a comma with spaces round it is one separator");
  check(r.features === 7 && r.noGeometry === 2, "seven placemarks and overlays read; the model and the empty one have no geometry");
  check(r.notes.some((n) => n.startsWith("models not read")), "a model is counted in the notes");
  const sheet = sets["g polygons"].features[1];
  check(sheet?.kind === "polygon" && sheet.polygons[0].outer.length === 4 && sheet.polygons[0].outer[1].x === 1, "a ground overlay's LatLonBox is its footprint polygon");
  check(r.sets.every((s) => !s.rows.some((row) => row.includes("remote"))), "a NetworkLink is not read as a placemark");
  check(r.sets.length === 2, "no points set; a lines set and a polygons set, no empty set");
}

// prefixed KML, an empty document, and the files refused
{
  const prefixed = `<?xml version="1.0"?><kml:kml xmlns:kml="http://www.opengis.net/kml/2.2"><kml:Document><kml:Placemark><kml:name>P</kml:name><kml:Point><kml:coordinates>5,6</kml:coordinates></kml:Point></kml:Placemark></kml:Document></kml:kml>`;
  const p = readKml(prefixed, "x");
  check(p.sets.length === 1 && p.sets[0].rows[0][0] === "P", "a namespace prefix on every element is read");
  const empty = readKml(kmlText(""), "e");
  check(empty.sets.length === 0 && empty.features === 0, "an empty KML document has no sets");
  check(refuses("not xml", "isn't an XML file"), "text that isn't XML is refused");
  check(refuses(kmlText("<Document>", ""), "isn't an XML file"), "a truncated file is refused");
  check(refuses(`<?xml version="1.0"?><gpx><wpt/></gpx>`, "isn't a KML file"), "a file whose root is not kml is refused");
  const one = readKml(kmlText(`<Placemark><Point><coordinates>1</coordinates></Point></Placemark>`), "o");
  check(one.noGeometry === 1 && one.notes.some((n) => n.includes("aren't two numbers")), "a tuple with one number is counted and skipped, the file still reads");
}

// KMZ: doc.kml is the one read, the KML a Model in it, and a KMZ with no KML refused
{
  const doc = kmlText(`<Placemark><name>Pin</name><Point><coordinates>3,4</coordinates></Point></Placemark>`);
  const bytes = zip({ "models/other.kml": kmlText(`<Placemark><name>Wrong</name><Point><coordinates>1,1</coordinates></Point></Placemark>`), "doc.kml": doc });
  const r = readKmz(bytes, "k");
  check(r.sets.length === 1 && r.sets[0].rows[0][0] === "Pin", "a KMZ reads its doc.kml, not another .kml in it");
  const noKml = zip({ "textures/a.png": "x" });
  let refused = false;
  try {
    readKmz(noKml, "k");
  } catch (e) {
    refused = e instanceof Error && e.message.includes("no KML file");
  }
  check(refused, "a KMZ with no KML in it is refused with a reason");
  const other = readKmz(zip({ "files/main.kml": doc }), "k2");
  check(other.sets.length === 1, "a KMZ whose KML is not at the top is read from its first .kml");
}

// the round trip: Rodeo's KML writer, read back with the same triangles in the same folders and placemarks
{
  // one triangle per placemark part, placed by longitude and latitude; the writer's own place function
  const place = (p: { x: number; y: number }) => ({ lat: 51 + p.y / 1e6, lon: -1 + p.x / 1e6 });
  // a small fixed generator, so the same triangles come out on every run
  let seed = 12345;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const tri = (): Float32Array => {
    const out = new Float32Array(9);
    for (let i = 0; i < 9; i++) out[i] = Math.round(rnd() * 5000 * 10) / 10;
    return out;
  };
  const meshes: Mesh3D[] = [];
  const layers = ["Ground", "Trees"];
  for (let i = 0; i < 300; i++) {
    meshes.push({
      objectId: `obj${i % 7}`,
      layerId: layers[i % 2],
      classIndex: 1,
      triangles: tri(),
      edges: new Float32Array(),
      color: "#3366cc",
      opacity: 1,
      texture: -1,
    } as unknown as Mesh3D);
  }
  const kml = kmlDocument(meshes, { name: "Round trip", layerName: (id) => `Layer ${id}`, objectName: (id) => `Object ${id}`, place, zOffset: 500 });
  const r = readKml(kml, "rt");
  check(r.sets.length === 1 && r.sets[0].name === "rt polygons", "the writer's polygons read back as one polygon set");
  const set = r.sets[0];
  const placemarks = new Set(meshes.map((m) => `${m.layerId}|${m.objectId}`)).size;
  check(set.features.length === placemarks && r.features === placemarks, `one placemark a feature: ${placemarks} placemarks`);
  // every triangle as sorted corner keys, both ways
  const key = (p: { x: number; y: number }) => `${p.x.toFixed(8)},${p.y.toFixed(8)}`;
  const expected: string[] = [];
  for (const m of meshes) {
    const t = m.triangles;
    for (let i = 0; i + 8 < t.length; i += 9) {
      const corners = [0, 3, 6].map((k) => key({ x: place({ x: t[i + k], y: t[i + k + 1] }).lon, y: place({ x: t[i + k], y: t[i + k + 1] }).lat }));
      expected.push(corners.sort().join(" "));
    }
  }
  const got: string[] = [];
  for (const f of set.features) {
    if (f?.kind !== "polygon") throw new Error("expected polygons");
    for (const p of f.polygons) got.push(p.outer.map((q) => key(q)).sort().join(" "));
  }
  expected.sort();
  got.sort();
  check(got.length === expected.length && got.every((g, i) => g === expected[i]), `all ${expected.length} triangles come back with the same corners, longitude and latitude`);
  const nameAt = set.fields.findIndex((f) => f.name === "name");
  const folderAt = set.fields.findIndex((f) => f.name === "folder");
  const pairs = new Set(set.rows.map((row) => `${String(row[nameAt])}|${String(row[folderAt])}`));
  const wanted = new Set(meshes.map((m) => `Object ${m.objectId}|Layer ${m.layerId}`));
  check(pairs.size === wanted.size && [...wanted].every((w) => pairs.has(w)), "each placemark sits in its layer's folder, one per object and layer");
  check(r.notes.some((n) => n.startsWith("positions with an altitude") && n.endsWith(`: ${(expected.length * 4).toLocaleString()}`)), "each ring's four positions carry the altitude, counted, not used");
  check(set.crs?.geographic === true, "the writer's coordinates read as WGS 84 degrees");
  check(set.rows[0][set.fields.findIndex((f) => f.name === "styleUrl")] === "#c0", "styleUrl is the writer's style id");
}

// the public files, one row each, when KML_SAMPLES names their folder
const folder = process.env.KML_SAMPLES;
if (folder) {
  const gdalCounts: Record<string, { layers?: { features: number; kinds: Record<string, number> }[] }> = process.env.GDAL_COUNTS ? JSON.parse(readFileSync(process.env.GDAL_COUNTS, "utf8")) : {};
  const gdalFeatures = (path: string, name: string): { total: number; nulls: number } | null => {
    try {
      const out = execFileSync("ogrinfo", ["-so", "-al", path], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      const counts = [...out.matchAll(/Feature Count: (\d+)/g)].map((m) => Number(m[1]));
      if (counts.length) return { total: counts.reduce((a, b) => a + b, 0), nulls: -1 };
    } catch {
      // ogrinfo is not usable here, so the counts file below
    }
    const g = gdalCounts[name];
    if (!g?.layers) return null;
    let total = 0;
    let nulls = 0;
    for (const l of g.layers) {
      total += l.features;
      nulls += l.kinds.null ?? 0;
    }
    return { total, nulls };
  };
  const files = readdirSync(folder).filter((n) => /\.(kml|kmz)$/i.test(n) && statSync(join(folder, n)).isFile());
  for (const name of files) {
    const path = join(folder, name);
    let row: string;
    try {
      const r = /\.kmz$/i.test(name) ? readKmz(new Uint8Array(readFileSync(path)), name.replace(/\.[^.]+$/, "")) : readKml(readFileSync(path, "utf8"), name.replace(/\.[^.]+$/, ""));
      const kinds = r.sets.map((s) => `${s.name.split(" ").pop()} ${s.features.length}`).join(", ") || "no geometry";
      const fields = r.sets.map((s) => s.fields.length);
      const gdal = gdalFeatures(path, name);
      const gdalNote = !gdal ? "GDAL: not counted" : gdal.total === r.features ? "GDAL agrees" : `GDAL ${gdal.total}, differs`;
      const nullNote = gdal && gdal.nulls >= 0 && gdal.nulls !== r.noGeometry ? ` (GDAL null ${gdal.nulls}, ours ${r.noGeometry})` : "";
      row = `${name}\tplacemarks ${r.features}\t[${kinds}]\tfields ${fields.join("/") || "0"}\t${gdalNote}${nullNote}${r.notes.length ? `\t${r.notes.join("; ")}` : ""}`;
    } catch (e) {
      row = `${name}\trefused: ${e instanceof Error ? e.message : String(e)}`;
    }
    console.log(row);
  }
  console.log(`${files.length} files read from ${folder}`);
}

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
