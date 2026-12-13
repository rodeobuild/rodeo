// Whether a text object is part of a plug-in object's drawing: a door's or window's tag, a stair's label. Such a
// text is the object's own (its press selects and drags that object), so a double-click on it is never an
// in-place text edit; the object's own settings hold its words (a door's Mark is in Object Info).

/**
 * True when the text `textId` sits inside the plug-in object `unitId` (the object a press on it picks): `unitIsPlugin`
 * says whether that object is a plug-in one. A text on the layer, or in a group that is not a plug-in, is not.
 */
export function isPluginPartText(textId: string, unitId: string | null, unitIsPlugin: boolean): boolean {
  return unitId !== null && unitId !== textId && unitIsPlugin;
}
