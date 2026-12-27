// The agent loop: the planner model is sent the conversation and its tools, calls tools, sees
// their results (pictures included) and goes on until it answers without a tool call. Its delegate
// tool starts subagents on the worker model, each with its own brief and the same tools, at the
// same time; their reports come back as delegate's result. Everything that happens is told to the
// panel as events, as it happens, so the user watches the text stream in and the tools work.
// A run works in one drawing (RunTarget), whichever tab is in front: runs in several drawings go on
// at once, and a call that needs the window waits until its drawing is in front. A call can name
// another open drawing (its `drawing` argument) to read, see or change that one instead.

import { behindRefusal, onDrawingClosed, type AppContext, type DrawingRef } from "../../app/ext.ts";
import { store } from "../../app/state.ts";
import { errorMessage } from "../../app/toast.ts";
import { freeWindow, useWindow } from "./busy.ts";
import { Handles, picturesFollow, PLANNER_PICTURES, sentMessages, TOOL_PICTURES, WORKER_PICTURES, type PictureRule } from "./history.ts";
import { complete, ModelError, type ChatMessage, type ContentPart, type ToolCall, type Usage } from "./llm.ts";
import type { Picture } from "./look.ts";
import { plannerPrompt, workerPrompt } from "./prompt.ts";
import type { AgentSettings } from "./settings.ts";
import { drawingName, findDrawing, toolsFor, undeclaredArg, type Need, type OutFile, type PickAnswer, type PickRequest, type SubTask, type Tool, type ToolContext, type ToolOutput } from "./tools.ts";

/** Each event names the subagent it comes from (`sub`), or none for the planner. */
export type AgentEvent =
  /**
   * a step begins: `long` puts the real ids back where the model writes its short handles for them
   * (history.ts), so what streams in can name the objects it points at
   */
  | { readonly kind: "turn"; readonly sub?: string; readonly long: (text: string) => string }
  /** the step's answer broke off and is asked for again: what it showed so far goes */
  | { readonly kind: "restart"; readonly sub?: string }
  /** the server has gone and the run is waiting for it (`on`), then it answers again (not `on`) */
  | { readonly kind: "reconnecting"; readonly sub?: string; readonly on: boolean }
  | { readonly kind: "text"; readonly sub?: string; readonly delta: string }
  | { readonly kind: "reasoning"; readonly sub?: string; readonly delta: string }
  /** a tool call being written: its name and the next piece of its arguments (JSON) */
  | { readonly kind: "writing"; readonly sub?: string; readonly index: number; readonly name: string; readonly delta: string }
  | { readonly kind: "tool"; readonly sub?: string; readonly id: string; readonly name: string; readonly label: string; readonly args: Record<string, unknown> }
  | { readonly kind: "progress"; readonly sub?: string; readonly id: string; readonly text: string }
  /** a call waiting for its drawing (the run's own or another it names) to come to the front (`why`), and going on once it has */
  | { readonly kind: "wait"; readonly sub?: string; readonly id: string; readonly why: string; readonly drawing: DrawingRef }
  | { readonly kind: "resume"; readonly sub?: string; readonly id: string }
  | {
      readonly kind: "result";
      readonly sub?: string;
      readonly id: string;
      readonly ok: boolean;
      readonly text: string;
      readonly images: readonly Picture[];
      readonly files: readonly OutFile[];
      /** the objects the call made or changed in `drawing`, as far as the edits said (for showing where it worked) */
      readonly touched: readonly string[];
      readonly drawing: DrawingRef | null;
    }
  | { readonly kind: "sub_start"; readonly sub: string; readonly parent: string; readonly title: string; readonly model: string }
  | { readonly kind: "sub_end"; readonly sub: string; readonly ok: boolean; readonly report: string }
  | { readonly kind: "usage"; readonly sub?: string; readonly model: string; readonly usage: Usage };

export interface RunOptions {
  readonly app: AppContext;
  /** the drawing it works in */
  readonly target: RunTarget;
  readonly settings: AgentSettings;
  /** the conversation so far, ending with the user's new message */
  readonly history: readonly ChatMessage[];
  /** the messages of it before this one are sent shortened (history.ts) */
  readonly trimmed?: number;
  readonly attachments: ReadonlyMap<string, File>;
  readonly signal: AbortSignal;
  onEvent(e: AgentEvent): void;
  /**
   * the planner's step is over: `added` is a copy of what the run has added to the conversation so
   * far (closed, so no call is left without its result), for the panel to save as it goes
   */
  readonly onStep?: (added: ChatMessage[]) => void;
  /** asks the user to point at something for call `id` and resolves with their answer (the chat shows the request); rejects when the run stops */
  readonly pick?: (id: string, request: PickRequest) => Promise<PickAnswer>;
}

