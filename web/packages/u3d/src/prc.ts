// PRC (ISO 14739-1) reading, no DOM. Not yet written: parsePrc reports the stream as skipped.
import type { MeshFile } from "@rodeo.build/vwx/meshFile";

export function parsePrc(bytes: Uint8Array): MeshFile {
  if (bytes.length < 3 || bytes[0] !== 0x50 || bytes[1] !== 0x52 || bytes[2] !== 0x43) throw new Error("not a PRC stream");
  return { parts: [], skipped: { "PRC stream": 1 } };
}
