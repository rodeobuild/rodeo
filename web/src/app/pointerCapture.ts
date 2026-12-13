// Pointer capture that can't throw. setPointerCapture fails with NotFoundError ("The object can
// not be found here" in Safari) when the pointer is no longer active: a touch that already lifted,
// or a pointerdown some script dispatched itself, as browser automation and accessibility taps do.
// A drag then runs without capture, which is all capture is for, where before the throw ended the
// handler and left the control half-started.

/** Captures pointer `id` on `el` where the browser lets it; true when it did. */
export function capturePointer(el: Element, id: number): boolean {
  try {
    el.setPointerCapture(id);
    return true;
  } catch {
    return false;
  }
}

/** Releases pointer `id` from `el` if it holds it. */
export function releasePointer(el: Element, id: number): void {
  try {
    if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
  } catch {
    // the pointer is gone, and its capture with it
  }
}
