// The building objects' gallery: every kind as a card with a picture of what it builds from its
// starting settings (picture.ts), to pick the one to place. A click takes up its tool.

import { h } from "../../app/dom.ts";
import { showDialog } from "../../app/menubar.ts";
import "./building.css";
import { buildingKinds, contextOf, renderBuilding } from "./engine.ts";
import type { BuildingKind } from "./kind.ts";
import { solidsSvg } from "./picture.ts";

/** A sample outline for the kinds drawn from one, so their picture has something to stand on. */
const SAMPLE_RING = [{ x: 0, y: 0 }, { x: 7000, y: 0 }, { x: 7000, y: 4500 }, { x: 3500, y: 4500 }, { x: 3500, y: 7500 }, { x: 0, y: 7500 }];
const SAMPLE_RUN = [{ x: 0, y: 0 }, { x: 3600, y: 0 }, { x: 3600, y: 2400 }];

const pictures = new Map<string, string>();

/** A kind's picture, as SVG markup made here from its own geometry (never from the drawing's text). */
function pictureOf(kind: BuildingKind): string {
  const had = pictures.get(kind.name);
  if (had !== undefined) return had;
  let svg = "";
  try {
    const given = kind.pathField ? { [kind.pathField]: JSON.stringify(kind.closed === false ? SAMPLE_RUN : SAMPLE_RING) } : {};
    svg = solidsSvg(renderBuilding(kind, given, contextOf(50)), "corner", 300).replace(/<text[^>]*>.*?<\/text>/g, "");
  } catch {
    // a kind that can't draw its sample shows its name alone
  }
  pictures.set(kind.name, svg);
  return svg;
}

/** Opens the gallery; resolves to the kind picked, or null. */
export async function pickBuilding(current?: string): Promise<BuildingKind | null> {
  let picked: BuildingKind | null = buildingKinds().find((k) => k.name === current) ?? null;
  const cards = new Map<BuildingKind, HTMLButtonElement>();
  let submit = (): void => {};
  const grid = h("div", { cls: "bd-gallery", attrs: { role: "listbox", "aria-label": "Building Objects" } });
  for (const kind of buildingKinds()) {
    const card = h(
      "button",
      { cls: `bd-card${kind === picked ? " on" : ""}`, title: kind.blurb, attrs: { type: "button", role: "option" } },
      h("span", { cls: "bd-thumb", html: pictureOf(kind) }),
      h("span", { cls: "bd-card-name", text: kind.label }),
    );
    card.addEventListener("click", () => {
      picked = kind;
      for (const [k, el] of cards) el.classList.toggle("on", k === kind);
    });
    card.addEventListener("dblclick", () => {
      picked = kind;
      submit();
    });
    cards.set(kind, card);
    grid.append(card);
  }
  const result = showDialog<BuildingKind>({
    title: "Building Objects",
    okLabel: "Place",
    cls: "bd-gallery-dialog",
    body: [grid],
    check: () => (picked ? { value: picked } : { error: "Pick an object to place." }),
  });
  submit = () => grid.closest("form")?.requestSubmit();
  return result;
}
