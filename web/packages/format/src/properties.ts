// Properties a reader found on a part, as a program shows them beside it (Rodeo's Object Info): named sets of named,
// typed values, such as an IFC property set, a Revit element's parameters or a glTF node's extras.

/** One property: its name, what kind of value it is, and the value. */
export interface Property {
  name: string;
  kind: "text" | "integer" | "number" | "boolean" | "length" | "area" | "volume" | "angle";
  value: string | number | boolean;
}

/** Named sets of properties (a Revit element's parameters, an IFC property set). */
export type PropertySets = Record<string, Property[]>;
