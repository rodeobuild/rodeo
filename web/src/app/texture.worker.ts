// The worker a model's pictures are made ready in (textureAside.ts): one picture a message, answered as it is done.

import type { MeshTexture } from "@rodeo.build/format";
import type { ImageTextureSpec } from "@rodeo.build/vwx";
import { textureSpec } from "./textureSpecs.ts";
import { buffersOf } from "./transfer.ts";

export interface TextureRequest {
  readonly at: number;
  readonly texture: MeshTexture;
  readonly mm: number;
}
export interface TextureReply {
  readonly at: number;
  /** without its image (`same`) where that is the one sent */
  readonly spec: (Omit<ImageTextureSpec, "image"> & { readonly image?: Uint8Array }) | null;
}

const scope = self as unknown as { onmessage: ((e: MessageEvent<TextureRequest>) => void) | null; postMessage(message: TextureReply, transfer: Transferable[]): void };

scope.onmessage = async ({ data: { at, texture, mm } }) => {
  const made = await textureSpec(texture, mm);
  const spec = made && made.image === texture.image ? { ...made, image: undefined } : made;
  scope.postMessage({ at, spec }, buffersOf(spec));
};
