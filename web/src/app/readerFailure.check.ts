// Checks the Revit read ladder (climbReads in readerFailure.ts) with a fake reader that traps once,
// twice and three times, and the messages, details and report values the failure path builds from it.
// The Revit import's worker itself (revitImport.worker.ts, started by revitFile.ts) needs a browser,
// so it is not run here: this checks the logic the worker's replies are fed into.
// Run from web/: npx tsx src/app/readerFailure.check.ts
import { cameInEmpty, climbReads, extensionOf, isOpenedEmpty, NEAR_FOUR_GB_MB, openedEmptyMessage, openedWithLessNote, readerError, readerOutOfMemoryMessage, ReaderTrap, reportSize } from "./readerFailure.ts";
import { failureGroup, failureReason, withoutName } from "../platform/failures.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A fake reader: the first `traps` reads trap (each with `memoryMb`), the rest open; `calls` counts the reads. */
function fakeReader(traps: number, memoryMb: number | undefined, message = "unreachable") {
  const calls: boolean[] = [];
  const read = async (plain: boolean): Promise<string> => {
    calls.push(plain);
    if (calls.length <= traps) throw new ReaderTrap(message, memoryMb);
    return plain ? "drawing (plain)" : "drawing";
  };
  return { read, calls };
}

/** The error the Revit failure path builds for a trap of the second read, as revitFile.ts builds it (firstMemoryMb from the first trap). */
function failTrapFor(firstMemoryMb: number | undefined) {
  return (trap: ReaderTrap): Error =>
    readerError("Revit", trap.message, {
      mb: 328.129,
      kind: "rvt",
      year: 2019,
      step: "open",
      plain: true,
      ...(trap.memoryMb !== undefined ? { memoryMb: trap.memoryMb } : {}),
      ...(firstMemoryMb !== undefined ? { firstMemoryMb } : {}),
    });
}

async function outcome<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: Error }> {
  try {
    return { ok: true, value: await p };
  } catch (error) {
    return { ok: false, error: error as Error };
  }
}

// --- the ladder: traps once, twice and three times ---
{
  // no trap: one read, the whole model, no note
  const r = fakeReader(0, undefined);
  const got = await climbReads(r.read, failTrapFor(undefined));
  check(got.plain === false && got.value === "drawing" && r.calls.join() === "false", "no trap: one whole read");
  check(got.firstMemoryMb === undefined, "no trap: no first memory");
}
{
  // traps once: the plain read opens it, with its first memory kept for the note
  const r = fakeReader(1, 3600);
  const got = await climbReads(r.read, failTrapFor(3600));
  check(got.plain === true && got.value === "drawing (plain)", "trap once: the plain read opens it");
  check(r.calls.join() === "false,true", "trap once: exactly two reads, whole then plain");
  check(got.firstMemoryMb === 3600, "trap once: the first read's memory is kept");
  check(openedWithLessNote(got.firstMemoryMb) === "opened with less: the full read ran out of memory, so some elements are boxes", "trap once at 3,600 MB: the note says it opened with less, out of memory");
  // a trap under the line is a stop, and the note says so
  const low = await climbReads(fakeReader(1, 1200).read, failTrapFor(1200));
  check(openedWithLessNote(low.firstMemoryMb) === "opened with less: the full read stopped on it, so some elements are boxes", "trap once at 1,200 MB: the note says stopped");
}
{
  // traps twice: the plain read traps too, and the error says out of memory with both memories
  const r = fakeReader(2, 3900);
  const got = await outcome(climbReads(r.read, failTrapFor(3900)));
  check(!got.ok, "trap twice: no drawing");
  if (!got.ok) {
    check(got.error.message === readerOutOfMemoryMessage("Revit"), "trap twice at 3,900 MB: the message says out of memory");
    const d = (got.error as Error & { details?: Record<string, unknown> }).details ?? {};
    check(d.reader === "Revit" && d.said === "unreachable", "trap twice: the report keeps the reader and the trap's words");
    check(d.plain === true && d.memoryMb === 3900 && d.firstMemoryMb === 3900, "trap twice: the report keeps the plain flag and both memories");
    check(d.mb === 328.129 && d.kind === "rvt" && d.year === 2019 && d.step === "open", "trap twice: the report keeps size, extension, year and step");
    check(failureReason(got.error.message) === "memory", "trap twice at 3,900 MB: counted as memory");
  }
  check(r.calls.join() === "false,true", "trap twice: the ladder makes two reads, no third");
}
{
  // traps three times: the reader would trap on every read, but the ladder stops after the second
  const r = fakeReader(3, 3900);
  const got = await outcome(climbReads(r.read, failTrapFor(3900)));
  check(!got.ok && r.calls.length === 2, "trap three times: still two reads and no third");
}

