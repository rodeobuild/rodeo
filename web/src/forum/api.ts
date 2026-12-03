// A small fetch helper for the forum's page. Every call is a same-site request with the header the
// server asks for. A refusal becomes an Error whose message is the sentence the server wrote, so it
// can be shown as it is.

const UNREACHABLE = "The Rodeo server could not be reached";
const FALLBACK = "Something went wrong. Try again.";

/** A picture's or a file's bytes, sent as they are (not as JSON). */
export interface RawBody {
  readonly bytes: Blob;
  readonly contentType: string;
}

export async function api<T = unknown>(method: string, path: string, json?: unknown, raw?: RawBody, extra?: Record<string, string>): Promise<T> {
  const headers: Record<string, string> = { ...extra, "X-Requested-With": "openvwx" };
  const init: RequestInit = { method, credentials: "same-origin", headers };
  if (raw) {
    headers["Content-Type"] = raw.contentType;
    init.body = raw.bytes;
  } else if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  }

  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error(UNREACHABLE);
  }
  let text: string;
  try {
    text = await res.text();
  } catch {
    throw new Error(UNREACHABLE);
  }
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const error = data !== null && typeof data === "object" && "error" in data ? (data as { error: unknown }).error : undefined;
    throw new Error(typeof error === "string" && error ? error : FALLBACK);
  }
  return data as T;
}
