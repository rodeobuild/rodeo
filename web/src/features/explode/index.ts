// View > Exploded View: the 3D view with the model's parts moved apart (app/explode.ts), and a bar
// over it that sets how far. Closing the bar, or taking up a tool that works on the model where it
// stands, puts the parts back.

import { h } from "../../app/dom.ts";
import { exploded, onExplode } from "../../app/explode.ts";
import { appContext, onDocument, registerMenu } from "../../app/ext.ts";
import { glide3d } from "../../app/glide.ts";
import { store, type ToolId } from "../../app/state.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import { explodeTo, putBack, slide } from "./travel.ts";
import "./explode.css";

/** the tools that only look or select; any other needs the parts where the drawing has them */
const LOOKING: ReadonlySet<ToolId> = new Set<ToolId>(["select", "pan", "flyover", "walkthrough", "translateview"]);
/** the bar was opened from the menu, or its slider used: it stays at 0% until closed. One an agent brought goes when it puts the parts back */
let kept = false;
let open = false;
/** drawn, not a letter, so it sits on the middle of the bar */
const CROSS = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>`;
let ui: { root: HTMLElement; range: HTMLInputElement; out: HTMLElement } | null = null;

function build(): NonNullable<typeof ui> {
  const range = h("input", { cls: "attr-range explode-range", attrs: { type: "range", min: "0", max: "100", step: "1", "aria-label": "Distance" } });
  const out = h("span", { cls: "explode-out" });
  range.addEventListener("input", () => {
    out.textContent = `${range.value}%`;
    kept = true;
    slide(Number(range.value) / 100);
  });
  const shut = h("button", { cls: "icon-btn explode-close", html: CROSS, title: "Close", attrs: { type: "button", "aria-label": "Close" } });
  shut.addEventListener("click", () => void closeExploded());
  const root = h("div", { cls: "explode-bar", attrs: { role: "toolbar", "aria-label": "Exploded View" } }, h("span", { cls: "explode-title", text: "Exploded" }), range, out, shut);
  return { root, range, out };
}

function refresh(): void {
  // an agent can move the parts too: the bar comes with them
  open = kept || exploded() > 0;
  const host = document.getElementById("view3d-host");
  if (!host || (!open && !ui)) return;
  ui ??= build();
  if (ui.root.parentElement !== host) host.append(ui.root);
  ui.root.hidden = !(open && store.view3d);
  if (document.activeElement !== ui.range || !ui.range.matches(":active")) ui.range.value = String(Math.round(exploded() * 100));
  ui.out.textContent = `${ui.range.value}%`;
}

async function closeExploded(): Promise<void> {
  await explodeTo(0);
  if (exploded() > 0) return;
  kept = false;
  refresh();
}

async function openExploded(): Promise<void> {
  const view = await appContext()?.show3d();
  if (!view || !store.session) return;
  kept = true;
  refresh();
  await explodeTo(1);
  if (exploded() > 0) await glide3d(view, () => view.fit());
}

registerMenu(
  "View",
  () => [
    {
      label: "Exploded View",
      enabled: () => store.session !== null,
      checked: () => open,
      run: () => {
        (open ? closeExploded() : openExploded()).catch((err: unknown) => toast(errorMessage(err)));
      },
    },
  ],
  { after: "Clip Cube" },
);

/** Puts the parts back at once, and the bar away. */
function close(): void {
  kept = false;
  putBack();
  refresh();
}

onExplode(refresh);
store.on("view3d", refresh);
store.on("tool", () => {
  if (open && !LOOKING.has(store.tool)) close();
});
onDocument(close);
