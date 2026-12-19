// Agents: a chat as a tab of Navigation, with an AI agent that does anything in the open
// drawing (reads, sees, edits, renders, exports, imports, runs scripts and writes plug-ins), on
// the models the Rodeo server offers (POST /api/ai/chat, its key; signed in, and paid for with AI
// credit where the server sells it). A planner model works with a team of subagents on a cheaper
// one. Registered with app/ext.ts when imported; the engine loads with the first message.

import { appContext, registerAsker, registerBarEnd, registerLeaveGuard, registerMenu, registerPalette } from "../../app/ext.ts";
import { h } from "../../app/dom.ts";
import type { Row } from "../../app/menu.ts";
import { IN_BROWSER_ONLY } from "../../app/online.ts";
import { inShell } from "../../platform/shell.ts";
import { appServer } from "../../platform/shellNet.ts";
import { windowBusy } from "./busy.ts";
import { agentsPanel, agentsState, askAgent, onAgentsState, type ChatState } from "./panel.ts";
import "./agents.css";

export const AGENTS_PALETTE = "agents";

/** a spark in a speech bubble: the agent */
const ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M5 5.5h14a1.5 1.5 0 011.5 1.5v8.5a1.5 1.5 0 01-1.5 1.5h-7l-4.5 3.5V17H5a1.5 1.5 0 01-1.5-1.5V7A1.5 1.5 0 015 5.5z"/>' +
  '<path d="M12 8.2l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/></svg>';

/** Whether the agents can be here: in a browser, or in an app that names a server to sign in to. */
function agentsHere(): boolean {
  return !inShell() || appServer() !== null;
}

registerPalette({ id: AGENTS_PALETTE, title: "Agents", side: "left", icon: ICON, tabOf: "navigation", fill: true, body: agentsPanel() });

// the agents run on the Rodeo server: in the app they need its sign-in (the panel says so and offers it)
registerMenu("Window", (): Row[] => [
  {
    label: "Agents",
    enabled: () => agentsHere(),
    why: () => (agentsHere() ? null : IN_BROWSER_ONLY),
    run: () => appContext()?.palettes.show(AGENTS_PALETTE),
  },
]);

// an agent looking in 3D or rendering keeps its drawing in front until it is done
registerLeaveGuard(windowBusy);

// a question typed in Search Everything, the bar's Ask or a look's command line comes here
registerAsker(askAgent, agentsHere);

/** What the button's dot says for each state (none while idle). */
const DOT_TITLES: Record<string, string> = {
  working: "An agent is at work",
  waiting: "An agent is waiting for its drawing to be in front",
  done: "The agent has finished: its answer is in Agents",
  failed: "The agent stopped with an error: see Agents",
};

// a look of View › Work Like has no top bar or rails: its menu or title bar has the agents at its end
registerBarEnd(() => {
  const button = h(
    "button",
    { cls: "rb-btn rb-icon rb-agents", attrs: { type: "button", "aria-label": "Agents", "data-state": "idle" } },
    h("span", { cls: "rb-glyph", html: ICON }),
    h("span", { cls: "rb-dot", attrs: { "aria-hidden": "true" } }),
  );
  button.hidden = !agentsHere();
  // a run that ends while the panel is out of sight leaves the dot on until the panel is seen
  // (a drawing behind another tab keeps its own done or failed; this is for the drawing in front)
  let was: ChatState = "idle";
  let missed = false;
  const busy = (s: ChatState): boolean => s === "working" || s === "waiting";
  const paint = (): void => {
    const now = agentsState();
    const inSight = appContext()?.palettes.inFront(AGENTS_PALETTE) ?? false;
    if (busy(was) && !busy(now) && !inSight) missed = true;
    if (inSight) missed = false;
    was = now;
    const state = now === "idle" && missed ? "done" : now;
    button.dataset.state = state;
    button.title = DOT_TITLES[state] ?? "Agents";
  };
  paint();
  onAgentsState(paint);
  appContext()?.palettes.onChange(paint);
  button.addEventListener("click", () => {
    button.blur();
    appContext()?.palettes.toggleFront(AGENTS_PALETTE);
  });
  return button;
}, 30);
