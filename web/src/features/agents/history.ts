// What a model is sent of a conversation, and how its answer is read back. Two things keep each
// request the one before it plus what's new, so the provider's cache and the model's earlier
// thinking (which is bound to everything before it) hold: old pictures are dropped in batches, not
// one a step, and object ids are sent as short handles numbered in the order they first appear.
//
// A UUID is about 24 tokens and a handle like @12 is two; a plan of a few hundred walls is mostly
// ids. The conversation keeps the real ids: they are shortened on the way out and the model's
// handles put back on the way in, so a handle means the same object for the whole conversation.
//
// A conversation that goes on after a break is read afresh, all of it, at the full price: the
// provider's cache of it has gone. So that is when its older part is sent shortened from then on
// (trimPoint, sentMessages): long results cut to their beginning, and the tools' pictures left out.
// What the user and the model said is always sent whole, and the chat still shows everything.

import type { ChatMessage, ContentPart, ToolCall } from "./llm.ts";

/** pictures shown after a drop, and how many more may come before the oldest of them go together */
export interface PictureRule {
  readonly keep: number;
  readonly batch: number;
}

export const PLANNER_PICTURES: PictureRule = { keep: 6, batch: 12 };
export const WORKER_PICTURES: PictureRule = { keep: 4, batch: 8 };

const DROPPED = "(an earlier picture, no longer shown)";
/** whether a part stands where a picture was dropped */
export const isDropped = (p: ContentPart): boolean => p.type === "text" && p.text === DROPPED;
/** how a message with the tools' pictures begins; the user's own pictures have none of it */
export const TOOL_PICTURES = "Pictures from the tools above:";

/** what ends the result of a call that took `n` pictures, sent after it in a message of their own */
export const picturesFollow = (n: number): string => (n === 1 ? "(The picture follows.)" : `(The ${n} pictures follow.)`);

/** how many pictures follow a result, as picturesFollow said it */
export function picturesAfter(result: string): number {
  const m = /\(The (?:picture follows|(\d+) pictures follow)\.\)$/.exec(result);
  return m ? Number(m[1] ?? 1) : 0;
}

/** the provider keeps a conversation this long after its last request (Anthropic's 5-minute cache) */
export const CACHE_MS = 5 * 60_000;
/** the newest part of a conversation, always sent whole, in tokens or so */
const WHOLE = 25_000;
/** shortening is worth it from this many tokens saved */
const WORTH = 5_000;
/** an older result longer than LONG characters is sent as its first SHORT */
const LONG = 1_500;
const SHORT = 1_000;
const PICTURE_TOKENS = 1_400;

const isToolPictures = (m: ChatMessage): boolean => m.role === "user" && Array.isArray(m.content) && m.content[0]?.type === "text" && m.content[0].text.startsWith(TOOL_PICTURES);

/** about how many tokens a message is */
function sizeOf(m: ChatMessage): number {
  if (m.role === "user" && Array.isArray(m.content)) return (m.content as readonly ContentPart[]).reduce((n, p) => n + (p.type === "text" ? p.text.length / 4 : PICTURE_TOKENS), 0);
  const calls = m.role === "assistant" ? (m.tool_calls ?? []).reduce((n, c) => n + c.function.arguments.length, 0) : 0;
  return (((m.content as string | null) ?? "").length + calls) / 4;
}

/** An older message as it is sent: a long result cut short, the tools' pictures left out, the rest as it is. */
function shortened(m: ChatMessage): ChatMessage {
  if (m.role === "tool" && m.content.length > LONG) {
    // not part way through an id
    return { ...m, content: `${m.content.slice(0, SHORT).replace(/[0-9a-f-]+$/i, "")}\n(an older result, cut short: call the tool again for the rest)` };
  }
  if (isToolPictures(m)) return { role: "user", content: (m.content as readonly ContentPart[]).map((p): ContentPart => (p.type === "image_url" ? { type: "text", text: DROPPED } : p)) };
  // its thinking was about the conversation as it was
  if (m.role === "assistant" && m.reasoning_details) return { role: "assistant", content: m.content, ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}) };
  return m;
}

/**
 * Where the older part of a conversation ends, for one going on after a break: the messages before
 * it are sent shortened. `was` when shortening more would save too little to matter.
 */
export function trimPoint(messages: readonly ChatMessage[], was = 0): number {
  let whole = 0;
  let at = messages.length;
  while (at > was && whole < WHOLE) whole += sizeOf(messages[--at]);
  let saved = 0;
  for (let i = was; i < at; i++) saved += sizeOf(messages[i]) - sizeOf(shortened(messages[i]));
  return saved >= WORTH ? at : was;
}