// --- the messages ---
check(readerError("Revit", "unreachable", { memoryMb: NEAR_FOUR_GB_MB - 1 }).message === "Rodeo's Revit reader stopped on this file. Send it with Help > Report a Bug…", "a trap at 3,583 MB is still 'stopped' (under the 3,584 MB line)");
check(readerError("Revit", "unreachable", { memoryMb: NEAR_FOUR_GB_MB }).message === readerOutOfMemoryMessage("Revit"), "a trap at 3,584 MB says out of memory");
check(readerError("Revit", "unreachable").message === "Rodeo's Revit reader stopped on this file. Send it with Help > Report a Bug…", "a trap with no memory known says stopped");
check(readerError("Revit", "Could not read the Revit project header", { memoryMb: 3900 }).message === "Could not read the Revit project header", "a reader's own message is kept, whatever the memory");
check(readerOutOfMemoryMessage("Revit") === "Rodeo's Revit reader ran out of memory. Send it with Help > Report a Bug…", "the out-of-memory sentence");
check(failureReason(readerOutOfMemoryMessage("Revit")) === "memory", "the out-of-memory sentence counts as memory");
check(failureReason("Rodeo's Revit reader stopped on this file. Send it with Help > Report a Bug…") === "stopped", "the stopped sentence still counts as stopped");
check(openedWithLessNote(undefined) === "opened with less: the full read stopped on it, so some elements are boxes", "a first read with no memory known: stopped");
check(openedWithLessNote(1200) === "opened with less: the full read stopped on it, so some elements are boxes", "a first read at 1,200 MB: stopped, not memory");

// --- the report values ---
check(reportSize(0) === 0 && reportSize(20480) === 0.02 && reportSize(786432) === 0.75, "under 1 MB: three decimals");
check(reportSize(1048576) === 1 && reportSize(328 * 1048576) === 328 && reportSize(328.13 * 1048576) === 328.1, "1 MB and over: one decimal");
check(extensionOf("Project Name.RVT") === "rvt" && extensionOf("noext") === "" && extensionOf(".hidden") === "" && extensionOf("a.b.rfa") === "rfa", "the extension, lower case, never the name");

// --- the failure's details never carry the file's name ---
{
  const e = readerError("Revit", "unreachable", { mb: 1, kind: "rvt", memoryMb: 3900 }) as Error & { details?: Record<string, unknown> };
  check(!JSON.stringify(e.details).includes("Project"), "details carry no file name (none was given)");
}

// a model that opens with nothing of the building in it: told as a failure, one group for every such file
{
  const none = { walls: 0, slabs: 0, openings: 0, objects: 0, symbols: 0, lights: 0, drawing: 0 };
  check(cameInEmpty(none), "a model with no elements came in empty");
  check(cameInEmpty({ ...none, drawing: 25 }), "grids alone are no building");
  check(!cameInEmpty({ ...none, drawing: 25 }, true), "2D drawings alone are something in an Archicad project");
  for (const kind of ["walls", "slabs", "openings", "objects", "symbols", "lights"] as const) check(!cameInEmpty({ ...none, [kind]: 1 }), `one of ${kind} is not empty`);
  const said = openedEmptyMessage("house.rvt");
  check(isOpenedEmpty(said), "its message is known by its words");
  check(!isOpenedEmpty("Rodeo's Revit reader stopped on this file. Send it with Help > Report a Bug…"), "a reader's stop is not empty");
  check(failureReason(said) === "empty", "it is counted as empty");
  const group = (name: string): string => failureGroup("RVT", withoutName(openedEmptyMessage(name), name));
  check(group("house 2.rvt") === group("Main St 1420.rvt"), "two files that came in empty are one group");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