/**
 * The drawing a conversation's runs work in: the one in front when it began (or, begun with none
 * open, the first one in front when a tool needs one), and one a run opens after that.
 */
export class RunTarget {
  constructor(
    private d: DrawingRef | null,
    private readonly app: AppContext,
    private readonly moved: (d: DrawingRef) => void,
  ) {}

  get current(): DrawingRef | null {
    return this.d;
  }

  drawing(): DrawingRef {
    if (!this.d) {
      const front = this.app.frontDrawing();
      if (front) this.follow(front);
    }
    if (!this.d) throw new Error("No drawing is open. Ask the user to open one (or import a file they attach).");
    if (!this.d.isOpen()) throw new Error("The drawing this conversation works in has been closed.");
    return this.d;
  }

  follow(d: DrawingRef): void {
    if (d === this.d) return;
    this.d = d;
    this.moved(d);
  }
}

const WORKER_STEPS = 40;
/** the most objects of one call the chat is told of (it shows where a call worked, not every part of a big model) */
const MAX_TOUCHED = 400;
const MAX_TOKENS = 16_000;

interface Loop {
  readonly model: string;
  readonly system: string;
  readonly messages: ChatMessage[];
  readonly tools: readonly Tool[];
  /** model requests it may take before it stops and reports; the planner has no limit */
  readonly maxSteps?: number;
  readonly pictures: PictureRule;
  readonly sub?: string;
  readonly delegate?: (callId: string, tasks: readonly SubTask[]) => Promise<string>;
  /** the messages before this one are sent shortened */
  readonly trimmed?: number;
  /** where the conversation the run adds to begins (the planner's onStep copies from here) */
  readonly addedFrom?: number;
}

/** What a run added to the conversation, and how it ended. */
export interface RunEnd {
  readonly added: ChatMessage[];
  readonly stopped: boolean;
  /** the error that ended it, if one did, and the server's reason for it ("credit": out of AI credit) */
  readonly error: string | null;
  readonly errorCode: string | null;
}

/** Runs the planner on the conversation. Never throws: a stop or an error still keeps what was done. */
export async function runAgent(opts: RunOptions): Promise<RunEnd> {
  const { settings } = opts;
  const messages: ChatMessage[] = [...opts.history];
  const start = messages.length;
  const delegate = async (callId: string, tasks: readonly SubTask[]): Promise<string> => {
    const reports = await Promise.all(tasks.map((t, i) => runWorker(opts, `${callId}:${i}`, callId, t)));
    return reports.join("\n\n");
  };
  let error: string | null = null;
  let errorCode: string | null = null;
  try {
    await loop(opts, {
      model: settings.planner,
      system: plannerPrompt(),
      messages,
      tools: toolsFor(true),
      pictures: PLANNER_PICTURES,
      delegate,
      addedFrom: start,
      trimmed: opts.trimmed,
    });
  } catch (err) {
    if (!opts.signal.aborted) {
      error = errorMessage(err);
      errorCode = err instanceof ModelError ? (err.code ?? null) : null;
    }
  }
  closeCalls(messages);
  return { added: messages.slice(start), stopped: opts.signal.aborted, error, errorCode };
}

async function runWorker(opts: RunOptions, sub: string, parent: string, task: SubTask): Promise<string> {
  const model = opts.settings.worker;
  opts.onEvent({ kind: "sub_start", sub, parent, title: task.title, model });
  const messages: ChatMessage[] = [{ role: "user", content: task.instructions }];
  try {
    const report = await loop(opts, {
      model,
      system: workerPrompt(),
      messages,
      tools: toolsFor(false),
      maxSteps: WORKER_STEPS,
      pictures: WORKER_PICTURES,
      sub,
    });
    opts.onEvent({ kind: "sub_end", sub, ok: true, report });
    return `## ${task.title}\n${report || "(no report)"}`;
  } catch (err) {
    if (opts.signal.aborted) throw err;
    const report = `failed: ${errorMessage(err)}`;
    opts.onEvent({ kind: "sub_end", sub, ok: false, report });
    return `## ${task.title}\n${report}`;
  }
}

