// Studies: diagrams of a site's sun, moon, tides, ground and climate, each drawn from a few
// settings and drawn again when one changes (engine.ts). The Studies menu opens the gallery
// (gallery.ts) or goes straight to one kind; a study in the drawing is a plug-in object, so Object
// Info edits it and a double-click opens its window (driver.ts). Animate Study plays one as an
// animation and exports it (animateWindow.ts). The kinds register at start-up so that a drawing
// opened with studies in it can edit them; the windows load when they are first asked for.

import { attempt, setSelection } from "../../app/commands.ts";
import { registerContextRows, registerMenu } from "../../app/ext.ts";
import type { Row } from "../../app/menu.ts";
import { whyIn } from "../../app/menuReasons.ts";
import { store } from "../../app/state.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import { placeSetWithClick, STUDY_SETS, studyWindow, updateStudies } from "./driver.ts";
import { studiesIn, studyKinds, studyOf } from "./engine.ts";
import { FAMILIES, type Family } from "@rodeo.build/site/kind";
import "./kinds/index.ts";

const open = (): boolean => store.session !== null;

function report(err: unknown): void {
  toast(`Studies: ${errorMessage(err)}`);
}

function gallery(pick?: { family?: Family; kind?: string }): void {
  import("./gallery.ts").then((m) => m.openGallery(pick)).catch(report);
}

// a double-click on a study before the window's code has loaded
studyWindow.open = (id) => {
  import("./gallery.ts").then((m) => m.openEditor(id)).catch(report);
};

/** The Animate window on the selected study. */
function animate(): void {
  const id = selectedStudy();
  if (id) import("./gallery.ts").then((m) => m.animateSelected(id)).catch(report);
}

/** The one selected object when it is a study, or null. */
function selectedStudy(): string | null {
  const s = store.session;
  if (!s || store.selection.size !== 1) return null;
  const id = [...store.selection][0];
  return studyOf(s, id) ? id : null;
}

function rows(): readonly Row[] {
  const kinds = studyKinds();
  return [
    { label: "Study Gallery…", enabled: open, run: () => gallery() },
    "-",
    ...FAMILIES.filter((f) => kinds.some((k) => k.family === f.key)).map(
      (f): Row => ({
        label: f.label,
        enabled: open,
        items: kinds.filter((k) => k.family === f.key).map((k): Row => ({ label: `${k.label}…`, enabled: open, run: () => gallery({ kind: k.name }) })),
      }),
    ),
    { label: "Place a Set", enabled: open, items: STUDY_SETS.map((set): Row => ({ label: set.label, enabled: open, run: () => placeSetWithClick(set.label, set.kinds) })) },
    "-",
    { label: "Edit Study…", enabled: () => selectedStudy() !== null, why: whyIn("Select a study first"), run: () => studyWindow.open(selectedStudy() ?? "") },
    { label: "Animate Study…", enabled: () => selectedStudy() !== null, why: whyIn("Select a study first"), run: animate },
    {
      label: "Update Studies",
      enabled: () => !!store.session && studiesIn(store.session).length > 0,
      why: whyIn("Place a study first: Studies › Study Gallery…"),
      run: () => {
        const n = updateStudies(true);
        if (n) toast(n === 1 ? "1 study drawn again." : `${n} studies drawn again.`, "info");
      },
    },
    {
      label: "Convert Study to Shapes",
      enabled: () => selectedStudy() !== null,
      why: whyIn("Select a study first"),
      run: () => {
        const id = selectedStudy();
        if (!id) return;
        const made = attempt("Convert Study to Shapes", (s) => s.convertToGroups([id]));
        if (made) setSelection(made.value);
      },
    },
  ];
}

registerMenu("Studies", rows);

registerMenu("File › Export", () => [{ label: "Export Study Animation…", enabled: () => selectedStudy() !== null, why: whyIn("Select a study first"), run: animate }]);

registerContextRows((under) => {
  const s = store.session;
  if (!s || !under || !studyOf(s, under)) return [];
  return [{ label: "Edit Study…", run: () => studyWindow.open(under) }];
});
