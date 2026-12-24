// The desktop app's page can be ended by the system: WebKit ends a page that takes more memory than
// it allows, which a big import can, or several big drawings left behind other windows. The shell then
// loads the page again (desktop/src-tauri/src/lib.rs) and, asked once, says it did; the page opens the
// drawings again (app.ts comeBack, from asleep.ts's note) and says why in one line, naming the long job
// that was running. The job is the loading card's first label ("Opening Plan.pla…"), noted as each card
// shows and goes (loading.ts) in sessionStorage, which the page's new copy still has.

import { inShell, shell } from "../platform/shell.ts";

const KEY = "rodeo.working";

/** The labels of the loading cards showing now, the latest last. */
const running: string[] = [];

/** Notes a long job starting (its card's label) or, with `ended`, ending. */
export function noteWorking(label: string, ended = false): void {
  if (!inShell()) return;
  if (ended) {
    const at = running.lastIndexOf(label);
    if (at >= 0) running.splice(at, 1);
  } else running.push(label);
  try {
    const latest = running.at(-1);
    if (latest) sessionStorage.setItem(KEY, latest);
    else sessionStorage.removeItem(KEY);
  } catch {
    // storage refused: the line then names no job
  }
}

/** The line said once the page is back: "Rodeo ran out of memory opening Plan.pla and restarted." */
export function stoppedLine(working: string | null): string {
  const job = working?.replace(/…$/, "").trim();
  return job ? `Rodeo ran out of memory ${job.charAt(0).toLowerCase()}${job.slice(1)} and restarted.` : "Rodeo ran out of memory and restarted.";
}

/** In an app, once, at start: whether the page before this one was ended by the system, with the job it was doing (null for none). */
export async function pageStopped(): Promise<{ working: string | null } | null> {
  const s = shell();
  if (!s) return null;
  let working: string | null = null;
  try {
    working = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    // no storage: no job to name
  }
  try {
    return (await s.call("page_stopped", {})) ? { working } : null;
  } catch {
    // a shell from before page_stopped
    return null;
  }
}
