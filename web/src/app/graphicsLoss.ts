// The browser lost the graphics card (WebGL context lost). three.js stops drawing until the card comes back and
// then starts again, so nothing is lost on screen; but the drawing may not be copied for a while, so copy it now
// and say so once, in one line, each time it happens.

export function graphicsLost(recovery: { copyPending(): Promise<void> } | null, say: (message: string) => void): void {
  void recovery?.copyPending();
  say("The 3D view lost its graphics card. It comes back on its own.");
}
