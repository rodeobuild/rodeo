// The times on the page: "5 min ago" for a time near now, the date as the server wrote it for an old
// one. The full date and time is the title. Kept up to date every minute.

const originals = new WeakMap<HTMLTimeElement, string>();

/** "just now", "5 min ago", "3 h ago", "2 days ago"; null when it is older than 30 days. */
function relative(when: number, now: number): string | null {
  const seconds = Math.round((now - when) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return days === 1 ? "1 day ago" : `${days} days ago`;
  return null;
}

export function refreshTimes(root: ParentNode = document): void {
  const now = Date.now();
  root.querySelectorAll<HTMLTimeElement>("time[data-rel]").forEach((t) => {
    const when = new Date(t.dateTime);
    if (Number.isNaN(when.getTime())) return;
    let original = originals.get(t);
    if (original === undefined) {
      original = t.textContent ?? "";
      originals.set(t, original);
    }
    t.textContent = relative(when.getTime(), now) ?? original;
    t.title = when.toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });
  });
}
