// POST /api/public/cc-voice-try/start: the second step (handler.ts is the
// first). The visitor has joined the room; the agent is sent there.
// SERVER-ONLY. Every I/O is injected (deps.ts wires the real ones).
//
// Request: the first step's headers; JSON body { start } EXACTLY: the signed
// permit, which names the room.
//
// Responses (no-store):
//   204                              the agent is on its way (also for a repeat)
//   404 (empty body)                 the first step's gates
//   400 { error: "invalid_body" }
//   409 { error: "not_joined" }      the visitor is not in the room; nothing is used up
//   410 { error: "expired" }         the permit is not ours, altered or past its 60 s
//   503 { error: "unavailable" }     no agent, or no way to know
//
// ONE AGENT PER ROOM: the room is recorded (atomic consume, kept 24 h) BEFORE
// the agent is sent; a repeat finds the record and sends nothing. A start that
// failed is recorded too, so a repeat answers 503, not 204. The try is given
// back only when the agent was surely not sent.
//
// ONE TALK AT A TIME: the running slot is taken (atomic, one in total) just
// before the agent is sent; held or unreadable, no agent is. It is released
// once the room is confirmed gone (close.ts), or here when the agent was surely
// not sent.
import type { CcTrySlot } from "@/lib/cc-voice-try/close";
import { giveBack } from "@/lib/cc-voice-try/counts";
import { ccTryGate, ccTryKeys, empty, fail, readFields, report, unavailable, type CcTryDeps } from "@/lib/cc-voice-try/gate";
import { readPermit } from "@/lib/cc-voice-try/permit";
import { CC_TRY_LIMITS } from "@/lib/cc-voice-try/policy";

/** The record's key when sending the agent failed. */
export const failedKey = (room: string) => `${room}:failed`;

export interface CcTryStartDeps extends CcTryDeps {
  /** Whether the visitor is in the room. */
  joined(room: string): Promise<boolean>;
  /** Whether the started bucket holds this key (started.ts). */
  recorded(key: string): Promise<boolean>;
  /** Sends the agent to the room. */
  send(room: string): Promise<unknown>;
  /** Ends the room once its time is over, then releases its slot (close.ts). */
  closeLater(slot: CcTrySlot): void;
}

/**
 * Whether a failed request surely did nothing: refused by the server, or never
 * connected. Anything else (a timeout, a 5xx, a lost answer) cannot be known.
 */
export function surelyNotDone(e: unknown): boolean {
  const { status, cause } = (e ?? {}) as { status?: unknown; cause?: { code?: unknown } };
  if (typeof status === "number") return [400, 401, 403, 404, 429].includes(status);
  return ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(String(cause?.code));
}

export async function handleCcVoiceTryStart(req: Request, deps: CcTryStartDeps): Promise<Response> {
  const gate = ccTryGate(req, deps);
  if (!gate.ok) return gate.response;
  const body = await readFields(req, ["start"]);
  if (!body) return fail("invalid_body", 400);
  const keys = ccTryKeys(deps.env);
  if (!keys || !deps.configured()) return unavailable(deps, "config");
  const permit = readPermit(keys.start, body.start, deps.now());
  if (!permit) return fail("expired", 410);
  const { room } = permit;

  try {
    if (!(await deps.joined(room))) return fail("not_joined", 409);
  } catch {
    return unavailable(deps, "room");
  }
  try {
    const first = await deps.consume({ ...CC_TRY_LIMITS.started, accountId: room });
    if (!first.ok) {
      if (first.scope !== "account") return unavailable(deps, "limiter");
      return (await deps.recorded(failedKey(room))) ? fail("unavailable", 503) : empty(204);
    }
  } catch {
    return unavailable(deps, "limiter");
  }
  const notSent = async () => {
    await deps.consume({ ...CC_TRY_LIMITS.started, accountId: failedKey(room) }).catch(() => undefined);
    await giveBack(deps, permit.visitor, permit.at);
  };
  let slot: CcTrySlot;
  try {
    const running = await deps.consume({ ...CC_TRY_LIMITS.running, accountId: room, withAt: true });
    if (!running.ok) {
      await notSent();
      report(deps, { event: "cc_voice_try_cap_hit", metadata: { scope: "busy" } });
      return fail("unavailable", 503);
    }
    if (typeof running.at !== "number") throw new Error("cc-voice-try: no recorded slot");
    slot = { room, at: running.at };
  } catch {
    await notSent();
    return unavailable(deps, "limiter");
  }
  deps.closeLater(slot);
  try {
    await deps.send(room);
  } catch (e) {
    if (surelyNotDone(e)) {
      await notSent();
      await deps.refund({ bucket: CC_TRY_LIMITS.running.bucket, accountId: room, at: slot.at }).catch(() => undefined);
    } else {
      await deps.consume({ ...CC_TRY_LIMITS.started, accountId: failedKey(room) }).catch(() => undefined);
    }
    return unavailable(deps, "send");
  }
  return empty(204);
}
