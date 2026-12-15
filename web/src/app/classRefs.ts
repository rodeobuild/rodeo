import type { Attributes, Visibility } from "@rodeo.build/vwx";

/** A class as classRefsOf gives it: classes() without the object count. */
export interface ClassRef {
  readonly index: number;
  readonly name: string;
  readonly visibility: Visibility;
  readonly attrs: Attributes | null;
}

/**
 * The drawing's classes without the object index: classes() builds the object index for its object counts, and a lookup
 * by name (a class made, a name taken) or a visibility reads none of them. A document without classRefs (a stand-in in a
 * check) takes classes().
 */
export function classRefsOf(doc: { classes(): readonly ClassRef[]; classRefs?(): readonly ClassRef[] }): readonly ClassRef[] {
  return doc.classRefs ? doc.classRefs() : doc.classes();
}
