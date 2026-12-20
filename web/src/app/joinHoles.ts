// Holes joined into their outline: one ring that fills as the outline less its holes, the way Clip Surface,
// the PDF and Shapefile imports and the building writer give a shape its holes. The maths lives in geom
// (@rodeo.build/geom/surfaceBooleans, with the booleans' module); this keeps the editor's import path.

export { joinHoles } from "@rodeo.build/geom/surfaceBooleans";
