// Test double for @/lib/logger: records events, writes nothing.
import { record } from "./state";
export async function logEvent(e: unknown) {
  record("logEvent", e);
}
