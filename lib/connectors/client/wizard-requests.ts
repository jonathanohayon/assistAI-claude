// The requests behind the add-agent wizard (V6), headless and client-safe:
// type imports only, `fetchImpl` injected so the tests record what is sent.
// Nothing the server sent is ever turned into words here: only known codes
// map to kinds (the caller picks the sentence). A generated secret is handed
// to the caller once and never stored anywhere.
//
//   create  → POST /api/dashboard/connectors { name, url, mode, voiceConfig }
//             WITHOUT phoneNumberId: a numberless connector (the VP's order:
//             nobody takes a number before their agent has answered a test).
//             → 201 { connector, generatedSecret (ONCE), page }.
//   update  → PATCH /api/dashboard/connectors/[id] (back to step 1 after the
//             create: the same connector is edited, never a second create).
//   test    → connector-requests.ts (the existing route, no duration kept).
//   propose → GET  /api/dashboard/connectors/numbers/propose?country=<code>&connectorId=…[&exclude=…][&contains=…]
//             → 200 { numbers: [{ e164 }…≤ 5], number, offerToken } (search
//             only, never buys; an older answer with `number` alone reads as
//             a list of one).
//   claim   → POST /api/dashboard/connectors/numbers/claim
//             { connectorId, e164, country, idempotencyKey, offerToken }
//             (the token of the proposal that showed this number): ONE atomic step,
//             buy then attach to that connector (the contract tamaraVlad is
//             building on top of B5; the attach is what lets it go online).
//             → 201 { phoneNumberId, e164 }.
import type { ConnectorMode, ConnectorView } from "../types";
import { connectorRefusal, type ConnectorRefusal, type FetchLike } from "./connector-requests";

/** The country asked for when the page gives none (the list could not be read): the one offered at launch. */
export const WIZARD_COUNTRY = "IL";

/** Why a create / update was refused, as a kind. */
export type CreateRefusal =
  | ConnectorRefusal
  | "voice"
  | "trial_limit"
  | "max_reached"
  | "orders_closed"
  | "legacy_unacknowledged"
  | "unavailable";

export function createRefusal(status: number, body: unknown): CreateRefusal {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  if (status === 400 && error === "invalid_voice_config") return "voice";
  if (status === 403 && error === "admin_only") return "voice";
  if (status === 409 && (error === "trial_limit" || error === "max_reached" || error === "orders_closed")) return error;
  if (status === 503) return "unavailable";
  return connectorRefusal(status, body);
}

/** Why a proposal failed, as a kind. */
export type ProposeRefusal = "signed_out" | "account_changed" | "numbers_off" | "write_off" | "rate_limited" | "country_unavailable" | "contains_invalid" | "search_failed" | "generic";

export function proposeRefusal(status: number, body: unknown): ProposeRefusal {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  if (status === 401) return "signed_out";
  if (status === 409 && error === "account_changed") return "account_changed";
  if (status === 404 && error === "connector_numbers_off") return "numbers_off";
  if (status === 404 && error === "connectors_write_off") return "write_off";
  if (status === 429) return "rate_limited";
  if (status === 400 && error === "country_unavailable") return "country_unavailable";
  if (status === 400 && error === "invalid_query" && fieldsOf(body).includes("contains")) return "contains_invalid";
  if (status === 502) return "search_failed";
  return "generic";
}

/**
 * Why a claim failed, as a kind, and whether retrying with the SAME key
 * makes sense. Every code of B5's claim + the attach contract has its own
 * kind (its own sentence); anything else is "generic".
 */
