// Real IndexedDB/Web Locks checks. In a FRESH isolated browser profile on a local Vite server:
// await (await import('/src/app/recovery.check.ts')).checkRecovery()
// Refuses to run if the origin already has backups; never run on a production origin.
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { type Backup, backupKeys, deleteBackup, deleteBackupIfUnchanged, deleteCopy, expireBackups, readCopy, RECOVERY_MAX_AGE, readBackup, Recovery, withFreeCopies, withRecovery, writeBackup } from "./recovery.ts";

function check(ok: boolean, why: string): void { if (!ok) throw new Error(why); }
export async function checkRecovery(): Promise<void> {
  check((await backupKeys()).length === 0, "Use an isolated profile with no existing backups");
  let now = 0;
  const recovery = new Recovery(() => ({ enabled: true, minutes: 1, maxBytes: 100000 }), () => now);
  const a = openVwx(blankDrawing("mm")), b = openVwx(blankDrawing("mm"));
  const add = (s = a): void => { s.addObjects(s.doc.layers()[0].id, [{ kind: "line", a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }]); };
  const advance = async (): Promise<void> => { now += 61000; await recovery.tick(); };
  const put = IDBObjectStore.prototype.put;
  try {
    recovery.track(a, () => ({ name: "same.vwx", size: 6000 })); add(a);
    // Drawing A remains tracked when B becomes active before the first tick.
    recovery.track(b, () => ({ name: "same.vwx", size: 6000 })); add(b);
    await advance();
    check((await backupKeys()).length === 1, "one drawing is serialized per tick");
    await recovery.tick();
    const keys = await backupKeys(); check(keys.length === 2, "same-name sessions need separate backups");
    let offered = 0;
    for (const key of keys) await withRecovery(key, async () => { offered++; });
    check(offered === 0, "active sessions must not be offered to another window");
    b.markSaved(); await recovery.settled();
    check((await backupKeys()).length === 1 && a.dirty, "saving B must preserve A");
    const remove = IDBObjectStore.prototype.delete;
    let deletes = 0;
    IDBObjectStore.prototype.delete = function (...args: Parameters<IDBObjectStore["delete"]>) {
      deletes++;
      return remove.apply(this, args);
    };
    try {
      b.applyRemote({ start: 0, del: 0, add: [], kind: "all", ids: [] });
      b.markSaved();
      await recovery.settled();
      check(deletes === 0, "clean remote changes do not queue storage deletions");
    } finally {
      IDBObjectStore.prototype.delete = remove;
    }
    await expireBackups(now + RECOVERY_MAX_AGE + 1);
    check((await backupKeys()).length === 1, "expiry protects active locked copies");
    a.undo(); await recovery.settled(); check((await backupKeys()).length === 0, "undo to saved clears only that backup");
    a.redo(); await advance(); check((await backupKeys()).length === 1, "redo schedules a new copy");

    // Save during the async IDB write: queued deletion must run AFTER the stale write.
    add(a);
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore["put"]>) {
      const req = put.apply(this, args); a.markSaved(); return req;
    };
    await advance(); await recovery.settled();
    check((await backupKeys()).length === 0, "pending write must not resurrect saved data");
    IDBObjectStore.prototype.put = put;

    // A successful request followed by transaction abort is not a successful backup.
    add(a);
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore["put"]>) {
      const req = put.apply(this, args); req.onsuccess = () => this.transaction.abort(); return req;
    };
    await advance(); check((await backupKeys()).length === 0, "abort must not count as persisted");
    IDBObjectStore.prototype.put = put;
    await advance(); check((await backupKeys()).length === 1, "failed storage is retried");
    await recovery.forget(a); check((await backupKeys()).length === 0, "discard deletes this session's entry");

    const changing = openVwx(blankDrawing("mm")); changing.markUnsaved();
    recovery.track(changing, () => ({ name: "changing", size: 6000 }));
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore["put"]>) {
      const req = put.apply(this, args); add(changing); return req;
    };
    await recovery.copy(changing);
    IDBObjectStore.prototype.put = put;
    await advance();
    const newer = openVwx((await readBackup((await backupKeys())[0]))!.bytes);
    check(newer.doc.objects(newer.doc.layers()[0].id).length === 1, "an edit during writing remains pending for the next copy");
    let forgotten = Promise.resolve();
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore["put"]>) {
      const req = put.apply(this, args); forgotten = recovery.forget(changing); return req;
    };
    add(changing); await advance(); await forgotten;
    IDBObjectStore.prototype.put = put;
    check((await backupKeys()).length === 0, "discard during a pending write cannot resurrect the backup");

    const big = openVwx(blankDrawing("mm")); big.markUnsaved();
    recovery.track(big, () => ({ name: "big", size: 100001 }));
    check(!await recovery.copy(big), "large files stay excluded"); await recovery.forget(big);
    const held = openVwx(blankDrawing("mm")); held.markUnsaved(); held.doc.holdsParts = () => true;
    recovery.track(held, () => ({ name: "held", size: 10 }));
    check(!await recovery.copy(held), "held parts stay excluded"); await recovery.forget(held);

    await writeBackup("latest", { name: "legacy.vwx", bytes: blankDrawing("mm"), savedAt: now });
    await withRecovery("latest", async (backup, exclusive) => {
      check(exclusive && backup.name === "legacy.vwx", "legacy backup remains recoverable");
      const bytes = (backup as Backup).bytes; const recovered = openVwx(bytes); recovered.markUnsaved();
      check(recovered.dirty, "recovered copy must require a save");
      recovery.track(recovered, () => ({ name: backup.name, size: bytes.length }));
      check(await recovery.copy(recovered), "recovered copy transferred durably");
      await deleteBackup("latest");
      check((await backupKeys()).length === 1, "transfer preserves one copy");
      recovered.markSaved(); await recovery.settled();
      check((await backupKeys()).length === 0, "explicit save clears the recovered copy");
      await recovery.forget(recovered);
    });
    check(await readBackup("latest") === null, "legacy entry removed only after successful transfer");
    const old = { name: "old", bytes: blankDrawing("mm"), savedAt: 0 };
    await writeBackup("expired", old);
    await writeBackup("recent", { ...old, savedAt: now + RECOVERY_MAX_AGE });
    await expireBackups(now + RECOVERY_MAX_AGE);
    check(await readBackup("expired") === null, "abandoned copies expire after seven days");
    check(await readBackup("recent") !== null, "recent copies survive expiry");
    await deleteBackup("recent");

    // The Recover Drawing dialog's list: every copy no window keeps, as names and times, each locked while listed.
    const live = openVwx(blankDrawing("mm")); live.markUnsaved();
    recovery.track(live, () => ({ name: "live.vwx", size: 6000 }));
    check(await recovery.copy(live), "a live drawing keeps a copy");
    await writeBackup("left-1", { ...old, name: "one.vwx", savedAt: 10 });
    await writeBackup("left-2", { ...old, name: "two.vwx", savedAt: 20 });
    let listed: string[] = [];
    await withFreeCopies(async (copies) => {
      listed = copies.map((c) => c.name).sort();
      check(copies.every((c) => !("bytes" in c)), "the list holds no drawings' bytes");
      let blocked = 0;
      await withRecovery("left-1", async () => { blocked++; });
      check(blocked === 0, "a listed copy stays locked while the dialog shows");
      const one = copies.find((c) => c.name === "one.vwx")!;
      check((await readCopy(one))?.name === "one.vwx", "a listed copy reads as listed");
      await deleteCopy(one);
      const two = copies.find((c) => c.name === "two.vwx")!;
      await writeBackup("left-2", { ...old, name: "two.vwx", savedAt: 21 });
      check(await readCopy(two) === null, "a copy changed since it was listed is not read as it");
      await deleteCopy(two);
    });
    check(listed.join() === "one.vwx,two.vwx", "the list leaves out copies an open drawing keeps");
    check(await readBackup("left-1") === null, "a listed copy can be deleted");
    check((await readBackup("left-2"))?.savedAt === 21, "a copy changed since it was listed survives deleting");
    await deleteBackup("left-2");
    await recovery.forget(live);
    check((await backupKeys()).length === 0, "closing the live drawing removes its copy");

    const locks = Object.getOwnPropertyDescriptor(navigator, "locks");
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    try {
      await writeBackup("fallback", old);
      await withRecovery("fallback", async (backup, exclusive) => {
        check(!exclusive, "exercise the no-lock fallback");
        await deleteBackupIfUnchanged("fallback", backup);
      });
      check(await readBackup("fallback") === null, "no-lock recovery can remove the original");
      await writeBackup("fallback", old);
      await writeBackup("fallback", { ...old, savedAt: 1 });
      await deleteBackupIfUnchanged("fallback", old);
      check((await readBackup("fallback"))?.savedAt === 1, "a newer copy survives stale cleanup");
    } finally {
      if (locks) Object.defineProperty(navigator, "locks", locks);
      else delete (navigator as unknown as { locks?: LockManager }).locks;
      await deleteBackup("fallback");
    }
  } finally {
    IDBObjectStore.prototype.put = put;
    await recovery.forget(a); await recovery.forget(b);
    await deleteBackup("latest");
  }
}
