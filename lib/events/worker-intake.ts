// What the WORKER may write through the event intake (app/api/events,
// INTERNAL_SECRET-gated), decided at WRITE time. Pure, import-free but for
// the two import-free tables it reads (lib/event-classes.ts,
// lib/events/audit-events.ts).
//
// 1. AUDIT names (lib/events/audit-events.ts AUDIT_EVENTS: money, account
//    lifecycle, phone numbers bought / released) are proof of what the WEB
//    did, written by the web only, each with its keep spec. The worker never
//    writes one (worker origin/main 38b0106: none of the 34 names appears in
//    its sources). A posted audit name is REFUSED: nothing is stored under it
//    (a forged proof row, or free text the scrubs would only clean at
//    deletion), and the route writes one admin-only worker_event_rejected
//    { originalEvent, reason } per name per UTC day.
//
// 2. TENANT-class names (lib/event-classes.ts "tenant") posted here keep ONLY
//    the top-level metadata keys the worker sends for that name
//    (WORKER_TENANT_EVENT_KEYS, read from the worker's code, cited per name).
//    Any other key is dropped before the row is written (default deny: a
//    tenant name with no list here keeps no metadata at all), and the dropped
//    key NAMES are counted on one admin-only worker_event_keys_dropped per
//    name per UTC day. The owner's read applies its own allow-list
//    (lib/event-owner-metadata.ts, lib/console-theirs-events.ts); this one
//    bounds what is STORED, so a future worker key carrying a person's name
//    (lib/pii-mask.ts maskPii masks phones / e-mails, not names) never lands
//    in a tenant row. The message of a tenant-class worker row is capped at
//    WORKER_TENANT_MESSAGE_MAX characters (the longest today, call_metrics'
//    summary or call_transfer's failure, is ~230).
//    Admin-class and unclassified names are stored as before (unchanged).

import { eventClass } from "@/lib/event-classes";
import { isAuditEvent } from "@/lib/events/audit-events";

/** The admin-only event recording a refused worker post (its name + the reason code only). */
export const WORKER_EVENT_REJECTED = "worker_event_rejected";
/** The admin-only metric of the keys dropped from a tenant-class worker post (key names only). */
export const WORKER_EVENT_KEYS_DROPPED = "worker_event_keys_dropped";
/** The refusal's closed reason code. */
export const AUDIT_NAME_REASON = "audit_name_web_only";

/** The keys remoteLog injects into EVERY event of a session (worker src/remote-log.ts finalMetadata). */
const INJECTED = ["origin", "callId", "job_id"] as const;

/**
 * Tenant-class name → the top-level metadata keys the worker posts for it
 * (worker origin/main 38b0106), plus INJECTED. Nested values are kept as sent
 * (their shapes are fixed by the worker's code; the owner reader re-validates).
 */
