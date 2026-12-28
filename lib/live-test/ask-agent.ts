// The second step of a browser test, once in the room: the page asks for the
// agent. Client-safe, no SDK.
import { VOICE_TRY_START_WAIT_MS } from "@/lib/voice-try/policy";

/** The signed-in tests' second step (lib/live-test/start.ts). */
export const TEST_START_PATH = "/api/live-test/start";

/** Whether the agent is on its way: the route's 204 within the wait. Never throws; on false the caller leaves the room. */
export async function askForAgent(post: typeof fetch, path: string, start: string): Promise<boolean> {
  // A timer, not AbortSignal.timeout: older browsers don't have it.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const wait = new AbortController();
    timer = setTimeout(() => wait.abort(), VOICE_TRY_START_WAIT_MS);
    const answer = await post(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ start }),
      signal: wait.signal,
    });
    return answer.status === 204;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
