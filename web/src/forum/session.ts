// Who is signed in, as the page's script found out from /api/forum/state. Filled once on load; the
// other parts of the script ask here rather than asking the server again.

import type { ForumState, ForumUser } from "./protocol.ts";

export const session: { state: ForumState | null } = { state: null };

export function me(): ForumUser | null {
  return session.state?.user ?? null;
}

export function isAdmin(): boolean {
  return me()?.admin === true;
}

/** The topic the page is about (its `.f-page[data-topic]`), or null on any other page. */
export function topicOnPage(): number | null {
  const n = Number(document.querySelector<HTMLElement>(".f-page[data-topic]")?.dataset.topic);
  return Number.isInteger(n) && n > 0 ? n : null;
}
