// Plug-ins from public GitHub repositories. A repository is read through jsDelivr, which mirrors public
// GitHub repositories: its file list from data.jsdelivr.com, each file from cdn.jsdelivr.net. The files go
// into this browser as File objects and then to installFiles (../index.ts), like files the user picked.
// Nothing is sent to Rodeo's servers, and nothing is copied anywhere but this browser. No DOM here:
// checked under Node (github.check.ts).
//
// What jsDelivr does, checked with curl on 2026-11-30:
// - GET data.jsdelivr.com/v1/packages/gh/<owner>/<repo>@<ref>?structure=flat answers
//   {"type":"gh","name":"<owner>/<repo>","version":"<ref>","files":[{"name":"/src/a.rb","size":123,"hash":"..."}],...}.
//   The file names start with "/". A full commit SHA works as <ref>, and so does a tag or a branch name;
//   for a branch the "version" comes back as the branch name, not a SHA. Without @<ref> the answer has
//   no "files", only a "versions" list, so a ref is always resolved first.
//   Unknown ref: HTTP 404, message "Couldn't find version <ref> for <owner>/<repo>...".
//   Unknown repository: HTTP 404, message "Couldn't fetch versions for <owner>/<repo>.".
// - GET data.jsdelivr.com/v1/packages/gh/<owner>/<repo>/resolved?specifier=latest answers HTTP 200 with
//   "version": the newest semantic-version TAG, or null when the repository has no tags. It does not
//   name the default branch. So with no ref given, the newest tag is used, else the branch "main", else
//   "master". Only a tag is an exact release; a branch name moves when its author pushes.
// - GET cdn.jsdelivr.net/gh/<owner>/<repo>@<ref>/<path> answers 200 with the file's bytes (checked on
//   Eneroth3/Unfold-Tool at a commit SHA, and on a branch name).

import { fileKind, ending } from "../kinds.ts";

/** Which repository and folder (or single file) a user named, pinned to a ref when one was given. */
export interface RepoSource {
  readonly owner: string;
  readonly repo: string;
  /** a commit SHA, a tag or a branch name; null when the user named none */
  readonly ref: string | null;
  /** the folder or file under the repository's root; "" for the whole repository */
  readonly path: string;
}

export interface RepoFile {
  /** the path inside the repository, no leading slash */
  readonly path: string;
  readonly size: number;
}

/** A function that fetches a URL. The default is the browser's fetch; the check passes a fake. */
export type Fetch = (url: string) => Promise<Response>;

/** What `choose` decided: the files to take, and a line for each one left out. */
export interface Chosen {
  readonly take: readonly RepoFile[];
  readonly left: readonly string[];
  /** true when at least one take is a program (or an archive of programs), not only companions */
  readonly hasProgram: boolean;
}

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_FILES = 400;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

/** GitHub's rules for user and organisation names: letters, digits and single hyphens, not at either end, at most 39. */
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
/** GitHub's rules for repository names. */
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
/** A ref as typed: a SHA, a tag or a branch name, without spaces or query characters. */
const REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
/** Files that a plug-in reads beside its code; taken only within a folder that holds a program. */
const SUPPORT = new Set(["html", "css", "js", "json", "txt", "strings", "svg", "png", "jpg", "gif", "dcl", "csv"]);

