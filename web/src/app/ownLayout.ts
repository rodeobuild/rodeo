// Whether the page is in Rodeo's own layout rather than a Work Like one (looks/), which keeps its
// program's own habits. False with no page (a check run in Node).

export function ownLayout(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.look === undefined;
}

/**
 * Calls `fn` each time the page changes between Rodeo's own layout and a Work Like one. It watches the
 * attribute itself, so a look put up at start-up counts too, which a listener on the look's switch does not see.
 */
export function onLayoutChange(fn: () => void): () => void {
  // a check run in Node has none, and no layout to change
  if (typeof MutationObserver !== "function") return () => {};
  const watch = new MutationObserver(() => fn());
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-look"] });
  return () => watch.disconnect();
}
