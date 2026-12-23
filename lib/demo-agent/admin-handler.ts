// /api/admin/demo-agent — the demo agent's admin routes, behind requireAdmin (each route.ts). Contract:
//   GET                              → DemoAdminState (lib/demo-agent/contract.ts)
//   PUT  /draft   { text, rev }      → { savedAt, rev }
//   POST /ask     { question, text } → { answer, known, ms }    from the text sent, saved or not; counts in the ceiling.
//                                                               ms = from the request's arrival to the answer, as a call counts it:
//                                                               at limits.answerMsMax or more, a caller hears « I don't have that »
//   POST /prepare { rev }            → { preparedId, summary }  one model request; the site does not change
//   POST /publish { preparedId }     → { published: { at } }    exactly what that prepare returned
//   POST /back    { rev }            → { published: { at } | null }  the previous version, its text back in the draft;
//                                                               null = the original coffee shop is back
//   POST /original {}                → { published: null }      the original coffee shop; the draft is not touched
// Errors: { error } and nothing else, but not_enough's `missing`:
//   400 text_empty | text_too_long (the text, or the question) | invalid_body (not the shape above)
//   409 draft_changed (a stale rev, or nothing to go back to: read again) | prepare_expired
//       publish_closed (publish and back only, while DEMO_PUBLISH_OPEN is false: refused before anything is read or written)
//   422 not_enough + missing   429 daily_limit | rate_limited (+ Retry-After)   503 unavailable
// Every I/O is injected; nothing of the text, a question or an answer is ever logged.
import { NextResponse } from "next/server";

import { askText, DEMO_ANSWER_DEADLINE_MS } from "@/lib/demo-agent/answer";
import { cleanText, DEMO_QUESTION_MAX, DEMO_TEXT_MAX, type DemoAdminState, type DemoErrorCode } from "@/lib/demo-agent/contract";
import type { MeteredCall } from "@/lib/demo-agent/model";
import { prepareText } from "@/lib/demo-agent/prepare";
import type { goBack, goOriginal, publish, readDraft, readState, saveDraft, savePending } from "@/lib/demo-agent/store";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import type { SampleAgentLanguage } from "@/lib/sample-agent";

/** The admin's own try is read on a screen, not on a call: no need to cut it at 1.8 s. */
export const DEMO_ASK_DEADLINE_MS = 15_000;
export const DEMO_ADMIN_LIMITS = {
  ask: { bucket: "demo_agent_ask", windowMs: 60_000, perAccount: 20, global: 60 },
  prepare: { bucket: "demo_agent_prepare", windowMs: 10 * 60_000, perAccount: 10, global: 30 },
} as const;
/** 20,000 characters of any script, JSON-escaped. */
const MAX_BODY_BYTES = 256 * 1024;

export interface DemoAdminDeps {
  call: MeteredCall;
  store: { readState: typeof readState; readDraft: typeof readDraft; saveDraft: typeof saveDraft; savePending: typeof savePending; publish: typeof publish; goBack: typeof goBack; goOriginal: typeof goOriginal };
  spend: () => Promise<{ todayUsd: number; capUsd: number }>;
  consume: (args: { bucket: string; accountId: string; windowMs: number; perAccount: number; global: number }) => Promise<RateLimitResult>;
  onPublished: (adminId: string) => Promise<void>;
  /** DEMO_PUBLISH_OPEN; a test sets its own. */
  publishOpen: boolean;
  /** Milliseconds; injected in tests. */
  now?: () => number;
}

