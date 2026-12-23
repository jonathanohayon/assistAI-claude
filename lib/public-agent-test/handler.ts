// POST /api/public/agent-test — the vox site's public "test your agent" box
// (J3). A visitor pastes their agent's URL; we send it ONE labelled test
// question and say whether it answered, and how fast. SERVER-ONLY. Every I/O
// is injected: the route wires the real ones (lib/public-agent-test/deps.ts),
// tests inject fakes (no DB, no DNS, no network).
//
// Ships INERT: PUBLIC_AGENT_TEST unset → 404 on every site.
//
// Request (JSON, at most 4 KB):  { url: string, language?: "fr" | "en",
//                                  question?: "budget" | "milk" | "espresso" }
//   (the salon's old ids hours / prices / address / booking are still accepted, mapped to today's chips)
//   (`question`: a preset chip, honoured for the sample agent's exact URL only)
//   With a published demo text (lib/demo-agent) the chips are ITS three questions (GET /api/public/demo-agent:
//   their ids and words); without `question`, the first one. Nothing published: everything below is unchanged.
// Responses (no-store):
//   200 { ok: true, ms, fitsVoice }          the visitor's agent answered (ms = ITS time) within
//                                            the LEAD budget (2.5 s); fitsVoice = ms <= the voice
//                                            budget (2 s, lib/tools/client-agent-budgets.ts)
//   200 { ok: false, reason }                ClientAgentTestReason, never more
//   200 { ok: true, ms: 0, fitsVoice: true, sample: { question, answer } }
//                                            the vox SAMPLE agent's exact URL ONLY: its script,
//                                            run IN-PROCESS (no fetch); any other URL never
//                                            gets text back
//   400 { error: "invalid_body" }
//   409 { error: "question_changed", questions }   a chip that is no longer one of the published questions (a tab
//                                            opened before a publish); `questions` = today's, as the GET gives them
//   403 (empty body)                         Origin missing or not the vox site's own
//   404 (empty body)                         switch off, not vox, not via the relay
//   429 { error: "rate_limited" } + Retry-After
//   429 { error: "sample_rate_limited" } + Retry-After   the sample's own bucket (20 / 10 min / IP)
//   503 { error: "unavailable" }             the limiter is down (fails closed)
// NEVER the remote body, headers, status text or resolved address.
//
// Order of the gates (each refusal happens before anything is counted or sent):
//   1. the switch                     → 404
//   2. vox only, RELAY ONLY (VP (c)): the request must carry a VALID relay
//      pair (lib/site-resolve.ts isRelayed) and resolve to vox; a request
//      reaching the origin directly (vox Host, no relay) → 404. /api skips
//      proxy.ts, so this route checks the relay itself.
//   3. Origin header === siteOrigin("vox") (VP (a)) → 403
//   4. the hash key (HKDF of AUTH_SECRET) and the relayed client IP
//      (relayedClientIp ONLY, never a visitor header) → 404 when missing
//   5. the body                                     → 400
//   5b. the vox SAMPLE agent's exact URL (lib/sample-agent.ts): its own per-IP
//      bucket 20 / 10 min (→ 429 sample_rate_limited), then its script
//      in-process; no host / global count, no fetch, no alert. Steps 6-10
//      are for every other URL.
//   6. per hashed IP 5 / 10 min (VP (b): the key is an HMAC of the IP, the
//      raw IP is never stored nor logged)           → 429
//   7. the URL's static shape (no DNS): a refused shape answers
//      { ok: false, reason: "blocked_address" } without counting the host
//   8. per target host 10 / hour (the host's HMAC is the key)  → 429
//   9. global 200 / hour; hitting it raises ONE admin alert per day → 429
//  10. the test: checkAgentUrl + safeFetch (connect-time re-resolution, no
//      redirects, 2.5 s, 64 KB), labelled body (VP (d)).

import { createHmac, hkdfSync } from "node:crypto";

