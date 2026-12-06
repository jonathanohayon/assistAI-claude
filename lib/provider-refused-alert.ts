// Admin alerts for a realtime provider refusing the worker's key —
// SERVER-ONLY.
//
// xAI incident (04/12/2026): xAI refused the key (403, team out of credits)
// and every xAI call answered in silence, with no alert. The worker now sends
// a `realtime_provider_refused` agent event (metadata provider / status /
// code / reason, never a secret); /api/events stores it, then calls this.
//
// STATE-BASED (after the ~30 h xAI block: the heartbeat probe refused every
// 5 min, the old per-UTC-hour dedup sent 28 identical CRITICAL alerts). One
// state per provider in app_settings, `provider_refused_state:<provider>` =
// { refusedSince, lastAlertAt, lastReminderDay }, so it SURVIVES A WEB RESTART:
// - no state (OK → refused): ONE critical « provider refused: <p> <code> »,
//   the state is stored. Only this case alerts on « first refusal after a deploy ».
// - refused → refused from the heartbeat probe (via: heartbeat_probe): nothing
//   on the UTC day of the last alert / reminder; on a NEW UTC day, ONE critical
//   « provider still refused: <p> since <date> » reminder.
// - refused from a real CALL (no via): the refused alert again only when no
//   alert / reminder went out for that provider in the last hour.
// - `provider_probe_recovered` (alertProviderRecovered): the state is cleared
//   and ONE info « provider <p> OK again » goes out (nothing else sends it).
// Every send still goes through the alert ledger (lib/alerts.ts), so two
// concurrent events can't double a send: the refused alert keeps its UTC-hour
// key, the reminder has a UTC-day key.
// Fail-open: a state read failure → today's behaviour (the refused alert,
// deduped per provider per UTC hour); a state write failure is logged; nothing
// ever throws into /api/events. The alert holds only whitelisted, re-sanitised
// fields + the account id: never the event's message, never raw metadata.

import { eq } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";

export const PROVIDER_REFUSED_EVENT = "realtime_provider_refused";
/** The worker's heartbeat probe: the provider answers again after an alerted failure. */
export const PROVIDER_RECOVERED_EVENT = "provider_probe_recovered";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const PROVIDERS = new Set(["openai", "xai", "gemini"]);

/** Only the fields the worker documents, re-checked: nothing else reaches the alert. */
export function refusalFields(metadata: Record<string, unknown> | undefined): {
  provider: string;
  status: number | null;
  code: string | null;
  reason: string;
} {
  const m = metadata ?? {};
  const p = typeof m["provider"] === "string" ? m["provider"].toLowerCase() : "";
  const status = m["status"];
  const code = m["code"];
  const reason = m["reason"];
  return {
    provider: PROVIDERS.has(p) ? p : "unknown",
    status:
      typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    // A code is a short identifier; a key-shaped or long value is dropped.
    code:
      typeof code === "string" && /^[A-Za-z0-9_.:-]{1,31}$/.test(code) && !/^((sk|xai|pk|rk)-|AIza)/.test(code)
        ? code
        : null,
    reason: typeof reason === "string" && /^[a-z_]{1,32}$/.test(reason) ? reason : "unknown",
  };
}

/** `provider_refused:<provider>:<YYYY-MM-DDTHH>` (UTC hour). */
export function providerRefusedKey(provider: string, now: number): string {
  return `provider_refused:${provider}:${new Date(now).toISOString().slice(0, 13)}`;
}

/** `provider_refused_reminder:<provider>:<YYYY-MM-DD>` (UTC day). */
export function providerReminderKey(provider: string, now: number): string {
  return `provider_refused_reminder:${provider}:${utcDay(now)}`;
}

/** The app_settings key holding one provider's refused state. */
export function providerStateKey(provider: string): string {
  return `provider_refused_state:${provider}`;
}

export type ProviderRefusedState = {
  /** When the web first saw this refusal (epoch ms). */
  refusedSince: number;
  /** The last refused alert or reminder for this provider (epoch ms). */
  lastAlertAt: number;
  /** The UTC day (YYYY-MM-DD) of the last reminder, null before the first. */
  lastReminderDay: string | null;
};

function utcDay(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

/** A stored value that isn't a valid state counts as no state (an alert, then a rewrite). */
export function parseState(raw: string | null): ProviderRefusedState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const { refusedSince, lastAlertAt, lastReminderDay } = v;
    if (typeof refusedSince !== "number" || !Number.isFinite(refusedSince)) return null;
    if (typeof lastAlertAt !== "number" || !Number.isFinite(lastAlertAt)) return null;
    return {
      refusedSince,
      lastAlertAt,
      lastReminderDay: typeof lastReminderDay === "string" ? lastReminderDay : null,
    };
  } catch {
    return null;
  }
}

/** The state store, injectable so unit tests run without a database. */
export type ProviderStateStore = {
  read: (provider: string) => Promise<ProviderRefusedState | null>;
  write: (provider: string, state: ProviderRefusedState) => Promise<void>;
  clear: (provider: string) => Promise<void>;
};

