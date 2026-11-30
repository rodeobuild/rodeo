// The hosts of other CAD programs' plug-ins: each registers itself here (its language's runtime and
// that program's calls), and the installer, the Plug-ins menu and the command line reach them all
// through this one list.

import type { Row } from "../../app/menu.ts";
import type { HostId } from "./kinds.ts";
import type { Package } from "./store.ts";

/** A command a plug-in defines, as the command line and the menus run it. */
export interface GuestCommand {
  /** what is typed to run it ("ZZ", "DrawStair") */
  readonly name: string;
  /** what a menu shows, when it differs */
  readonly label?: string;
  run(): void | Promise<void>;
}

export interface GuestHost {
  readonly id: HostId;
  /**
   * Loads the host with the packages that are turned on, replacing what it had loaded. Called as the
   * editor starts when any are installed, and again after one is installed, turned on or off, or
   * removed. A package that fails to load is the host's to report; the others still load.
   */
  load(packages: readonly Package[]): void | Promise<void>;
  /** its rows of the Plug-ins menu, under its program's name */
  menu(): Row[];
  /** the commands its plug-ins define now */
  commands(): readonly GuestCommand[];
}

const hosts = new Map<HostId, GuestHost>();
const watchers: (() => void)[] = [];

export function registerGuestHost(host: GuestHost): void {
  if (hosts.has(host.id)) throw new Error(`the ${host.id} host is registered twice`);
  hosts.set(host.id, host);
}

export function guestHost(id: HostId): GuestHost | undefined {
  return hosts.get(id);
}

export function guestHosts(): readonly GuestHost[] {
  return [...hosts.values()];
}

/** Every command the installed plug-ins define, whichever program each was written for. */
export function guestCommands(): GuestCommand[] {
  return guestHosts().flatMap((host) => [...host.commands()]);
}

/** Calls `fn` when the hosts' commands or menus may have changed (a package loaded, a command defined). */
export function onGuestChange(fn: () => void): void {
  watchers.push(fn);
}

/** A host says its commands or menus changed. */
export function guestChanged(): void {
  for (const fn of watchers) fn();
}
