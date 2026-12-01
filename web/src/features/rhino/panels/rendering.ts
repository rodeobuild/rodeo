// Rhino's Rendering panel (palette "rhRendering"): the render settings Rodeo keeps, in Rhino's sections.
// The renderer, the view, the size and the quality are the Output choices that Render uses
// (render/studio/output.ts); the background, the sun and the skylight are the render settings
// (render/settings.ts). Each control writes the setting Render reads, and the Render button at the foot
// makes the picture through the same call as Render Image. Rodeo sizes pictures in pixels and has no
// transparent background, so DPI and Transparent are greyed with a tooltip.

import { h } from "../../../app/dom.ts";
import { appContext, registerPalette } from "../../../app/ext.ts";
import { t } from "../../../app/i18n.ts";
import { runCommand } from "../../../app/looks/commands.ts";
import { store } from "../../../app/state.ts";
import { errorMessage, toast } from "../../../app/toast.ts";
import type { CameraInfo } from "../../../core/index.ts";
import { renderEngines } from "../../render/engines.ts";
import { onRender, patchRender, renderSettings, type SkyKind } from "../../render/settings.ts";
import { PALETTE_ID } from "../../render/studio/state.ts";
import {
  ALL,
  CAMERA_PREFIX,
  ENGINE_LABELS,
  MAX_SIDE,
  MIN_SIDE,
  QUALITY,
  QUALITY_IDS,
  SIZE_PRESETS,
  SIZE_PRESET_IDS,
  VIEW,
  chosenCamera,
  onOutput,
  outputPrefs,
  setOutput,
  type Quality,
  type SizeId,
} from "../../render/studio/output.ts";
import { live, panelRoot, propsGrid } from "./kit.ts";
import "./rendering.css";

interface Option {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly title?: string;
}

/** A drop-down whose options are set by `fill`; `onPick` gets the value picked. */
function dropdown(onPick: (value: string) => void): HTMLSelectElement {
  const el = h("select", { cls: "rh-rend-select" });
  el.addEventListener("change", () => onPick(el.value));
  return el;
}

/** Sets a drop-down's options, only when they changed (so an open list is not rebuilt under the mouse). */
function setOptions(el: HTMLSelectElement, options: readonly Option[]): void {
  const sig = options.map((o) => `${o.value}\u0001${o.label}\u0001${o.disabled ? 1 : 0}\u0001${o.title ?? ""}`).join("\u0002");
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.replaceChildren(
    ...options.map((o) => {
      const attrs: Record<string, string> = { value: o.value };
      if (o.disabled) attrs.disabled = "";
      if (o.title) attrs.title = t(o.title);
      return h("option", { text: t(o.label), attrs });
    }),
  );
}

/** Writes a control's value unless the person is typing in it. */
function put(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  if (document.activeElement !== el && el.value !== value) el.value = value;
}

/** A number box that takes whole or decimal numbers from `min` to `max`; a bad entry is put back. */
function numberBox(min: number, max: number, step: string, onPick: (n: number) => void): HTMLInputElement {
  const el = h("input", { attrs: { type: "number", min: String(min), max: String(max), step } });
  el.addEventListener("change", () => {
    const n = Number(el.value);
    if (el.value.trim() !== "" && Number.isFinite(n)) onPick(Math.min(max, Math.max(min, n)));
    else draw();
  });
  return el;
}

/** A colour box; `value` is a #rrggbb colour, anything else is shown as black. */
function colourBox(onPick: (hex: string) => void): HTMLInputElement {
  const el = h("input", { cls: "rh-rend-colour", attrs: { type: "color", "aria-label": t("Colour") } });
  el.addEventListener("input", () => onPick(el.value));
  return el;
}

