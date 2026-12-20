// The web APIs the format packages may use besides ECMAScript: every browser, worker, Node (22 and later), Deno and
// Bun has them.
// Declared here, rather than taking the DOM's or Node's types, so a package that reaches for anything else (a
// canvas, a file system, a fetch) fails to typecheck in packages/tsconfig.json.

declare class TextDecoder {
  constructor(label?: string, options?: { fatal?: boolean; ignoreBOM?: boolean });
  readonly encoding: string;
  decode(input?: ArrayBufferView | ArrayBuffer, options?: { stream?: boolean }): string;
}

declare class TextEncoder {
  readonly encoding: string;
  encode(input?: string): Uint8Array;
  encodeInto(source: string, destination: Uint8Array): { read: number; written: number };
}

/** Base64 to a binary string (one character a byte), and back. */
declare function atob(data: string): string;
declare function btoa(data: string): string;

/** A file's bytes held by the runtime (a File is one), read a slice at a time. */
type BlobPart = ArrayBuffer | ArrayBufferView | Blob | string;
declare class Blob {
  constructor(parts?: readonly BlobPart[], options?: { type?: string });
  readonly size: number;
  readonly type: string;
  slice(start?: number, end?: number, contentType?: string): Blob;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Stops a long read when the program asks: only whether it was asked, and throwing when it was. */
declare class AbortSignal {
  readonly aborted: boolean;
  readonly reason: unknown;
  throwIfAborted(): void;
}

/** Random numbers good enough for ids. */
declare const crypto: { getRandomValues<T extends ArrayBufferView>(array: T): T };

/**
 * What a package needs to tell a WebAssembly module's trap from its own errors, and to start a module the
 * program hands it (compiled, or its bytes), without blocking.
 */
declare namespace WebAssembly {
  class RuntimeError extends Error {}
  class Module {}
  class Instance {
    readonly exports: Record<string, unknown>;
  }
  function compile(bytes: BufferSource): Promise<Module>;
  function instantiate(module: Module, imports?: Record<string, unknown>): Promise<Instance>;
}

/** Bytes a stream takes: the shape the browser, Node 18 and later, Deno and Bun all accept. */
type BufferSource = ArrayBufferView | ArrayBuffer;

/** The parts of the Streams API a package uses to deflate and inflate bytes (zlib or raw deflate). */
declare class ReadableStream<T> {
  getReader(): { read(): Promise<{ done: boolean; value: T }>; releaseLock(): void };
}
declare class WritableStream<T> {
  getWriter(): { write(chunk: T): Promise<void>; close(): Promise<void> };
}
declare class DecompressionStream {
  constructor(format: "deflate" | "deflate-raw" | "gzip");
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<BufferSource>;
}
declare class CompressionStream {
  constructor(format: "deflate" | "deflate-raw" | "gzip");
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<BufferSource>;
}

/** A clock for how long a step took (milliseconds, from an arbitrary start). */
declare const performance: { now(): number };
