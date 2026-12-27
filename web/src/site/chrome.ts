// The site's shared frame: the header, the footer's links and the theme script that every page of
// the site but the landing page carries (the forum, the guide, the tutorials, the gallery, the
// converter and the viewers). One source: vite.config.ts puts these into each page's HTML where it
// finds the markers
//
//   <!-- site:theme -->                         the theme, set before the first paint
//   <!-- site:nav guide -->...<!-- /site:nav --> the header; the word names the section the page is in
//                                               (or "none"), and what lies between goes into the
//                                               header's end, before the theme switch (a search, an account)
//   <!-- site:foot -->                          the footer's row of links
//
// so a link added here is added everywhere. No imports: the build's config loads this file as it is.
// The styles are site.css; the theme switch and the phone menu are site.ts.

export type SiteSection = "guide" | "learn" | "gallery" | "convert" | "forum" | "send";

/** The site's sections, in the order the header and the footer list them. */
export const SITE_LINKS: readonly { readonly id: SiteSection; readonly href: string; readonly label: string }[] = [
  { id: "guide", href: "/guide", label: "Guide" },
  { id: "learn", href: "/learn", label: "Tutorials" },
  { id: "gallery", href: "/gallery", label: "Gallery" },
  { id: "convert", href: "/convert", label: "Convert" },
  { id: "forum", href: "/forum", label: "Forum" },
  { id: "send", href: "/send", label: "Send" },
];

/** The editor's address as written in the pages; the server swaps in its own (server/src/template.ts). */
export const APP_HREF = "https://app.rodeo.build/";
const GITHUB = "https://github.com/rodeobuild/rodeo";

const LOGO =
  `<svg class="site-logo-mark" viewBox="0 0 512 512" aria-hidden="true"><ellipse cx="300" cy="212" rx="158" ry="122" transform="rotate(-12 300 212)" fill="none" stroke="currentColor" stroke-width="34" /><rect x="260" y="172" width="80" height="80" rx="11" fill="currentColor" /><path d="M147.2 197.8C87.2 267.8 170 360 104 400S36 440 40 472" fill="none" stroke="currentColor" stroke-width="34" stroke-linecap="round" /><circle cx="147.2" cy="197.8" r="31" fill="currentColor" /></svg>` +
  `<svg class="site-logo-word" viewBox="232 28 588 178" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"><path d="M243 194V150A44 44 0 0 1 287 106" /><circle cx="368" cy="150" r="44" /><circle cx="500" cy="150" r="44" /><path d="M544 40V194" /><path d="M588 150H676A44 44 0 1 0 665.7 178.3" /><circle cx="764" cy="150" r="44" /></svg>`;

const THEME_ICONS =
  `<svg viewBox="0 0 24 24" aria-hidden="true" class="site-sun"><circle cx="12" cy="12" r="4.2" fill="currentColor" /><path stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" /></svg>` +
  `<svg viewBox="0 0 24 24" aria-hidden="true" class="site-moon"><path fill="currentColor" d="M20.2 14.6A8.6 8.6 0 0 1 9.4 3.8a.6.6 0 0 0-.78-.72A9.4 9.4 0 1 0 20.92 15.4a.6.6 0 0 0-.72-.8Z" /></svg>`;

const MENU_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" /></svg>`;

function links(current: SiteSection | null): string {
  return SITE_LINKS.map((l) => `<a href="${l.href}"${l.id === current ? ' aria-current="page"' : ""}>${l.label}</a>`).join("");
}

/**
 * The theme before the first paint: the one chosen on the site before, or the system's. An inline
 * script, so nothing is drawn in the wrong theme first.
 */
export function siteThemeScript(): string {
  return (
    `<script>(function(){var t=null;try{t=localStorage.getItem("rodeo.site.theme")}catch(e){}` +
    `if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";` +
    `document.documentElement.dataset.theme=t})();</script>`
  );
}

/**
 * The header: the logo (to the front page), the site's sections with the current one marked, what
 * the page adds (`slot`), the theme switch, the way into the editor, and on a phone the sections as
 * a menu.
 */
export function siteHeaderHtml(current: SiteSection | null, slot = ""): string {
  return (
    `<a class="site-skip" href="#main">Skip to the page</a>` +
    `<header class="site-nav" id="nav">` +
    `<a class="site-logo" href="/" aria-label="Rodeo, to the front page">${LOGO}</a>` +
    `<nav class="site-links" aria-label="Rodeo">${links(current)}</nav>` +
    `<div class="site-end">` +
    slot.trim() +
    `<button class="site-icon" id="theme" type="button" aria-label="Switch between light and dark" title="Light or dark">${THEME_ICONS}</button>` +
    `<a class="site-btn" data-app href="${APP_HREF}">Open Rodeo</a>` +
    `<details class="site-menu"><summary class="site-icon" aria-label="Menu">${MENU_ICON}</summary>` +
    `<nav class="site-menu-list" aria-label="Rodeo">${links(current)}<a data-app href="${APP_HREF}">Open Rodeo</a></nav></details>` +
    `</div></header>`
  );
}

/** The footer's row of links: the front page, the sections and the source. A page puts its own lines under it. */
export function siteFooterLinksHtml(): string {
  return `<nav class="site-foot-links" aria-label="Rodeo"><a href="/">Rodeo</a>${links(null)}<a href="/blog">Blog</a><a href="/sponsors">Sponsors</a><a href="${GITHUB}">GitHub</a></nav>`;
}

/** A page's HTML with the site's markers filled in. Text with no markers comes back as it is. */
export function fillSiteChrome(html: string): string {
  return html
    .replace(/<!-- site:theme -->/g, siteThemeScript())
    .replace(/<!-- site:nav ([a-z]+) -->([\s\S]*?)<!-- \/site:nav -->/g, (_all, section: string, slot: string) =>
      siteHeaderHtml(SITE_LINKS.some((l) => l.id === section) ? (section as SiteSection) : null, slot),
    )
    .replace(/<!-- site:foot -->/g, siteFooterLinksHtml());
}
