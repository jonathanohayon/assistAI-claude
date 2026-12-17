// Pure production-monitoring rules (no DB, no network). Unit-tested in
// scripts/tests/monitoring-rules.test.ts.

/** "info" (an event to know about, e.g. a number purchased) waits outside quiet hours, as "warning". */
export type AlertSeverity = "critical" | "warning" | "info";

/**
 * Quiet hours: 23:00–07:00 Israel time. Warnings wait; critical alerts
 * (no call can be answered) always go out.
 */
export function isQuietHours(now: Date, startHour = 23, endHour = 7): boolean {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }).format(now),
  );
  return startHour > endHour ? hour >= startHour || hour < endHour : hour >= startHour && hour < endHour;
}

export function shouldDeliver(severity: AlertSeverity, now: Date): boolean {
  return severity === "critical" || !isQuietHours(now);
}

/** What the worker reports every few minutes (POST /api/agent/heartbeat). */
export interface WorkerHeartbeat {
  at: number; // epoch ms, set by the web on receipt
  agentName: string;
  version: string;
  /** Read-only key checks run by the worker (it holds the keys). */
  keys?: Partial<Record<"openai" | "gemini" | "xai", "ok" | "invalid" | "unreachable" | "missing">>;
}

/** No heartbeat for this long = the worker is down or can't reach the web. */
export const HEARTBEAT_STALE_MS = 12 * 60 * 1000;

export function heartbeatProblem(hb: WorkerHeartbeat | null, now: number): string | null {
  if (!hb) return "The worker has never sent a heartbeat.";
  const ageMin = Math.round((now - hb.at) / 60_000);
  if (now - hb.at > HEARTBEAT_STALE_MS) {
    return (
      `No worker heartbeat for ${ageMin} min (last: ${new Date(hb.at).toISOString()}).\n` +
      "Either the worker is down, or its INTERNAL_SECRET no longer matches the web " +
      "(then every call runs on the default persona). No call may be answered correctly."
    );
  }
  return null;
}

/** Worker events that mean calls are failing, and how loud to be. */
export const EVENT_ALERTS: Record<
  string,
  { severity: AlertSeverity; dedupMs: number; subject: (code: string) => string; hint: string }
> = {
  realtime_fatal_error: {
    severity: "critical",
    dedupMs: 6 * 3600_000,
    subject: (code) => `Voice agent: fatal model error (${code})`,
    hint: "Every call on this engine fails the same way until fixed (dead key, no quota, unknown model).",
  },
  provider_key_missing: {
    severity: "critical",
    dedupMs: 6 * 3600_000,
    subject: (code) => `Voice agent: engine key missing (${code})`,
    hint: "A tenant's engine has no API key on the worker: its calls fall back to OpenAI.",
  },
  gemini_silent_gen: {
    severity: "warning",
    dedupMs: 6 * 3600_000,
    subject: () => "Voice agent: Gemini went silent mid-call",
    hint: "Known upstream bug (agents-js #1450); the reply was re-issued. Frequent = move the tenant off Gemini.",
  },
  // Worker: an inbound SIP room name arrived WITHOUT LiveKit's random suffix
  // (the individual dispatch rule's no_randomness turned on). The call id is the
  // plain sha256/16 of the room name, which then holds only a prefix and the
  // caller's number: brute-forceable. The event carries no room name / number.
  sip_room_unsuffixed: {
    severity: "critical",
    dedupMs: 24 * 3600_000,
    subject: () => "Voice agent: SIP room names lost their random suffix",
    hint: "Call ids become reversible to the caller's number. Turn no_randomness off on the LiveKit individual dispatch rule.",
  },
  // Worker: the tenant config couldn't be loaded (code = app_url_unset |
  // fetch_failed | http_<status> | missing_instructions). Inbound calls run on
  // the neutral message-taking fallback with no tools; outbound calls drop.
  config_fallback_used: {
    severity: "critical",
    dedupMs: 3600_000,
    subject: (code) => `Voice agent: tenant config unavailable (${code})`,
    hint: "Callers reach a neutral message-taking agent with no booking or transfer, and outbound calls are dropped, until the worker can load /api/agent/config again (web down, INTERNAL_SECRET mismatch on http_401/403, APP_URL missing).",
  },
  realtime_zombie_detected: {
    severity: "warning",
    dedupMs: 24 * 3600_000,
    subject: () => "Voice agent: model session survived the call",
    hint: "A realtime WebSocket kept running after the call ended (billing risk); it was closed again.",
  },
};

export interface DigestInput {
  calls: number;
  callSeconds: number;
  bookings: number;
  errors: number;
  topErrors: Array<{ event: string; n: number }>;
  heartbeatAgeMin: number | null;
  synthetic: { config: number | "error"; greeting: number | "error" } | null;
  /** Accounts with the RETIRED own-agent mechanism still on (a count only). Line shown only when > 0. */
  legacyBrainEnabled?: number;
}

/** The daily WhatsApp digest (plain text, short). */
export function formatDigest(d: DigestInput): string {
  const lines = [
    "aitamara: last 24 h",
    `Calls: ${d.calls} (${Math.round(d.callSeconds / 60)} min)`,
    `Bookings: ${d.bookings}`,
    `Errors: ${d.errors}${d.topErrors.length ? ` (${d.topErrors.map((t) => `${t.event} ${t.n}`).join(", ")})` : ""}`,
    `Worker heartbeat: ${d.heartbeatAgeMin == null ? "none" : `${d.heartbeatAgeMin} min ago`}`,
  ];
  if (d.synthetic) {
    const ok = d.synthetic.config === 200 && (d.synthetic.greeting === 200 || d.synthetic.greeting === 204);
    lines.push(
      `Synthetic check: ${ok ? "OK" : "FAILED"} (config ${d.synthetic.config}, greeting ${d.synthetic.greeting})`,
    );
  }
  if (d.legacyBrainEnabled && d.legacyBrainEnabled > 0) {
    lines.push(legacyBrainDigestLine(d.legacyBrainEnabled));
  }
  return lines.join("\n");
}

/** The digest line for the retired own-agent mechanism: the count, nothing else. */
export function legacyBrainDigestLine(n: number): string {
  return `Ancien mécanisme « votre agent » : ${n} compte(s) encore activé(s)`;
}
