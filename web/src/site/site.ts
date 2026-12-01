// The script every page of the site shares (the header from chrome.ts): the theme switch, and the
// phone menu closing when something else is pressed. A page loads it once, as a module of its own or
// from its own script.

type Theme = "light" | "dark";

function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#f3f3f1" : "#0b0c0e");
  // a page that draws with the theme's colours itself (a 3D view) hears of the change
  document.dispatchEvent(new CustomEvent("rodeo:theme", { detail: theme }));
}

function initTheme(): void {
  applyTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  document.getElementById("theme")?.addEventListener("click", () => {
    const next: Theme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    applyTheme(next);
    try {
      localStorage.setItem("rodeo.site.theme", next);
    } catch {
      // storage blocked: the theme lasts for this visit
    }
  });
}

/** The phone's menu of sections is a <details>: a press outside it, or Escape, closes it. */
function initMenu(): void {
  const menu = document.querySelector<HTMLDetailsElement>("details.site-menu");
  if (!menu) return;
  document.addEventListener("click", (e) => {
    if (menu.open && e.target instanceof Node && !menu.contains(e.target)) menu.open = false;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !menu.open) return;
    menu.open = false;
    menu.querySelector<HTMLElement>("summary")?.focus();
  });
}

let started = false;

/** Starts the shared parts; a second call does nothing. */
export function startSite(): void {
  if (started) return;
  started = true;
  initTheme();
  initMenu();
}

startSite();
