// The agent's mark: a four-point spark in Rodeo's two colours, which turns and breathes while
// the agent is at work and rests when it isn't. It stands for the agent wherever it speaks or
// acts: beside its replies in the chat, on the pill over the drawing, in the empty chat.
// The shape is a mask over a gradient (agents.css), so the colours are the theme's own.

import { h } from "../../app/dom.ts";

/** What the mark shows: at rest, at work (it turns), or waiting on the user (it breathes). */
export type MarkState = "rest" | "work" | "ask";

/** A mark `size` px across. */
export function agentMark(size = 16, state: MarkState = "rest"): HTMLElement {
  const el = h("span", { cls: "ag-mark", attrs: { "aria-hidden": "true", "data-state": state } });
  el.style.setProperty("--ag-mark", `${size}px`);
  return el;
}

export function setMark(el: HTMLElement, state: MarkState): void {
  if (el.dataset.state !== state) el.dataset.state = state;
}