import { preparedAnswer } from "@/lib/demo-agent/answer";
import { DEMO_UNKNOWN, type DemoPublished } from "@/lib/demo-agent/contract";
import { DEMO_QUESTION_ID_RE, publicDemoQuestions } from "@/lib/demo-agent/public";
import { checkAgentUrlShape, safeFetch, type Resolver, type Transport } from "@/lib/net/safe-url";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import { LEGACY_SAMPLE_QUESTION_IDS, SAMPLE_AGENT_URL, SAMPLE_QUESTION_IDS, SAMPLE_QUESTIONS, sampleAnswer, type SampleQuestionId } from "@/lib/sample-agent";
import { isRelayed, relayedClientIp, resolveSite, siteHostMap, type SiteEnv } from "@/lib/site-resolve";
import { siteOrigin } from "@/lib/sites";
import { CLIENT_AGENT_BUDGET_MS } from "@/lib/tools/client-agent-budgets";
import { runPublicAgentTest, type ClientAgentTestResult, type TestFetch } from "@/lib/tools/client-agent-test";

/** The switch: ONE reader. "on" (any case) turns the endpoint on; anything else = off. */
export function publicAgentTestEnabled(env: SiteEnv = process.env): boolean {
  return (env.PUBLIC_AGENT_TEST ?? "").trim().toLowerCase() === "on";
}

export const PUBLIC_AGENT_TEST_LANGUAGES = ["fr", "en"] as const;
export type PublicAgentTestLanguage = (typeof PUBLIC_AGENT_TEST_LANGUAGES)[number];
export const PUBLIC_AGENT_TEST_MAX_BODY_BYTES = 4096;
export const PUBLIC_AGENT_TEST_MAX_URL_LENGTH = 2048;

const MIN = 60_000;
const HOUR = 60 * MIN;
/** The three limits (DB-backed consumeRateLimit buckets). */
export const PUBLIC_AGENT_TEST_LIMITS = {
  // `global` on the per-IP / per-host buckets only bounds the ledger's size;
  // the real ceiling is the global bucket below.
  ip: { bucket: "public_agent_test_ip", windowMs: 10 * MIN, perAccount: 5, global: 1000 },
  host: { bucket: "public_agent_test_host", windowMs: HOUR, perAccount: 10, global: 1000 },
  global: { bucket: "public_agent_test_global", windowMs: HOUR, perAccount: 200, global: 200 },
  // The vox SAMPLE agent's exact URL only: its own per-IP bucket, and NO host
  // or global count (the global ceiling and its alert guard fetches to
  // third-party hosts; a sample test fetches nothing, see below).
  sampleIp: { bucket: "public_agent_test_sample_ip", windowMs: 10 * MIN, perAccount: 20, global: 1000 },
} as const;
/** The one account id of the global bucket. */
export const GLOBAL_KEY = "all";

export const PUBLIC_AGENT_TEST_ALERT = {
  key: "public_agent_test_global_ceiling",
  severity: "warning",
  dedupMs: 24 * HOUR,
  subject: "Public agent test: hourly ceiling reached",
  body:
    "The vox site's public \"test your agent\" endpoint reached its global ceiling (200 tests per hour) " +
    "and is refusing tests until the hour rolls over. Either real traffic grew or someone is using it " +
    "to send requests. Turn it off with PUBLIC_AGENT_TEST unset if needed. At most one alert per day.",
} as const;

export interface ConsumeArgs {
  bucket: string;
  accountId: string;
  windowMs: number;
  perAccount: number;
  global: number;
}

export interface PublicAgentTestDeps {
  env: SiteEnv;
  /** consumeRateLimit (lib/rate-limit-db.ts). */
  consume(args: ConsumeArgs): Promise<RateLimitResult>;
  /** The global-ceiling alert (fire and forget; never throws into the response). */
  alertGlobalCeiling(): Promise<unknown>;
  /** The published demo text (lib/demo-agent/published.ts); absent or null = the coffee shop's script. Never throws. */
  publishedDemo?(): Promise<DemoPublished | null>;
  /** Tests only: the DNS resolver and the HTTPS transport given to safeFetch. */
  resolver?: Resolver;
  transport?: Transport;
  now?: () => number;
}

