// Where the landing page's buttons go: the editor (APP_URL on the server, which writes it into the
// page as <meta name="rodeo-app">), the desktop app's installers on GitHub, and the project's pages.

declare const __RODEO_DESKTOP_VERSION__: string;

export type Platform = "mac" | "windows" | "linux";

/** The desktop app's version this build was made beside (desktop/package.json, through vite.config.ts). */
export const DESKTOP_VERSION: string = __RODEO_DESKTOP_VERSION__;

const RELEASE = `https://github.com/rodeobuild/rodeo/releases/download/desktop-v${DESKTOP_VERSION}`;

export const GITHUB = "https://github.com/rodeobuild/rodeo";
export const RELEASES = "https://github.com/rodeobuild/rodeo/releases?q=desktop-v&expanded=true";

export interface Download {
  readonly platform: Platform;
  /** "macOS" */
  readonly name: string;
  /** "Universal .dmg" */
  readonly kind: string;
  readonly url: string;
}

/** An installer's address, or the releases page when this build does not know the version. */
const installer = (file: string): string => (DESKTOP_VERSION ? `${RELEASE}/Rodeo-${DESKTOP_VERSION}-${file}` : RELEASES);

export const DOWNLOADS: readonly Download[] = [
  { platform: "mac", name: "macOS", kind: "Universal .dmg", url: installer("macos-universal.dmg") },
  { platform: "windows", name: "Windows", kind: "64-bit installer", url: installer("windows-x64-setup.exe") },
  { platform: "linux", name: "Linux", kind: "AppImage", url: installer("linux-x86_64.AppImage") },
];

export const LINUX_DEB = installer("linux-amd64.deb");

/** The visitor's system, or null on a phone or tablet (the desktop app does not run there). */
export function platform(): Platform | null {
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return null;
  if (/Mac/i.test(ua)) return "mac";
  if (/Win/i.test(ua)) return "windows";
  if (/Linux|X11|CrOS/i.test(ua)) return "linux";
  return null;
}

/**
 * The editor's address. The server writes it into the page; a page opened from the dev server or a
 * static build uses the editor beside it.
 */
export function appUrl(): string {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="rodeo-app"]')?.content;
  if (meta) return meta.replace(/\/+$/, "") + "/";
  return new URL("./", location.href).href;
}