/** One model's run: requests and tool calls until it answers. Resolves with its last text. */
async function loop(opts: RunOptions, l: Loop): Promise<string> {
  const { signal, onEvent } = opts;
  const byName = new Map(l.tools.map((t) => [t.spec.function.name, t]));
  const specs = l.tools.map((t) => t.spec);
  const maxSteps = l.maxSteps ?? Infinity;
  // the planner's steps are told to the panel as they end (its onStep); a subagent's are not
  const stepEnded = (): void => {
    if (l.sub || !opts.onStep) return;
    const added = l.messages.slice(l.addedFrom ?? 0);
    closeCalls(added, NOT_RUN_NOTE);
    opts.onStep(added);
  };
  for (let step = 0; step < maxSteps; step++) {
    const handles = new Handles();
    const sent = handles.messages([{ role: "system", content: l.system }, ...sentMessages(l.messages, l.trimmed ?? 0, l.pictures)]);
    onEvent({ kind: "turn", sub: l.sub, long: (text) => handles.long(text) });
    const answer = await complete(
      { model: l.model, messages: sent, tools: specs, maxTokens: MAX_TOKENS },
      {
        text: (delta) => onEvent({ kind: "text", sub: l.sub, delta }),
        reasoning: (delta) => onEvent({ kind: "reasoning", sub: l.sub, delta }),
        toolInput: (index, name, delta) => onEvent({ kind: "writing", sub: l.sub, index, name, delta }),
        restart: () => onEvent({ kind: "restart", sub: l.sub }),
        reconnecting: (on) => onEvent({ kind: "reconnecting", sub: l.sub, on }),
      },
      signal,
    );
    if (answer.usage) onEvent({ kind: "usage", sub: l.sub, model: l.model, usage: answer.usage });
    // the conversation keeps the real ids: the model's handles are put back
    const content = handles.long(answer.content);
    const calls = answer.toolCalls.map((c) => handles.longCall(c));
    l.messages.push({
      role: "assistant",
      content: content || null,
      ...(calls.length ? { tool_calls: calls } : {}),
      // sent back next step, so the model goes on from its thinking rather than redoing it
      ...(answer.reasoning.length ? { reasoning_details: answer.reasoning } : {}),
    });
    if (!calls.length) {
      stepEnded();
      return content;
    }
    const pictures: Picture[] = [];
    // in order: edits depend on the ones before them
    for (const call of calls) {
      if (signal.aborted) break;
      const out = await runTool(opts, l, byName, call);
      const seen = out.images?.length ?? 0;
      l.messages.push({ role: "tool", tool_call_id: call.id, content: seen ? `${out.text}\n${picturesFollow(seen)}` : out.text });
      pictures.push(...(out.images ?? []));
    }
    if (pictures.length) {
      const parts: ContentPart[] = [{ type: "text", text: TOOL_PICTURES }];
      for (const p of pictures) parts.push({ type: "text", text: p.caption }, { type: "image_url", image_url: { url: p.url } });
      l.messages.push({ role: "user", content: parts });
    }
    stepEnded();
    if (signal.aborted) throw new DOMException("Stopped", "AbortError");
  }
  const note = `I stopped after ${maxSteps} steps, the limit for a subagent, before finishing the task.`;
  l.messages.push({ role: "assistant", content: note });
  onEvent({ kind: "text", sub: l.sub, delta: `\n\n${note}` });
  return note;
}

