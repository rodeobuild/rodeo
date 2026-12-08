// Moved to the @rodeo.build/codecs package (web/packages/codecs/src/xml.ts). This path is kept so code that
// imports it still works; new code imports from "@rodeo.build/codecs".
export { attr, child, childrenNamed, decodeEntities, find, findAll, parseXml } from "@rodeo.build/codecs";
export type { XmlNode } from "@rodeo.build/codecs";
