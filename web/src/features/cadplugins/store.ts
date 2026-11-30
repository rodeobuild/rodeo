// Where plug-ins from other CAD programs are kept once installed: IndexedDB ("rodeo-cadplugins"), or
// memory for this visit when the browser blocks storage. A package is the files given together for one
// program, as text (or "base64:" data), under the paths they came with.

import type { HostId } from "./kinds.ts";

export interface Package {
  /** the program and the package's name: installing one of the same program and name replaces it */
  readonly id: string;
  readonly host: HostId;
  readonly name: string;
  /** its files by path; kinds.ts keptText says how each is held */
  readonly files: Readonly<Record<string, string>>;
  readonly enabled: boolean;
  readonly installed: number;
}

const DB_NAME = "rodeo-cadplugins";
const STORE = "packages";

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
  });
}

let db: Promise<IDBDatabase | null> | null = null;
const memory = new Map<string, Package>();

function open(): Promise<IDBDatabase | null> {
  db ??= new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return db;
}

export const packageId = (host: HostId, name: string): string => `${host}:${name.toLowerCase()}`;

export async function listPackages(): Promise<Package[]> {
  const d = await open();
  const all = d ? ((await request(d.transaction(STORE, "readonly").objectStore(STORE).getAll())) as Package[]) : [...memory.values()];
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

export async function putPackage(p: Package): Promise<void> {
  const d = await open();
  if (!d) memory.set(p.id, p);
  else await request(d.transaction(STORE, "readwrite").objectStore(STORE).put(p));
}

export async function removePackage(id: string): Promise<void> {
  const d = await open();
  if (!d) memory.delete(id);
  else await request(d.transaction(STORE, "readwrite").objectStore(STORE).delete(id));
}
