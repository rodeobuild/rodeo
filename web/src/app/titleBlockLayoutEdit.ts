// Edit Title Block Layout: opens the Title Block Layout definition in the editor's symbol mode (Edit Symbol
// does the switching; Exit Symbol is the way back). Leaving it draws every placed title block again from the
// definition and relinks the texts, as one undo step (titleBlockLayout.ts).

import { attempt } from "./commands.ts";
import { store } from "./state.ts";
import { editSymbol } from "./symbolEdit.ts";
import { relinkTexts } from "./textFields.ts";
import { layoutIndex, nameLinks, rebuildTitleBlocks } from "./titleBlockLayout.ts";

/** Opens the title block layout for editing, when the drawing has one. */
export function editTitleBlockLayout(): void {
  const doc = store.session?.doc;
  const index = doc ? layoutIndex(doc) : null;
  if (index === null) return;
  // a layout made before its linked texts read as their parameters' names holds blank ones
  attempt("Title Block Layout", (s) => s.batch(() => nameLinks(s, index)));
  editSymbol(index);
}

/** Leaving the layout's symbol mode: the title blocks drawn from it are drawn again, in one undo step. */
export function returnFromTitleBlockLayout(index: number): void {
  const doc = store.session?.doc;
  if (!doc || layoutIndex(doc) !== index) return;
  attempt("Title Block Layout", (s) =>
    s.batch(() => {
      rebuildTitleBlocks(s, index);
      relinkTexts(s);
    }),
  );
}
