// A stand-in for the user, for checks and for running programs with nobody there: each question takes
// the next answer from a list given beforehand and is written down, and a question with no answer left
// is cancelled (as Esc), so a program can never wait for ever. No DOM.

import type { Answer, InputEvent, LispUi, TempLine, V3 } from "./host.ts";

/** An answer as a check writes it: a point, typed text, "" for Enter, null for Esc, or a full Answer. */
export type Scripted = V3 | string | null | readonly string[] | { readonly id: string; readonly at?: V3 } | Answer<unknown> | InputEvent;

export class ScriptedUi implements LispUi {
  /** what was asked, in order: the method and its prompt */
  readonly asked: { readonly method: string; readonly prompt: string }[] = [];
  readonly alerts: string[] = [];
  readonly drawn: TempLine[] = [];
  readonly statuses: string[] = [];
  private readonly queue: Scripted[];

  constructor(answers: readonly Scripted[] = []) {
    this.queue = [...answers];
  }

  /** Adds answers after those waiting. */
  push(...answers: Scripted[]): void {
    this.queue.push(...answers);
  }

  get remaining(): number {
    return this.queue.length;
  }

  private next<T>(method: string, prompt: string, value: (a: Scripted) => Answer<T> | null): Promise<Answer<T>> {
    this.asked.push({ method, prompt });
    if (!this.queue.length) return Promise.resolve({ kind: "cancel" });
    const a = this.queue.shift() as Scripted;
    if (a === null) return Promise.resolve({ kind: "cancel" });
    if (a === "") return Promise.resolve({ kind: "enter" });
    if (typeof a === "object" && !Array.isArray(a) && "kind" in a && ["value", "keyword", "text", "enter", "cancel"].includes(a.kind)) return Promise.resolve(a as Answer<T>);
    const made = value(a);
    if (!made) throw new Error(`the scripted answer ${JSON.stringify(a)} doesn't fit ${method} (${prompt.trim()})`);
    return Promise.resolve(made);
  }

  private static word<T>(o: { keywords?: readonly string[]; arbitrary?: boolean }, typed: string): Answer<T> | null {
    const key = typed.toLowerCase();
    for (const k of o.keywords ?? []) {
      const short = k.replace(/[^A-Z0-9]/g, "").toLowerCase();
      if (k.toLowerCase() === key || (short !== "" && short === key)) return { kind: "keyword", word: k };
    }
    return o.arbitrary ? { kind: "text", text: typed } : null;
  }

  point(o: { prompt: string; keywords?: readonly string[]; arbitrary?: boolean }): Promise<Answer<V3>> {
    return this.next<V3>("point", o.prompt, (a) => (Array.isArray(a) && typeof a[0] === "number" ? { kind: "value", value: a as unknown as V3 } : typeof a === "string" ? ScriptedUi.word<V3>(o, a) : null));
  }

  text(o: { prompt: string; keywords?: readonly string[]; arbitrary?: boolean; spaces?: boolean }): Promise<Answer<string>> {
    return this.next<string>("text", o.prompt, (a) => (typeof a === "string" ? (ScriptedUi.word<string>({ keywords: o.keywords }, a) ?? { kind: "value", value: a }) : null));
  }

  entity(o: { prompt: string; keywords?: readonly string[]; arbitrary?: boolean }): Promise<Answer<{ id: string; at: V3 }>> {
    return this.next<{ id: string; at: V3 }>("entity", o.prompt, (a) => {
      if (typeof a === "string") return ScriptedUi.word<{ id: string; at: V3 }>(o, a);
      if (typeof a === "object" && a !== null && "id" in a) return { kind: "value", value: { id: a.id, at: a.at ?? [0, 0, 0] } };
      return null;
    });
  }

  entities(o: { prompt?: string; accept?: (id: string) => boolean }): Promise<Answer<readonly string[]>> {
    return this.next<readonly string[]>("entities", o.prompt ?? "", (a) => (Array.isArray(a) && a.every((x) => typeof x === "string") ? { kind: "value", value: (a as string[]).filter((id) => !o.accept || o.accept(id)) } : null));
  }

  alert(text: string): Promise<void> {
    this.alerts.push(text);
    return Promise.resolve();
  }

  file(o: { title: string }): Promise<string | null> {
    this.asked.push({ method: "file", prompt: o.title });
    const a = this.queue.shift();
    return Promise.resolve(typeof a === "string" && a !== "" ? a : null);
  }

  color(o: { initial: number }): Promise<number | null> {
    this.asked.push({ method: "color", prompt: String(o.initial) });
    const a = this.queue.shift();
    return Promise.resolve(typeof a === "string" && a !== "" ? Number(a) : null);
  }

  event(): Promise<InputEvent> {
    this.asked.push({ method: "event", prompt: "" });
    const a = this.queue.shift();
    if (a && typeof a === "object" && !Array.isArray(a) && "kind" in a && ["move", "pick", "key", "rightclick", "cancel"].includes(a.kind)) return Promise.resolve(a as InputEvent);
    return Promise.resolve({ kind: "cancel" });
  }

  draw(lines: readonly TempLine[]): void {
    this.drawn.push(...lines);
  }

  clear(): void {
    this.drawn.length = 0;
  }

  status(text: string): void {
    this.statuses.push(text);
  }
}
