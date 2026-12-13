// Sends a file to the server in parts (api: POST /api/send/uploads, PUT parts, POST .../finish). Each
// part is a slice of the file, so the page never holds all of it twice; a part that fails is sent again
// from where the server says it stopped. Progress is the bytes the server has taken, as a fraction.

import { api, SendError } from "./api.ts";

/** One part: well under Cloudflare's per-request limit (100 MB). */
const PART = 8 * 1024 * 1024;
const TRIES = 3;

export interface Sent {
  readonly send: { readonly token: string; readonly name: string; readonly size: number; readonly expiresAt: string; readonly url: string };
  readonly manageKey: string;
}

/** A PUT of one part, with its progress reported as the bytes it has sent so far. */
function putPart(id: string, offset: number, body: Blob, progress: (sent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/send/uploads/${id}?offset=${offset}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-Requested-With", "openvwx");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) progress(offset + e.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let body: { error?: unknown; code?: unknown } = {};
      try {
        body = JSON.parse(xhr.responseText) as typeof body;
      } catch {
        // not JSON: the message below stands
      }
      const message = typeof body.error === "string" && body.error ? body.error : "The file did not arrive. Try again.";
      reject(new SendError(message, xhr.status, typeof body.code === "string" ? body.code : null));
    };
    xhr.onerror = () => reject(new Error("The connection dropped"));
    xhr.onabort = () => reject(new Error("The upload was cancelled"));
    xhr.send(body);
  });
}

/** Sends the bytes of `file` as an upload of `purpose` (file, poster or logo); answers with the upload's id. */
export async function uploadBytes(file: Blob, name: string, purpose: "file" | "poster" | "logo", progress: (sent: number) => void): Promise<string> {
  const { id } = await api<{ id: string }>("POST", "/api/send/uploads", { name, size: file.size, purpose });
  let offset = 0;
  let tries = 0;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + PART);
    try {
      await putPart(id, offset, file.slice(offset, end), progress);
      offset = end;
      tries = 0;
    } catch (err) {
      // a refusal is final; a dropped line is tried again from where the server says it has the bytes
      if (err instanceof SendError || ++tries >= TRIES) throw err;
      const got = await api<{ size: number }>("GET", `/api/send/uploads/${id}`);
      offset = got.size;
      progress(offset);
    }
  }
  return id;
}

/** Makes the send from an upload of its file, with the pictures and options it was given. */
export function finishSend(id: string, options: { poster?: string; logo?: string; password?: string; brandName?: string }): Promise<Sent> {
  return api<Sent>("POST", `/api/send/uploads/${id}/finish`, options);
}
