// The formats Rodeo takes from its format packages (web/packages/<name>): each package's spec, which says what the
// format is, its versions and how its files are told apart, without loading its reader. The converter sniffs a file
// whose name says nothing by them, and `npx tsx scripts/packages.ts check` makes sure every package is listed here.
// The format table (formats.ts) and the version ledger (versions.ts) take each spec in their own order.

import type { FormatSpec } from "@rodeo.build/format";
import { threemfSpec } from "@rodeo.build/3mf/info";
import { alembicSpec } from "@rodeo.build/alembic/info";
import { citygmlSpec } from "@rodeo.build/citygml/info";
import { cityjsonSpec } from "@rodeo.build/cityjson/info";
import { houdiniSpec } from "@rodeo.build/houdini/info";
import { vrmlSpec } from "@rodeo.build/vrml/info";
import { ac3dSpec } from "@rodeo.build/ac3d/info";
import { amfSpec } from "@rodeo.build/amf/info";
import { directxSpec } from "@rodeo.build/directx/info";
import { lwoSpec } from "@rodeo.build/lwo/info";
import { ms3dSpec } from "@rodeo.build/ms3d/info";
import { offSpec } from "@rodeo.build/off/info";
import { plySpec } from "@rodeo.build/ply/info";
import { voxSpec } from "@rodeo.build/vox/info";
import { gltfSpec } from "@rodeo.build/gltf/info";
import { objSpec } from "@rodeo.build/obj/info";
import { stlSpec } from "@rodeo.build/stl/info";
import { vwxSpec } from "@rodeo.build/vwx/info";

/** Every format package's spec, by the package's name. */
export const PACKAGE_SPECS: Readonly<Record<string, FormatSpec>> = {
  "3mf": threemfSpec,
  ac3d: ac3dSpec,
  alembic: alembicSpec,
  amf: amfSpec,
  citygml: citygmlSpec,
  cityjson: cityjsonSpec,
  directx: directxSpec,
  gltf: gltfSpec,
  houdini: houdiniSpec,
  lwo: lwoSpec,
  ms3d: ms3dSpec,
  obj: objSpec,
  off: offSpec,
  ply: plySpec,
  stl: stlSpec,
  vox: voxSpec,
  vrml: vrmlSpec,
  vwx: vwxSpec,
};

/** The id of the packaged format these bytes are, by their first bytes, or null. */
export function sniffPackaged(bytes: Uint8Array): string | null {
  for (const spec of Object.values(PACKAGE_SPECS)) if (spec.detect(bytes)) return spec.id;
  return null;
}