const HASH_INFO = "tamara-public-agent-test-v1";
let keyCache: { secret: string; key: Buffer } | null = null;

/** The limiter's hash key: HKDF-SHA256(AUTH_SECRET), null when AUTH_SECRET is unset. */
export function publicAgentTestKey(env: SiteEnv): Buffer | null {
  const secret = env.AUTH_SECRET;
  if (!secret) return null;
  if (keyCache?.secret !== secret) {
    keyCache = { secret, key: Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), HASH_INFO, 32)) };
  }
  return keyCache.key;
}

/** The keyed hash stored in a counter instead of the value (an IP or a host). */
export function limiterKey(key: Buffer, kind: "ip" | "host", value: string): string {
  return createHmac("sha256", key).update(`${kind}:${value}`, "utf8").digest("base64url");
}

const NO_STORE = { "cache-control": "no-store" };
const empty = (status: number) => new Response(null, { status, headers: NO_STORE });
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...NO_STORE, ...extra } });
const rateLimited = (retryAfterSec: number) =>
  json({ error: "rate_limited" }, 429, { "Retry-After": String(Math.max(1, retryAfterSec)) });

/** `chip`: the question id as sent, when it could be one of a published demo text's (`question` is null then unless it is also one of ours). */
async function readBody(req: Request): Promise<{ url: string; language: PublicAgentTestLanguage; question: SampleQuestionId | null; chip: string | null } | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > PUBLIC_AGENT_TEST_MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (Buffer.byteLength(text, "utf8") > PUBLIC_AGENT_TEST_MAX_BODY_BYTES) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const b = v as Record<string, unknown>;
  if (typeof b.url !== "string" || !b.url.trim() || b.url.length > PUBLIC_AGENT_TEST_MAX_URL_LENGTH) return null;
  if (b.language !== undefined && !PUBLIC_AGENT_TEST_LANGUAGES.includes(b.language as PublicAgentTestLanguage)) return null;
  // Optional: one of the sample's preset question ids (the page's chips). Used
  // ONLY for the sample agent's exact URL; any other value is refused.
  const question = typeof b.question === "string" ? (SAMPLE_QUESTION_IDS.includes(b.question as SampleQuestionId) ? (b.question as SampleQuestionId) : LEGACY_SAMPLE_QUESTION_IDS[b.question]) : undefined;
  const publishedId = typeof b.question === "string" && DEMO_QUESTION_ID_RE.test(b.question);
  if (b.question !== undefined && !question && !publishedId) return null;
  return {
    url: b.url.trim(),
    language: (b.language as PublicAgentTestLanguage | undefined) ?? "fr",
    question: question ?? null,
    chip: typeof b.question === "string" ? b.question : null,
  };
}

/** The sample agent's exact URL (lib/sample-agent.ts), compared after URL normalisation. */
export function isSampleAgentUrl(url: URL): boolean {
  return url.href === new URL(SAMPLE_AGENT_URL).href;
}