export type ClaimRefusal =
  | "signed_out"
  | "account_changed"
  | "numbers_off"
  | "write_off"
  | "not_found"
  | "number_wrong_site"
  | "connector_has_number"
  | "key_conflict"
  | "trial_limit"
  | "orders_closed"
  | "max_reached"
  | "extra_number_unavailable"
  | "number_taken"
  | "account_inactive"
  | "claim_in_progress"
  | "claim_released"
  | "daily_purchase_cap"
  | "number_entitlement_plan_full"
  | "number_entitlement_trial_used"
  | "number_entitlement_none"
  | "purchase_failed"
  /** 400 offer_expired / offer_invalid: the proposal is stale (> 10 min) or not this one; propose again. */
  | "offer_stale"
  | "country_unavailable"
  | "invalid"
  | "rate_limited"
  | "network"
  | "generic";

const CLAIM_409: readonly ClaimRefusal[] = [
  "number_wrong_site",
  "connector_has_number",
  "trial_limit",
  "orders_closed",
  "max_reached",
  "extra_number_unavailable",
  "number_taken",
  "account_inactive",
  "claim_in_progress",
  "claim_released",
  "daily_purchase_cap",
  "number_entitlement_plan_full",
  "number_entitlement_trial_used",
  "number_entitlement_none",
];

export function claimRefusal(status: number, body: unknown): ClaimRefusal {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  if (status === 401) return "signed_out";
  if (status === 409 && error === "account_changed") return "account_changed";
  if (status === 404 && error === "connector_numbers_off") return "numbers_off";
  if (status === 404 && error === "connectors_write_off") return "write_off";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status === 400 && error === "country_unavailable") return "country_unavailable";
  if (status === 400 && (error === "offer_expired" || error === "offer_invalid")) return "offer_stale";
  if (status === 400) return "invalid";
  if (status === 502 && error === "purchase_failed") return "purchase_failed";
  if (status === 409 && error === "idempotency_conflict") return "key_conflict";
  if (status === 409) {
    const known = CLAIM_409.find((k) => k === error);
    return known ?? "generic";
  }
  return "generic";
}

/**
 * The claim refusals after which the SAME key may be sent again: the request
 * may not have reached the server, or a twin is still buying. Every other
 * refusal is terminal for that key (a new attempt gets a new key).
 */
export const CLAIM_RETRY_SAME_KEY: readonly ClaimRefusal[] = ["network", "claim_in_progress", "signed_out", "account_changed", "generic"];

/** The claim refusals after which no claim button is shown (the line says why). */
export const CLAIM_BLOCKING: readonly ClaimRefusal[] = [
  "numbers_off",
  "write_off",
  "not_found",
  "number_wrong_site",
  "connector_has_number",
  "trial_limit",
  "orders_closed",
  "max_reached",
  "extra_number_unavailable",
  "account_inactive",
  // The global daily cap: no number today, the agent stays saved.
  "daily_purchase_cap",
  // The number entitlement (lib/connectors/number-entitlement.ts): no number on this plan / trial.
  "number_entitlement_plan_full",
  "number_entitlement_trial_used",
  "number_entitlement_none",
];

/** voiceConfig only when the customer picked a voice other than the account's current one (absent = the account's voice). */
export type CreateBody = { name: string; url: string; mode: ConnectorMode; voiceConfig?: { voiceId: string } };
/** rotateSecret: a new secret in the same write, handed over once (their own address replaces the demo's). */
export type UpdateBody = Partial<CreateBody> & { rotateSecret?: true };

export type CreateResult =
  | { ok: true; connector: Pick<ConnectorView, "id" | "name" | "mode"> | null; generatedSecret: string | null }
  | { ok: false; refused: CreateRefusal; fields: string[] };

/** numbers: the offered E.164s (≤ 5, the API's order); offerToken: what the claim must carry (null = none given). */
export type ProposeResult = { ok: true; numbers: string[]; offerToken: string | null } | { ok: false; refused: ProposeRefusal };

export type ClaimBody = { connectorId: string; e164: string; country: string; idempotencyKey: string; offerToken: string };
export type ClaimResult = { ok: true; e164: string } | { ok: false; refused: ClaimRefusal };

