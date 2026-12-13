// The manage keys of the sends this browser made, kept in its localStorage, so the sender can delete a
// send later from the same browser. A key is the only way a guest deletes a send, and it is never sent
// anywhere but that send's own address. The list also says each send's name and when it is gone.

const KEY = "rodeo.send.sends";

export interface Kept {
  readonly token: string;
  readonly key: string;
  readonly name: string;
  readonly expiresAt: string;
}

export function keptSends(): Kept[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? (list as Kept[]).filter((k) => typeof k.token === "string" && typeof k.key === "string") : [];
  } catch {
    // storage may be off (private windows): then nothing is kept, and the list shows only what the account has
    return [];
  }
}

export function keep(entry: Kept): void {
  const rest = keptSends().filter((k) => k.token !== entry.token);
  try {
    localStorage.setItem(KEY, JSON.stringify([entry, ...rest].slice(0, 200)));
  } catch {
    // no room or no storage: the send still works, it just can't be deleted from here later
  }
}

export function forget(token: string): void {
  const rest = keptSends().filter((k) => k.token !== token);
  try {
    localStorage.setItem(KEY, JSON.stringify(rest));
  } catch {
    // nothing to do: the list is only a convenience
  }
}

export function keyOf(token: string): string | null {
  return keptSends().find((k) => k.token === token)?.key ?? null;
}
