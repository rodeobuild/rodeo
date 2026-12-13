// The landing page's script (landing.html). The page reads without it; this adds the theme switch,
// the buttons' addresses, each section's picture as it nears the window (sections/<name>.ts), and
// the 3D drawing behind the hero and the story (scene/).

import { appUrl, DOWNLOADS, platform } from "./links.ts";
import { onceVisible, reducedMotion } from "./lib.ts";
import { say, wordsReady } from "./i18n/say.ts";

type Theme = "dark" | "light";

const root = document.documentElement;

// ---- theme: the switch sweeps the other theme in from the button ----

function applyTheme(theme: Theme): void {
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#f3f3f1" : "#0b0c0e");
  document.dispatchEvent(new CustomEvent("rodeo:theme", { detail: theme }));
}

function switchTheme(from: HTMLElement): void {
  const next: Theme = root.dataset.theme === "light" ? "dark" : "light";
  try {
    localStorage.setItem("rodeo.site.theme", next);
  } catch {
    // storage blocked: the theme lasts for this visit
  }
  const start = (document as Document & { startViewTransition?: (fn: () => void) => { ready: Promise<void> } }).startViewTransition;
  if (!start || reducedMotion) {
    applyTheme(next);
    return;
  }
  const box = from.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const transition = start.call(document, () => applyTheme(next));
  void transition.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
      { duration: 620, easing: "cubic-bezier(0.65, 0, 0.35, 1)", pseudoElement: "::view-transition-new(root)" },
    );
  });
}

const themeButton = document.getElementById("theme");
themeButton?.addEventListener("click", () => switchTheme(themeButton));

// ---- the buttons' addresses: the editor, and the installer for this system ----

const app = appUrl();
for (const a of document.querySelectorAll<HTMLAnchorElement>("a[data-app]")) a.href = app;

const mine = DOWNLOADS.find((d) => d.platform === platform());
if (mine) {
  for (const a of document.querySelectorAll<HTMLAnchorElement>("a[data-download]")) {
    a.href = mine.url;
    const label = a.querySelector("[data-download-label]");
    // the words are in before the label is set (on the German page they load with the file)
    if (label) void wordsReady.then(() => (label.textContent = say("Download for {0}", mine.name)));
  }
}
// an installed copy of the old site opens here: its window belongs to the editor
if (matchMedia("(display-mode: standalone)").matches && document.querySelector('meta[name="rodeo-app"]')) location.replace(app);

// ---- the bar lifts once the page has moved ----

const nav = document.getElementById("nav");
const onScroll = (): void => {
  nav?.classList.toggle("raised", scrollY > 24);
};
addEventListener("scroll", onScroll, { passive: true });
onScroll();

// ---- things rise into place as they are reached ----

const revealer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("in");
      revealer.unobserve(entry.target);
    }
  },
  { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
);
for (const el of document.querySelectorAll("[data-reveal]")) revealer.observe(el);

// the story's words wake as their part of the drawing reaches the middle of the window
const beatWatcher = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) entry.target.classList.toggle("on", entry.isIntersecting);
  },
  { rootMargin: "-42% 0px -42% 0px" },
);
for (const el of document.querySelectorAll(".beat")) beatWatcher.observe(el);

// the bento's tiles follow one another in
document.querySelectorAll<HTMLElement>(".bento > .tile").forEach((tile, i) => tile.style.setProperty("--d", `${(i % 4) * 70}ms`));

// ---- the pointer lights the card it is over ----

addEventListener(
  "pointermove",
  (e) => {
    const card = (e.target as Element | null)?.closest?.<HTMLElement>(".card, .tile");
    if (!card) return;
    const box = card.getBoundingClientRect();
    card.style.setProperty("--mx", `${e.clientX - box.left}px`);
    card.style.setProperty("--my", `${e.clientY - box.top}px`);
  },
  { passive: true },
);

// ---- each section's picture, loaded as it nears the window ----

interface Section {
  mount(el: HTMLElement): void | Promise<void>;
}

const sections = import.meta.glob<Section>("./sections/**/*.ts");
const loaders = new Map<string, () => Promise<Section>>();
for (const [path, load] of Object.entries(sections)) {
  const name = /([^/]+)\.ts$/.exec(path)?.[1];
  if (name && !name.includes(".")) loaders.set(name, load);
}

for (const el of document.querySelectorAll<HTMLElement>("[data-fx]")) {
  const load = loaders.get(el.dataset.fx ?? "");
  if (!load) continue;
  onceVisible(
    el,
    () => {
      load()
        .then((section) => wordsReady.then(() => section.mount(el)))
        .then(() => el.classList.add("fx-ready"))
        .catch((e: unknown) => console.error(`[landing] the "${el.dataset.fx}" picture did not load:`, e));
    },
    "600px",
  );
}

// ---- the 3D drawing: after the first paint, and only where WebGL is to be had ----

const stage = document.getElementById("stage") as HTMLCanvasElement | null;
if (stage) {
  const start = (): void => {
    wordsReady
      .then(() => import("./scene/index.ts"))
      .then((scene) => scene.start(stage))
      .catch((e: unknown) => {
        console.error("[landing] the 3D drawing did not start:", e);
        root.classList.add("no-3d");
      });
  };
  if ("requestIdleCallback" in window) requestIdleCallback(start, { timeout: 600 });
  else setTimeout(start, 80);
}
