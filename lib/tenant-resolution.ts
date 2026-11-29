// Pure decision for /api/agent/config: which tenant path a request takes.
// Unit-tested in scripts/tests/tenant-resolution.test.ts.
//
// A dialed number with no phone_numbers row is refused. It used to fall back
// to resolveDefaultTenant(), which picked the first users⨝agent_configs row
// with no ORDER BY: an arbitrary customer's prompt and Google calendar served
// to a stranger's caller, silently.
//
// SITE6: there is NO default tenant any more, on any path. A userId that
// matches no account, or a request with no identifier at all, resolves to
// "no tenant" too (the routes answer their no-tenant response; the worker
// then plays its neutral fallback, #36). Never another account.

export type TenantResolution =
  | "user_match"
  | "phone_match"
  | "unknown_number"
  | "user_not_found"
  | "no_id";

export function decideTenantResolution(args: {
  phone: string | null;
  userId: string | null;
  matched: boolean;
}): TenantResolution {
  const { phone, userId, matched } = args;
  if (userId) return matched ? "user_match" : "user_not_found";
  if (phone) return matched ? "phone_match" : "unknown_number";
  return "no_id";
}

/**
 * Tenant lookup shared by /api/calls/end and /api/whatsapp/notify, with the
 * DB lookup injected so it is unit-testable. A dialed number with no
 * phone_numbers row resolves to null; so does a request with no number at
 * all (SITE6: it used to get the first account in the DB), which is
 * reported through onUnresolved.
 */
export async function resolveTenantWith<T>(
  phone: string | null,
  lookups: {
    byPhone: (phone: string) => Promise<T | null>;
    /** Reported when no number was supplied (observation only). */
    onUnresolved?: () => Promise<void> | void;
  },
): Promise<T | null> {
  const dialed = (phone ?? "").trim();
  if (!dialed) {
    await lookups.onUnresolved?.();
    return null;
  }
  return lookups.byPhone(dialed);
}

// ── Unresolved tenant: reported, then refused (A3 → SITE6) ─────────────
// A3 reported every path that ended on the default tenant; SITE6 refuses
// them (no tenant) and keeps the same report, so a worker that stops sending
// its identifier is still seen. The event name and alert key are unchanged.

/** Which lookup missed. */
export type FallbackMiss = "user_id_not_found" | "no_identifier";

export interface TenantFallback {
  /** The route / call origin that missed, e.g. "agent_config", "calls_end". */
  origin: string;
  missed: FallbackMiss;
  /** The userId that missed (an internal id, never a phone number). */
  missedUserId?: string | null;
}

export type OnFallback = (f: TenantFallback) => Promise<void> | void;

/** Event + alert for an unresolved tenant. Pure; no caller phone number in either. */
export function tenantFallbackReport(f: TenantFallback) {
  const missed = f.missed === "user_id_not_found" ? `userId ${f.missedUserId ?? "?"} not found` : "no identifier sent";
  return {
    event: {
      source: "tenant" as const,
      event: "tenant_fallback_used",
      message: `Tenant not resolved on ${f.origin}: ${missed}; refused, no account served`,
      level: "error" as const,
      metadata: { origin: f.origin, missed: f.missed, missedUserId: f.missedUserId ?? null, answeredBy: null },
    },
    alert: {
      key: `tenant_fallback:${f.origin}`,
      subject: `Tenant not resolved (${f.origin})`,
      body: `${missed}; the request was refused (no other account is ever served).`,
      dedupMs: 60 * 60 * 1000,
    },
  };
}

/**
 * Inbound tenant lookup of /api/agent/config, with the DB lookups injected:
 * userId first, else the called number. Any miss resolves to no tenant
 * (SITE6: never the first account in the DB); a userId miss or a request
 * with no identifier is reported through onFallback.
 */
export async function resolveInboundTenantWith<T>(
  args: { origin: string; phone: string | null; userId: string | null },
  lookups: {
    byUserId: (userId: string) => Promise<T | null>;
    byPhone: (phone: string) => Promise<T | null>;
    onFallback: OnFallback;
  },
): Promise<{ resolution: TenantResolution; tenant: T | null }> {
  const { phone, userId } = args;
  const tenant = userId ? await lookups.byUserId(userId) : phone ? await lookups.byPhone(phone) : null;
  const resolution = decideTenantResolution({ phone, userId, matched: Boolean(tenant) });
  if (resolution === "unknown_number") return { resolution, tenant: null };
  if (!tenant) {
    await lookups.onFallback({
      origin: args.origin,
      missed: userId ? "user_id_not_found" : "no_identifier",
      missedUserId: userId,
    });
  }
  return { resolution, tenant };
}
