// Account deletion: the account's EVENTS keep ids, codes, numbers and
// timestamps only (#702, VP 15/12). SERVER-SIDE, pure.
//
// THE RULE: events follow the lifecycle of the account's calls rows. The
// calls rows go with the account (FK cascade); the events stay as an audit
// trail (events.user_id `onDelete: "set null"`), so before the account row is
// deleted, every one of its events is reduced to what can't point at a
// person: no free-text message, no personal field. If a retention period is
// ever added for calls, the same scrub is what it applies to that call's
// events.
//
// ALLOW-LIST driven (a new event type is scrubbed by default):
//   - numbers and booleans are kept, at any depth (costs, tokens, durations,
//     latencies, counts: Finance's totals read them; none can hold a name);
//   - a STRING is kept only under a key of SCRUB_KEEP_STRING_KEYS (ids and
//     closed codes); every other string goes (names, notes, descriptions,
//     numbers, their hashes and last 4 digits, error texts, the per-call
//     context, prompts);
//   - nested objects follow the same rule (emptied ones are dropped);
//   - arrays keep their numbers only (latency series); anything else in them
//     goes;
//   - the free-text `message` becomes "" (the `event` name stays: it IS the code).

/** Keys whose STRING values are ids or closed codes, never personal (reviewed: #702). */
export const SCRUB_KEEP_STRING_KEYS: ReadonlySet<string> = new Set([
  // ids
  "callId",
  "eventId",
  "connectorId",
  "campaignId",
  "campaignCallId",
  "contactId",
  "agentId",
  "turnId",
  "speechId",
  // engine / pricing codes
  "provider",
  "model",
  "pricing",
  "rateBasis",
  // closed codes
  "kind",
  "family",
  "access",
  "outcome",
  "status",
  "code",
  "action",
  "product",
  "entry",
  "channel",
  "level",
  "mode",
]);

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function scrubValue(key: string, v: unknown): Json | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return SCRUB_KEEP_STRING_KEYS.has(key) ? v : undefined;
  if (Array.isArray(v)) {
    const nums = v.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
    return nums.length > 0 ? nums : undefined;
  }
  if (v && typeof v === "object") {
    const out = scrubEventMetadata(v as Record<string, unknown>);
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return undefined;
}

/** An event's metadata reduced to ids, codes, numbers and booleans (see the rule above). */
export function scrubEventMetadata(meta: Record<string, unknown> | null | undefined): Record<string, Json> {
  const out: Record<string, Json> = {};
  if (!meta || typeof meta !== "object") return out;
  for (const [k, v] of Object.entries(meta)) {
    const s = scrubValue(k, v);
    if (s !== undefined) out[k] = s;
  }
  return out;
}

/** The message an event keeps after the scrub: none (the event name is its code). */
export const SCRUBBED_MESSAGE = "";
