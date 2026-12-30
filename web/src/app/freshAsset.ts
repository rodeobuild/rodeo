// Replaces the browser's own copy of a file of the build that would not load.
//
// The build's files are named by their content and kept for a year, so a copy that was stored broken is never asked for
// again: the same part of the editor then fails on every visit, whatever is released, until that file's content changes.
// A module that failed also stays failed for the life of the page, so the new copy serves the next one. (Safari's failures
// on the first visit after a release were something else: see readToEnd in public/sw.js.)

const asked = new Set<string>();

/** Drops the stored copies of a file under /assets/ that would not load and fetches it afresh. Once per file and page. */
export async function refetchAsset(url: string, here: string = location.href): Promise<boolean> {
  let at: URL;
  try {
    at = new URL(url, here);
  } catch {
    return false;
  }
  if (at.origin !== new URL(here).origin || !at.pathname.includes("/assets/") || asked.has(at.href)) return false;
  asked.add(at.href);
  try {
    // the service worker's copies (public/sw.js), of this build and any other
    if (typeof caches !== "undefined") for (const key of await caches.keys()) if (key.startsWith("openvwx-assets-")) await (await caches.open(key)).delete(at.href);
    const res = await fetch(at.href, { cache: "reload" });
    // read to its end: the browser keeps only a whole copy
    await res.arrayBuffer();
    return res.ok;
  } catch {
    return false;
  }
}
