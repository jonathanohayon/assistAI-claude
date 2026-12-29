// Which speech engine / AI supplier handled a call is ADMIN-ONLY (same rule as
// the engine picker). Monitoring builds its cards client-side from raw event
// metadata, so for a tenant the server must remove every supplier trace
// before sending: a UI-only gate would still leak it in the JSON.
// Unit-tested in scripts/tests/engine-visibility.test.ts.

import { codedView, isAuditLabelEvent, isCodedEvent, type OwnerFormat } from "@/lib/console-coded-events";
import { consoleTextFr, GOOGLE_MIXED_EVENTS, theirsView, type ConsoleText } from "@/lib/console-theirs-events";
import { ADMIN_EVENT_NAMES, ADMIN_EVENT_PREFIXES, EVENT_CLASSES, eventClass, type EventClass } from "@/lib/event-classes";
import { ownerEventMetadata } from "@/lib/event-owner-metadata";
import { maskPii } from "@/lib/pii-mask";
import { CONSOLE_INTERNAL_FR } from "@/lib/safe-error-codes";
import { hasSupplierWord, isSnakeCaseCode } from "@/lib/supplier-words";

/**
 * Events a tenant never receives: DERIVED from the one class table
 * (lib/event-classes.ts, every name classified "admin"). The engine /
 * supplier names, the scrubbed error detail (lib/api/safe-error.ts), the
 * intake wrapper for unknown worker names, … Add a name THERE, never here.
 */
export const ADMIN_ONLY_EVENTS: ReadonlySet<string> = new Set(ADMIN_EVENT_NAMES);

/** Event-name families that are admin by construction: from the one table (lib/event-classes.ts). */
export const ADMIN_ONLY_EVENT_PREFIXES = ADMIN_EVENT_PREFIXES;

/**
 * True when a tenant must never receive this event. W2: DEFAULT-DENY: only a
 * name classified "tenant" in lib/event-classes.ts reaches a tenant; an admin
 * name, an admin prefix family, and any name the table does not know are all
 * admin-only. `classes` is for tests (a reclassification); prod uses the table.
 */
export function isAdminOnlyEvent(name: string, classes: Record<string, EventClass> = EVENT_CLASSES): boolean {
  return eventClass(name, classes) !== "tenant";
}

/** The call ended on the refusal message: a tenant sees this ONE neutral,
 *  supplier-free line in its place (a successful fallback shows nothing). */
export const REFUSAL_PLAYED_EVENT = "provider_refusal_message_played";
export const TENANT_UNAVAILABLE_EVENT = "assistant_unavailable";
/** Default (fr) text; the events route passes the viewer's language. */
export const TENANT_UNAVAILABLE_MESSAGE_FR = "L'assistant vocal a été momentanément indisponible.";

/**
 * Developer console, tenant view (W1). Three kinds of rows:
 *   - "theirs" (lib/console-theirs-events.ts THEIRS_EVENTS): a fact about the
 *     customer's own setup. The tenant sees an ALLOW-LIST of validated fields
 *     and a message rebuilt from them (theirsView). agent_webhook_unsafe with
 *     via=env_override is "ours" (our env var).
 *   - "ours" error events: any OTHER row with level "error", plus the warn
 *     events below (their message / metadata carry upstream or exception
 *     text) and a failed call transfer (call_transfer at warn). The tenant
 *     sees ONE fixed sentence and no metadata.
 *   - the coded WhatsApp / reminder events (lib/console-coded-events.ts): the
 *     line rebuilt from the catalogue and the closed failure code.
 *   - everything else: its metadata through the OWNER ALLOW-LIST
 *     (lib/event-owner-metadata.ts ownerEventMetadata: listed keys only,
 *     validated; an unlisted event keeps {}). Default deny.
 * The admin viewer (also of a tenant, ?asUserId) keeps every raw row.
 */
export const CONSOLE_RAW_DETAIL_WARN_EVENTS = new Set([
  "welcome_email_failed", // res.error (the e-mail supplier's text)
  "tenant_sync_errors", // errors[0] in the message (rows stored before: Google text)
  "loyalty_sync_failed", // reason = our sync's own (rows stored before: Google text)
  "greeting_prerender_failed", // the worker's e.message (agent.ts:1612)
]);
/** The worker's transfer event (agent.ts:1443): a failure is level warn, `Call transfer failed: ${r.error}`. */
export const CALL_TRANSFER_EVENT = "call_transfer";