const UNSAFE_PATH = /[\\?#%\u0000-\u001f\u007f]/;

function segmentsOk(segs: readonly string[]): boolean {
  return segs.every((s) => s !== "" && s !== "." && s !== ".." && !UNSAFE_PATH.test(s));
}

function refOk(ref: string): boolean {
  return REF.test(ref) && !ref.includes("..") && !ref.endsWith("/") && !ref.endsWith(".") && !ref.includes("//");
}

/** The repository, folder and ref a user typed: owner/repo, owner/repo/folder, owner/repo@ref, or a GitHub link. Null when it is none of these. */
export function parseRepo(text: string): RepoSource | null {
  const s = text.trim();
  if (!s || s.length > 600 || /[\u0000-\u001f\u007f]/.test(s)) return null;

  const link = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.*)$/i.exec(s);
  if (link) {
    const rest = (link[1] ?? "").replace(/\/+$/, "");
    if (/[?#]/.test(rest)) return null;
    const segs = rest.split("/");
    const owner = segs[0] ?? "";
    const repo = (segs[1] ?? "").replace(/\.git$/, "");
    if (segs.length < 2) return null;
    if (segs.length === 2) return finish(owner, repo, null, []);
    const kind = segs[2];
    if (kind !== "tree" && kind !== "blob") return null;
    const ref = segs[3] ?? "";
    const path = segs.slice(4);
    if (!ref || !refOk(ref)) return null;
    // a blob is one file, so it must name one
    if (kind === "blob" && path.length === 0) return null;
    return finish(owner, repo, ref, path);
  }

  let body = s.replace(/\/+$/, "");
  let ref: string | null = null;
  const at = body.lastIndexOf("@");
  if (at >= 0) {
    ref = body.slice(at + 1);
    body = body.slice(0, at);
    // a ref in the short form has no slash: a branch with one needs the GitHub link form
    if (!refOk(ref) || ref.includes("/")) return null;
  }
  const segs = body.split("/");
  if (segs.length < 2) return null;
  const repo = (segs[1] ?? "").replace(/\.git$/, "");
  return finish(segs[0] ?? "", repo, ref, segs.slice(2));
}

function finish(owner: string, repo: string, ref: string | null, pathSegs: readonly string[]): RepoSource | null {
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") return null;
  if (pathSegs.length && !segmentsOk(pathSegs)) return null;
  const path = pathSegs.join("/");
  if (path.length > 300) return null;
  return { owner, repo, ref, path };
}

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function apiUrl(src: RepoSource, tail: string): string {
  return `https://data.jsdelivr.com/v1/packages/gh/${encodeURIComponent(src.owner)}/${encodeURIComponent(src.repo)}${tail}`;
}

function cdnUrl(owner: string, repo: string, ref: string, path: string): string {
  return `https://cdn.jsdelivr.net/gh/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}@${encodePath(ref)}/${encodePath(path)}`;
}

async function request(url: string, fetchFn: Fetch): Promise<Response> {
  try {
    return await fetchFn(url);
  } catch {
    throw new Error("Couldn't reach jsDelivr, which fetches files from GitHub. Check the connection.");
  }
}

/** The newest tag of the repository; for a repository with no tags, its "main" or "master" branch. */
async function resolveRef(src: RepoSource, fetchFn: Fetch): Promise<string> {
  const res = await request(apiUrl(src, "/resolved?specifier=latest"), fetchFn);
  if (res.ok) {
    const data = (await res.json().catch(() => null)) as { version?: unknown } | null;
    if (typeof data?.version === "string" && data.version) return data.version;
  }
  const missing = res.status === 404;
  for (const branch of ["main", "master"]) {
    const probe = await request(apiUrl(src, `@${encodePath(branch)}?structure=flat`), fetchFn);
    if (probe.ok) return branch;
  }
  if (missing) throw new Error("That repository wasn't found on GitHub.");
  throw new Error("It has no tag, and no main or master branch, to read. Name a commit or tag: owner/repo@ref.");
}

/**
 * The files of the repository at its ref, under `src.path` (the whole repository when that is ""),
 * with the exact ref used. Paths are relative to the repository's root.
 */
export async function listFiles(src: RepoSource, fetchFn: Fetch = fetch): Promise<{ ref: string; files: RepoFile[] }> {
  const ref = src.ref ?? (await resolveRef(src, fetchFn));
  const res = await request(apiUrl(src, `@${encodePath(ref)}?structure=flat`), fetchFn);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
    const message = typeof body?.message === "string" ? body.message : "";
    if (res.status === 404 && /fetch versions/.test(message)) throw new Error("That repository wasn't found on GitHub.");
    if (res.status === 404) throw new Error(`That version (${ref}) wasn't found in ${src.owner}/${src.repo}.`);
    throw new Error(`The file list for ${src.owner}/${src.repo} couldn't be read (HTTP ${res.status}).`);
  }
  const data = (await res.json().catch(() => null)) as { files?: { name?: unknown; size?: unknown }[] } | null;
  if (!data || !Array.isArray(data.files)) throw new Error("The file list for that version couldn't be read.");
  const files: RepoFile[] = [];
  for (const f of data.files) {
    const path = typeof f.name === "string" ? f.name.replace(/^\/+/, "") : "";
    if (!path || !segmentsOk(path.split("/"))) continue;
    if (src.path !== "" && path !== src.path && !path.startsWith(`${src.path}/`)) continue;
    files.push({ path, size: typeof f.size === "number" ? f.size : 0 });
  }
  if (!files.length) throw new Error(src.path ? `It has no files under ${src.path}.` : "It has no files.");
  return { ref, files };
}

/** The folder a path is in, relative to the repository root ("" for a file at the root). */
function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** The top folder of a path ("" for a file at the root). */
function topOf(path: string): string {
  const i = path.indexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

const isJunk = (path: string): boolean => /(^|\/)\.[^/]/.test(path) || path.startsWith("__MACOSX/");

/**
 * The files to take from a listing: the programs (kinds.ts says what each is), their archives, and the
 * companion files (dialogs, data, pictures) that sit in a folder that holds a program. Compiled and
 * encrypted kinds are left out, each with fileKind's reason. Throws, with a sentence, when the
 * whole comes to more than 400 files or 20 MB, or when a file is over 2 MB and would be taken.
 */
export function choose(files: readonly RepoFile[]): Chosen {
  const left: string[] = [];
  const programs: RepoFile[] = [];
  const companions: RepoFile[] = [];
  for (const f of files) {
    if (isJunk(f.path)) continue;
    const end = ending(f.path);
    let role: "program" | "companion" | null = null;
    if (end === "py") role = "program";
    else if (end === "js") role = "companion";
    else {
      const kind = fileKind(f.path);
      if (kind.role === "refused" || kind.role === "planned") {
        left.push(`${f.path}: ${kind.why ?? "Rodeo can't run it"}`);
        continue;
      }
      if (kind.role === "program" || (kind.role === "archive" && kind.host !== null)) role = "program";
      else if (kind.role === "companion" && kind.host !== null) role = "companion";
      else if (kind.host === null && SUPPORT.has(end)) role = "companion";
    }
    if (role === null) continue;
    if (f.size > MAX_FILE_BYTES) {
      left.push(`${f.path}: it is over 2 MB`);
      continue;
    }
    (role === "program" ? programs : companions).push(f);
  }
  // a companion is taken only from a folder that holds a program
  const homes = new Set(programs.map((p) => topOf(p.path)));
  const take = [...programs, ...companions.filter((c) => homes.has(topOf(c.path)))];
  const total = take.reduce((n, f) => n + f.size, 0);
  if (take.length > MAX_FILES) throw new Error(`There are more than ${MAX_FILES} plug-in files here. Give a sub-folder of the repository, e.g. owner/repo/folder.`);
  if (total > MAX_TOTAL_BYTES) throw new Error(`Those files come to more than ${MAX_TOTAL_BYTES / 1024 / 1024} MB. Give a sub-folder of the repository, e.g. owner/repo/folder.`);
  return { take, left, hasProgram: programs.length > 0 };
}

/**
 * The folder a SketchUp extension is loaded from: the folder holding its loader .rb beside a folder of
 * the same base name (the support folder), the shallowest such; else the folder of the shallowest .rb.
 * Null when no path is a .rb file. Tested on six layouts in github.check.ts.
 */
export function pluginRoot(paths: readonly string[]): string | null {
  const rbs = paths.filter((p) => /\.rb$/i.test(p));
  if (!rbs.length) return null;
  const depth = (d: string): number => (d === "" ? 0 : d.split("/").length);
  const byDepthThenName = (a: string, b: string): number => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0);
  const paired: string[] = [];
  for (const rb of rbs) {
    const dir = dirOf(rb);
    const base = (rb.split("/").pop() ?? "").replace(/\.rb$/i, "");
    const support = `${dir ? `${dir}/` : ""}${base}/`;
    if (paths.some((p) => p.startsWith(support))) paired.push(dir);
  }
  if (paired.length) return [...new Set(paired)].sort(byDepthThenName)[0] ?? "";
  return rbs.map(dirOf).sort(byDepthThenName)[0] ?? "";
}

/** The name a taken file gets in the package: its path relative to `root`. */
function nameIn(path: string, root: string): string {
  if (root === "") return path;
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
}

export interface Fetched {
  /** the files that arrived, named relative to the plug-in's folder, in listing order */
  readonly files: File[];
  /** a line for each file that did not arrive */
  readonly failed: string[];
}

/**
 * Downloads the chosen files at `ref`, six at a time. A Ruby set is named from pluginRoot; anything
 * else from the folder `src` names (or the folder of the single file it names). A file that fails is
 * reported in `failed`; the rest still come.
 */
export async function download(
  src: RepoSource,
  ref: string,
  paths: readonly string[],
  fetchFn: Fetch = fetch,
  onProgress?: (done: number, total: number) => void,
): Promise<Fetched> {
  const root = pluginRoot(paths) ?? (src.path !== "" && paths.includes(src.path) ? dirOf(src.path) : src.path);
  const out: (File | undefined)[] = new Array(paths.length);
  const failed: string[] = [];
  let next = 0;
  let done = 0;
  const worker = async (): Promise<void> => {
    while (next < paths.length) {
      const i = next++;
      const path = paths[i] ?? "";
      try {
        const res = await fetchFn(cdnUrl(src.owner, src.repo, ref, path));
        if (!res.ok) failed.push(`${path}: the server answered HTTP ${res.status}`);
        else out[i] = new File([await res.arrayBuffer()], nameIn(path, root));
      } catch {
        failed.push(`${path}: the connection failed`);
      }
      done++;
      onProgress?.(done, paths.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, paths.length) }, worker));
  return { files: out.filter((f): f is File => f !== undefined), failed };
}

