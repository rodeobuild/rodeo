// The landing page in other languages: /de is the site's front page (web/landing.html) with its words
// swapped for German before it is sent. The English page stays at the root. The server swaps the text
// of each element, and the alt, aria-label, title and placeholder attributes, for the word the
// language's words file gives for the English text the page has (web/src/landing/i18n/de.json, one
// file per language). The section scripts say their words from the same file (web/src/landing/i18n/
// say.ts), so the German page is German from its first paint and its scripts' text matches it. The
// head (title, description, Open Graph, the JSON-LD) is the language's own, from the file's "[...]"
// keys. Both pages name each other with hreflang, so every page's head carries the same three links.
//
// A language is one words file and one entry in LANDING_LANGUAGES. The program names (Rodeo,
// Vectorworks, Archicad...) and the header's section links are not translated: no key has them.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { escapeHtml, injectPage, type PageExtras } from "./page.ts";
import { checkedWords } from "./pageLanguages.ts";

export interface LandingLanguage {
  /** the tag the page and its hreflang carry */
  readonly code: string;
  /** the address prefix: the page is at the prefix itself ("/de") */
  readonly prefix: string;
  /** the Open Graph locale (language_TERRITORY) */
  readonly locale: string;
  /** the words file, in landingWordsDir() */
  readonly file: string;
}

export const LANDING_LANGUAGES: readonly LandingLanguage[] = [{ code: "de", prefix: "/de", locale: "de_DE", file: "de.json" }];

const LICENCE = "https://www.gnu.org/licenses/agpl-3.0.html";
const GITHUB = "https://github.com/rodeobuild/rodeo";
const NPM = "https://www.npmjs.com/package/@rodeo.build/cli";

/** Where the words files are: LANDING_WORDS_DIR, else web/src/landing/i18n beside the server (the Docker image copies it there). */
export function landingWordsDir(): string {
  return process.env.LANDING_WORDS_DIR ?? fileURLToPath(new URL("../../web/src/landing/i18n/", import.meta.url));
}

const wordsCache = new Map<string, ReadonlyMap<string, string>>();

/** A language's words, read once: a translation that can't stand for its English (its {n}s or code spans differ) is left out. */
export function landingWords(lang: LandingLanguage): ReadonlyMap<string, string> {
  const cached = wordsCache.get(lang.code);
  if (cached) return cached;
  let words = new Map<string, string>();
  try {
    const raw = JSON.parse(readFileSync(join(landingWordsDir(), lang.file), "utf8")) as Record<string, unknown>;
    const checked = checkedWords(raw);
    words = checked.words;
    if (checked.refused.length) console.warn(`[landing] ${lang.code}: ${checked.refused.length} translations not used, e.g. ${checked.refused[0]}`);
  } catch (err) {
    console.warn(`[landing] ${lang.code} words not read: ${err instanceof Error ? err.message : String(err)}`);
  }
  wordsCache.set(lang.code, words);
  return words;
}

/** Whether a path is a landing page's address in another language ("/de", or "/de/" which redirects to it). */
export function isLandingPath(path: string): boolean {
  return LANDING_LANGUAGES.some((l) => path === l.prefix || path === `${l.prefix}/`);
}

/** The landing page's address in a language, on the site (PUBLIC_URL). */
function addressOf(publicUrl: string, lang: LandingLanguage | null): string {
  return lang ? `${publicUrl}${lang.prefix}` : `${publicUrl}/`;
}

/** The three hreflang links every landing page carries: English at the root (and x-default), each other language at its prefix. */
export function hreflangTags(publicUrl: string): string[] {
  return [
    `<link rel="alternate" hreflang="en" href="${escapeHtml(addressOf(publicUrl, null))}" />`,
    ...LANDING_LANGUAGES.map((l) => `<link rel="alternate" hreflang="${escapeHtml(l.code)}" href="${escapeHtml(addressOf(publicUrl, l))}" />`),
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(addressOf(publicUrl, null))}" />`,
  ];
}

/** Text as JSON inside a script tag: < > & are written as escapes, so the script cannot end early. */
function jsonForScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

/**
 * Swaps the page's words for the language's. Text is matched whole (trimmed) against the words, so a
 * sentence the file does not name stays as it is. The header's section links are not in the file, so
 * they stay as they are, as on every site page; the converter's links in the body go to the
 * language's pages (/de/convert, /de/viewer) where they exist.
 */