const JSON_HEADERS = { "Content-Type": "application/json" };
const read = async (res: Response): Promise<unknown> => res.json().catch(() => null);
const fieldsOf = (b: unknown): string[] => {
  const f = b && typeof b === "object" ? (b as { fields?: unknown }).fields : undefined;
  return Array.isArray(f) ? f.filter((x): x is string => typeof x === "string") : [];
};

export function wizardRequests(fetchImpl: FetchLike) {
  return {
    async create(body: CreateBody): Promise<CreateResult> {
      try {
        const res = await fetchImpl("/api/dashboard/connectors", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
        const data = (await read(res)) as Record<string, unknown> | null;
        if (!res.ok) return { ok: false, refused: createRefusal(res.status, data), fields: fieldsOf(data) };
        const c = data?.connector as ConnectorView | undefined;
        const secret = typeof data?.generatedSecret === "string" && data.generatedSecret ? data.generatedSecret : null;
        return { ok: true, connector: c && typeof c.id === "string" ? { id: c.id, name: c.name, mode: c.mode } : null, generatedSecret: secret };
      } catch {
        return { ok: false, refused: "generic", fields: [] };
      }
    },
    async update(id: string, body: UpdateBody): Promise<CreateResult> {
      try {
        const res = await fetchImpl(`/api/dashboard/connectors/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: JSON_HEADERS,
          body: JSON.stringify(body),
        });
        const data = (await read(res)) as Record<string, unknown> | null;
        if (!res.ok) return { ok: false, refused: createRefusal(res.status, data), fields: fieldsOf(data) };
        // Only a PATCH that asked for a new secret (rotateSecret) may hand one over, ONCE.
        const secret = body.rotateSecret && typeof data?.generatedSecret === "string" && data.generatedSecret ? data.generatedSecret : null;
        return { ok: true, connector: null, generatedSecret: secret };
      } catch {
        return { ok: false, refused: "generic", fields: [] };
      }
    },
    /** `contains`: the « contient » digits, already checked (parseContains); null / absent = no filter. */
    async propose(connectorId: string, exclude: readonly string[], contains?: string | null, country: string = WIZARD_COUNTRY): Promise<ProposeResult> {
      const q = new URLSearchParams({ country, connectorId });
      if (exclude.length) q.set("exclude", exclude.slice(-50).join(","));
      if (contains) q.set("contains", contains);
      try {
        const res = await fetchImpl(`/api/dashboard/connectors/numbers/propose?${q.toString()}`, { method: "GET" });
        const data = (await read(res)) as { numbers?: unknown; number?: { e164?: unknown } | null; offerToken?: unknown } | null;
        if (!res.ok) return { ok: false, refused: proposeRefusal(res.status, data) };
        const listed = Array.isArray(data?.numbers)
          ? (data.numbers as unknown[]).map((n) => (n && typeof n === "object" ? (n as { e164?: unknown }).e164 : undefined))
          : [data?.number?.e164];
        const numbers = [...new Set(listed.filter((e): e is string => typeof e === "string" && e !== ""))];
        const offerToken = typeof data?.offerToken === "string" && data.offerToken ? data.offerToken : null;
        // The customer sees the numbers only: a label the API may send is dropped here.
        return { ok: true, numbers, offerToken };
      } catch {
        return { ok: false, refused: "generic" };
      }
    },
    async claim(body: ClaimBody): Promise<ClaimResult> {
      let res: Response;
      try {
        res = await fetchImpl("/api/dashboard/connectors/numbers/claim", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
      } catch {
        // The request may or may not have reached the server: the same key is resent.
        return { ok: false, refused: "network" };
      }
      const data = (await read(res)) as { e164?: unknown } | null;
      if (!res.ok) return { ok: false, refused: claimRefusal(res.status, data) };
      return { ok: true, e164: typeof data?.e164 === "string" ? data.e164 : body.e164 };
    },
  };
}

export type WizardRequests = ReturnType<typeof wizardRequests>;
