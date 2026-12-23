// The demo agent's ONE way to a model: the worst case reserved on the daily ceiling first, a hard deadline over
// everything (the reservation included), the real cost settled after. Never throws, never logs a content.
// The request itself is injected (DemoModel): tests pass a fake, production openaiDemoModel (the same key order as
// lib/summarize.ts: REALTIME_API_KEY, else OPENAI_API_KEY).
import type { Reservation, SpendGate } from "@/lib/demo-agent/spend";

const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
/** The default of lib/summarize.ts. Its own variable: changing the summaries' model must not change the demo. */
export const DEMO_DEFAULT_MODEL = "gpt-5.4-mini";
export const demoModelName = (env: { DEMO_AGENT_MODEL?: string } = process.env as { DEMO_AGENT_MODEL?: string }): string => env.DEMO_AGENT_MODEL?.trim() || DEMO_DEFAULT_MODEL;

/** US dollars per million tokens = millionths of a dollar per token. To recheck when the supplier changes its prices. */
type Price = { input: number; output: number };
const PRICES: Record<string, Price> = { "gpt-5.4-mini": { input: 0.75, output: 4.5 } };
/** A model we have no price for: a high one, so the ceiling is met early rather than late. */
const UNKNOWN_PRICE: Price = { input: 10, output: 60 };
export const priceOf = (model: string): Price => (Object.hasOwn(PRICES, model) ? PRICES[model] : UNKNOWN_PRICE);
export const costMicro = (model: string, input: number, output: number): number => Math.ceil(input * priceOf(model).input + output * priceOf(model).output);

export type DemoModelRequest = {
  model: string;
  /** Our rules. Never holds the text or a question. */
  system: string;
  /** Data, delimited by the caller. */
  user: string[];
  schema: { name: string; schema: Record<string, unknown> };
  maxOutputTokens: number;
};
export type DemoModelReply = { content: string | null; usage: { input: number; output: number } | null };
export type DemoModel = (req: DemoModelRequest, signal: AbortSignal) => Promise<DemoModelReply>;

/** The supplier refused the request before doing any work: nothing to pay. */
export class DemoModelNotBilled extends Error {}

/** A token is at least one byte, so the bytes bound the tokens; plus what the supplier adds around the messages. */
export function worstCaseMicro(req: DemoModelRequest): number {
  const bytes = Buffer.byteLength([req.system, ...req.user, JSON.stringify(req.schema)].join("\n"), "utf8");
  return costMicro(req.model, bytes + 500, req.maxOutputTokens);
}

export type MeteredResult = { ok: true; content: string } | { ok: false; reason: "daily_limit" | "unavailable" };
export type MeteredCall = (req: DemoModelRequest, deadlineMs: number) => Promise<MeteredResult>;

export function meteredCall(deps: { model: DemoModel; spend: SpendGate }): MeteredCall {
  return async (req, deadlineMs) => {
    const unavailable: MeteredResult = { ok: false, reason: "unavailable" };
    if (deadlineMs <= 0) return unavailable;
    const ctl = new AbortController();
    // Never awaited: the answer doesn't wait for the accounts. A lost correction leaves the worst case counted.
    const settle = (r: Reservation, actual: number) => void deps.spend.settle(r, actual).catch(() => undefined);
    const work = async (): Promise<MeteredResult> => {
      const reservation = await deps.spend.reserve(worstCaseMicro(req));
      if (!reservation) return { ok: false, reason: "daily_limit" };
      if (ctl.signal.aborted) {
        settle(reservation, 0); // too late: nothing was sent
        return unavailable;
      }
      try {
        const reply = await deps.model(req, ctl.signal);
        if (reply.usage) settle(reservation, costMicro(req.model, reply.usage.input, reply.usage.output));
        return reply.content ? { ok: true, content: reply.content } : unavailable;
      } catch (e) {
        if (e instanceof DemoModelNotBilled) settle(reservation, 0);
        return unavailable;
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<MeteredResult>((resolve) => {
      timer = setTimeout(() => {
        ctl.abort();
        resolve(unavailable);
      }, deadlineMs);
    });
    try {
      return await Promise.race([work().catch(() => unavailable), deadline]);
    } finally {
      clearTimeout(timer);
    }
  };
}

const count = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** OpenAI Chat Completions with a strict structured output. `fetchImpl` and `apiKey` are injected in tests. */
export function openaiDemoModel(opts: { fetchImpl?: typeof fetch; apiKey?: () => string } = {}): DemoModel {
  const apiKey = opts.apiKey ?? (() => process.env.REALTIME_API_KEY ?? process.env.OPENAI_API_KEY ?? "");
  return async (req, signal) => {
    const key = apiKey();
    if (!key) throw new DemoModelNotBilled("no model key");
    const res = await (opts.fetchImpl ?? fetch)(OPENAI_CHAT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        model: req.model,
        max_completion_tokens: req.maxOutputTokens,
        response_format: { type: "json_schema", json_schema: { name: req.schema.name, strict: true, schema: req.schema.schema } },
        messages: [{ role: "system", content: req.system }, ...req.user.map((content) => ({ role: "user", content }))],
      }),
    });
    // The body of an error is never read: it could quote the request.
    if (!res.ok) throw new DemoModelNotBilled(`model http ${res.status}`);
    const data = (await res.json()) as {
      choices?: Array<{ finish_reason?: string; message?: { content?: unknown; refusal?: unknown } }>;
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    };
    const c = data.choices?.[0];
    const input = count(data.usage?.prompt_tokens);
    const output = count(data.usage?.completion_tokens);
    const content = c && c.finish_reason !== "length" && !c.message?.refusal && typeof c.message?.content === "string" ? c.message.content : null;
    return { content, usage: input !== null && output !== null ? { input, output } : null };
  };
}
