// Checks the tutorials in docs/learn against their house rules (docs/learn/WRITING.md). Run from web/:
//
//   npx tsx scripts/learn-check.ts                 every tutorial, and the catalogue
//   npx tsx scripts/learn-check.ts <slug> [...]    those tutorials only
//
// For each tutorial: its front matter is whole and its values are ones the rules allow; its slug is in
// the catalogue; it has a shot script; every picture it shows exists, is named after it and is a
// sensible size; every picture the folder holds for it is shown; its length suits its kind; it has
// steps where its kind needs them; its related tutorials are in the catalogue. For the catalogue:
// eight columns, valid values, unique slugs and titles, and every tutorial written is marked so.
// It reads files only; the pictures themselves are taken by learn-shots.ts.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../docs/learn");
const KINDS = ["mini", "how-to", "tutorial", "concept"] as const;
const AREAS = ["getting-started", "files", "workspace", "drawing", "editing", "text-dimensions", "layers-classes", "symbols-resources", "3d-modelling", "rendering", "architecture", "site", "studies", "interiors", "mep", "detailing-machine", "stage", "connectcad", "sheets-publishing", "import-export", "data-reports", "scripting-plugins", "collaboration-cloud", "ai-agents", "coming-from"];
const LEVELS = ["beginner", "intermediate", "advanced"];
/** the words a tutorial of each kind may run to, and the pictures it may show */
const SIZE: Record<(typeof KINDS)[number], { words: [number, number]; pictures: [number, number] }> = {
  mini: { words: [50, 200], pictures: [1, 2] },
  "how-to": { words: [130, 520], pictures: [2, 5] },
  tutorial: { words: [450, 1500], pictures: [4, 12] },
  concept: { words: [180, 700], pictures: [1, 4] },
};
const SLUG = /^[a-z0-9]+(-[a-z0-9]+){1,7}$/;

export interface CatalogueRow {
  readonly slug: string;
  readonly title: string;
  readonly kind: string;
  readonly area: string;
  readonly tier: string;
  readonly covers: string;
  readonly needs: string;
  readonly status: string;
}

/** The catalogue's rows and what is wrong with it. */
export function readCatalogue(text: string): { rows: CatalogueRow[]; problems: string[] } {
  const rows: CatalogueRow[] = [];
  const problems: string[] = [];
  const slugs = new Set<string>();
  const titles = new Set<string>();
  text.split("\n").forEach((line, i) => {
    if (!line.trim() || (i === 0 && line.startsWith("slug\t"))) return;
    const f = line.split("\t");
    const at = `catalogue line ${i + 1}`;
    if (f.length !== 8) return void problems.push(`${at}: ${f.length} columns, not 8`);
    const [slug, title, kind, area, tier, covers, needs, status] = f.map((x) => x.trim());
    if (!SLUG.test(slug)) problems.push(`${at}: "${slug}" is not a slug`);
    if (slugs.has(slug)) problems.push(`${at}: the slug ${slug} is there twice`);
    if (titles.has(title.toLowerCase())) problems.push(`${at}: the title "${title}" is there twice`);
    if (!title || title.length > 60) problems.push(`${at}: the title is ${title.length} characters (1 to 60)`);
    if (!(KINDS as readonly string[]).includes(kind)) problems.push(`${at}: no kind "${kind}"`);
    if (!AREAS.includes(area)) problems.push(`${at}: no area "${area}"`);
    if (!["1", "2", "3"].includes(tier)) problems.push(`${at}: tier "${tier}" is not 1, 2 or 3`);
    if (!["planned", "written"].includes(status)) problems.push(`${at}: status "${status}" is not planned or written`);
    slugs.add(slug);
    titles.add(title.toLowerCase());
    rows.push({ slug, title, kind, area, tier, covers, needs, status });
  });
  return { rows, problems };
}

/** A tutorial's front matter as its keys and values, and its body; null when it has none. */
export function frontMatter(source: string): { meta: Map<string, string>; body: string } | null {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(source);
  if (!m) return null;
  const meta = new Map<string, string>();
  for (const line of m[1].split("\n")) {
    const k = /^([a-z]+):\s*(.*)$/.exec(line);
    if (k) meta.set(k[1], k[2].trim());
  }
  return { meta, body: m[2] };
}

