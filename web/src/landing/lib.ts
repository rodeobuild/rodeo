// Small helpers every part of the landing page shares: building elements, running an animation
// only while its element is on screen, easing, and whether motion is wanted at all.

export const reducedMotion: boolean = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

type Attrs = Readonly<Record<string, string | number | boolean | undefined>>;
type Child = Node | string | null | undefined | false;

function fill(el: Element, attrs: Attrs | undefined, children: readonly Child[]): void {
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === false) continue;
      if (key === "class") el.setAttribute("class", String(value));
      else if (key === "text") el.textContent = String(value);
      else el.setAttribute(key, value === true ? "" : String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
}

/** An HTML element: `h("div", { class: "x", "aria-hidden": "true" }, child, "text")`. `text` sets its text. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  fill(el, attrs, children);
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/** An SVG element: `s("path", { d: "M0 0h10", stroke: "currentColor" })`. */
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs?: Attrs, ...children: Child[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  fill(el, attrs, children);
  return el;
}

export const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** 0 below `a`, 1 above `b`, straight between. */
export const ramp = (v: number, a: number, b: number): number => clamp((v - a) / (b - a));
export const easeOut = (t: number): number => 1 - (1 - t) ** 3;
export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeSpring = (t: number): number => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
/** A value eased towards its target, the same at any frame rate. `rate` is how fast: 6 is gentle, 14 is snappy. */
export const damp = (from: number, to: number, rate: number, dt: number): number => lerp(from, to, 1 - Math.exp(-rate * dt));

/** Calls `fn(true|false)` as the element comes on and goes off screen (with a margin around the window). */
export function watchVisible(el: Element, fn: (visible: boolean) => void, margin = "120px"): () => void {
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) fn(entry.isIntersecting);
    },
    { rootMargin: margin },
  );
  io.observe(el);
  return () => io.disconnect();
}

/** Calls `fn` once, the first time the element is on screen. */
export function onceVisible(el: Element, fn: () => void, margin = "0px"): void {
  const stop = watchVisible(
    el,
    (visible) => {
      if (!visible) return;
      stop();
      fn();
    },
    margin,
  );
}

/**
 * Runs `frame(time, dt)` every animation frame, in seconds, but only while `el` is on screen and
 * the tab is showing. With Reduce Motion it is called once, with `time` = `still`, and never again:
 * draw the finished picture for that time.
 */
export function animate(el: Element, frame: (time: number, dt: number) => void, still = 0): () => void {
  if (reducedMotion) {
    frame(still, 0);
    return () => undefined;
  }
  let visible = false;
  let raf = 0;
  let last = 0;
  let time = 0;
  const tick = (now: number): void => {
    raf = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    time += dt;
    frame(time, dt);
    schedule();
  };
  const schedule = (): void => {
    if (!raf && visible && !document.hidden) raf = requestAnimationFrame(tick);
    else if (!visible || document.hidden) last = 0;
  };
  const stopWatching = watchVisible(el, (v) => {
    visible = v;
    schedule();
  });
  const onShow = (): void => schedule();
  document.addEventListener("visibilitychange", onShow);
  return () => {
    stopWatching();
    document.removeEventListener("visibilitychange", onShow);
    if (raf) cancelAnimationFrame(raf);
  };
}

/**
 * A loop's clock started `by` seconds in, so pictures side by side do not all reach their reset at
 * the same moment. Under Reduce Motion the time is left alone: it names the still to show.
 */
export function shifted(time: number, by: number): number {
  return reducedMotion ? time : time + by;
}

/** How far the element has travelled through the window: 0 as its top reaches the bottom edge, 1 as its bottom leaves the top. */
export function scrollThrough(el: Element): number {
  const r = el.getBoundingClientRect();
  return clamp((innerHeight - r.top) / (innerHeight + r.height));
}

/** A promise that resolves after `ms`. */
export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The colour a CSS custom property holds on the page right now ("--brand" → "#ff6f31"). */
export function token(name: string, el: Element = document.documentElement): string {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

/** Calls `fn` now and whenever the theme changes (main.ts sends "rodeo:theme" on the document). */
export function onTheme(fn: (theme: "dark" | "light") => void): void {
  const read = (): "dark" | "light" => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
  fn(read());
  document.addEventListener("rodeo:theme", () => fn(read()));
}
