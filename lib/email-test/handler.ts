// POST /api/dashboard/notifications/email-test — the handler, with every I/O
// injected (route.ts wires the real ones; tests inject fakes, so no test ever
// sends an email).
//
// Responses (neutral codes only: no supplier name, no configuration name, no
// raw provider error — those go to the server log, without the address):
//   200 { ok: true, id }
//   400 { error: "invalid_email" }          missing / malformed address or body
//   401 { error: "unauthorized" }           no session
//   403 { error: "forbidden" }              ?asUserId by a non-admin
//   403 { error: "recipient_not_allowed" }  neither the login nor the saved recap address
//   429 { error: "rate_limited", scope: "account" | "global" } + Retry-After header
//   503 { error: "not_configured" }         no email sender configured for the account's site
//                                           (EMAIL_FROM / EMAIL_FROM_VOX / EMAIL_FROM_LEADS):
//                                           nothing is sent, nothing counted
//   500 { error: "send_failed" } | { error: "not_configured" }

import { NextResponse, type NextRequest } from "next/server";

import { unverifiedRefusal } from "@/lib/api/verified-gate";

import type { LogEvent } from "@/lib/logger";
import {
  isWellFormedEmail,
  matchAllowedRecipient,
  sanitizeProviderError,
  type EmailTestError,
  type RateScope,
} from "@/lib/email-test/policy";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import type { Site } from "@/lib/sites";

export interface EmailTestAccount {
  loginEmail: string;
  /** Saved owner recap address ("" when none); also an allowed recipient. */
  ownerRecapEmail: string;
  displayName: string | null;
  /** SITE4: the account's site (users.site): the test e-mail's sender and brand. */
  site: Site;
}

export interface EmailTestSendResult {
  ok: boolean;
  id?: string;
  error?: string;
  /** Set when no sender is configured (nothing was delivered). */
  fallback?: string;
}

export interface EmailTestDeps {
  /** Session + admin scoping (resolveTargetUserId). */
  resolveTarget(req: NextRequest): Promise<{ userId: string } | { unauthorized: true } | { unverified: true } | { forbidden: true }>;
  loadAccount(userId: string): Promise<EmailTestAccount | null>;
  /** Counts the attempt for this account (consumeRateLimit, bucket "email_test"). */
  claim(userId: string): Promise<RateLimitResult>;
  send(to: string, opts: { personName?: string | null; locale?: string | null; site: Site }): Promise<EmailTestSendResult>;
  log(ev: LogEvent): Promise<void>;
  /** Values to redact from logged provider errors. */
  secrets(): string[];
  /**
   * A sender is configured for the account's site (lib/site-email.ts
   * siteSenderReady). false → 503, never the default sender.
   */
  senderConfigured(site: Site): boolean | Promise<boolean>;
  /** The scoped account's site (users.site). Absent = reception (today's check). */
  siteOf?(userId: string): Promise<Site>;
  /**
   * The site guard (lib/api/site-guard.ts) for the scoped account: a refusal
   * to answer as is (404), or null. Called right after the scope is resolved,
   * before anything else. Absent = no site check (today's behaviour).
   */
  siteRefusal?(userId: string): Promise<Response | null>;
}

const fail = (error: EmailTestError, status: number, scope?: RateScope, retryAfterSec?: number) =>
  NextResponse.json(scope ? { error, scope } : { error }, {
    status,
    headers: retryAfterSec ? { "Retry-After": String(retryAfterSec) } : undefined,
  });

export async function handleEmailTest(req: NextRequest, deps: EmailTestDeps): Promise<Response> {
  const target = await deps.resolveTarget(req);
  if ("unauthorized" in target) return fail("unauthorized", 401);
  if ("unverified" in target) return unverifiedRefusal();
  if ("forbidden" in target) return fail("forbidden", 403);
  const userId = target.userId;
  const siteRefusal = deps.siteRefusal ? await deps.siteRefusal(userId) : null;
  if (siteRefusal) return siteRefusal;
  // A tenant never triggers an email from the supplier's default sender.
  // Checked before anything is counted: the attempt costs no quota.
  // Site-aware: a vox / leads account needs ITS site's sender.
  const site: Site = deps.siteOf ? await deps.siteOf(userId) : "reception";
  if (!(await deps.senderConfigured(site))) return fail("not_configured", 503);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail("invalid_email", 400);
  }
  const to = body && typeof body === "object" && !Array.isArray(body) ? (body as { to?: unknown }).to : undefined;
  if (!isWellFormedEmail(to)) return fail("invalid_email", 400);

  const account = await deps.loadAccount(userId);
  const recipient = account ? matchAllowedRecipient(to, account) : null;
  if (!account || !recipient) return fail("recipient_not_allowed", 403);

  // Counted BEFORE sending, atomically (lib/rate-limit-db.ts).
  let verdict: RateLimitResult;
  try {
    verdict = await deps.claim(userId);
  } catch (e) {
    await deps.log({
      source: "web",
      level: "error",
      event: "email_test_rate_limit_failed",
      message: "Email test: rate limiter unavailable",
      userId,
      metadata: { error: sanitizeProviderError(e, deps.secrets()) },
    });
    return fail("send_failed", 500);
  }
  if (!verdict.ok) return fail("rate_limited", 429, verdict.scope, verdict.retryAfterSec);

  const localeParam = req.nextUrl.searchParams.get("locale");
  const acceptLang = req.headers.get("accept-language") ?? "";
  const locale = localeParam ?? acceptLang.split(",")[0]?.split("-")[0] ?? "fr";

  let result: EmailTestSendResult;
  try {
    // No personName: displayName is the business name and the login e-mail is
    // not a name; the mail greets with no name (lib/email-greeting.ts).
    result = await deps.send(recipient, { locale, site: account.site });
  } catch (e) {
    result = { ok: false, error: sanitizeProviderError(e, deps.secrets()) };
  }

  if (!result.ok) {
    await deps.log({
      source: "web",
      level: "error",
      event: "email_test_failed",
      message: "Email test: send failed",
      userId,
      // Raw provider error, server-side only, address and secrets redacted.
      metadata: { error: sanitizeProviderError(result.error ?? "unknown", deps.secrets()) },
    });
    return fail("send_failed", 500);
  }
  if (result.fallback) {
    await deps.log({
      source: "web",
      level: "warn",
      event: "email_test_not_configured",
      message: "Email test: no email sender configured",
      userId,
      metadata: {},
    });
    return fail("not_configured", 500);
  }
  await deps.log({
    source: "web",
    event: "email_test_sent",
    message: "Email test sent",
    userId,
    metadata: { id: result.id ?? null },
  });
  return NextResponse.json({ ok: true, id: result.id });
}
