// What SVG (the W3C's Scalable Vector Graphics) is, without its reader or writer: its extensions, its versions with how far
// this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec } from "@rodeo.build/format";

export const svgSpec: FormatSpec = {
  id: "svg",
  name: "SVG",
  long: "SVG image",
  extensions: ["svg", "svgz"],
  mime: "image/svg+xml",
  writes: "1.1",
  versions: [
    versionRow("1.1", "SVG 1.1", 2003, 'version="1.1"', "part", "part", "shapes, paths, text, use and symbols, style sheets and Inkscape or Illustrator layers; pictures are read when embedded or given beside the file, and the DOCTYPE's internal entities are expanded; a gradient is its middle colour; clips, masks and markers are not drawn"),
    versionRow("2", "SVG 2", 2018, undefined, "part", "no", "href is read, and written beside xlink:href; mesh gradients, paint-order and transform-origin are not"),
  ],
  // a plain SVG has its <svg> root within the first few kilobytes, after any XML declaration, comments or DOCTYPE; a gzipped
  // .svgz is told by its name, since gzip alone does not say what it holds
  detect: (bytes) => /<svg[\s>]/.test(head(bytes, 4096)),
};
