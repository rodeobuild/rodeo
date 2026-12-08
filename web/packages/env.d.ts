// The web APIs the format packages may use besides ECMAScript: every browser, worker, Node, Deno and Bun has them.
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
}

/** Base64 to a binary string (one character a byte), and back. */
declare function atob(data: string): string;
declare function btoa(data: string): string;