/** The conversation as it is sent: shortened before `trimmed`, and after it with the oldest pictures dropped as prunePictures does. */
export function sentMessages(messages: readonly ChatMessage[], trimmed: number, rule: PictureRule): ChatMessage[] {
  if (!trimmed) return prunePictures(messages, rule);
  return [...messages.slice(0, trimmed).map(shortened), ...prunePictures(messages.slice(trimmed), rule)];
}

/** The conversation as it is saved, to be sent the same again: whole, but for the oldest pictures, which would fill the browser's storage. */
export function savedMessages(messages: readonly ChatMessage[], trimmed: number, rule: PictureRule): ChatMessage[] {
  if (!trimmed) return prunePictures(messages, rule);
  const older = messages.slice(0, trimmed);
  // the user's own pictures are still sent from the older part, so they are kept
  const tools = prunePictures(older.filter(isToolPictures), rule);
  let k = 0;
  return [...older.map((m) => (isToolPictures(m) ? tools[k++] : m)), ...prunePictures(messages.slice(trimmed), rule)];
}

/**
 * The messages with the oldest pictures replaced by a note, a whole batch at a time: from
 * keep + batch pictures on, the oldest batch (or batches) go, leaving keep to keep + batch − 1.
 * Running it again on its own result changes nothing, so a saved conversation is what was sent.
 */
export function prunePictures(messages: readonly ChatMessage[], rule: PictureRule): ChatMessage[] {
  let total = 0;
  for (const m of messages) if (m.role === "user" && Array.isArray(m.content)) for (const p of m.content as readonly ContentPart[]) if (p.type === "image_url") total++;
  let drop = total >= rule.keep + rule.batch ? Math.floor((total - rule.keep) / rule.batch) * rule.batch : 0;
  if (!drop) return [...messages];
  return messages.map((m): ChatMessage => {
    if (drop <= 0 || m.role !== "user" || !Array.isArray(m.content)) return m;
    const parts = (m.content as readonly ContentPart[]).map((p): ContentPart => {
      if (p.type !== "image_url" || drop <= 0) return p;
      drop--;
      return { type: "text", text: DROPPED };
    });
    return { role: "user", content: parts };
  });
}

export const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** about how long a handle is, for sizing text by what the model is sent */
export const HANDLE_LENGTH = 4;
/** a handle as written: no leading zero, so putting it back and shortening again gives the same text */
const HANDLE = /(?<![\w@])@([1-9]\d*)(?!\d)/g;

/** Short handles for the ids in one request, numbered in the order they first appear. */
export class Handles {
  private readonly numbers = new Map<string, number>();
  private readonly ids: string[] = [];

  /** the text with every id as its handle */
  short(text: string): string {
    return text.replace(UUID, (id) => {
      const key = id.toLowerCase();
      let n = this.numbers.get(key);
      if (n === undefined) {
        this.ids.push(id);
        n = this.ids.length;
        this.numbers.set(key, n);
      }
      return `@${n}`;
    });
  }

  /** the text with every known handle as its id; unknown ones are left as written */
  long(text: string): string {
    return text.replace(HANDLE, (h, n: string) => this.ids[Number(n) - 1] ?? h);
  }

  /** the messages as the model is sent them */
  messages(messages: readonly ChatMessage[]): ChatMessage[] {
    return messages.map((m): ChatMessage => {
      switch (m.role) {
        case "system":
          return { role: "system", content: this.short(m.content) };
        case "user":
          return typeof m.content === "string"
            ? { role: "user", content: this.short(m.content) }
            : { role: "user", content: m.content.map((p): ContentPart => (p.type === "text" ? { type: "text", text: this.short(p.text) } : p)) };
        case "assistant":
          return {
            role: "assistant",
            content: m.content === null ? null : this.short(m.content),
            ...(m.tool_calls ? { tool_calls: m.tool_calls.map((c) => this.call(c, (s) => this.short(s))) } : {}),
            // signed as the model wrote it, handles and all
            ...(m.reasoning_details ? { reasoning_details: m.reasoning_details } : {}),
          };
        case "tool":
          return { role: "tool", tool_call_id: m.tool_call_id, content: this.short(m.content) };
      }
    });
  }

  /** a tool call the model made, with its handles as ids */
  longCall(c: ToolCall): ToolCall {
    return this.call(c, (s) => this.long(s));
  }

  private call(c: ToolCall, f: (s: string) => string): ToolCall {
    return { ...c, function: { ...c.function, arguments: f(c.function.arguments) } };
  }
}