export function isConsoleErrorEvent(r: { level?: unknown; event: string; metadata?: unknown; message?: string; userId?: unknown }): boolean {
  // A coded event's line is rebuilt from its closed code (lib/console-coded-events.ts).
  if (isCodedEvent(r.event) || isAuditLabelEvent(r.event)) return false;
  if (theirsView({ event: r.event, metadata: r.metadata, message: r.message, userId: r.userId })) return false;
  if (r.event === CALL_TRANSFER_EVENT) return r.level === "warn" || r.level === "error";
  // W2 c: a mixed Google event that is not the customer's side is "ours" at ANY level.
  if ((GOOGLE_MIXED_EVENTS as readonly string[]).includes(r.event)) return true;
  return r.level === "error" || CONSOLE_RAW_DETAIL_WARN_EVENTS.has(r.event);
}

/** Default (fr) console sentence; the events route passes the viewer's language. */
export const TENANT_CONSOLE_INTERNAL_FR = CONSOLE_INTERNAL_FR;

type Meta = Record<string, unknown> | null | undefined;

/**
 * Metadata with engine, model and supplier topology removed. A DENY-list,
 * kept for reference only: the tenant read no longer uses it (a top-level
 * `provider` or a `twilioSid` passed through it); eventsForViewer applies the
 * owner allow-list (lib/event-owner-metadata.ts) instead.
 */
export function stripEngineFromMetadata(metadata: Meta): Meta {
  if (!metadata || typeof metadata !== "object") return metadata;
  const { engine: _e, model: _m, topology: _t, ...rest } = metadata as Record<string, unknown>;
  void _e;
  void _m;
  void _t;
  const usage = rest.usage;
  if (usage && typeof usage === "object") {
    const { model: _um, provider: _up, ...u } = usage as Record<string, unknown>;
    void _um;
    void _up;
    rest.usage = u;
  }
  return rest;
}

/**
 * The FAIL-CLOSED net on every owner line (stored or rebuilt): a message that,
 * once masked as the screen shows it, holds a supplier word / tool name
 * (lib/supplier-words.ts) or IS a snake_case code becomes the neutral generic
 * line in the viewer's language. Any other message leaves masked, so the
 * answer never carries what the check did not see.
 */
export function ownerMessage(message: unknown, text: ConsoleText = consoleTextFr): string {
  const m = typeof message === "string" ? message : "";
  const masked = maskPii(m);
  return hasSupplierWord(masked) || isSnakeCaseCode(masked) ? text("generic") : masked;
}

/** The events list as a tenant may see it (admins see everything). A
 *  `provider_refusal_message_played` row becomes one neutral
 *  `assistant_unavailable` row (same id / time / level, empty metadata). */
export function eventsForViewer<E extends { event: string; metadata: unknown; message?: string; level?: unknown }>(
  rows: E[],
  isAdmin: boolean,
  opts: { unavailableMessage?: string; internalErrorMessage?: string; consoleText?: ConsoleText; classes?: Record<string, EventClass>; ownerFormat?: OwnerFormat } = {},
): E[] {
  if (isAdmin) return rows;
  const text = opts.consoleText ?? consoleTextFr;
  return ownerRows(rows, opts).map((r) => (r.message === undefined ? r : { ...r, message: ownerMessage(r.message, text) }));
}

function ownerRows<E extends { event: string; metadata: unknown; message?: string; level?: unknown }>(
  rows: E[],
  opts: { unavailableMessage?: string; internalErrorMessage?: string; consoleText?: ConsoleText; classes?: Record<string, EventClass>; ownerFormat?: OwnerFormat },
): E[] {
  const out: E[] = [];
  for (const r of rows) {
    if (r.event === REFUSAL_PLAYED_EVENT) {
      out.push({
        ...r,
        event: TENANT_UNAVAILABLE_EVENT,
        message: opts.unavailableMessage || TENANT_UNAVAILABLE_MESSAGE_FR,
        metadata: {},
      });
      continue;
    }
    if (isAdminOnlyEvent(r.event, opts.classes)) continue;
    const coded = codedView(r, opts.consoleText, opts.ownerFormat);
    if (coded) {
      out.push({ ...r, message: coded.message, metadata: coded.metadata });
      continue;
    }
    const theirs = theirsView(r as { event: string; metadata: unknown; message?: string; userId?: unknown }, opts.consoleText);
    if (theirs) {
      out.push({ ...r, message: theirs.message, metadata: theirs.metadata });
      continue;
    }
    if (isConsoleErrorEvent(r)) {
      out.push({ ...r, message: opts.internalErrorMessage || TENANT_CONSOLE_INTERNAL_FR, metadata: {} });
      continue;
    }
    // Default deny: only the allow-listed, validated keys (lib/event-owner-metadata.ts).
    out.push({ ...r, metadata: ownerEventMetadata(r.event, r.metadata) });
  }
  return out;
}