export function translateLanding(html: string, lang: LandingLanguage, words: ReadonlyMap<string, string>): string {
  // the language of the page, and the footer's link to the other language (English on the German page)
  let whole = html.replace(/<html lang="en">/, `<html lang="${escapeHtml(lang.code)}">`);
  whole = whole.replace('<a href="/de" lang="de" hreflang="de">Deutsch</a>', '<a href="/" lang="en" hreflang="en">English</a>');
  // the header (its section links, the logo's label) stays as it is on every site page; only the page after it is translated
  const end = whole.indexOf("</header>");
  if (end < 0) return translateBody(whole, lang, words);
  const cut = end + "</header>".length;
  return whole.slice(0, cut) + translateBody(whole.slice(cut), lang, words);
}

function translateBody(text: string, lang: LandingLanguage, words: ReadonlyMap<string, string>): string {
  let out = text;

  // the attributes a visitor or a screen reader reads
  out = out.replace(/(\s)(alt|aria-label|title|placeholder)="([^"]*)"/g, (m, sp: string, attr: string, value: string) => {
    const word = words.get(value);
    return word === undefined ? m : `${sp}${attr}="${word}"`;
  });

  // the text between tags: the whole text, with the spaces around it kept
  out = out.replace(/>([^<>]+)</g, (m, text: string) => {
    const core = text.trim();
    const word = core === "" ? undefined : words.get(core);
    if (word === undefined) return m;
    const lead = /^\s*/.exec(text)?.[0] ?? "";
    const trail = /\s*$/.exec(text)?.[0] ?? "";
    return `>${lead}${word}${trail}<`;
  });

  // the converter's and viewer's pages in the language
  return out.replace(/href="\/(convert|viewer)(\/[^"]*)?"/g, (_m, section: string, rest: string | undefined) => `href="${lang.prefix}/${section}${rest ?? ""}"`);
}

/** The German head: the language's title, description and Open Graph and Twitter tags, its JSON-LD, the hreflang links and the editor's address. */
function headFor(publicUrl: string, lang: LandingLanguage, words: ReadonlyMap<string, string>, appUrl: string): PageExtras {
  const title = words.get("[title]") ?? "";
  const description = words.get("[description]") ?? "";
  const alt = words.get("[image alt]") ?? "";
  const home = addressOf(publicUrl, lang);
  const image = `${publicUrl}/og/rodeo.png`;
  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", "@id": `${publicUrl}/#website`, name: "Rodeo", url: home, inLanguage: lang.code, publisher: { "@id": `${publicUrl}/#organization` } },
      {
        "@type": "SoftwareApplication",
        "@id": `${publicUrl}/#app`,
        name: "Rodeo",
        url: home,
        description,
        inLanguage: lang.code,
        applicationCategory: "DesignApplication",
        operatingSystem: "Web browser, Windows, macOS, Linux",
        offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
        isAccessibleForFree: true,
        license: LICENCE,
        installUrl: appUrl,
        publisher: { "@id": `${publicUrl}/#organization` },
        sameAs: [GITHUB, NPM],
      },
    ],
  };
  const tags = [
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<link rel="canonical" href="${escapeHtml(home)}">`,
    ...hreflangTags(publicUrl),
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Rodeo">`,
    `<meta property="og:locale" content="${escapeHtml(lang.locale)}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${escapeHtml(home)}">`,
    `<meta property="og:image" content="${escapeHtml(image)}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${escapeHtml(alt)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escapeHtml(title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(description)}">`,
    `<meta name="twitter:image" content="${escapeHtml(image)}">`,
    `<script type="application/ld+json">${jsonForScript(graph)}</script>`,
    `<meta name="rodeo-app" content="${escapeHtml(appUrl)}">`,
  ];
  return { title, head: tags.join("\n") };
}

/**
 * The landing page in a language, as it is sent: the template (web/landing.html, as the build has
 * it) with its words and head. Pure apart from reading the words file once.
 */
export function landingPageFor(template: string, lang: LandingLanguage, publicUrl: string, appUrl: string): string {
  const words = landingWords(lang);
  return injectPage(translateLanding(template, lang, words), headFor(publicUrl, lang, words, appUrl));
}

/**
 * The front page's entry in the pages sitemap, with its other languages as alternates (xhtml:link), so
 * /de is listed beside / rather than as a second <url>. The sitemap's <url> count is checked by seo-test.
 */
export function landingSitemapUrls(publicUrl: string): string[] {
  const alternates = [
    `    <xhtml:link rel="alternate" hreflang="en" href="${escapeHtml(addressOf(publicUrl, null))}"/>`,
    ...LANDING_LANGUAGES.map((l) => `    <xhtml:link rel="alternate" hreflang="${escapeHtml(l.code)}" href="${escapeHtml(addressOf(publicUrl, l))}"/>`),
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeHtml(addressOf(publicUrl, null))}"/>`,
  ];
  return [[`  <url><loc>${escapeHtml(addressOf(publicUrl, null))}</loc>`, ...alternates, `  </url>`].join("\n")];
}
