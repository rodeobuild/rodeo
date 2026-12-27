// The browser lost the graphics card (WebGL context lost). three.js stops drawing until the card comes back and
// then starts again, so nothing is lost on screen; but the page may not last, so the drawings are copied now, and
// one line says why the 3D view is blank. Only the 3D view's own canvas counts: a render's canvas lets its context
// go on purpose when it is done, and handles a real loss itself.

export function graphicsLost(canvas: { closest?(selector: string): unknown } | null, recovery: { copyPending(): Promise<void> } | null, say: (message: string) => void): void {
  if (!canvas?.closest?.(".view3d-canvas")) return;
  void recovery?.copyPending();
  say("3D view restarting…");
}
