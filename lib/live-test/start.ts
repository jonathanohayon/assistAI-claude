// POST /api/live-test/start: the second step of the signed-in browser tests
// (« Tester en direct », the reception draft, an outbound agent, the vox
// « Tester au micro »). The page joins its room with the token, then asks for
// the agent here. SERVER-ONLY; every I/O injected (start-deps.ts).
//
// Request (JSON, at most 1 KB): { start } EXACTLY, the permit that came with
// the token. It names the room and its expiry; nothing else is read.
//
// Responses (no-store): 204 the agent is on its way (a repeat too) ·
// 400 invalid_body · 401 Unauthorized · 410 expired (not ours, altered, past
// its expiry) · 503 unavailable (the storage or the send failed: no agent).
// The verified e-mail gate runs first, in the route.
import { startRoom, type StartRoomDeps } from "@/lib/live-test/start-room";
import { readTryBody } from "@/lib/voice-try/handler";
import { readStartPermit, TEST_ROOM } from "@/lib/voice-try/start-permit";

export interface TestStartDeps extends StartRoomDeps {
  /** The signed-in user's id, or null. */
  session(): Promise<string | null>;
  /** The permits' key; null = the signer is not configured. */
  key(): Buffer | null;
  now(): number;
  /** One admin event: what failed, no room and no detail of the account. */
  logFailure(userId: string, reason: "limiter" | "send", error: unknown): Promise<void>;
}

const answer = (status: number, error?: string) =>
  error ? Response.json({ error }, { status, headers: { "cache-control": "no-store" } }) : new Response(null, { status, headers: { "cache-control": "no-store" } });

export async function handleTestStart(req: Request, deps: TestStartDeps): Promise<Response> {
  const userId = await deps.session();
  if (!userId) return answer(401, "Unauthorized");
  const permit = await readTryBody(req, "start", (v) => (typeof v.start === "string" ? v.start : null));
  if (permit === null) return answer(400, "invalid_body");
  const key = deps.key();
  if (!key) return answer(503, "unavailable");
  const room = readStartPermit(key, permit, deps.now(), TEST_ROOM);
  if (!room) return answer(410, "expired");
  const r = await startRoom(room, deps);
  if (r.ok) return answer(204);
  if (!r.repeat) await deps.logFailure(userId, r.reason, r.error).catch(() => {});
  return answer(503, "unavailable");
}
