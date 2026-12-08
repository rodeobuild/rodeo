// What USD (Universal Scene Description, Pixar's scene format: a text layer (.usda), a binary one (.usdc, its "crate"), and a
// .usdz package, a zip of a layer and the files it names) is, without its reader or writer: its extensions, its versions with
// how far this package reads and writes each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { head, versionRow, type FormatSpec, type VersionRow } from "@rodeo.build/format";

const USD: readonly VersionRow[] = [
  versionRow("usda", "USD text (usda 1.0)", 2016, "#usda 1.0", "yes", "no"),
  versionRow("usdc", "USD binary (crate 0.4 to 0.16)", 2016, "PXR-USDC", "yes", "no", "USD 25.02 and 26.11 write a file in each crate version from 0.4.0 to 0.16.0, and each reads"),
  versionRow("usdz", "USDZ package", 2018, undefined, "yes", "part"),
];

export const usdSpec: FormatSpec = {
  id: "usdz",
  name: "USD",
  long: "Universal Scene Description",
  extensions: ["usdz", "usd", "usda", "usdc"],
  mime: "model/vnd.usdz+zip",
  writes: "usdz",
  versions: USD,
  // a binary layer starts "PXR-USDC", a text one "#usda"; a .usdz is a zip whose first file names a .usda or .usdc
  detect: (bytes) =>
    head(bytes, 8) === "PXR-USDC" || /^\s*#usda\b/.test(head(bytes, 256)) || (head(bytes, 4) === "PK\x03\x04" && /\.usd[ac]?\b/i.test(head(bytes, 4096))),
};
