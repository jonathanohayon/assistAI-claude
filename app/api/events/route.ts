import { NextRequest, NextResponse } from "next/server";

import {
  CALL_END_NOT_DELIVERED_EVENT,
  callEndNotDeliveredMessage,
  fireCallEndNotDelivered,
  sanitizeCallEndNotDelivered,
} from "@/lib/agent/call-end-alert";
import {
  fireToolOutcomeAlert,
  sanitizeToolOutcome,
  TOOL_OUTCOME_EVENT,
  toolOutcomeMessage,
} from "@/lib/agent/tool-outcome-alert";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { alertAdmins } from "@/lib/alerts";
import { CC_TRY_EVENT_MESSAGE, isCcTryEvent, isCcTryUnknownEvent, logCcTryEvent } from "@/lib/cc-voice-try/events";
import { intakeEventName } from "@/lib/event-classes";
import {
  droppedKeysMetric,
  WORKER_EVENT_KEYS_DROPPED,
  WORKER_EVENT_REJECTED,
  workerIntakeDecision,
} from "@/lib/events/worker-intake";
import { EVENT_ALERTS } from "@/lib/monitoring-rules";
import { logEvent, resolveEventUserId, type LogLevel, type LogSource } from "@/lib/logger";
import {
  alertProviderRecovered,
  alertProviderRefused,
  PROVIDER_RECOVERED_EVENT,
  PROVIDER_REFUSED_EVENT,
} from "@/lib/provider-refused-alert";
import { recordDailyAdminEvent } from "@/lib/voice/unknown-model-event";