export async function handlePublicAgentTest(req: Request, deps: PublicAgentTestDeps): Promise<Response> {
  const { env } = deps;
  if (!publicAgentTestEnabled(env)) return empty(404);

  // (c) RELAY ONLY, vox only.
  if (!isRelayed(req.headers, env)) return empty(404);
  if (resolveSite(req.headers, env).site !== "vox") return empty(404);

  // (a) same-origin: the vox site's own origin, exactly.
  const voxOrigin = siteOrigin("vox", siteHostMap(env));
  const origin = req.headers.get("origin");
  if (!voxOrigin || !origin || origin !== voxOrigin) return empty(403);

  // (b) + (c): a keyed hash of the RELAYED client IP; never a visitor header.
  const key = publicAgentTestKey(env);
  const ip = relayedClientIp(req.headers, env);
  if (!key || !ip) return empty(404);

  const body = await readBody(req);
  if (!body) return json({ error: "invalid_body" }, 400);
  const shape = checkAgentUrlShape(body.url);
  const isSample = shape.ok && isSampleAgentUrl(shape.url);
  // A published text's chip means nothing (400, as before) while none is published.
  const unknownChip = body.chip !== null && body.question === null;
  const demo = isSample || unknownChip ? ((await deps.publishedDemo?.().catch(() => null)) ?? null) : null;
  if (unknownChip && !demo) return json({ error: "invalid_body" }, 400);

  const consume = async (limit: (typeof PUBLIC_AGENT_TEST_LIMITS)[keyof typeof PUBLIC_AGENT_TEST_LIMITS], accountId: string) =>
    deps.consume({ bucket: limit.bucket, accountId, windowMs: limit.windowMs, perAccount: limit.perAccount, global: limit.global });

  // The vox SAMPLE agent's exact URL (lib/sample-agent.ts, after URL
  // normalisation) is answered IN-PROCESS: the same script its public route
  // serves, with NO HTTP hop. So a demo test never reaches that route, never
  // shares its per-IP limit with a real call's turns (the worker's egress IP),
  // and fetches nothing from anyone. Its own per-IP bucket; no host / global.
  if (isSample) {
    try {
      const perIp = await consume(PUBLIC_AGENT_TEST_LIMITS.sampleIp, limiterKey(key, "ip", ip));
      // Its own code: the card shows a plain sentence for it, not an error.
      if (!perIp.ok) return json({ error: "sample_rate_limited" }, 429, { "Retry-After": String(Math.max(1, perIp.retryAfterSec)) });
    } catch {
      return json({ error: "unavailable" }, 503);
    }
    if (demo) {
      const questions = publicDemoQuestions(demo);
      const list = questions[body.language];
      const chosen = body.chip === null ? list[0] : list.find((q) => q.id === body.chip);
      if (!chosen) return json({ error: "question_changed", questions }, 409);
      const answer = preparedAnswer(demo, chosen.text, body.language)?.answer ?? DEMO_UNKNOWN[body.language];
      return json({ ok: true, ms: 0, fitsVoice: true, sample: { question: chosen.text, answer } });
    }
    const question = SAMPLE_QUESTIONS[body.language][body.question ?? "budget"];
    return json({ ok: true, ms: 0, fitsVoice: true, sample: { question, answer: sampleAnswer(question, body.language) } });
  }

  try {
    const perIp = await consume(PUBLIC_AGENT_TEST_LIMITS.ip, limiterKey(key, "ip", ip));
    if (!perIp.ok) return rateLimited(perIp.retryAfterSec);

    // Static shape only (no DNS): a refused URL is answered, not counted per host.
    if (!shape.ok) return json({ ok: false, reason: "blocked_address" } satisfies ClientAgentTestResult);

    const perHost = await consume(PUBLIC_AGENT_TEST_LIMITS.host, limiterKey(key, "host", shape.hostname));
    if (!perHost.ok) return rateLimited(perHost.retryAfterSec);

    const global = await consume(PUBLIC_AGENT_TEST_LIMITS.global, GLOBAL_KEY);
    if (!global.ok) {
      void Promise.resolve()
        .then(() => deps.alertGlobalCeiling())
        .catch(() => undefined);
      return rateLimited(global.retryAfterSec);
    }
  } catch {
    return json({ error: "unavailable" }, 503);
  }

  const fetch: TestFetch = (url, init, opts) =>
    safeFetch(url, init, { ...opts, resolver: deps.resolver, transport: deps.transport });
  // Any other agent: the fixed test question, NO text back (a visitor's agent
  // is never echoed onto our page). Rebuilt field by field: nothing else from
  // the run can reach the response.
  const result = await runPublicAgentTest({ url: body.url, language: body.language }, { fetch, now: deps.now });
  return json(
    result.ok ? { ok: true, ms: result.ms, fitsVoice: result.ms <= CLIENT_AGENT_BUDGET_MS.voice } : { ok: false, reason: result.reason },
  );
}
