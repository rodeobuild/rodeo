// The viewer's side of the MCP Apps host protocol: JSON-RPC 2.0 over postMessage, with the host, which
// is the window the viewer is framed in. It listens only to that window and sends only to it. The
// frame's origin is opaque, so a message goes with no target origin, and what it carries is only
// the protocol's own messages: nothing here reads a host's globals. The methods are the standard
// ui/* ones (2026-01-26); no other host API is used.

/** The protocol version the viewer speaks. */
export const PROTOCOL_VERSION = "2026-01-26";

/** How long a request to the host may take before it is given up. */
const TIMEOUT_MS = 15_000;

type Pending = { resolve(value: unknown): void; reject(error: Error): void; timer: number };

/** What a host sends the viewer: a notification's handler returns nothing; a request's handler returns its result. */
export type Handler = (params: Record<string, any>) => unknown;

/** The host's context: its theme and the display mode the viewer is in. */
export interface HostContext {
  readonly theme?: "light" | "dark";
  readonly displayMode?: string;
}

export class Host {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly handlers = new Map<string, Handler>();

  constructor() {
    window.addEventListener("message", (event) => this.receive(event));
  }

  /** Answers a message from the host with this method. */
  on(method: string, handler: Handler): void {
    this.handlers.set(method, handler);
  }

  /** Asks the host something and resolves with its result, or rejects with its error or on timeout. */
  request<T = Record<string, any>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`the host didn't answer ${method}`));
      }, TIMEOUT_MS);
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  /** Tells the host something; no answer comes back. */
  notify(method: string, params: Record<string, unknown> = {}): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  private send(message: Record<string, unknown>): void {
    // a page opened on its own has no host: there is nothing to tell
    if (window.parent === window) return;
    window.parent.postMessage(message, "*");
  }

  private receive(event: MessageEvent): void {
    // only the window the viewer is framed in may speak to it
    if (event.source !== window.parent) return;
    const m = event.data as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { message?: string } };
    if (!m || m.jsonrpc !== "2.0") return;

    if (typeof m.method !== "string") {
      // the host's answer to one of our requests
      if (typeof m.id !== "number") return;
      const waiting = this.pending.get(m.id);
      if (!waiting) return;
      this.pending.delete(m.id);
      window.clearTimeout(waiting.timer);
      if (m.error) waiting.reject(new Error(m.error.message ?? "the host refused"));
      else waiting.resolve(m.result);
      return;
    }

    const params = (typeof m.params === "object" && m.params !== null ? m.params : {}) as Record<string, any>;
    const handler = this.handlers.get(m.method);
    if (m.id === undefined) {
      handler?.(params);
      return;
    }
    // a request from the host: answer it, with an error when the viewer has no handler for it
    if (!handler) {
      this.send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `The viewer doesn't handle ${m.method}` } });
      return;
    }
    Promise.resolve()
      .then(() => handler(params))
      .then(
        (result) => this.send({ jsonrpc: "2.0", id: m.id, result: result ?? {} }),
        (err: unknown) => this.send({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: err instanceof Error ? err.message : String(err) } }),
      );
  }
}