const NO_STORE = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });
const STATUS: Record<DemoErrorCode | "invalid_body", number> = {
  invalid_body: 400, text_empty: 400, text_too_long: 400, draft_changed: 409, prepare_expired: 409, publish_closed: 409, not_enough: 422, daily_limit: 429, rate_limited: 429, unavailable: 503,
};
const refuse = (error: DemoErrorCode | "invalid_body", extra: object = {}, headers?: Record<string, string>) => json({ error, ...extra }, STATUS[error], headers);

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return null;
  try {
    const raw = await req.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return null;
    const v: unknown = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const isRev = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

function checkText(raw: string, max: number): { text: string } | { error: DemoErrorCode } {
  const text = cleanText(raw);
  return !text ? { error: "text_empty" } : text.length > max ? { error: "text_too_long" } : { text };
}

/** Anything unexpected (the database first) → 503 { error: "unavailable" }, never a detail. */
async function safely(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch {
    console.error("[demo-agent] an admin request failed");
    return refuse("unavailable");
  }
}

async function limited(rule: (typeof DEMO_ADMIN_LIMITS)[keyof typeof DEMO_ADMIN_LIMITS], adminId: string, deps: DemoAdminDeps): Promise<Response | null> {
  const r = await deps.consume({ ...rule, accountId: adminId });
  return r.ok ? null : refuse("rate_limited", {}, { "Retry-After": String(Math.max(1, r.retryAfterSec)) });
}

/** The language of a question typed by the admin: Hebrew letters, else English words, else French. */
export function questionLanguage(q: string): SampleAgentLanguage {
  if (/[\u05d0-\u05ea]/.test(q)) return "he";
  const words = q.toLowerCase().match(/\p{L}+/gu) ?? [];
  const hits = (list: string) => words.filter((w) => list.split(" ").includes(w)).length;
  const en = hits("the a an is are do does did what when where which who how much many can could you your i my it there have has open cost price for of to and with");
  const fr = hits("le la les un une des est sont que quel quelle quels quelles quand où ou qui comment combien puis peut pouvez vous votre vos je mon ma il elle avez a pour de du et avec ouvert prix coûte");
  return en > fr ? "en" : "fr";
}

export const handleDemoState = (deps: DemoAdminDeps): Promise<Response> =>
  safely(async () => {
    const [s, spend] = await Promise.all([deps.store.readState(), deps.spend()]);
    return json({
      draft: s.draft,
      published: s.published ? { at: s.published.at } : null,
      changed: s.changed,
      previous: !s.previous ? null : "original" in s.previous ? { original: true } : { at: s.previous.at, summary: s.previous.prepared },
      limits: { textMax: DEMO_TEXT_MAX, questionMax: DEMO_QUESTION_MAX, answerMsMax: DEMO_ANSWER_DEADLINE_MS },
      spend,
      publishOpen: deps.publishOpen,
    } satisfies DemoAdminState);
  });

export const handleDemoDraft = (req: Request, deps: DemoAdminDeps): Promise<Response> =>
  safely(async () => {
    const b = await readBody(req);
    if (!b || typeof b.text !== "string" || !isRev(b.rev)) return refuse("invalid_body");
    const t = checkText(b.text, DEMO_TEXT_MAX);
    if ("error" in t) return refuse(t.error);
    const r = await deps.store.saveDraft(t.text, b.rev);
    return r.ok ? json({ savedAt: r.savedAt, rev: r.rev }) : refuse(r.error);
  });

export const handleDemoAsk = (req: Request, adminId: string, deps: DemoAdminDeps): Promise<Response> =>
  safely(async () => {
    const now = deps.now ?? (() => performance.now());
    const startedAt = now();
    const b = await readBody(req);
    if (!b || typeof b.text !== "string" || typeof b.question !== "string") return refuse("invalid_body");
    const t = checkText(b.text, DEMO_TEXT_MAX);
    if ("error" in t) return refuse(t.error);
    const q = checkText(b.question, DEMO_QUESTION_MAX);
    if ("error" in q) return refuse(q.error);
    const stop = await limited(DEMO_ADMIN_LIMITS.ask, adminId, deps);
    if (stop) return stop;
    const { failure, answer, known } = await askText(t.text, q.text, questionLanguage(q.text), deps.call, DEMO_ASK_DEADLINE_MS);
    return failure ? refuse(failure) : json({ answer, known, ms: Math.max(0, Math.round(now() - startedAt)) });
  });

export const handleDemoPrepare = (req: Request, adminId: string, deps: DemoAdminDeps): Promise<Response> =>
  safely(async () => {
    const b = await readBody(req);
    if (!b || !isRev(b.rev)) return refuse("invalid_body");
    const d = await deps.store.readDraft();
    if (d.rev !== b.rev) return refuse("draft_changed");
    const stop = await limited(DEMO_ADMIN_LIMITS.prepare, adminId, deps);
    if (stop) return stop;
    const r = await prepareText(d.text, deps.call);
    if (!r.ok) return r.error === "not_enough" ? refuse("not_enough", { missing: r.missing }) : refuse(r.error);
    const kept = await deps.store.savePending({ rev: d.rev, text: d.text, prepared: r.prepared });
    return kept.ok ? json({ preparedId: kept.id, summary: r.prepared }) : refuse(kept.error);
  });

/** The change is committed: a failure of what follows (the log line) must not say otherwise. */
async function published(at: string | null, adminId: string, deps: DemoAdminDeps): Promise<Response> {
  await deps.onPublished(adminId).catch(() => console.error("[demo-agent] published, but the event was not logged"));
  return json({ published: at === null ? null : { at } });
}

export const handleDemoPublish = (req: Request, adminId: string, deps: DemoAdminDeps): Promise<Response> =>
  safely(async () => {
    if (!deps.publishOpen) return refuse("publish_closed");
    const b = await readBody(req);
    if (!b || typeof b.preparedId !== "string") return refuse("invalid_body");
    const r = await deps.store.publish(b.preparedId);
    return r.ok ? published(r.at, adminId, deps) : refuse(r.error);
  });

export const handleDemoBack = (req: Request, adminId: string, deps: DemoAdminDeps): Promise<Response> =>
  safely(async () => {
    if (!deps.publishOpen) return refuse("publish_closed");
    const b = await readBody(req);
    if (!b || !isRev(b.rev)) return refuse("invalid_body");
    const r = await deps.store.goBack(b.rev);
    return r.ok ? published(r.at, adminId, deps) : refuse(r.error);
  });

export const handleDemoOriginal = (adminId: string, deps: DemoAdminDeps): Promise<Response> =>
  safely(async () => ((await deps.store.goOriginal()).changed ? published(null, adminId, deps) : json({ published: null })));