export const dbStateStore: ProviderStateStore = {
  async read(provider) {
    const [row] = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, providerStateKey(provider)))
      .limit(1);
    return parseState(row?.value ?? null);
  },
  async write(provider, state) {
    const value = JSON.stringify(state);
    await db
      .insert(appSettings)
      .values({ key: providerStateKey(provider), value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  },
  async clear(provider) {
    await db.delete(appSettings).where(eq(appSettings.key, providerStateKey(provider)));
  },
};

export type ProviderRefusedDeps = {
  alert: typeof alertAdmins;
  now: () => number;
  store: ProviderStateStore;
};

const defaultDeps: ProviderRefusedDeps = { alert: alertAdmins, now: Date.now, store: dbStateStore };

type Fields = ReturnType<typeof refusalFields>;

function refusedAlert(f: Fields, accountId: string | null, now: number): Parameters<typeof alertAdmins>[0] {
  return {
    key: providerRefusedKey(f.provider, now),
    subject: `provider refused: ${f.provider} ${f.code ?? f.status ?? "unknown"}`,
    body: [
      `provider: ${f.provider}`,
      `status: ${f.status ?? "none"}`,
      `code: ${f.code ?? "none"}`,
      `reason: ${f.reason}`,
      `account: ${accountId ?? "unknown"}`,
      "",
      "The realtime engine refuses the worker's key: every call on this engine answers and stays silent until it is fixed (credits / spending limit, key, rate limit).",
      // A handshake refusal carries no body (code=none): the cause can't be read here.
      "Check the provider's credits and key.",
    ].join("\n"),
    // The hour is in the key; the window only stops a repeat inside it.
    dedupMs: HOUR_MS,
    severity: "critical",
  };
}

function sinceText(t: number): string {
  return `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function reminderAlert(f: Fields, state: ProviderRefusedState, now: number): Parameters<typeof alertAdmins>[0] {
  return {
    key: providerReminderKey(f.provider, now),
    subject: `provider still refused: ${f.provider} since ${sinceText(state.refusedSince)}`,
    body: [
      `provider: ${f.provider}`,
      `refused since: ${sinceText(state.refusedSince)}`,
      `status: ${f.status ?? "none"}`,
      `code: ${f.code ?? "none"}`,
      `reason: ${f.reason}`,
      "",
      "Daily reminder: the realtime engine still refuses the worker's key; every call on this engine stays silent.",
      "Check the provider's credits and key.",
    ].join("\n"),
    dedupMs: DAY_MS,
    severity: "critical",
  };
}

/**
 * Raises (or not) the alert for one `realtime_provider_refused` event, from
 * the provider's stored state. Returns true when an alert went out; never throws.
 */
export async function alertProviderRefused(
  input: { metadata?: Record<string, unknown>; accountId: string | null },
  deps: Partial<ProviderRefusedDeps> = {},
): Promise<boolean> {
  try {
    const d = { ...defaultDeps, ...deps };
    const f = refusalFields(input.metadata);
    const now = d.now();
    const fromProbe = input.metadata?.["via"] === "heartbeat_probe";

    let state: ProviderRefusedState | null;
    try {
      state = await d.store.read(f.provider);
    } catch (e) {
      // Fail-open: no state readable → today's behaviour (deduped per UTC hour).
      console.error("[provider_refused_alert] state read failed:", (e as Error).message);
      return await d.alert(refusedAlert(f, input.accountId, now));
    }

    const save = async (next: ProviderRefusedState) => {
      try {
        await d.store.write(f.provider, next);
      } catch (e) {
        console.error("[provider_refused_alert] state write failed:", (e as Error).message);
      }
    };

    // OK → refused: the one refused alert, and the state.
    if (!state) {
      const sent = await d.alert(refusedAlert(f, input.accountId, now));
      await save({ refusedSince: now, lastAlertAt: now, lastReminderDay: null });
      return sent;
    }

    // A real call refused: news even during a known outage, at most once an hour.
    if (!fromProbe) {
      if (now - state.lastAlertAt < HOUR_MS) return false;
      const sent = await d.alert(refusedAlert(f, input.accountId, now));
      await save({ ...state, lastAlertAt: now });
      return sent;
    }

    // The probe, during a known outage: one reminder per new UTC day.
    const today = utcDay(now);
    if (today === utcDay(state.lastAlertAt) || today === state.lastReminderDay) return false;
    const sent = await d.alert(reminderAlert(f, state, now));
    await save({ ...state, lastAlertAt: now, lastReminderDay: today });
    return sent;
  } catch (e) {
    console.error("[provider_refused_alert] failed:", (e as Error).message);
    return false;
  }
}

/**
 * `provider_probe_recovered`: the provider answers again. Clears the stored
 * refused state and sends ONE info « provider <p> OK again » alert when a
 * refused state was stored (or when it can't be read: fail-open). Without a
 * stored refusal there is nothing to announce. Returns true when an alert went
 * out; never throws.
 */
export async function alertProviderRecovered(
  input: { metadata?: Record<string, unknown> },
  deps: Partial<ProviderRefusedDeps> = {},
): Promise<boolean> {
  try {
    const d = { ...defaultDeps, ...deps };
    const { provider } = refusalFields(input.metadata);
    const now = d.now();
    let state: ProviderRefusedState | null = null;
    let readable = true;
    try {
      state = await d.store.read(provider);
    } catch (e) {
      readable = false;
      console.error("[provider_refused_alert] state read failed:", (e as Error).message);
    }
    if (readable && !state) return false;
    try {
      await d.store.clear(provider);
    } catch (e) {
      console.error("[provider_refused_alert] state clear failed:", (e as Error).message);
    }
    return await d.alert({
      key: `provider_recovered:${provider}:${new Date(now).toISOString().slice(0, 13)}`,
      subject: `provider ${provider} OK again`,
      body: [
        `provider: ${provider}`,
        ...(state ? [`refused since: ${sinceText(state.refusedSince)}`] : []),
        `OK again at: ${sinceText(now)}`,
        "",
        "The worker's key probe is answered again: calls on this engine work.",
      ].join("\n"),
      dedupMs: HOUR_MS,
      severity: "info",
    });
  } catch (e) {
    console.error("[provider_refused_alert] recovered failed:", (e as Error).message);
    return false;
  }
}
