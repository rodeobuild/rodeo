// The actions Object Info offers for a selection (suggest.ts), as a row of small buttons.

import "./suggestRow.css";
import type { ObjectInfo, VwxDocument } from "@rodeo.build/vwx";
import { h } from "./dom.ts";
import { appContext } from "./ext.ts";
import { TOOL_ICON } from "./icons.ts";
import { rowEnabled } from "./menu.ts";
import { menuItemAt, runMenuCommand } from "./menubar.ts";
import { ownLayout } from "./ownLayout.ts";
import { screenTip } from "./screenTips.ts";
import { MOST, suggestionsFor, type Kind, type Suggestion } from "./suggest.ts";
import { toolScreenTip } from "./toolbar.ts";
import { COMMAND_ICON } from "./workIcons.ts";

/** a selection of more than this isn't asked about object by object */
const MOST_OBJECTS = 200;

function applies(s: Suggestion): boolean {
  if (s.tool) return true;
  const row = menuItemAt(s.run ?? "");
  return !!row && rowEnabled(row);
}

/** The row for `objs`, or null when nothing in particular suits them. */
export function suggestRow(doc: VwxDocument, objs: readonly ObjectInfo[]): HTMLElement | null {
  if (!ownLayout() || objs.length === 0 || objs.length > MOST_OBJECTS) return null;
  const kinds = objs.map((o): Kind => ({ type: o.typeName, plugin: o.typeName === "plug-in-object" ? doc.records(o.id).find((r) => r.parametric)?.name : undefined }));
  const shown = suggestionsFor(kinds).filter(applies).slice(0, MOST);
  if (shown.length === 0) return null;
  return h(
    "div",
    { cls: "suggest", attrs: { role: "group", "aria-label": "Actions" } },
    ...shown.map((s) => {
      const btn = h("button", { cls: "suggest-btn", attrs: { type: "button" } }, h("span", { cls: "suggest-icon", html: s.tool ? TOOL_ICON[s.tool] : COMMAND_ICON[s.icon ?? ""] }), h("span", { text: s.label }));
      if (s.tool) screenTip(btn, () => toolScreenTip(s.tool!));
      btn.addEventListener("click", () => (s.tool ? appContext()?.setTool(s.tool) : runMenuCommand(s.run!)));
      return btn;
    }),
  );
}
