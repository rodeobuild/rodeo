// A small fetch helper for the send pages. Every call is a same-site request with the header the server
// asks for. A refusal becomes an Error whose message is the sentence the server wrote, so it can be shown as it is.

const UNREACHABLE = "The Rodeo server could not be reached";
const FALLBACK = "Something went wrong. Try again.";

/** A refusal from the server: its message, and its code (plan, gone, password...). */
export class SendError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(method: string, path: string, json?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", headers: { ...headers, "X-Requested-With": "openvwx" } };
  if (json !== undefined) {
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new SendError(UNREACHABLE, 0, null);
  }
  const text = await res.text().catch(() => "");
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const body = data as { error?: unknown; code?: unknown } | null;
    const message = typeof body?.error === "string" && body.error ? body.error : FALLBACK;
    throw new SendError(message, res.status, typeof body?.code === "string" ? body.code : null);
  }
  return data as T;
}
