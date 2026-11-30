// The Learn section on the site (rodeo.build/learn): short step-by-step tutorials with pictures. Each file in
// docs/learn that starts with front matter holding a title is a tutorial (docs/learn/WRITING.md has none, so it
// is skipped). Each tutorial is rendered once, when first asked for, into the template web/learn.html with its
// title, description, canonical address, pictures, steps as structured data, related links and previous and next
// links filled in. The index lists them by area. Two JSON routes serve the same tutorials to Rodeo's AI and its
// in-app help: a search, and the full list.

import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Context, Hono } from "hono";
import { config } from "./config.ts";
import { env } from "./env.ts";
import { describe, fillBlock, scriptJson } from "./guide.ts";
import { escapeHtml, type Heading, renderMarkdown } from "./markdown.ts";

const LEARN_NAME = "Rodeo tutorials";
const INDEX_TITLE = "Rodeo tutorials: short step-by-step guides with pictures";
const INDEX_DESCRIPTION =
  "Short tutorials that show how to do one thing in Rodeo, the drawing and 3D modelling app. Each step has a picture taken from the editor.";
const EDIT_BASE = "https://github.com/rodeobuild/rodeo/blob/main/docs/learn/";
/** the most characters of a tutorial's text the search returns */
const TEXT_MAX = 6000;
/** the longest search the server reads, and the default and most results a search gives */
const QUERY_MAX = 200;
const RESULTS_DEFAULT = 3;
const RESULTS_MAX = 8;
/** the picture files the server serves: a lower-case name, a dash or digit, and webp, png or jpg */
const PICTURE_NAME = /^[a-z0-9][a-z0-9-]*\.(webp|png|jpg)$/;
const PICTURE_TYPES = new Map([
  ["webp", "image/webp"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
]);
/** the areas, in the order docs/learn/WRITING.md gives them; an area with no tutorials is not shown */
const AREAS: readonly [string, string][] = [
  ["getting-started", "Getting started"],
  ["files", "Files"],
  ["workspace", "Workspace"],
  ["drawing", "Drawing"],
  ["editing", "Editing"],
  ["text-dimensions", "Text and dimensions"],
  ["layers-classes", "Layers and classes"],
  ["symbols-resources", "Symbols and resources"],
  ["3d-modelling", "3D modelling"],
  ["rendering", "Rendering"],
  ["architecture", "Architecture"],
  ["site", "Site"],
  ["studies", "Studies"],
  ["interiors", "Interiors"],
  ["mep", "MEP and building services"],
  ["detailing-machine", "Detailing and machine parts"],
  ["stage", "Stage and lighting"],
  ["connectcad", "ConnectCAD"],
  ["sheets-publishing", "Sheets and publishing"],
  ["import-export", "Import and export"],
  ["data-reports", "Data and reports"],
  ["scripting-plugins", "Scripts and plug-ins"],
  ["collaboration-cloud", "Collaboration and cloud"],
  ["ai-agents", "AI agents"],
  ["coming-from", "Coming from another app"],
];
/** the name a tutorial with no area, or an area not listed above, is grouped under */
const OTHER_AREA = "other";
const KIND_LABELS = new Map([
  ["mini", "Mini"],
  ["how-to", "How-to"],
  ["tutorial", "Tutorial"],
  ["concept", "Concept"],
]);
/** the kinds a step-by-step guide is marked up as; a concept is an article */
const HOWTO_KINDS = new Set(["mini", "how-to", "tutorial"]);
const PICTURE_LINE = /^\s*!\[[^\]]*\]\([^)]*\)\s*$/;

/** The words a tutorial is searched by, lower case, one list per field. */
interface TutorialWords {
  readonly title: readonly string[];
  readonly keywords: readonly string[];
  readonly menu: readonly string[];
  readonly summary: readonly string[];
  readonly body: readonly string[];
}

/** One step of the numbered list under "## Steps": its text as plain words, and its picture's address if it has one. */
export interface Step {
  readonly text: string;
  readonly picture: string | null;
}