const hex = (css: string): string => (/^#[0-9a-f]{6}$/i.test(css) ? css : "#000000");

/** Rhino's Background types, mapped to Rodeo's sky kinds. */
const SKY_OPTIONS: readonly (readonly [SkyKind, string])[] = [
  ["color", "Solid Colour"],
  ["gradient", "Gradient"],
  ["physical", "Environment"],
  ["studio", "Studio"],
];

/** Rhino's Quality names over Rodeo's four presets, with the samples each one takes. */
const QUALITY_NAMES: Readonly<Record<Quality, string>> = { draft: "Low", good: "Draft", high: "Good", best: "Final" };

let draw: () => void = () => {};

function renderingPanel(): HTMLElement {
  const grid = propsGrid();

  // ---- Current Renderer: Rodeo's Fast and Photoreal, then the engines of engines.ts (AI, plug-ins)
  grid.heading("Current Renderer");
  const renderer = dropdown((v) => {
    if (v === "realistic" || v === "pathtraced") setOutput({ engine: v, via: "" });
    else setOutput({ via: v });
  });
  grid.row("Renderer", renderer);

  // ---- View: the view on screen, or one of the drawing's render cameras (Rodeo's named views for Render)
  grid.heading("View");
  const viewChoice = dropdown((v) => {
    if (v === "current") setOutput({ camera: VIEW });
    else {
      const cams = store.session?.doc.cameras() ?? [];
      const first = cams[0];
      if (first) setOutput({ camera: CAMERA_PREFIX + first.id });
    }
  });
  grid.row("View", viewChoice);
  const namedChoice = dropdown((v) => setOutput({ camera: v }));
  const namedRow = grid.row("Named View", namedChoice);

  // ---- Resolution and Quality
  grid.heading("Resolution and Quality");
  const sizeChoice = dropdown((v) => setOutput({ size: v as SizeId }));
  grid.row("Size", sizeChoice);
  const width = numberBox(MIN_SIDE, MAX_SIDE, "1", (n) => setOutput({ width: Math.round(n) }));
  const height = numberBox(MIN_SIDE, MAX_SIDE, "1", (n) => setOutput({ height: Math.round(n) }));
  const widthRow = grid.row("Width", width);
  const heightRow = grid.row("Height", height);
  const dpi = h("input", { attrs: { type: "text", disabled: "", value: "", "aria-label": t("DPI"), title: t("Rodeo sizes pictures in pixels, not dpi") } });
  grid.row("DPI", dpi);
  const qualityChoice = dropdown((v) => setOutput({ quality: v as Quality }));
  grid.row("Quality", qualityChoice);

  // ---- Background
  grid.heading("Background");
  const skyChoice = dropdown((v) => patchRender("environment", { sky: v as SkyKind }));
  grid.row("Background", skyChoice);
  const zenith = colourBox((c) => patchRender("environment", { zenith: c }));
  const zenithRow = grid.row("Colour", zenith);
  const horizon = colourBox((c) => patchRender("environment", { horizon: c }));
  const horizonRow = grid.row("Horizon", horizon);
  const transparent = h("input", { attrs: { type: "checkbox", disabled: "", "aria-label": t("Transparent"), title: t("Rodeo has no transparent background") } });
  grid.row("Transparent", transparent);

  // ---- Lighting
  grid.heading("Lighting");
  const sun = h("input", { attrs: { type: "checkbox", "aria-label": t("Sun") } });
  sun.addEventListener("change", () => patchRender("sun", { on: sun.checked }));
  grid.row("Sun", sun);
  const sunIntensity = numberBox(0, 4, "0.1", (n) => patchRender("sun", { intensity: n }));
  grid.row("Sun Intensity", sunIntensity);
  const skylight = numberBox(0, 4, "0.1", (n) => patchRender("environment", { intensity: n }));
  grid.row("Skylight", skylight);

  // ---- the foot: Render, and the two places its settings live
  const renderBtn = h("button", { cls: "is-primary", text: t("Render"), attrs: { type: "button" } });
  renderBtn.addEventListener("click", () => {
    import("../../render/finalRender.ts")
      .then((m) => m.renderOutput())
      .catch((err: unknown) => toast(`Render: ${errorMessage(err)}`));
  });
  const studioBtn = h("button", { text: t("Open Render Studio"), attrs: { type: "button" } });
  studioBtn.addEventListener("click", () => runCommand({ menu: "View › Render Studio" }));
  const settingsBtn = h("button", { text: t("Render Settings…"), attrs: { type: "button" } });
  // shown, never toggled: the palette is up already in Render Studio, and hiding it would leave the Studio
  settingsBtn.addEventListener("click", () => appContext()?.palettes.show(PALETTE_ID));
  const foot = h("div", { cls: "rh-rend-foot" }, renderBtn, studioBtn, settingsBtn);

  draw = (): void => {
    const p = outputPrefs();
    const s = renderSettings();
    const cams: readonly CameraInfo[] = store.session?.doc.cameras() ?? [];
    const hasSession = store.session !== null;

    // Renderer
    setOptions(renderer, [
      { value: "realistic", label: ENGINE_LABELS.realistic },
      { value: "pathtraced", label: ENGINE_LABELS.pathtraced },
      ...renderEngines().map((e) => ({ value: e.id, label: e.label })),
    ]);
    put(renderer, p.via || p.engine);

    // View: a named view needs a render camera in the drawing
    const named = p.camera !== VIEW;
    setOptions(viewChoice, [
      { value: "current", label: "Current Viewport" },
      { value: "named", label: "Named View", disabled: cams.length === 0, title: "This drawing has no named views to render" },
    ]);
    put(viewChoice, named ? "named" : "current");
    const namedOptions: Option[] = cams.map((c, i) => ({ value: CAMERA_PREFIX + c.id, label: c.name.trim() || `Camera ${i + 1}` }));
    if (cams.length >= 2) namedOptions.push({ value: ALL, label: "All Cameras" });
    setOptions(namedChoice, namedOptions);
    put(namedChoice, p.camera);
    namedRow.style.display = named ? "" : "none";

    // Size and quality
    setOptions(sizeChoice, [
      ...SIZE_PRESET_IDS.map((id): Option => ({ value: id, label: SIZE_PRESETS[id].label })),
      { value: "shape", label: "Camera's Shape", disabled: chosenCamera(p, cams) === null, title: "Choose a named view to match its shape" },
      { value: "custom", label: "Custom" },
    ]);
    put(sizeChoice, p.size);
    const custom = p.size === "custom";
    widthRow.style.display = custom ? "" : "none";
    heightRow.style.display = custom ? "" : "none";
    put(width, String(p.width));
    put(height, String(p.height));
    setOptions(
      qualityChoice,
      QUALITY_IDS.map((q) => ({ value: q, label: `${QUALITY_NAMES[q]} — ${QUALITY[q].samples} samples` })),
    );
    put(qualityChoice, p.quality);

    // Background
    setOptions(
      skyChoice,
      SKY_OPTIONS.map(([v, label]) => ({ value: v, label })),
    );
    put(skyChoice, s.environment.sky);
    const showZenith = s.environment.sky === "color" || s.environment.sky === "gradient";
    zenithRow.style.display = showZenith ? "" : "none";
    horizonRow.style.display = s.environment.sky === "gradient" ? "" : "none";
    if (document.activeElement !== zenith) zenith.value = hex(s.environment.zenith);
    if (document.activeElement !== horizon) horizon.value = hex(s.environment.horizon);

    // Lighting
    sun.checked = s.sun.on;
    if (document.activeElement !== sunIntensity) sunIntensity.value = String(s.sun.intensity);
    if (document.activeElement !== skylight) skylight.value = String(s.environment.intensity);

    renderBtn.disabled = !hasSession;
    studioBtn.disabled = !hasSession;
    settingsBtn.disabled = !hasSession;
  };

  // Output choices and render settings change from the Render palette, the HUD and the commands too
  onOutput(() => draw());
  onRender(() => draw());
  live(["session", "file", "display"], () => draw());

  const root = panelRoot("rh-rendering");
  root.append(grid.el, foot);
  return root;
}

registerPalette({
  id: "rhRendering",
  title: "Rendering",
  side: "right",
  hidden: true,
  fill: true,
  icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5h8v7h-8z"/><path d="M10.5 7l3-2v6l-3-2"/><path d="M4.5 12.5v1.5M8.5 12.5v1.5"/></svg>',
  body: renderingPanel(),
});
