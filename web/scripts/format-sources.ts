// The format-sources ledger: open-source projects that read, write or document other CAD/BIM/3D apps'
// file formats, from docs/format-sources/data/<group>.json. Run from web/ (plain Node 22.18+ or tsx):
//   node scripts/format-sources.ts fetch   asks GitHub (through `gh api`) for every listed repo's stars,
//                                          licence, last push and archived state, into data/_github.json
//   node scripts/format-sources.ts check   lists repos GitHub doesn't know, and rows that disagree
//   node scripts/format-sources.ts write   writes docs/format-sources/README.md and one page per group

import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "../../docs/format-sources");
const DATA = join(DIR, "data");
const CACHE = join(DATA, "_github.json");

interface Version { label: string; app_releases?: string; marker?: string; covered_by?: string[]; source?: string }
interface Format { ext: string[]; what?: string; container?: string; spec?: string; versions?: Version[] }
interface Repo {
  url: string; formats?: string[]; role?: string; versions?: string; evidence?: string; language?: string;
  approach?: string; useful_for_rodeo?: string; notes?: string;
}
interface App {
  app: string; vendor?: string; status?: string; formats?: Format[];
  closed_sdks?: { name: string; url?: string; notes?: string }[];
  repos?: Repo[]; gaps?: string; searched?: string[];
}
interface Group { group: string; title?: string; apps: App[] }
interface GitHubFacts {
  ok: boolean; name?: string; description?: string; stars?: number; license?: string; pushed?: string;
  archived?: boolean; fork?: boolean; language?: string; checked: string;
}

const TITLES: Record<string, string> = {
  "arch-bim-a": "Vectorworks, Archicad, Allplan, Chief Architect, Sweet Home 3D",
  "arch-bim-b": "Revit, Navisworks, Tekla, MicroStation, IFC and openBIM",
  "dwg-2d": "AutoCAD DWG/DXF/DWF and 2D drafting apps",
  "sketchup-rhino": "SketchUp, Rhino, Grasshopper and friends",
  "mcad-native": "Mechanical CAD: SolidWorks, Inventor, CATIA, NX, Creo, Solid Edge",
  "kernels-neutral": "Kernels and neutral formats: Parasolid, ACIS, JT, STEP, IGES, 3D PDF",
  "dcc-major": "3ds Max, Maya, Cinema 4D, Blender, Houdini, FBX",
  "dcc-other": "Modo, LightWave, ZBrush, sculpting and character apps, USD, Alembic",
  "viz-engines": "Game engines, renderers and material formats",
  "stage-interiors": "Stage lighting, photometry, interiors, kitchens, landscape",
  "capture-gis-civil-plant": "Point clouds, GIS, civil, plant and energy",
  "multiformat-libs": "Multi-format libraries and viewers",
  "format-knowledge-legacy": "Format knowledge bases and legacy apps",
};
const ORDER = Object.keys(TITLES);

const run = promisify(execFile);