/** What a GitHub install will do, before anything is downloaded: the repository, its ref, the files taken and left out. */
export interface GitHubPlan {
  readonly src: RepoSource;
  readonly ref: string;
  readonly take: readonly RepoFile[];
  readonly left: readonly string[];
}

/** Reads the listing and chooses the files, for a repository the user named. Throws a sentence when it can't. */
export async function planGitHub(text: string, fetchFn: Fetch = fetch): Promise<GitHubPlan> {
  const src = parseRepo(text);
  if (!src) throw new Error("That isn't a GitHub repository. Type owner/repo, or paste its GitHub link.");
  const listed = await listFiles(src, fetchFn);
  const chosen = choose(listed.files);
  if (!chosen.hasProgram) throw new Error("There are no plug-ins here that Rodeo runs.");
  return { src, ref: listed.ref, take: chosen.take, left: chosen.left };
}

/** Downloads a plan's files and hands them to installFiles (imported here, so this file loads without the editor). */
export async function installPlan(
  plan: GitHubPlan,
  options: { fetchFn?: Fetch; install?: (files: readonly File[]) => Promise<void>; onProgress?: (done: number, total: number) => void } = {},
): Promise<{ ref: string; left: readonly string[]; failed: readonly string[] }> {
  const got = await download(
    plan.src,
    plan.ref,
    plan.take.map((f) => f.path),
    options.fetchFn ?? fetch,
    options.onProgress,
  );
  if (!got.files.length) throw new Error("None of the files could be downloaded.");
  const install = options.install ?? (await import("../index.ts")).installFiles;
  await install(got.files);
  return { ref: plan.ref, left: plan.left, failed: got.failed };
}

/** Installs a repository's plug-ins: plan, then installPlan. */
export async function installFromGitHub(
  text: string,
  options: { fetchFn?: Fetch; install?: (files: readonly File[]) => Promise<void>; onProgress?: (done: number, total: number) => void } = {},
): Promise<{ ref: string; left: readonly string[]; failed: readonly string[] }> {
  const plan = await planGitHub(text, options.fetchFn ?? fetch);
  return installPlan(plan, options);
}
