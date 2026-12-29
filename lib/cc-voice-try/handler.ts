// POST /api/public/cc-voice-try: the first step of the call-center demo's
// capped voice try. Called by the demo's own server only. SERVER-ONLY. Every
// I/O is injected (deps.ts wires the real ones).
//
// Settings: CC_VOICE_TRY=on turns both steps on (unset = off, 404);
// CC_VOICE_TRY_SECRET (at least 32 characters) is shared with that server;
// AUTH_SECRET and LIVEKIT_* as everywhere else.
//
// Request: headers x-cc-voice-try-secret and x-cc-visitor-ip (the visitor's
// address); JSON body, at most 1 KB: { locale: "fr" | "en", voiceId } EXACTLY,
// voiceId being one of our voice slugs.
//
// Responses (no-store):
//   200 { url, token, start, maxSeconds, remaining }
//        start = the signed permit for the second step (start.ts): the visitor
//        joins the room, then the agent is sent; one agent per room
//        remaining = the visitor's tries left in the 24 h
//   404 (empty body)                    off, wrong secret, no valid address
//   400 { error: "invalid_body" | "voice_not_available" }
//   429 { error: "try_rate_limited", scope } + Retry-After
//        "active": this visitor's talk is running; "busy": another one is,
//        or its end is not confirmed yet;
//        "visitor" / "global": the caps of the 24 h (policy.ts)
//   503 { error: "unavailable" }        a setting, the limiter or the token failed
//
// A TRY IS SPENT ONLY WHEN A TOKEN IS RETURNED: any refusal or failure gives
// back exactly the counts already taken (counts.ts).
//
// ONE TALK AT A TIME: no token while the running slot is held (close.ts); one
// held past its time has its room's deletion tried again.
//
// The visitor's address is never stored nor logged: the ledgers hold a keyed
// hash, dropped by the cleanup once out of its window (purge.ts).
import type { CcTrySlot } from "@/lib/cc-voice-try/close";
import { takeCounts, giveBack, type Taken } from "@/lib/cc-voice-try/counts";
import { ccTryGate, ccTryKeys, fail, limited, ok, readFields, report, unavailable, visitorKey, type CcTryDeps } from "@/lib/cc-voice-try/gate";
import { signPermit } from "@/lib/cc-voice-try/permit";
import { CC_TRY_CLOSE_MS, CC_TRY_MAX_SECONDS, CC_TRY_RELEASE_MS, isCcTryLocale, isCcTryVoice, type CcTryLocale } from "@/lib/cc-voice-try/policy";

export interface CcTryTokenDeps extends CcTryDeps {
  /** mintCcTryToken (mint.ts). */
  mint(input: { locale: CcTryLocale; voice: string }): Promise<{ url: string; token: string; room: string }>;
  /** The running slot, if held, and its age (started.ts). Throws when it cannot be read. */
  running(): Promise<(CcTrySlot & { ageMs: number }) | null>;
  /** One more deletion of an overdue slot's room (close.ts). Not waited for. */
  endAgain(slot: CcTrySlot): void;
}

export async function handleCcVoiceTry(req: Request, deps: CcTryTokenDeps): Promise<Response> {
  const gate = ccTryGate(req, deps);
  if (!gate.ok) return gate.response;
  const body = await readFields(req, ["locale", "voiceId"]);
  if (!body || !isCcTryLocale(body.locale)) return fail("invalid_body", 400);
  if (!isCcTryVoice(body.voiceId)) return fail("voice_not_available", 400);
  const keys = ccTryKeys(deps.env);
  if (!keys || !deps.configured()) return unavailable(deps, "config");

  const visitor = visitorKey(keys.visitor, gate.ip);
  let taken: Taken;
  try {
    taken = await takeCounts(deps, visitor);
  } catch {
    return unavailable(deps, "limiter");
  }
  if (!taken.ok) {
    report(deps, { event: "cc_voice_try_cap_hit", metadata: { scope: taken.scope } });
    return limited(taken.scope, taken.retryAfterSec);
  }
  try {
    const slot = await deps.running();
    if (slot) {
      if (slot.ageMs >= CC_TRY_CLOSE_MS) deps.endAgain({ room: slot.room, at: slot.at });
      await giveBack(deps, visitor, taken.at);
      report(deps, { event: "cc_voice_try_cap_hit", metadata: { scope: "busy" } });
      return limited("busy", Math.ceil((Math.max(0, CC_TRY_CLOSE_MS - slot.ageMs) + CC_TRY_RELEASE_MS) / 1000));
    }
  } catch {
    await giveBack(deps, visitor, taken.at);
    return unavailable(deps, "limiter");
  }
  try {
    const { url, token, room } = await deps.mint({ locale: body.locale, voice: body.voiceId });
    const start = signPermit(keys.start, { room, visitor, at: taken.at }, deps.now());
    return ok({ url, token, start, maxSeconds: CC_TRY_MAX_SECONDS, remaining: taken.remaining });
  } catch {
    await giveBack(deps, visitor, taken.at);
    return unavailable(deps, "mint");
  }
}