/** "owner/name" of a GitHub URL, or undefined for anything else. */
function slug(url: string): string | undefined {
  const m = /^https?:\/\/(?:www\.)?github\.com\/([^/#?\s]+)\/([^/#?\s]+)/i.exec(url.trim());
  return m ? `${m[1]}/${m[2].replace(/\.git$/, "")}`.toLowerCase() : undefined;
}

function loadGroups(): Group[] {
  const files = readdirSync(DATA).filter((f) => f.endsWith(".json") && !f.startsWith("_"));
  const groups = files.map((f) => JSON.parse(readFileSync(join(DATA, f), "utf8")) as Group);
  const rank = (g: Group) => (ORDER.includes(g.group) ? ORDER.indexOf(g.group) : ORDER.length);
  return groups.sort((a, b) => rank(a) - rank(b) || a.group.localeCompare(b.group));
}

const loadCache = (): Record<string, GitHubFacts> => (existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {});

/** GitHub's licence id, or for one it can't name ("NOASSERTION"), a guess from the LICENSE file's text. */
async function licenseOf(s: string, spdx: string): Promise<string> {
  if (spdx !== "NOASSERTION") return spdx;
  try {
    const { stdout } = await run("gh", ["api", `repos/${s}/license`, "-H", "Accept: application/vnd.github.raw"], { maxBuffer: 1 << 22 });
    const t = stdout.slice(0, 4000).replace(/\s+/g, " ");
    const kinds: [RegExp, string][] = [
      [/GNU LESSER GENERAL PUBLIC LICENSE Version 3/i, "LGPL-3.0"], [/GNU LESSER GENERAL PUBLIC LICENSE Version 2\.1/i, "LGPL-2.1"],
      [/GNU AFFERO GENERAL PUBLIC LICENSE|Affero GNU General Public License/i, "AGPL-3.0"], [/closed-source|source code is not provided/i, "closed binary"],
      [/GNU GENERAL PUBLIC LICENSE Version 3|GPL version 3|GPLv3|either version 3/i, "GPL-3.0"],
      [/either version 2.{0,60}any later/i, "GPL-2.0-or-later"],
      [/GNU GENERAL PUBLIC LICENSE Version 2/i, "GPL-2.0"],
      [/PolyForm Noncommercial/i, "PolyForm-Noncommercial"], [/Common Development and Distribution License/i, "CDDL-1.0"],
      [/Business Source License/i, "BUSL-1.1"], [/Apache License,? Version 2/i, "Apache-2.0"], [/Mozilla Public License/i, "MPL-2.0"],
      [/Attribution-ShareAlike/i, "CC-BY-SA"], [/Attribution-NonCommercial/i, "CC-BY-NC"], [/Creative Commons Attribution/i, "CC-BY"],
      [/Permission is hereby granted, free of charge/i, "MIT"], [/Redistribution and use in source and binary forms/i, "BSD"],
      [/released into the public domain/i, "Unlicense"],
    ];
    // The licence named first wins: a GPL project's LICENSE may mention the CC-BY licence of its fonts further down.
    const hit = kinds
      .map(([re, id]) => [t.search(re), id] as const)
      .filter(([at]) => at >= 0)
      .sort((a, b) => a[0] - b[0])[0];
    if (hit) return `${hit[1]} (from LICENSE)`;
    return /GNU General Public License/i.test(t) ? "GPL (version unstated) (from LICENSE)" : "custom";
  } catch {
    return "NOASSERTION";
  }
}

async function facts(s: string): Promise<GitHubFacts> {
  const checked = new Date().toISOString().slice(0, 10);
  try {
    const { stdout } = await run("gh", ["api", `repos/${s}`], { maxBuffer: 1 << 22 });
    const r = JSON.parse(stdout);
    return {
      ok: true, name: r.full_name, description: r.description ?? undefined, stars: r.stargazers_count,
      license: await licenseOf(s, r.license?.spdx_id ?? "none"), pushed: (r.pushed_at ?? "").slice(0, 10), archived: r.archived,
      fork: r.fork, language: r.language ?? undefined, checked,
    };
  } catch {
    return { ok: false, checked };
  }
}

async function fetchAll(): Promise<void> {
  const cache = loadCache();
  const want = new Set<string>();
  for (const g of loadGroups()) for (const a of g.apps) for (const r of a.repos ?? []) { const s = slug(r.url); if (s) want.add(s); }
  const todo = [...want].filter((s) => !cache[s]?.ok);
  let done = 0;
  const workers = Array.from({ length: 8 }, async () => {
    for (let s = todo.shift(); s; s = todo.shift()) {
      cache[s] = await facts(s);
      if (++done % 25 === 0) console.log(`${done} checked`);
    }
  });
  await Promise.all(workers);
  const sorted = Object.fromEntries(Object.entries(cache).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(CACHE, JSON.stringify(sorted, null, 1) + "\n");
  console.log(`${want.size} GitHub repos listed, ${Object.values(sorted).filter((f) => !f.ok).length} not found`);
}

function check(): number {
  const cache = loadCache();
  let problems = 0;
  const say = (m: string) => { problems++; console.log(m); };
  for (const g of loadGroups()) {
    for (const a of g.apps) {
      const listed = new Set((a.repos ?? []).map((r) => slug(r.url) ?? r.url.toLowerCase()));
      for (const r of a.repos ?? []) {
        const s = slug(r.url);
        if (s && !cache[s]) say(`${g.group} / ${a.app}: ${s} not fetched yet`);
        else if (s && !cache[s].ok && !/not public/i.test(r.notes ?? "")) say(`${g.group} / ${a.app}: ${s} — GitHub doesn't know it`);
      }
      for (const f of a.formats ?? []) for (const v of f.versions ?? []) for (const c of v.covered_by ?? []) {
        const key = slug(c) ?? (c.includes("/") && !c.includes(":") ? c.toLowerCase() : c.toLowerCase());
        if (![...listed].some((l) => l === key || l.endsWith(`/${key}`) || l.includes(key))) say(`${g.group} / ${a.app} / ${v.label}: covered_by "${c}" isn't in its repos`);
      }
    }
  }
  console.log(problems ? `${problems} problems` : "no problems");
  return problems;
}

const cell = (s: string | undefined): string => (s ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();

const PORTABLE = new Set([
  "MIT", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "ISC", "Zlib", "MPL-2.0", "LGPL-2.1", "LGPL-3.0", "GPL-3.0",
  "AGPL-3.0", "GPL-2.0-or-later", "Unlicense", "CC0-1.0", "BSL-1.0", "0BSD", "MIT-0", "BSD-3-Clause-Clear", "EPL-2.0",
]);
/** What Rodeo (AGPL-3.0) may do with a repo's code, from its licence. */
function reuse(license: string | undefined): string {
  if (!license) return "";
  license = license.replace(/ \(from LICENSE\)$/, "");
  if (PORTABLE.has(license) || license === "BSD") return "port";
  if (/^CC-BY(-SA)?(-4\.0)?$/.test(license)) return "facts; docs with credit";
  if (license === "GPL-2.0") return "facts (port only if \"or later\")";
  if (["none", "NOASSERTION", "closed binary", "PolyForm-Noncommercial", "CC-BY-NC", "BUSL-1.1"].includes(license)) return "facts only";
  return "check";
}

function repoName(r: Repo, cache: Record<string, GitHubFacts>): string {
  const s = slug(r.url);
  const name = s ? cache[s]?.name ?? s : r.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
  return `[${cell(name)}](${r.url})`;
}

function repoRow(r: Repo, cache: Record<string, GitHubFacts>): string {
  const f = slug(r.url) ? cache[slug(r.url)!] : undefined;
  const missing = f && !f.ok ? (/not public/i.test(r.notes ?? "") ? " 🔒 private" : " ⚠️ not found on GitHub") : "";
  const stars = f?.ok ? `${f.stars}` : "";
  const pushed = f?.ok ? `${f.pushed}${f.archived ? " (archived)" : ""}` : "";
  const lic = f?.ok ? `${f.license} · ${reuse(f.license)}` : "";
  const notes = [r.useful_for_rodeo, r.notes].filter(Boolean).join(" ");
  return `| ${repoName(r, cache)}${missing} | ${cell(r.role)} | ${cell((r.formats ?? []).join(" "))} | ${cell(r.versions)} | ${cell(r.language ?? f?.language)} | ${lic} | ${stars} | ${pushed} | ${cell(notes)} |`;
}

function appSection(a: App, cache: Record<string, GitHubFacts>): string {
  const out = [`## ${a.app}`, ""];
  const meta = [a.vendor, a.status].filter(Boolean).join(" · ");
  if (meta) out.push(`_${cell(meta)}_`, "");
  for (const f of a.formats ?? []) {
    out.push(`**${cell(f.ext.join(", "))}**${f.what ? ` — ${cell(f.what)}` : ""}${f.container ? ` · ${cell(f.container)}` : ""}${f.spec ? ` · spec: ${cell(f.spec)}` : ""}`, "");
    if (f.versions?.length) {
      out.push("| Version | Releases | In the file | Open projects that handle it | Source |", "|---|---|---|---|---|");
      for (const v of f.versions) out.push(`| ${cell(v.label)} | ${cell(v.app_releases)} | ${cell(v.marker)} | ${cell((v.covered_by ?? []).join(", ")) || "—"} | ${cell(v.source)} |`);
      out.push("");
    }
  }
  if (a.repos?.length) {
    const repos = a.repos; // in the researchers' order: the most relevant first
    out.push("| Project | Role | Formats | Versions it handles | Language | Licence · reuse | ★ | Last push | What Rodeo could take |", "|---|---|---|---|---|---|--:|---|---|");
    for (const r of repos) out.push(repoRow(r, cache));
    out.push("");
  } else out.push("No open-source projects found.", "");
  if (a.closed_sdks?.length) {
    out.push("Closed SDKs (context only, nothing to ship): " + a.closed_sdks.map((s) => (s.url ? `[${cell(s.name)}](${s.url})` : cell(s.name)) + (s.notes ? ` (${cell(s.notes)})` : "")).join("; ") + ".", "");
  }
  if (a.gaps) out.push(`**Gaps:** ${cell(a.gaps)}`, "");
  if (a.searched?.length) out.push(`<sub>Searched: ${cell(a.searched.join(", "))}</sub>`, "");
  return out.join("\n");
}

/** The first sentence of a text, for the index. */
const firstSentence = (s: string | undefined): string => (s ?? "").split(/(?<=[.;])\s+(?=[A-Z])/)[0];

const anchor = (s: string) => s.toLowerCase().replace(/[^a-z0-9 -]/g, "").trim().replace(/ /g, "-");

function write(): void {
  const cache = loadCache();
  const groups = loadGroups();
  const index = [
    "# Format sources",
    "",
    "<!-- Written by web/scripts/format-sources.ts from docs/format-sources/data/*.json. Change the JSON, then run `node scripts/format-sources.ts fetch && node scripts/format-sources.ts write` in web/. -->",
    "",
    "Open-source projects that read, write, take apart or document the files of other CAD, BIM and 3D apps, app by app and version by version, so their logic and format facts can be reused. [VERSIONS.md](../VERSIONS.md) says which versions Rodeo itself reads and writes; this says who else does.",
    "",
    "Licence · reuse says what Rodeo (AGPL-3.0) may do with a project's code: **port** (the licence allows copying it in), **facts** (learn the format from it, copy nothing: GPL-2.0-only, no licence) or **check**. Stars, licence and last push come from the GitHub API on the date in data/_github.json.",
    "",
  ];
  const intro = join(DATA, "_intro.md");
  if (existsSync(intro)) index.push(readFileSync(intro, "utf8").trim(), "");
  let apps = 0;
  let repos = 0;
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const g of groups) {
    const page = `${g.group}.md`;
    const title = TITLES[g.group] ?? g.title ?? g.group;
    const body = [`# ${title}`, "", `[← Format sources](README.md)`, "", ...g.apps.map((a) => appSection(a, cache))];
    writeFileSync(join(DIR, page), body.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n");
    for (const a of g.apps) {
      apps++;
      const list = a.repos ?? [];
      repos += list.length;
      for (const r of list) seen.add(slug(r.url) ?? r.url);
      const exts = [...new Set((a.formats ?? []).flatMap((f) => f.ext))].join(" ");
      const top = list
        .filter((r) => /read|write|add-on/.test(r.role ?? "") && !/closed/.test(r.role ?? ""))
        .slice(0, 3)
        .map((r) => repoName(r, cache))
        .join(", ");
      rows.push(`| [${cell(a.app)}](${page}#${anchor(a.app)}) | ${cell(exts)} | ${list.length} | ${top || "—"} | ${cell(firstSentence(a.gaps))} |`);
    }
  }
  index.push(`${apps} apps and standards, ${repos} project listings (${seen.size} different projects).`, "");
  index.push("| App | Formats | Projects | Main open readers/writers | First gap |", "|---|---|--:|---|---|", ...rows, "");
  index.push("## Pages", "", ...groups.map((g) => `- [${TITLES[g.group] ?? g.group}](${g.group}.md)`), "");
  writeFileSync(join(DIR, "README.md"), index.join("\n"));
  console.log(`wrote README.md and ${groups.length} pages: ${apps} apps, ${repos} listings`);
}

const mode = process.argv[2];
if (mode === "fetch") await fetchAll();
else if (mode === "check") process.exitCode = check() ? 1 : 0;
else if (mode === "write") write();
else console.log("usage: node scripts/format-sources.ts fetch|check|write");
