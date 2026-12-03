// The forum's rules, shared by the server (server/src/forum.ts, forumPages.ts) and the page's script
// (main.ts): its categories, the limits on what a post may hold, and the addresses of its pages. No
// imports, so the server can load it as it is (server/Dockerfile copies it).

/** One category of the forum. Categories are fixed here: adding one is adding a row. */
export interface ForumCategory {
  /** in addresses (/forum/c/<id>) and in the database */
  readonly id: string;
  readonly name: string;
  /** one line under the category's name */
  readonly blurb: string;
  /** only the Rodeo team starts topics here; anyone signed in replies */
  readonly staffOnly?: boolean;
}

export const FORUM_CATEGORIES: readonly ForumCategory[] = [
  { id: "news", name: "Announcements", blurb: "What's new in Rodeo, from the team.", staffOnly: true },
  { id: "help", name: "Help", blurb: "Stuck on something? Ask here." },
  { id: "ideas", name: "Ideas", blurb: "What should Rodeo do next?" },
  { id: "showcase", name: "Show your work", blurb: "Drawings, models and renders made in Rodeo." },
  { id: "scripts", name: "Plug-ins and scripts", blurb: "Python, Vectorscript, AutoLISP, Ruby and agents." },
  { id: "general", name: "General", blurb: "Everything else." },
];

export function categoryById(id: string): ForumCategory | null {
  return FORUM_CATEGORIES.find((c) => c.id === id) ?? null;
}

export const TITLE_MIN = 4;
export const TITLE_MAX = 120;
/** a post's markdown, in characters */
export const BODY_MAX = 20_000;
export const REPORT_MAX = 500;
export const TOPICS_PER_PAGE = 30;
export const POSTS_PER_PAGE = 40;
/** a picture added to a post */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** the address a post's uploaded picture is served at: only these are shown as pictures */
export const IMAGE_PATH = /^\/forum\/img\/[A-Za-z0-9_-]{22}\.(?:png|jpg|webp|gif)$/;

/** a file attached to a post, or sent to the Rodeo team only */
export const FILE_MAX_BYTES = 500 * 1024 * 1024;
/** the address a post's file is downloaded from; the name after the id is only for reading */
export const FILE_PATH = /^\/forum\/file\/([A-Za-z0-9_-]{22})\/[A-Za-z0-9._-]{1,120}$/;
/** programs and installers, which the forum does not pass on (scripts and plug-ins are welcome) */
export const FILE_REFUSED: readonly string[] = ["exe", "msi", "scr", "com", "pif", "bat", "cmd", "vbs", "vbe", "jse", "wsf", "ps1", "lnk", "dll", "apk", "dmg", "pkg", "jar", "deb", "rpm", "iso"];

/** A file name's extension in lower case, without its dot ("" when it has none). */
export function fileExt(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}

/** A size as a reader takes it in: 840 KB, 12.4 MB. */
export function sizeLabel(bytes: number): string {
  const mb = 1024 * 1024;
  if (bytes >= 1024 * mb) return `${+(bytes / (1024 * mb)).toFixed(1)} GB`;
  if (bytes >= mb) return `${+(bytes / mb).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}

/** A title as the words of an address: lower case, letters and digits, hyphens between, at most 60 characters. */
export function slugOf(title: string): string {
  const s = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return Array.from(s).slice(0, 60).join("").replace(/-+$/, "") || "topic";
}

export const FORUM_PATH = "/forum";

export function categoryPath(id: string): string {
  return `/forum/c/${id}`;
}

/** A topic's address; `page` past 1 and `postId` (its anchor) when one post is meant. */
export function topicPath(id: number, slug: string, page = 1, postId?: number): string {
  return `/forum/t/${id}/${slug}${page > 1 ? `?page=${page}` : ""}${postId !== undefined ? `#p-${postId}` : ""}`;
}

export function userPath(id: string): string {
  return `/forum/u/${id}`;
}