// Internal POST endpoint for the LiveKit agent worker (or any other service)
// to push events into the centralized log. Gated by INTERNAL_SECRET.
//
// Body: { source, event, message, level?, userId?, metadata? }
export async function POST(req: NextRequest) {
  const secret = req.headers.get("x-internal-secret");
  if (!secret || secret !== process.env.INTERNAL_SECRET) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const parsed = await parseJsonBody<{
    source?: string;
    event?: string;
    message?: string;
    level?: string;
    userId?: string | null;
    metadata?: Record<string, unknown>;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (!body.source || !body.event || !body.message) {
    return NextResponse.json(
      { error: "source + event + message requis" },
      { status: 400 },
    );
  }

  // A session of the call-center demo's voice try (no account): stored under
  // its one admin-only name, ids and numbers only (lib/cc-voice-try/events.ts).
  // The alerts on our own services still read the posted name, never its message.
  if (isCcTryEvent(body) || (await isCcTryUnknownEvent(body))) {
    await logCcTryEvent(body.event, { level: body.level, metadata: body.metadata });
    await alertOnServiceEvent(body.event, CC_TRY_EVENT_MESSAGE, body.metadata, async () => null);
    return NextResponse.json({ ok: true });
  }

  // Decided at WRITE time (lib/events/worker-intake.ts): an AUDIT name is the
  // web's proof, never the worker's → refused, nothing stored under it, one
  // admin-only worker_event_rejected per name per UTC day. A TENANT-class
  // name keeps only the keys the worker sends for it (the rest dropped, their
  // names counted on one admin-only worker_event_keys_dropped per name + key
  // set per UTC day) and a bounded message. Other names: unchanged.
  const decision = workerIntakeDecision({ name: body.event, message: body.message, metadata: body.metadata });
  if (decision.kind === "refuse") {
    const name = body.event;
    await recordDailyAdminEvent({
      event: WORKER_EVENT_REJECTED,
      key: (day) => `${WORKER_EVENT_REJECTED}:${name}:${day}`,
      message: "A worker post under an audit event name was refused (audit events are written by the web only).",
      metadata: { originalEvent: name, reason: decision.reason },
    });
    return NextResponse.json({ error: "audit event names are written by the web only" }, { status: 422 });
  }
  if (decision.dropped.length > 0) {
    const name = body.event;
    const metric = droppedKeysMetric(decision.dropped);
    await recordDailyAdminEvent({
      event: WORKER_EVENT_KEYS_DROPPED,
      key: (day) => `${WORKER_EVENT_KEYS_DROPPED}:${name}:${metric.droppedKeys.join(",")}:${day}`,
      message: "Metadata keys outside the worker's list for this event were dropped before storage.",
      metadata: { originalEvent: name, ...metric },
    });
  }
  // The account is still resolved from the POSTED values when keys were
  // dropped (the same resolution logEvent does), so the filter never moves a row.
  const filteredAccount =
    decision.dropped.length > 0 && !body.userId
      ? await resolveEventUserId({ userId: null, metadata: body.metadata }).catch(() => null)
      : (body.userId ?? null);

  // Classified at INTAKE (lib/event-classes.ts): a name the table does not
  // know is stored under the admin-only worker_event_unclassified, the
  // original name in metadata.originalEvent, so it never reaches a tenant,
  // even after that name is classified "tenant" later. The alerts below
  // still read the posted name.
  const stored = intakeEventName({ event: body.event, metadata: decision.metadata });
  // A tool outcome (lib/agent/tool-outcome-alert.ts, THE contract) is stored
  // reduced to EXACTLY { family, access, outcome[, kind] } with a fixed
  // message: whatever else the worker sends is dropped. Its account is
  // resolved from the posted values first (the same resolution logEvent does).
  // A lost call record (lib/agent/call-end-alert.ts, THE contract) likewise:
  // EXACTLY { lastFailure, attempts, unconfirmedWrites } + a fixed message.
  const toolOutcome = body.event === TOOL_OUTCOME_EVENT ? sanitizeToolOutcome(body.metadata) : null;
  const callEnd = body.event === CALL_END_NOT_DELIVERED_EVENT ? sanitizeCallEndNotDelivered(body.metadata) : null;
  const reduced = toolOutcome
    ? { message: toolOutcomeMessage(toolOutcome), metadata: { ...toolOutcome } }
    : callEnd
      ? { message: callEndNotDeliveredMessage(callEnd), metadata: { ...callEnd } }
      : null;
  const reducedAccount = reduced
    ? await resolveEventUserId({ userId: body.userId ?? null, metadata: body.metadata }).catch(() => null)
    : null;
  await logEvent({
    source: body.source as LogSource,
    event: stored.event,
    message: reduced ? reduced.message : decision.message,
    level: (body.level as LogLevel) ?? "info",
    userId: reduced ? reducedAccount : filteredAccount,
    metadata: reduced ? reduced.metadata : stored.metadata,
  });
  // Their per-account state alerts are fired and forgotten: a throwing or
  // hanging state read / alert never delays nor changes this answer.
  if (toolOutcome && reducedAccount) void fireToolOutcomeAlert({ userId: reducedAccount, fields: toolOutcome });
  if (callEnd && reducedAccount) void fireCallEndNotDelivered({ userId: reducedAccount, fields: callEnd });

  await alertOnServiceEvent(body.event, body.message, body.metadata, () =>
    resolveEventUserId({ userId: body.userId ?? null, metadata: body.metadata }).catch(() => null),
  );
  return NextResponse.json({ ok: true });
}

/** The admin alerts of a worker event about our own services (engines, config). */
async function alertOnServiceEvent(
  name: string,
  message: string,
  metadata: Record<string, unknown> | undefined,
  accountOf: () => Promise<string | null>,
): Promise<void> {
  // A realtime provider refused the worker's key (xAI incident 04/12): one
  // critical alert per outage + a daily reminder, the state in the DB
  // (lib/provider-refused-alert.ts). Never throws (fail-open).
  if (name === PROVIDER_REFUSED_EVENT) {
    await alertProviderRefused({ metadata, accountId: await accountOf() });
  }
  // The worker's probe sees the provider answer again: clear the state, one « OK again ».
  if (name === PROVIDER_RECOVERED_EVENT) {
    await alertProviderRecovered({ metadata });
  }

  // Worker events that mean calls are failing (lib/monitoring-rules EVENT_ALERTS):
  // alert at once, deduped per event + code, quiet hours for warnings.
  const rule = EVENT_ALERTS[name];
  if (rule) {
    const code = String(metadata?.["code"] ?? metadata?.["missingKey"] ?? metadata?.["requested"] ?? "");
    await alertAdmins({
      key: `${name}:${code || "-"}`,
      subject: rule.subject(code || "unknown"),
      body: `${message}\n\n${rule.hint}`,
      dedupMs: rule.dedupMs,
      severity: rule.severity,
    });
  }
}
