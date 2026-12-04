// One CRITICAL admin alert when a realtime provider refuses the worker's key —
// SERVER-ONLY.
//
// xAI incident (04/12/2026): xAI refused the key (403, team out of credits)
// and every xAI call answered in silence, with no alert. The worker now sends
// a `realtime_provider_refused` agent event (metadata provider / status /
// code / reason, never a secret); /api/events stores it, then calls this.
//
// At most ONE alert per provider per hour: the ledger key is
// `provider_refused:<provider>:<YYYY-MM-DDTHH>` (UTC hour). The alert holds
// only whitelisted, re-sanitised fields + the account id: never the event's
// message, never raw metadata. Fail-open: never throws, so a failed alert
// never fails the event ingestion.

import { alertAdmins } from "@/lib/alerts";

export const PROVIDER_REFUSED_EVENT = "realtime_provider_refused";

const HOUR_MS = 3_600_000;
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

export type ProviderRefusedDeps = {
  alert: typeof alertAdmins;
  now: () => number;
};

const defaultDeps: ProviderRefusedDeps = { alert: alertAdmins, now: Date.now };

/**
 * Raises the critical alert for one `realtime_provider_refused` event.
 * Returns true when an alert went out; never throws.
 */
export async function alertProviderRefused(
  input: { metadata?: Record<string, unknown>; accountId: string | null },
  deps: Partial<ProviderRefusedDeps> = {},
): Promise<boolean> {
  try {
    const d = { ...defaultDeps, ...deps };
    const f = refusalFields(input.metadata);
    const now = d.now();
    return await d.alert(
      {
        key: providerRefusedKey(f.provider, now),
        subject: `provider refused: ${f.provider} ${f.code ?? f.status ?? "unknown"}`,
        body: [
          `provider: ${f.provider}`,
          `status: ${f.status ?? "none"}`,
          `code: ${f.code ?? "none"}`,
          `reason: ${f.reason}`,
          `account: ${input.accountId ?? "unknown"}`,
          "",
          "The realtime engine refuses the worker's key: every call on this engine answers and stays silent until it is fixed (credits / spending limit, key, rate limit).",
          // A handshake refusal carries no body (code=none): the cause can't be read here.
          "Check the provider's credits and key.",
        ].join("\n"),
        // The hour is in the key; the window only stops a repeat inside it.
        dedupMs: HOUR_MS,
        severity: "critical",
      },
    );
  } catch (e) {
    console.error("[provider_refused_alert] failed:", (e as Error).message);
    return false;
  }
}
