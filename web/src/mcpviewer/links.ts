// Which Rodeo links the chat viewer may load: a send link, a share or embed link, or a gallery
// drawing, and only at this server's own addresses. Each becomes the content address the viewer
// fetches the bytes from. Pure (no DOM, no Node), so the server checks a link with the same rule the
// viewer applies before it fetches anything.

import { SEND_TOKEN } from "../send/rules.ts";

/** The share token shape the share and embed links use (server/src/embed.ts). */
const SHARE_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;
/** A gallery entry's id: twelve base32 characters (web/src/features/gallery/rules.ts). */
const GALLERY_ID = /^[a-z2-7]{12}$/;

/** What a link is, for the words the viewer uses. */
export type LinkKind = "send" | "share" | "gallery";

/** A link the viewer may load: its kind, the address its bytes come from, and the address to open it in Rodeo. */
export interface LinkTarget {
  readonly kind: LinkKind;
  readonly contentUrl: string;
  readonly openUrl: string;
}

/** The plain sentence a refused link gets. */
export const REFUSED_LINK =
  "The viewer can open only Rodeo links: a send link (rodeo.build/send/…), a share link (rodeo.build/?share=…) or a gallery drawing (rodeo.build/gallery/…).";

/**
 * The target a link names, or null when it is not one of this server's own links. `origins` are the
 * site's own addresses (the public address, and the app's address when it has one), without a trailing slash.
 */
export function linkTarget(link: string, origins: readonly string[]): LinkTarget | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  // a link with a user name or password is not one of Rodeo's
  if (url.username !== "" || url.password !== "") return null;
  const origin = url.origin;
  if (!origins.includes(origin)) return null;

  const send = /^\/send\/([^/]+)\/?$/.exec(url.pathname);
  if (send && SEND_TOKEN.test(send[1])) {
    return { kind: "send", contentUrl: `${origin}/api/send/${send[1]}/content`, openUrl: `${origin}/send/${send[1]}` };
  }

  const share = url.pathname === "/" || url.pathname === "" ? url.searchParams.get("share") ?? url.searchParams.get("embed") : null;
  if (share !== null && SHARE_TOKEN.test(share)) {
    const open = url.searchParams.has("share") ? "share" : "embed";
    return { kind: "share", contentUrl: `${origin}/api/s/${share}/content`, openUrl: `${origin}/?${open}=${share}` };
  }

  const gallery = /^\/gallery\/([^/]+)(?:\/[^/]*)?$/.exec(url.pathname);
  if (gallery && GALLERY_ID.test(gallery[1])) {
    return { kind: "gallery", contentUrl: `${origin}/api/gallery/entries/${gallery[1]}/download`, openUrl: `${origin}${url.pathname}` };
  }
  return null;
}
