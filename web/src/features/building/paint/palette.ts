// The Materials palette: a search box, group chips and a grid of swatches (each the material's colour,
// or its photo when Photo Textures is on and it has one). Picking a swatch takes up the Paint Material
// tool. Words are kept to the labels; the palette explains nothing.

import { appContext } from "../../../app/ext.ts";
import { h } from "../../../app/dom.ts";
import { libraryUrl } from "../../render/library.ts";
import { MATERIALS, type Material } from "../materials.ts";
import { onPhotoTextures, onPickedMaterial, photoTextures, pickedMaterial, pickMaterial, setPhotoTextures, wantsPhoto } from "./paint.ts";

const GROUPS = ["All", "Masonry", "Concrete", "Timber", "Metal", "Glass", "Roofing", "Finishes", "Insulation", "Ground"] as const;

/** The palette's body, built once. */
export function materialsPalette(): HTMLElement {
  let group: string = "All";
  let query = "";
  const search = h("input", { cls: "pm-search", placeholder: "Search", attrs: { type: "search", "aria-label": "Search" } });
  const chips = h("div", { cls: "pm-chips", attrs: { role: "group", "aria-label": "Group" } });
  const grid = h("div", { cls: "pm-grid" });
  const photo = h("input", { checked: photoTextures(), attrs: { type: "checkbox" } });
  const foot = h("label", { cls: "pm-foot" }, photo, "Photo Textures");

  const swatch = (m: Material, on: boolean): HTMLElement => {
    const showPhoto = wantsPhoto(m) && m.texture !== undefined;
    const chip = showPhoto
      ? h("img", { cls: "pm-chip", attrs: { src: libraryUrl(m.texture!, "thumb"), alt: "", loading: "lazy", draggable: "false" } })
      : h("span", { cls: "pm-chip" });
    if (!showPhoto) chip.style.background = m.color;
    if (m.opacity !== undefined && !showPhoto) chip.style.opacity = String(Math.max(0.35, m.opacity));
    const button = h(
      "button",
      { cls: on ? "pm-swatch on" : "pm-swatch", title: m.label, attrs: { type: "button", "aria-pressed": String(on) } },
      chip,
      h("span", { cls: "pm-label", text: m.label }),
    );
    button.addEventListener("click", () => {
      pickMaterial(m);
      appContext()?.setTool("paintmaterial");
    });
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
    photo.checked = photoTextures();
  };

  search.addEventListener("input", () => {
    query = search.value;
    render();
  });
  photo.addEventListener("change", () => setPhotoTextures(photo.checked));

  onPickedMaterial(render);
  onPhotoTextures(render);
  render();
  return h("div", { cls: "pm-palette" }, search, chips, grid, foot);
}