function checkTutorial(slug: string, catalogue: ReadonlyMap<string, CatalogueRow>): string[] {
  const out: string[] = [];
  const file = join(root, `${slug}.md`);
  if (!existsSync(file)) return [`there is no ${slug}.md`];
  const fm = frontMatter(readFileSync(file, "utf8"));
  if (!fm) return ["it has no front matter"];
  const { meta, body } = fm;
  const get = (k: string): string => meta.get(k) ?? "";
  if (!SLUG.test(slug)) out.push(`its name is not a slug`);
  const title = get("title");
  if (!title || title.length > 60 || /[.!]$/.test(title)) out.push(`title: 1 to 60 characters with no full stop (it is ${title.length})`);
  const summary = get("summary");
  if (summary.length < 40 || summary.length > 155) out.push(`summary: 40 to 155 characters (it is ${summary.length})`);
  const kind = get("kind") as (typeof KINDS)[number];
  if (!KINDS.includes(kind)) out.push(`kind: "${kind}" is not one of ${KINDS.join(", ")}`);
  if (!AREAS.includes(get("area"))) out.push(`area: "${get("area")}" is not an area`);
  if (!LEVELS.includes(get("level"))) out.push(`level: "${get("level")}" is not one of ${LEVELS.join(", ")}`);
  if (!/^\d+ (min|h)$/.test(get("time"))) out.push(`time: "${get("time")}" should read like "3 min"`);
  const keywords = get("keywords").split(",").map((k) => k.trim()).filter(Boolean);
  if (keywords.length < 3 || keywords.length > 10) out.push(`keywords: 3 to 10 of them (there are ${keywords.length})`);
  const row = catalogue.get(slug);
  if (!row) out.push("it is not in catalogue.tsv");
  else {
    if (row.status !== "written") out.push("catalogue.tsv still says planned");
    if (row.kind !== kind) out.push(`catalogue.tsv calls it a ${row.kind}`);
    if (row.area !== get("area")) out.push(`catalogue.tsv puts it in ${row.area}`);
    if (row.title !== title) out.push(`catalogue.tsv titles it "${row.title}"`);
  }
  for (const r of get("related").split(",").map((k) => k.trim()).filter(Boolean)) if (!catalogue.has(r)) out.push(`related: ${r} is not in the catalogue`);
  if (!existsSync(join(root, "shots", `${slug}.json`))) out.push(`there is no shots/${slug}.json`);

  // the pictures it shows, and the ones it has
  const shown = [...body.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)].map((m) => ({ alt: m[1].trim(), src: m[2].trim() }));
  for (const p of shown) {
    if (!new RegExp(`^img/${slug}-[a-z0-9-]+\\.webp$`).test(p.src)) out.push(`picture ${p.src} should be img/${slug}-<name>.webp`);
    else if (!existsSync(join(root, p.src))) out.push(`picture ${p.src} is not there: run learn-shots.ts ${slug}`);
    else {
      const kb = statSync(join(root, p.src)).size / 1024;
      if (kb < 2 || kb > 400) out.push(`picture ${p.src} is ${Math.round(kb)} KB (2 to 400)`);
    }
    if (p.alt.length < 12 || /screenshot/i.test(p.alt)) out.push(`picture ${p.src}: its description "${p.alt}" should say what it shows`);
  }
  const have = existsSync(join(root, "img")) ? readdirSync(join(root, "img")).filter((f) => f.startsWith(`${slug}-`) && new RegExp(`^${slug}-[a-z0-9]+\\.webp$`).test(f)) : [];
  for (const f of have) if (!shown.some((p) => p.src === `img/${f}`)) out.push(`picture img/${f} is taken but not shown`);

  if (KINDS.includes(kind)) {
    const text = body.replace(/!\[[^\]]*\]\([^)]+\)/g, "").replace(/<[^>]+>/g, "").replace(/[#*`|>-]/g, " ");
    const words = text.split(/\s+/).filter(Boolean).length;
    const { words: w, pictures: p } = SIZE[kind];
    if (words < w[0] || words > w[1]) out.push(`${words} words: a ${kind} runs ${w[0]} to ${w[1]}`);
    if (shown.length < p[0] || shown.length > p[1]) out.push(`${shown.length} pictures: a ${kind} shows ${p[0]} to ${p[1]}`);
    if (kind !== "concept" && !/^\s*1\. /m.test(body)) out.push("it has no numbered steps");
  }
  // links to other tutorials and to the guide go to pages that are there
  for (const m of body.matchAll(/(?<!!)\[[^\]]*\]\(([^)#\s]+\.md)(#[^)]*)?\)/g)) {
    const to = m[1];
    const guide = /^\.\.\/guide\/([^/]+\.md)$/.exec(to);
    if (guide) {
      if (!existsSync(join(root, "../guide", guide[1]))) out.push(`link ${to}: the guide has no such page`);
    } else if (!/^[a-z0-9-]+\.md$/.test(to)) out.push(`link ${to}: link a tutorial as <slug>.md and a guide page as ../guide/<page>.md`);
    else if (!existsSync(join(root, to))) out.push(`link ${to}: that tutorial is not written yet (name it in related instead)`);
  }
  if (/\bsamples\//.test(body)) out.push("it names the samples folder");
  if (/!(?!\[)/.test(body.replace(/<!--[\s\S]*?-->/g, ""))) out.push("it has an exclamation mark");
  // names copied from the screen (in bold) are spelt as the screen spells them
  if (/\b(color|center|meter|gray)s?\b/.test(body.replace(/`[^`]*`/g, "").replace(/\*\*[^*]*\*\*/g, "").replace(/\]\([^)]*\)/g, "]"))) out.push("American spelling (color, center, meter, gray) outside a name from the screen: use British");
  return out;
}

const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const catFile = join(root, "catalogue.tsv");
const cat = existsSync(catFile) ? readCatalogue(readFileSync(catFile, "utf8")) : { rows: [], problems: ["there is no catalogue.tsv"] };
const byslug = new Map(cat.rows.map((r) => [r.slug, r]));
const all = readdirSync(root).filter((f) => f.endsWith(".md") && frontMatter(readFileSync(join(root, f), "utf8"))).map((f) => f.slice(0, -3)).sort();
const slugs = only.length ? only : all;
let bad = 0;
for (const slug of slugs) {
  const problems = checkTutorial(slug, byslug);
  if (problems.length) {
    bad++;
    console.log(`FAIL ${slug}\n${problems.map((p) => `     ${p}`).join("\n")}`);
  } else console.log(`ok   ${slug}`);
}
if (!only.length) {
  for (const p of cat.problems) console.log(`FAIL ${p}`);
  for (const r of cat.rows) if (r.status === "written" && !all.includes(r.slug)) cat.problems.push(`${r.slug} is marked written but has no file`), console.log(`FAIL catalogue: ${r.slug} is marked written but has no file`);
  const counts = new Map<string, number>();
  for (const r of cat.rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  console.log(`catalogue: ${cat.rows.length} tutorials (${[...counts].map(([k, n]) => `${n} ${k}`).join(", ")})`);
  bad += cat.problems.length;
}
console.log(bad ? `${bad} with problems` : `all ${slugs.length} tutorials pass`);
process.exit(bad ? 1 : 0);
