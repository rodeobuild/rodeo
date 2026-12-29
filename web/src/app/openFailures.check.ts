// Checks what Open says for a file it can't open as its name promises (openFailures.ts): a file the browser can no
// longer read, a Vectorworks header that doesn't describe a whole drawing, the bytes of a misnamed file, and the
// renamed name a misnamed file is opened under. Run: node --import tsx src/app/openFailures.check.ts
import {
  bytesRefusal,
  extensionName,
  factsLine,
  headerFacts,
  headerFactsOf,
  headerRefusal,
  isUnreadableFileError,
  misnamedToast,
  readableFile,
  renamedWith,
  stemOf,
  u32beAt,
  unreadableMessage,
} from "./openFailures.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const bytes = (...b: number[]): Uint8Array => new Uint8Array(b);
const named = (name: string, message: string): Error => Object.assign(new Error(message), { name });

// 1. an unreadable file is told apart from a reader's error
check(isUnreadableFileError(named("NotReadableError", "The requested file could not be read")), "NotReadableError is an unreadable file");
check(isUnreadableFileError(named("NotFoundError", "a file was not found")), "NotFoundError is an unreadable file");
check(isUnreadableFileError(new Error("The requested file could not be read, typically due to permission problems")), "the browser's words for it are recognised by message");
check(!isUnreadableFileError(new Error("the picture could not be read")), "a reader that could not read a part is not an unreadable file");
check(!isUnreadableFileError(new Error("settings block is outside the file")), "a reader's own message is not an unreadable file");
check(unreadableMessage("plan.vwx") === "plan.vwx changed or moved since you picked it. Open it again.", "the unreadable sentence names the file and says what to do");

// 2. a Vectorworks header that doesn't describe a whole drawing
const cut = headerRefusal("settings block is outside the file", "a.vwx", 150_000, 9_000_000);
check(cut !== null && cut.startsWith("a.vwx is cut short") && cut.includes("Copy or download it again"), `a header that names more bytes than the file has says the file is cut short (${cut})`);
const notWhole = headerRefusal("settings block is outside the file", "Noname", 150_000, 150_000);
check(notWhole === "Noname is a Vectorworks file, but not a whole drawing.", `a header of the right size whose settings block lies outside the file is not a whole drawing (${notWhole})`);
check(headerRefusal("it isn't a Vectorworks file; it doesn't start the way one does", "x.vwx", 10, null) === "x.vwx doesn't start the way a Vectorworks drawing does.", "a name that promises a drawing without its header says so");
check(headerRefusal("some other reader message", "x", 10, null) === null, "any other reader message is left to the caller");
check(u32beAt(bytes(0, 0, 0x01, 0x02, 0x03), 1) === 0x00010203, "u32be is read big-endian at an offset");

// 3. the bytes of a misnamed file
check(bytesRefusal(new Uint8Array(4096), "cloud.vwx")?.includes("all zeros") === true, "zero-filled bytes say the cloud file has not finished downloading");
check(bytesRefusal(bytes(0x50, 0x4b, 3, 4, 0, 0), "a.vwx")?.includes("ZIP archive") === true, "a ZIP archive is named as one");
check(bytesRefusal(new TextEncoder().encode("<!DOCTYPE html><html>"), "a.vwx")?.includes("web page") === true, "a web page saved by mistake is named as one");
check(bytesRefusal(new TextEncoder().encode("AC1027 drawing bytes"), "a.vwx") === null, "bytes of no certain kind get no refusal of their own");

// 4. names
check(extensionName("plan.vwx") === "vwx" && extensionName("plan") === "" && extensionName("plan.") === "", "extensionName: none for no extension or a dot at the end");
check(stemOf("plan.vwx") === "plan" && stemOf("plan") === "plan" && stemOf("my.house.sta") === "my.house", "stemOf drops only a real extension");
check(renamedWith("plan.vwx", "dwg") === "plan.dwg", "a .vwx name renamed for DWG");
check(renamedWith("plan", "dwg") === "plan.dwg", "a name with no extension gets the format's");
check(renamedWith("site.v2", "pdf") === "site.pdf", "an unknown extension is replaced");
check(misnamedToast("DWG", "plan.vwx") === "plan.vwx is really a DWG file. Opened it as DWG.", "the misnamed toast says what it is and what it opened as");

// 5. a file whose read fails is read again, then from a fresh File from its handle
class Gone extends Blob {
  override slice(): Blob {
    return {
      arrayBuffer: async () => {
        throw named("NotReadableError", "The requested file could not be read");
      },
    } as unknown as Blob;
  }
}
const fresh = new Blob([new Uint8Array(64)]);
const handle = { getFile: async () => fresh } as unknown as FileSystemFileHandle;
const got = await readableFile(new Gone(), handle, 1);
check(got === fresh, "an unreadable file comes back as a fresh File from its handle");
const none = await readableFile(new Gone(), null, 1);
check(none === null, "an unreadable file with no handle is refused after the retry");
const readable = new Blob([new Uint8Array(8)]);
check((await readableFile(readable, null, 1)) === readable, "a readable file is used as it is");

// the numbers a failed open's report has of a Vectorworks file's header, and nothing else of the file
{
  const head = new Uint8Array(0x94 + 40).fill(0x41);
  const text = (at: number, t: string): void => head.set(new TextEncoder().encode(t), at);
  const at = new DataView(head.buffer);
  text(0x0e, "VW28.0.3 VW30.0.1\0".padEnd(0x20, "\0"));
  text(0x3a, "VectorWorks\0");
  at.setUint32(0, 2176);
  at.setUint16(0x36, 0);
  at.setUint32(0x50, 802_123);
  at.setUint32(0x54, 0);
  const facts = headerFacts(head, 3_399_462_912);
  check(JSON.stringify(facts) === JSON.stringify({ bytes: 3_399_462_912, declared: 0, made: 28, saved: 30, format: 0, build: 802_123, settings: 2176 }), `a header's numbers: ${factsLine(facts)}`);
  check(Object.values(facts).every((v) => typeof v === "number"), "are numbers, every one");
  text(0x0e, "\0".repeat(0x20));
  check(!("saved" in headerFacts(head, 5)), "a header that names no version has none");
  check(JSON.stringify(await headerFactsOf(new Blob([head]))) === JSON.stringify(headerFacts(head, head.length)), "the same from a file on disk");
  text(0x3a, "Something");
  check(Object.keys(headerFacts(head, 5)).length === 0 && Object.keys(headerFacts(head.subarray(0, 60), 5)).length === 0, "another kind of file, or a few bytes of one, has none");
  const gone = { size: 9, slice: () => ({ arrayBuffer: () => Promise.reject(named("NotReadableError", "gone")) }) } as unknown as Blob;
  check(Object.keys(await headerFactsOf(gone)).length === 0, "nor has a file that can't be read again");
}

console.log(failures ? `${failures} failures` : "all checks ok");
if (failures) process.exit(1);