export const WORKER_TENANT_EVENT_KEYS: Readonly<Record<string, readonly string[]>> = {
  // agent.ts:304 + src/call-events.ts callStartedEvent: { origin, roomName } (roomName = safeRoomName).
  call_started: [...INJECTED, "roomName"],
  // agent.ts:2305 + src/call-events.ts callEndedEvent (fromNumber is hashed by lib/event-pii.ts at storage).
  call_ended: [...INJECTED, "transcriptEntries", "fromNumber", "toNumber", "engine"],
  // agent.ts:2213 call_metrics (the owner keeps durations only: lib/console-theirs-events.ts CALL_METRICS_TENANT_KEYS).
  call_metrics: [
    ...INJECTED,
    "ttfaMs",
    "responseDurationMs",
    "greetingMs",
    "greetingSource",
    "serverTranscriptionDelayMs",
    "serverEouDelayMs",
    "serverFirstAudioDelayMs",
    "endOfUtteranceDelayMs",
    "transcriptionDelayMs",
    "wallclockTurnLatenciesMs",
    "promptCache",
    "usage",
    "engine",
    "transfer",
    "fromNumber",
    "toNumber",
    "setupMs",
    "rawTtftMs",
    "rawServerEouMs",
    "rawServerTransMs",
    "rawServerFirstAudioMs",
    "topology",
  ],
  // agent.ts:1520 → src/transfer-flow.ts safeLog: { ok, reason (closed token), error, durationMs, late }.
  call_transfer: [...INJECTED, "ok", "reason", "error", "durationMs", "late"],
  // agent.ts:1249 closeSession: { reason (a code: max_duration, silence_<n>ms, <provider>_fatal:<code>, tool:<token>|<cause>…), transcriptEntries }.
  auto_hangup: [...INJECTED, "reason", "transcriptEntries"],
  // src/agent-webhook.ts refused(): { reason } (a closed UnsafeReason).
  agent_webhook_unsafe_url: [...INJECTED, "reason"],
  // src/client-agent.ts refused(): { reason } (a closed UnsafeReason).
  client_agent_unsafe_url: [...INJECTED, "reason"],
  // agent.ts:1116 { turnId, failure, status }; elapsedMs is read by the owner's
  // reader (lib/console-theirs-events.ts webhook_agent_turn_failed) when present.
  webhook_agent_turn_failed: [...INJECTED, "turnId", "failure", "status", "elapsedMs"],
};

/** The cap on a tenant-class worker row's message (characters). */
export const WORKER_TENANT_MESSAGE_MAX = 500;
/** A dropped key's name as the metric records it: a plain identifier, bounded; anything else is counted only. */
const KEY_NAME = /^[A-Za-z0-9_]{1,40}$/;
const MAX_KEY_NAMES = 20;

export type WorkerIntakeDecision =
  | { kind: "refuse"; reason: typeof AUDIT_NAME_REASON }
  | {
      kind: "store";
      message: string;
      metadata: Record<string, unknown> | undefined;
      /** Keys removed from a tenant-class post (empty: nothing dropped). */
      dropped: string[];
    };

/**
 * The write-time decision for one posted worker event (the POSTED name, before
 * intakeEventName wraps an unknown one).
 */
export function workerIntakeDecision(posted: {
  /** The posted event name (`name`, not `event`: the event-name scan reads `event:` as a write). */
  name: string;
  message: string;
  metadata?: Record<string, unknown>;
}): WorkerIntakeDecision {
  if (isAuditEvent(posted.name)) return { kind: "refuse", reason: AUDIT_NAME_REASON };
  if (eventClass(posted.name) !== "tenant") return { kind: "store", message: posted.message, metadata: posted.metadata, dropped: [] };

  const allowed = Object.prototype.hasOwnProperty.call(WORKER_TENANT_EVENT_KEYS, posted.name) ? WORKER_TENANT_EVENT_KEYS[posted.name] : [];
  const meta = posted.metadata;
  let metadata: Record<string, unknown> | undefined = meta;
  const dropped: string[] = [];
  if (meta && typeof meta === "object" && !Array.isArray(meta)) {
    const kept: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(meta)) {
      if (allowed.includes(k)) kept[k] = v;
      else dropped.push(k);
    }
    if (dropped.length > 0) metadata = kept;
  }
  const message =
    posted.message.length > WORKER_TENANT_MESSAGE_MAX ? `${posted.message.slice(0, WORKER_TENANT_MESSAGE_MAX - 1)}…` : posted.message;
  return { kind: "store", message, metadata, dropped };
}

/** The dropped keys as the admin metric records them: names only, plain identifiers, sorted, bounded. */
export function droppedKeysMetric(dropped: readonly string[]): { droppedKeys: string[]; droppedCount: number } {
  const names = [...new Set(dropped.filter((k) => KEY_NAME.test(k)))].sort().slice(0, MAX_KEY_NAMES);
  return { droppedKeys: names, droppedCount: dropped.length };
}