/** One tutorial, rendered. */
export interface Tutorial {
  /** the lower-case name without .md, which is also its address */
  readonly slug: string;
  /** the file's name in the repository, as the edit link names it */
  readonly file: string;
  /** the address on the site: /learn/<slug> */
  readonly path: string;
  readonly title: string;
  readonly summary: string;
  readonly kind: string;
  readonly area: string;
  readonly level: string;
  readonly time: string;
  readonly menu: string;
  readonly tool: string;
  readonly keywords: readonly string[];
  /** the slugs named under related, as written (only the ones that exist are linked) */
  readonly related: readonly string[];
  /** the rendered article, without its title (the page gives that) */
  readonly html: string;
  readonly headings: readonly Heading[];
  readonly steps: readonly Step[];
  /** the addresses of the pictures in the article, in order, as the site serves them */
  readonly pictures: readonly string[];
  /** the article's markdown without its picture lines: what the AI reads */
  readonly text: string;
  readonly words: TutorialWords;
}

/** One area of the index: its id (the index's anchor), its heading, and its tutorials by title. */
export interface LearnArea {
  readonly id: string;
  readonly title: string;
  readonly tutorials: readonly Tutorial[];
}

/** Every tutorial: by slug, the index's areas, and all of them in the index's order. */
export interface Learn {
  readonly tutorials: ReadonlyMap<string, Tutorial>;
  readonly areas: readonly LearnArea[];
  readonly ordered: readonly Tutorial[];
}

/** One search result, as the search route answers it. */
export interface SearchResult {
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly kind: string;
  readonly area: string;
  readonly url: string;
  readonly menu: string | null;
  readonly tool: string | null;
  readonly text: string;
}

/** A page's front matter: its key and value lines (keys lower case, values unquoted), and the markdown after it. */
export interface FrontMatter {
  readonly fields: ReadonlyMap<string, string>;
  readonly body: string;
}

/** The front matter at the top of a file (between two --- lines), or null when the file starts without it. */
export function frontMatter(source: string): FrontMatter | null {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") return null;
  const end = lines.findIndex((line, k) => k > 0 && line.trim() === "---");
  if (end < 0) return null;
  const fields = new Map<string, string>();
  for (const line of lines.slice(1, end)) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line.trim());
    if (m) fields.set(m[1].toLowerCase(), unquote(m[2].trim()));
  }
  return { fields, body: lines.slice(end + 1).join("\n") };
}

/** A value without the quotes around it, when it has them. */
function unquote(v: string): string {
  return v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) ? v.slice(1, -1) : v;
}

/** A comma-separated list field, as lower-case words; empty when the field is missing. */
function listOf(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s !== "");
}

/** Where a picture written as img/<file> is served: /learn/img/<file>. Other addresses are left as they are. */
export function pictureSrc(src: string): string {
  return src.startsWith("img/") ? `/learn/${src}` : src;
}

/** The picture addresses in a piece of markdown, in order. */
function pictureSrcs(md: string): string[] {
  return [...md.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => pictureSrc(m[1]));
}

