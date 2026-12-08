// What KML is (Google's placemark format, Keyhole Markup Language) and KMZ (a zip holding its doc.kml), without the
// reader or the writer: their extensions, its versions with how far this package reads and writes each, and how its
// files are told apart. Rodeo's version ledger (web/src/convert/versions.ts) takes it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

/** A KMZ zip naming a .kml in its first or last 64 KB (its local or central directory), or KML text with a kml element. */
function kmlFile(bytes: Uint8Array): boolean {
  if (head(bytes, 4) === "PK\x03\x04") {
    const near = (at: number): boolean => /\.kml\b/i.test(head(bytes, 65536, at));
    return near(0) || (bytes.length > 65536 && near(bytes.length - 65536));
  }
  return /<kml[\s>]/.test(head(bytes, 4096).replace(/^\xEF\xBB\xBF/, ""));
}

export const kmlSpec: FormatSpec = {
  id: "kml",
  name: "KML",
  long: "KML (Keyhole Markup Language)",
  extensions: ["kml", "kmz"],
  mime: "application/vnd.google-earth.kml+xml",
  writes: "2.2",
  versions: [
    versionRow("2.2", "KML 2.2", 2008, "kml/2.2", "part", "part", "placemarks, folders and styles' colours; ground overlays and network links are not read"),
    versionRow("2.3", "KML 2.3", 2015, "kml/2.3", "part", "no", "Google's gx: tracks read; no 2.3 file tried"),
  ],
  detect: kmlFile,
};
