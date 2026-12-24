// The Materials palette: a search box, group chips and a grid of swatches (each the material's colour,
// or its photo when Photo Textures is on and it has one). Picking a swatch paints what is selected, so
// materials can be tried one after another on it; with nothing selected it takes up the Paint Material
// tool. Words are kept to the labels; the palette explains nothing.

import { h } from "../../../app/dom.ts";
import { libraryUrl } from "../../render/library.ts";
import { MATERIALS, type Material } from "../materials.ts";
import { onPhotoTextures, onPickedMaterial, photoTextures, pickedMaterial, setPhotoTextures, takeUpMaterial, wantsPhoto } from "./paint.ts";

const GROUPS = ["All", "Masonry", "Concrete", "Timber", "Metal", "Glass", "Roofing", "Finishes", "Insulation", "Ground"] as const;

/** A material's picture: its photo while Photo Textures is on and it has one, else its colour. */
export function materialChip(m: Material, cls: string): HTMLElement {
  if (wantsPhoto(m) && m.texture !== undefined) return h("img", { cls, attrs: { src: libraryUrl(m.texture, "thumb"), alt: "", loading: "lazy", draggable: "false" } });
  const chip = h("span", { cls });
  chip.style.background = m.color;
  if (m.opacity !== undefined) chip.style.opacity = String(Math.max(0.35, m.opacity));
  return chip;
}

/** The palette's body, built once. */
export function materialsPalette(): HTMLElement {
  let group: string = "All";
  let query = "";
  const search = h("input", { cls: "pm-search", placeholder: "Search", attrs: { type: "search", "aria-label": "Search" } });
  const chips = h("div", { cls: "pm-chips", attrs: { role: "group", "aria-label": "Group" } });
  // the groups as one menu beside the search, in Rodeo's own layout: as chips they took three rows of the swatches' room
  const groups = h("select", { cls: "select pm-group", attrs: { "aria-label": "Group" } }, ...GROUPS.map((g) => h("option", { text: g, attrs: { value: g } })));
  const grid = h("div", { cls: "pm-grid" });
  const photo = h("input", { checked: photoTextures(), attrs: { type: "checkbox" } });
  const foot = h("label", { cls: "pm-foot" }, photo, "Photo Textures");

  const swatch = (m: Material, on: boolean): HTMLElement => {
    const chip = materialChip(m, "pm-chip");
    const button = h(
      "button",
      { cls: on ? "pm-swatch on" : "pm-swatch", title: m.label, attrs: { type: "button", "aria-pressed": String(on) } },
      chip,
      h("span", { cls: "pm-label", text: m.label }),
    );
    button.addEventListener("click", () => takeUpMaterial(m, button));
    return button;
  };

  const render = (): void => {
    const picked = pickedMaterial()?.label;
    const q = query.trim().toLowerCase();
    const shown = MATERIALS.filter((m) => (group === "All" || m.group === group) && (!q || m.label.toLowerCase().includes(q)));
    grid.replaceChildren(...shown.map((m) => swatch(m, m.label === picked)));
    chips.replaceChildren(
      ...GROUPS.map((g) => {
        const on = g === group;
        const b = h("button", { cls: on ? "pm-chip-btn on" : "pm-chip-btn", text: g, attrs: { type: "button", "aria-pressed": String(on) } });
        b.addEventListener("click", () => {
          group = g;
          render();
        });
        return b;
      }),
    );
    groups.value = group;
    photo.checked = photoTextures();
  };

  search.addEventListener("input", () => {
    query = search.value;
    render();
  });
  groups.addEventListener("change", () => {
    group = groups.value;
    render();
  });
  photo.addEventListener("change", () => setPhotoTextures(photo.checked));

  onPickedMaterial(render);
  onPhotoTextures(render);
  render();
  return h("div", { cls: "pm-palette" }, h("div", { cls: "pm-top" }, search, groups), chips, grid, foot);
}