/** The markdown without its picture lines. */
function withoutPictures(md: string): string {
  return md
    .split("\n")
    .filter((line) => !PICTURE_LINE.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The lower-case words in a text, for the search. */
function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * The steps under "## Steps": each item of the numbered list is one step, its text as plain words (its first
 * paragraph) and the first picture under it. Lines indented under an item belong to it.
 */
function stepsOf(body: string): Step[] {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const start = lines.findIndex((line) => /^## Steps\s*$/.test(line));
  if (start < 0) return [];
  const items: string[][] = [];
  for (let i = start + 1; i < lines.length && !/^#{1,6}\s/.test(lines[i]); i++) {
    const line = lines[i];
    const item = /^\d+\.\s+(.*)$/.exec(line);
    if (item) {
      items.push([item[1]]);
    } else if (items.length > 0 && (line.trim() === "" || /^\s/.test(line))) {
      items[items.length - 1].push(line.replace(/^ {1,4}/, ""));
    }
  }
  return items.map((item) => {
    const md = item.join("\n");
    const text = renderMarkdown(withoutPictures(md), { pagePath: "/learn" }).firstParagraph.replace(/\s+/g, " ").trim();
    return { text, picture: pictureSrcs(md)[0] ?? null };
  });
}

/** One tutorial from its file, or null when the file is not one (no front matter, or no title). */
function tutorialFrom(file: string, source: string): Tutorial | null {
  const fm = frontMatter(source);
  const title = fm?.fields.get("title");
  if (!fm || !title) return null;
  const slug = file.replace(/\.md$/i, "").toLowerCase();
  const path = `/learn/${slug}`;
  const rendered = renderMarkdown(fm.body, { pagePath: path, imageSrc: pictureSrc });
  const get = (name: string): string => fm.fields.get(name) ?? "";
  const keywords = listOf(fm.fields.get("keywords"));
  const text = withoutPictures(fm.body);
  const menu = get("menu");
  const tool = get("tool");
  return {
    slug,
    file,
    path,
    title,
    summary: get("summary"),
    kind: get("kind").toLowerCase(),
    area: get("area").toLowerCase() || OTHER_AREA,
    level: get("level"),
    time: get("time"),
    menu,
    tool,
    keywords,
    related: listOf(fm.fields.get("related")),
    html: rendered.html,
    headings: rendered.headings,
    steps: stepsOf(fm.body),
    pictures: pictureSrcs(fm.body),
    text,
    words: {
      title: wordsOf(title),
      keywords: wordsOf(keywords.join(" ")),
      menu: wordsOf(`${menu} ${tool}`),
      summary: wordsOf(get("summary")),
      body: wordsOf(text),
    },
  };
}

/** A group's heading: the listed name, or the area's id made into words. */
function areaTitle(id: string): string {
  if (id === OTHER_AREA) return "More tutorials";
  return AREAS.find(([known]) => known === id)?.[1] ?? id.replace(/-/g, " ").replace(/^\w/, (ch) => ch.toUpperCase());
}

/**
 * The tutorials from the sources (file name to markdown). Files without a title in their front matter
 * are left out. The areas run in WRITING.md's order, then any other areas by name; each area's tutorials
 * run by title.
 */
export function buildLearn(sources: ReadonlyMap<string, string>): Learn {
  const tutorials = new Map<string, Tutorial>();
  for (const [file, source] of sources) {
    if (!/\.md$/i.test(file)) continue;
    const t = tutorialFrom(file, source);
    if (t) tutorials.set(t.slug, t);
  }
  const byArea = new Map<string, Tutorial[]>();
  for (const t of tutorials.values()) byArea.set(t.area, [...(byArea.get(t.area) ?? []), t]);
  const known = AREAS.map(([id]) => id);
  const ids = [
    ...known.filter((id) => byArea.has(id)),
    ...[...byArea.keys()].filter((id) => !known.includes(id)).sort(),
  ];
  const areas: LearnArea[] = ids.map((id) => ({
    id,
    title: areaTitle(id),
    tutorials: [...(byArea.get(id) ?? [])].sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0)),
  }));
  return { tutorials, areas, ordered: areas.flatMap((a) => a.tutorials) };
}

/** Words a question carries that say nothing of what it is about; a query made only of these keeps them. */
const STOP_WORDS = new Set(
  "a an and are as at be by can could do does for from how i in into is it its me my of on or should that the there this to use using want what when where which with you your rodeo".split(" "),
);

/** How many tutorials each word is in (any field), counted once for a set of tutorials. */
const wordCounts = new WeakMap<Learn, Map<string, number>>();

function countsOf(learn: Learn): Map<string, number> {
  let counts = wordCounts.get(learn);
  if (!counts) {
    counts = new Map();
    for (const t of learn.ordered) {
      const all = new Set([...t.words.title, ...t.words.keywords, ...t.words.menu, ...t.words.summary, ...t.words.body]);
      for (const w of all) counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    wordCounts.set(learn, counts);
  }
  return counts;
}

/**
 * A search's score for one tutorial. Each query word found in a field adds that field's weight (the whole
 * word counts in full, the start of a longer word for less), times how rare the word is among the tutorials:
 * "rectangle" says more than "draw". A tutorial that has every word of the query scores half as much again.
 */
/** Words people type for what a tutorial's title says in another word: a variant counts for most of the word itself. */
const SYNONYMS: ReadonlyMap<string, readonly string[]> = new Map([
  ["add", ["place", "insert"]],
  ["insert", ["place"]],
  ["put", ["place"]],
  ["print", ["publish"]],
  ["delete", ["remove"]],
  ["erase", ["delete"]],
  ["flip", ["mirror"]],
]);

function scoreOf(t: Tutorial, words: readonly string[], rarity: (word: string) => number): number {
  const fields: [readonly string[], number][] = [
    [t.words.title, 8],
    [t.words.keywords, 6],
    [t.words.menu, 5],
    [t.words.summary, 3],
    [t.words.body, 1],
  ];
  let score = 0;
  let found = 0;
  for (const word of words) {
    let best = 0;
    for (const variant of [word, ...(SYNONYMS.get(word) ?? [])]) {
      const share = variant === word ? 1 : 0.8;
      for (const [list, weight] of fields) {
        const hit = list.includes(variant) ? 1 : variant.length >= 3 && list.some((w) => w.startsWith(variant)) ? 0.6 : 0;
        if (hit === 0) continue;
        score += weight * hit * share * rarity(variant);
        best = Math.max(best, hit);
      }
    }
    if (best > 0) found++;
  }
  return found === words.length && words.length > 1 ? score * 1.5 : score;
}

/**
 * The tutorials that match a search, best first: only those with a score above zero, at most `limit`.
 * The query's words are the words of two or more letters, less the small words of a question ("how do I");
 * an empty query finds nothing.
 */
export function searchLearn(learn: Learn, query: string, limit: number, publicUrl: string): SearchResult[] {
  const all = [...new Set(wordsOf(query).filter((w) => w.length >= 2))];
  const telling = all.filter((w) => !STOP_WORDS.has(w));
  const words = telling.length > 0 ? telling : all;
  if (words.length === 0) return [];
  const counts = countsOf(learn);
  const total = Math.max(1, learn.ordered.length);
  const rarity = (word: string): number => 1 + Math.log(total / (1 + (counts.get(word) ?? 0)) + 1);
  const scored = learn.ordered
    .map((t, at) => ({ t, at, score: scoreOf(t, words, rarity) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .slice(0, Math.max(0, limit));
  return scored.map(({ t }) => ({
    slug: t.slug,
    title: t.title,
    summary: t.summary,
    kind: t.kind,
    area: t.area,
    url: `${publicUrl}${t.path}`,
    menu: t.menu || null,
    tool: t.tool || null,
    text: t.text.slice(0, TEXT_MAX),
  }));
}

/** The full list for the index route: every tutorial in the index's order. */
export function learnIndexJson(learn: Learn, publicUrl: string) {
  return {
    tutorials: learn.ordered.map((t) => ({
      slug: t.slug,
      title: t.title,
      summary: t.summary,
      kind: t.kind,
      area: t.area,
      url: `${publicUrl}${t.path}`,
    })),
  };
}

/** The sitemap: the index and every tutorial, in the index's order. */
export function learnSitemapXml(learn: Learn, publicUrl: string): string {
  const urls = [`${publicUrl}/learn`, ...learn.ordered.map((t) => `${publicUrl}${t.path}`)].map(
    (loc) => `  <url><loc>${escapeHtml(loc)}</loc></url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

/** Whether a name is a picture the server may serve: a lower-case name, no folders, and webp, png or jpg. */
export function isPictureName(name: string): boolean {
  return PICTURE_NAME.test(name);
}

/** The folder of the tutorials: LEARN_DIR, or docs/learn in the repository (the Docker image copies it there). */
export function learnDir(): string {
  return resolve(env("LEARN_DIR") ?? join(import.meta.dirname, "../../docs/learn"));
}

/** The tutorials, read and rendered on first use, then kept in memory; null when the folder cannot be read. */
let loaded: Learn | null = null;

export async function loadLearn(): Promise<Learn | null> {
  if (loaded) return loaded;
  const dir = learnDir();
  try {
    const sources = new Map<string, string>();
    for (const name of await readdir(dir)) {
      if (/\.md$/i.test(name)) sources.set(name, await readFile(join(dir, name), "utf8"));
    }
    loaded = buildLearn(sources);
    return loaded;
  } catch (err) {
    console.error(`[learn] could not read the tutorials in ${dir}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** The page's template, kept after the first read; a build that lacks it is asked again next time. */
let template: string | null = null;

async function loadTemplate(): Promise<string | null> {
  if (template === null) {
    template = await readFile(join(config.webDist, "learn.html"), "utf8").catch(() => null);
  }
  return template;
}

/** The text of a meta tag's content, escaped. */
function meta(name: string, value: string, attr = "name"): string {
  return `<meta ${attr}="${name}" content="${escapeHtml(value)}" />`;
}

/**
 * The JSON-LD of a tutorial (or of the index, null): a HowTo for a step-by-step kind, an Article for a
 * concept, and the breadcrumb trail. The index has the trail only.
 */
function structuredData(t: Tutorial | null, publicUrl: string): unknown {
  const crumbs: [string, string][] = [
    ["Rodeo", `${publicUrl}/`],
    ["Tutorials", `${publicUrl}/learn`],
  ];
  if (t) {
    crumbs.push([areaTitle(t.area), `${publicUrl}/learn#${t.area}`], [t.title, `${publicUrl}${t.path}`]);
  }
  const trail = { "@type": "BreadcrumbList", itemListElement: crumbs.map(([name, item], k) => ({ "@type": "ListItem", position: k + 1, name, item })) };
  if (!t) return { "@context": "https://schema.org", "@graph": [trail] };
  const url = `${publicUrl}${t.path}`;
  const pictures = t.pictures.map((p) => `${publicUrl}${p}`);
  const publisher = { "@type": "Organization", name: "Rodeo", url: publicUrl };
  const base = { name: t.title, headline: t.title, description: t.summary, url, inLanguage: "en", publisher, ...(pictures[0] ? { image: pictures[0] } : {}) };
  const minutes = /^(\d+)\s*min(?:ute)?s?$/i.exec(t.time.trim());
  if (HOWTO_KINDS.has(t.kind)) {
    const howTo = {
      "@type": "HowTo",
      ...base,
      ...(minutes ? { totalTime: `PT${minutes[1]}M` } : {}),
      step: t.steps.map((s) => ({ "@type": "HowToStep", text: s.text, ...(s.picture ? { image: `${publicUrl}${s.picture}` } : {}) })),
    };
    return { "@context": "https://schema.org", "@graph": [howTo, trail] };
  }
  if (t.kind === "concept") {
    return { "@context": "https://schema.org", "@graph": [{ "@type": "Article", ...base }, trail] };
  }
  return { "@context": "https://schema.org", "@graph": [trail] };
}

/** The page's head: title, description, canonical address, Open Graph, Twitter card and JSON-LD. */
function headBlock(tutorial: Tutorial | null, publicUrl: string): string {
  const url = `${publicUrl}${tutorial ? tutorial.path : "/learn"}`;
  const title = tutorial ? `${tutorial.title} | ${LEARN_NAME}` : INDEX_TITLE;
  const description = tutorial ? describe(tutorial.summary || tutorial.title) : INDEX_DESCRIPTION;
  const image = tutorial?.pictures[0] ? `${publicUrl}${tutorial.pictures[0]}` : `${publicUrl}/og/rodeo.png`;
  const graph = structuredData(tutorial, publicUrl);
  return [
    `<title>${escapeHtml(title)}</title>`,
    meta("description", description),
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
    `<meta property="og:type" content="${tutorial ? "article" : "website"}" />`,
    `<meta property="og:site_name" content="Rodeo" />`,
    meta("og:title", title, "property"),
    meta("og:description", description, "property"),
    meta("og:url", url, "property"),
    meta("og:image", image, "property"),
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<script type="application/ld+json">${scriptJson(graph)}</script>`,
  ].join("\n    ");
}

/** The sidebar: the index, then the areas, each linking to its section of the index. The area of the page open is marked. */
function navBlock(learn: Learn, current: Tutorial | null, onIndex: boolean): string {
  const home = `<ul class="g-nav-home"><li><a href="/learn"${onIndex ? ' aria-current="page"' : ""}>All tutorials</a></li></ul>`;
  const areas = learn.areas
    .map((a) => `<li><a href="${escapeHtml(`/learn#${a.id}`)}"${current?.area === a.id ? ' class="l-current"' : ""}>${escapeHtml(a.title)}</a></li>`)
    .join("");
  const list = `${home}<p class="g-nav-title">Areas</p><ul>${areas}</ul>`;
  return (
    `<details class="g-menu"><summary>Tutorial areas</summary><nav aria-label="Tutorial areas">${list}</nav></details>` +
    `<nav class="g-side" aria-label="Tutorial areas">${list}</nav>`
  );
}

/** The facts line under a tutorial's title: its kind, level, time, and the menu path or tool it is about. */
function factsBlock(t: Tutorial): string {
  const facts: string[] = [];
  if (t.kind) facts.push(`<span class="l-tag">${escapeHtml(KIND_LABELS.get(t.kind) ?? t.kind)}</span>`);
  if (t.level) facts.push(`<span>${escapeHtml(t.level.charAt(0).toUpperCase() + t.level.slice(1))}</span>`);
  if (t.time) facts.push(`<span>${escapeHtml(t.time)}</span>`);
  if (t.menu) facts.push(`<span>Menu: <span class="l-path">${escapeHtml(t.menu)}</span></span>`);
  if (t.tool) facts.push(`<span>Tool: <span class="l-path">${escapeHtml(t.tool)}</span></span>`);
  return facts.length > 0 ? `<p class="l-facts">${facts.join("")}</p>` : "";
}

/** The related tutorials that exist (and are not this one), as a list. */
function relatedBlock(t: Tutorial, learn: Learn): string {
  const items = t.related.flatMap((slug) => {
    const r = learn.tutorials.get(slug);
    return r && r.slug !== t.slug ? [`<li><a href="${escapeHtml(r.path)}">${escapeHtml(r.title)}</a></li>`] : [];
  });
  if (items.length === 0) return "";
  return `<section class="l-related" aria-labelledby="l-related-title"><h2 id="l-related-title">Related</h2><ul>${items.join("")}</ul></section>`;
}

/** A tutorial's article: its title, summary and facts, the rendered steps and tips, and the related list. */
function tutorialBody(t: Tutorial, learn: Learn): string {
  const header = `<header class="l-head"><h1>${escapeHtml(t.title)}</h1><p class="l-lead">${escapeHtml(t.summary)}</p>${factsBlock(t)}</header>`;
  return `<article class="g-article l-article">${header}${t.html}${relatedBlock(t, learn)}</article>`;
}

/** One tutorial as a card on the index: its title, summary, and kind and time. */
function cardHtml(t: Tutorial): string {
  const tags = [t.kind ? `<span class="l-tag">${escapeHtml(KIND_LABELS.get(t.kind) ?? t.kind)}</span>` : "", t.time ? `<span>${escapeHtml(t.time)}</span>` : ""];
  // the card's picture is the tutorial's last one, which shows the result; its words are what the filter box searches
  const last = t.pictures[t.pictures.length - 1];
  const picture = last ? `<img class="l-card-pic" src="${escapeHtml(last)}" alt="" loading="lazy" decoding="async" />` : "";
  const find = [t.title, t.summary, t.keywords.join(" "), t.menu, t.tool].join(" ").toLowerCase();
  return (
    `<li data-find="${escapeHtml(find)}"><a class="l-card" href="${escapeHtml(t.path)}">${picture}` +
    `<span class="l-card-title">${escapeHtml(t.title)}</span>` +
    `<span class="l-card-summary">${escapeHtml(t.summary)}</span>` +
    `<span class="l-card-meta">${tags.join("")}</span></a></li>`
  );
}

/** The index: a short introduction, then the tutorials by area. */
function indexBody(learn: Learn): string {
  const intro =
    "Short tutorials that show how to do one thing in Rodeo, with a picture of each step taken from the editor. " +
    'Pick an area below. For what each part of Rodeo does, the <a href="/guide">user guide</a> is the reference.';
  const areas = learn.areas
    .map(
      (a) =>
        `<section class="l-area" id="${escapeHtml(a.id)}"><details class="l-fold"><summary><h2>${escapeHtml(a.title)}</h2><span class="l-count" data-total="${a.tutorials.length}">${a.tutorials.length}</span></summary>` +
        `<ul class="l-cards">${a.tutorials.map(cardHtml).join("")}</ul></details></section>`,
    )
    .join("");
  const none = learn.areas.length === 0 ? "<p>There are no tutorials yet.</p>" : "";
  // the filter box narrows the cards as words are typed (the page's own small script, in learn.html)
  const filter = learn.ordered.length > 6
    ? '<p class="l-filter"><input type="search" id="l-filter" placeholder="Find a tutorial" aria-label="Find a tutorial" autocomplete="off" /><span class="l-filter-none" hidden>No tutorial matches. Try other words.</span></p>'
    : "";
  return `<article class="g-article l-index"><header class="l-head"><h1>Learn Rodeo</h1><p class="l-lead">${intro}</p>${filter}</header>${areas}${none}</article>`;
}

/** The previous and next tutorials in the page's area. */
function pagerBlock(learn: Learn, t: Tutorial): string {
  const area = learn.areas.find((a) => a.id === t.area);
  const at = area ? area.tutorials.findIndex((x) => x.slug === t.slug) : -1;
  if (!area || at < 0) return "";
  const prev = at > 0 ? area.tutorials[at - 1] : null;
  const next = at < area.tutorials.length - 1 ? area.tutorials[at + 1] : null;
  if (!prev && !next) return "";
  const link = (cls: string, label: string, to: Tutorial): string => `<a class="${cls}" href="${escapeHtml(to.path)}"><span>${label}</span>${escapeHtml(to.title)}</a>`;
  return (
    `<nav class="g-pager" aria-label="Previous and next tutorials in this area">` +
    (prev ? link("g-pager-prev", "Previous", prev) : "") +
    (next ? link("g-pager-next", "Next", next) : "") +
    `</nav>`
  );
}

/** The "On this page" list of a tutorial's sections (its h2s). */
function tocBlock(t: Tutorial): string {
  const sections = t.headings.filter((h) => h.level === 2);
  if (sections.length === 0) return "";
  const items = sections.map((h) => `<li><a href="${escapeHtml(`${t.path}#${h.id}`)}">${escapeHtml(h.text)}</a></li>`).join("");
  return `<aside class="g-toc" aria-labelledby="g-toc-title"><p class="g-toc-title" id="g-toc-title">On this page</p><ul>${items}</ul></aside>`;
}

/** The foot: the edit link for a tutorial, and the licence and trademark line. */
function footBlock(t: Tutorial | null): string {
  const edit = t ? `<p>Found a mistake or something missing? <a href="${escapeHtml(EDIT_BASE + t.file)}">Edit this page on GitHub</a>.</p>` : "";
  return (
    edit +
    `<p>Rodeo is free and open source under the AGPL-3.0 licence. Vectorworks is a trademark of Vectorworks, Inc., ` +
    `and the other products named in these tutorials are trademarks of their owners. Rodeo is not affiliated with any of them.</p>`
  );
}

/** A tutorial page, or the index (tutorial null), as HTML: the template with the page's blocks filled in. */
export function renderLearnPage(template: string, learn: Learn, tutorial: Tutorial | null, publicUrl: string): string {
  let html = fillBlock(template, "learn:head", headBlock(tutorial, publicUrl));
  html = fillBlock(html, "learn:nav", navBlock(learn, tutorial, tutorial === null));
  html = fillBlock(html, "learn:body", tutorial ? tutorialBody(tutorial, learn) : indexBody(learn));
  html = fillBlock(html, "learn:pager", tutorial ? pagerBlock(learn, tutorial) : "");
  html = fillBlock(html, "learn:toc", tutorial ? tocBlock(tutorial) : "");
  html = fillBlock(html, "learn:foot", footBlock(tutorial));
  return html;
}

/** The page for an address with no tutorial: the same frame, the sidebar, and a note that links back. */
export function renderMissingLearnPage(template: string, learn: Learn): string {
  const head = [
    `<title>Tutorial not found | ${LEARN_NAME}</title>`,
    `<meta name="description" content="There is no tutorial at this address. Pick one from the list." />`,
    `<meta name="robots" content="noindex" />`,
  ].join("\n    ");
  const body = `<article class="g-article"><h1>This tutorial is not here</h1><p>Pick a tutorial from the list, or start at the <a href="/learn">tutorials</a>.</p></article>`;
  let html = fillBlock(template, "learn:head", head);
  html = fillBlock(html, "learn:nav", navBlock(learn, null, false));
  html = fillBlock(html, "learn:body", body);
  html = fillBlock(html, "learn:pager", "");
  html = fillBlock(html, "learn:toc", "");
  html = fillBlock(html, "learn:foot", footBlock(null));
  return html;
}

/** Sends a tutorial page, the index, or the missing-page note (page null). */
async function servePage(c: Context, learn: Learn, page: Tutorial | "index" | null): Promise<Response> {
  const html = await loadTemplate();
  if (html === null) {
    c.header("Cache-Control", "no-store");
    return c.text("The tutorial page is not built on this server (web/dist/learn.html is missing).", 404);
  }
  c.header("Content-Type", "text/html; charset=utf-8");
  c.header("Cache-Control", page ? "public, max-age=300" : "no-store");
  c.header("Content-Security-Policy", "frame-ancestors 'self'");
  c.header("X-Frame-Options", "SAMEORIGIN");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  // the service worker keeps the editor's shell from a navigation's answer; a tutorial page is not the shell
  c.header("X-Openvwx-Page", "learn");
  if (page === null) {
    c.status(404);
    return c.body(renderMissingLearnPage(html, learn));
  }
  return c.body(renderLearnPage(html, learn, page === "index" ? null : page, config.publicUrl));
}

/** The search's result count from its limit parameter: a whole number from 1 to 8, else the default. */
function limitOf(raw: string | undefined): number {
  const n = Number(raw);
  if (raw === undefined || !Number.isInteger(n) || n < 1) return RESULTS_DEFAULT;
  return Math.min(n, RESULTS_MAX);
}

/** Adds the tutorials' routes. They go before the editor's catch-all (registerStatic), so they answer first. */
export function registerLearn(app: Hono): void {
  app.get("/sitemap-learn.xml", async (c) => {
    const learn = await loadLearn();
    if (!learn) return c.text("The tutorials are not in this build (docs/learn is missing).", 404);
    c.header("Content-Type", "application/xml; charset=utf-8");
    c.header("Cache-Control", "public, max-age=86400");
    return c.body(learnSitemapXml(learn, config.publicUrl));
  });
  app.get("/learn.html", (c) => c.redirect("/learn", 301));
  app.get("/learn/", (c) => c.redirect("/learn", 301));
  app.get("/learn/img/:file", async (c) => {
    // the name is checked before a path is made: no folders, no dots but the extension
    const name = c.req.param("file");
    const ext = name.split(".").pop() ?? "";
    const type = PICTURE_TYPES.get(ext);
    if (!isPictureName(name) || !type) return c.text("Not found", 404);
    const data = await readFile(join(learnDir(), "img", name)).catch(() => null);
    if (data === null) return c.text("Not found", 404);
    c.header("Content-Type", type);
    c.header("Cache-Control", "public, max-age=86400");
    return c.body(new Uint8Array(data));
  });
  app.get("/learn", async (c) => {
    const learn = await loadLearn();
    if (!learn) return c.text("The tutorials are not in this build (docs/learn is missing).", 404);
    return servePage(c, learn, "index");
  });
  app.get("/learn/:slug/", (c) => c.redirect(`/learn/${c.req.param("slug")}`, 301));
  app.get("/learn/:slug", async (c) => {
    const learn = await loadLearn();
    if (!learn) return c.text("The tutorials are not in this build (docs/learn is missing).", 404);
    const raw = c.req.param("slug");
    const stem = raw.replace(/\.md$/i, "").toLowerCase();
    const tutorial = learn.tutorials.get(stem) ?? null;
    if (!tutorial) return servePage(c, learn, null);
    // one address per tutorial: .md names and upper-case names go to the canonical one
    if (`/learn/${raw}` !== tutorial.path) return c.redirect(tutorial.path, 301);
    return servePage(c, learn, tutorial);
  });
  app.get("/api/learn/search", async (c) => {
    // a search answers for the question asked, so it is never kept
    c.header("Cache-Control", "no-store");
    const learn = await loadLearn();
    if (!learn) return c.json({ results: [] });
    const q = (c.req.query("q") ?? "").slice(0, QUERY_MAX);
    return c.json({ results: searchLearn(learn, q, limitOf(c.req.query("limit")), config.publicUrl) });
  });
  app.get("/api/learn/index", async (c) => {
    c.header("Cache-Control", "public, max-age=300");
    const learn = await loadLearn();
    if (!learn) return c.json({ tutorials: [] });
    return c.json(learnIndexJson(learn, config.publicUrl));
  });
}
