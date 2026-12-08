// OBJ, glTF, 3DS and STL import, the reading side (no DOM). parseObj reads OBJ text, parseGltf a .glb or
// a .gltf whose buffers are inside it, parse3ds a 3D Studio file and parseStl an STL file into
// parts: named lists of flat faces, each a run of x, y, z triples in the file's own units and axes,
// with a colour where the file gives one (an OBJ vertex colour or its .mtl's Kd, a glTF material's base
// colour, a 3DS material's diffuse colour). OBJ parts follow its `o` and `g` lines, split by `usemtl`,
// with the images of its `.mtl` libraries as textures; glTF parts are the meshes its scene's nodes
// place, through their transforms; 3DS parts are its objects, split by material; STL parts are its
// ASCII solids. An OBJ's and a glTF's lines and points make a tree; compressed geometry is left out and counted.
// It reads what the OBJ, glTF and STL writers (@rodeo.build/obj, gltf, stl) and the 3DS writer (@rodeo.build/3ds) write.

import { parse3ds, parse3dsZip } from "@rodeo.build/3ds";
import { baseKey, decodeText as objText, det3, placementOf, treeFaces, treeLines, unfoldTree } from "@rodeo.build/format";
// the tree and placement helpers moved to @rodeo.build/format; kept here for the code that imports them from mesh.ts
export { det3, placementOf, treeFaces, treeLines, unfoldTree };
import { imageMime, pictureOf } from "@rodeo.build/codecs";
import { isCityJsonText } from "@rodeo.build/cityjson/info";

export { baseKey, imageMime, objText, pictureOf };

export { parse3ds, parse3dsZip };
// the OBJ, glTF and STL readers live in their packages; kept here for the code that imports them from mesh.ts
export { parseObj, parseObjZip, readObj, type ObjRead } from "@rodeo.build/obj";
export { parseGltf } from "@rodeo.build/gltf";
export { parseStl } from "@rodeo.build/stl";
// the model a reader gives (MeshFile) and its helpers are the drawing model's (@rodeo.build/vwx/meshFile)
export { countOf, nearOrigin, shapeOnLayer, treeTop, type MeshFile, type MeshPage, type MeshShape, type MeshTree, type MeshTreeGroup, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
export type { MeshLight, MeshLine, MeshModel, MeshPart, MeshTexture, MeshTreeInstance, MeshView } from "@rodeo.build/format";

/** A LandXML or CityGML file named .xml (or anything else), by the root element in its first bytes. */
export function xmlModelFormat(head: string): "landxml" | "citygml" | "gbxml" | null {
  // a UTF-16 file (gbXML from Revit) decoded as UTF-8: its NULs dropped and its byte order mark replaced
  const text = head.replace(/\0/g, "").replace(/^[\uFFFD\uFEFF]+/, "");
  const root = /^\s*(?:<\?[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:[\w.-]+:)?(LandXML|CityModel|gbXML)[\s/>]/.exec(text)?.[1];
  return root === "LandXML" ? "landxml" : root === "CityModel" ? "citygml" : root === "gbXML" ? "gbxml" : null;
}

/** "cityjson" for the head of a CityJSON file or CityJSONSeq (isCityJsonText of @rodeo.build/cityjson), else null: a model named .json. */
export function jsonModelFormat(head: string): "cityjson" | null {
  return isCityJsonText(head) ? "cityjson" : null;
}