async function runTool(opts: RunOptions, l: Loop, byName: ReadonlyMap<string, Tool>, call: ToolCall): Promise<ToolOutput> {
  const { onEvent } = opts;
  const tool = byName.get(call.function.name);
  let args: Record<string, unknown> = {};
  let bad: string | null = null;
  try {
    const parsed: unknown = JSON.parse(call.function.arguments || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
    else bad = "the arguments must be a JSON object";
  } catch {
    bad = "the arguments weren't valid JSON";
  }
  // another open drawing the call names, found once: null works in the run's own
  const home = (): DrawingRef => opts.target.drawing();
  let other: DrawingRef | null = null;
  if (!bad && args.drawing !== undefined && args.drawing !== null && args.drawing !== "") {
    try {
      other = findDrawing(opts.app, args.drawing, home);
      if (other === opts.target.current) other = null;
    } catch (err) {
      bad = errorMessage(err);
    }
  }
  const drawing = (): DrawingRef => {
    if (!other) return home();
    if (!other.isOpen()) throw new Error("that drawing has been closed");
    return other;
  };
  let label = tool ? safeLabel(tool, args) : call.function.name;
  if (other) label = `${label} · ${drawingName(opts.app, other).replace(/\.[^.]+$/, "")}`;
  const touched = new Set<string>();
  let touchedIn: DrawingRef | null = null;
  onEvent({ kind: "tool", sub: l.sub, id: call.id, name: call.function.name, label, args });
  let out: ToolOutput;
  if (!tool) out = { text: `There is no tool called ${call.function.name}.`, error: true };
  else if (bad) out = { text: `Error: ${bad}.`, error: true };
  // an argument the tool doesn't take (a misspelt filter, say) is named, not ignored; naming the run's own drawing does no harm
  else if (undeclaredArg(tool, other ? args : { ...args, drawing: null })) out = { text: `Error: ${undeclaredArg(tool, other ? args : { ...args, drawing: null })}.`, error: true };
  else {
    const ctx: ToolContext = {
      app: opts.app,
      drawing,
      find: (name) => findDrawing(opts.app, name, home),
      // a drawing a call in another one opens doesn't take the conversation with it
      follow: (d) => {
        if (!other) opts.target.follow(d);
      },
      signal: opts.signal,
      attachments: opts.attachments,
      progress: (text) => onEvent({ kind: "progress", sub: l.sub, id: call.id, text }),
      delegate: l.delegate ? (tasks) => l.delegate!(call.id, tasks) : undefined,
      pick: opts.pick && !l.sub ? (request) => opts.pick!(call.id, request) : undefined,
    };
    const need = needOf(tool, args);
    let unwatch: (() => void) | null = null;
    try {
      if (need) await untilFree(opts, l, call.id, need, drawing());
      // the drawing in front stays in front while the call works in the window (busy.ts)
      if (need === "window") useWindow(call.id, label, drawing());
      // what the call makes or changes, so the chat can show where in the drawing it worked
      touchedIn = drawing();
      unwatch = touchedIn.session.onChange((e) => {
        if (e.kind !== "objects" || e.origin) return;
        for (const id of e.ids) if (touched.size < MAX_TOUCHED) touched.add(id);
      });
      out = await tool.run(args, ctx);
    } catch (err) {
      if (opts.signal.aborted) out = { text: "Stopped by the user.", error: true };
      else out = { text: `Error: ${errorMessage(err)}`, error: true };
    } finally {
      unwatch?.();
      freeWindow(call.id);
    }
    // a tool Stop cuts short can still return (a killed script's worker answers), so it says it stopped
    if (opts.signal.aborted) out = { text: "Stopped by the user.", error: true };
  }
  // only what is still there: a call that made and deleted things leaves nothing to show
  const left = touchedIn ? [...touched].filter((id) => touchedIn!.isOpen() && touchedIn!.session.doc.object(id) !== null) : [];
  onEvent({ kind: "result", sub: l.sub, id: call.id, ok: !out.error, text: out.text, images: out.images ?? [], files: out.files ?? [], touched: left, drawing: touchedIn });
  return out;
}

function needOf(tool: Tool, args: Record<string, unknown>): Need | undefined {
  const n = tool.needs;
  if (typeof n !== "function") return n;
  try {
    return n(args);
  } catch {
    return "window";
  }
}

/**
 * Waits until the call's drawing `d` can take a call that needs `need`: one needing the window
 * waits for it to be in front, an edit only where it can't be changed from behind.
 */
async function untilFree(opts: RunOptions, l: Loop, id: string, need: Need, d: DrawingRef): Promise<void> {
  const why = (): string | null => {
    if (d.isShown()) return null;
    return need === "window" ? "it works in the window" : behindRefusal(d);
  };
  const first = why();
  if (!first) return;
  opts.onEvent({ kind: "wait", sub: l.sub, id, why: first, drawing: d });
  await new Promise<void>((resolve, reject) => {
    const check = (): void => {
      if (opts.signal.aborted) reject(new DOMException("Stopped", "AbortError"));
      else if (!d.isOpen()) reject(new Error("the drawing was closed"));
      else if (why()) return;
      else resolve();
      off();
      offClosed();
      opts.signal.removeEventListener("abort", check);
    };
    const off = store.on("session", check);
    // closing a drawing behind another tab changes no session: its closing is heard of apart
    const offClosed = onDrawingClosed(() => queueMicrotask(check));
    opts.signal.addEventListener("abort", check);
  });
  opts.onEvent({ kind: "resume", sub: l.sub, id });
}

function safeLabel(tool: Tool, args: Record<string, unknown>): string {
  try {
    return tool.label(args);
  } catch {
    return tool.spec.function.name;
  }
}

/** What a call that never ran says in the conversation, when the run stopped before it. */
const STOPPED_NOTE = "Stopped by the user before this ran.";
/** the same for a copy taken while the run goes on: the call was cut off before it ran */
const NOT_RUN_NOTE = "Not run: the run was cut off before this call.";

/** A run stopped between a tool call and its result still leaves every call answered, so the conversation can go on. */
function closeCalls(messages: ChatMessage[], note = STOPPED_NOTE): void {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant" || !m.tool_calls?.length) continue;
    const answered = new Set(messages.slice(i + 1).flatMap((x) => (x.role === "tool" ? [x.tool_call_id] : [])));
    const missing = m.tool_calls.filter((c) => !answered.has(c.id));
    if (!missing.length) return;
    // the results go straight after the calls, before any pictures
    let at = i + 1;
    while (at < messages.length && messages[at].role === "tool") at++;
    messages.splice(at, 0, ...missing.map((c): ChatMessage => ({ role: "tool", tool_call_id: c.id, content: note })));
    return;
  }
}
