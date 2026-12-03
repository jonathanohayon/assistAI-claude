// The requests behind ONE connector's settings (B4 routes), headless and
// client-safe: type imports only, `fetchImpl` injected so the tests record
// what is sent. Every route is an EXISTING one; nothing here is new on the
// server, and every one of them sits behind CONNECTORS_WRITE (the server
// answers 404 connectors_write_off when it is closed for the session):
//   patch  → PATCH  /api/dashboard/connectors/[id]   { name?, url?, mode?, enabled?, rotateSecret?, acknowledgeLegacyConversion? }
//   remove → DELETE /api/dashboard/connectors/[id]   (B4's soft delete)
//   test   → POST   /api/dashboard/connectors/[id]/test
// Nothing the server (or the customer's agent) sent is ever turned into
// words here: only known codes map to kinds. A test's `ms` is dropped on
// purpose (no latency figure before V7 brings measured ones). A generated
// secret is returned to the caller once and never stored anywhere.

import type { ConnectorMode, ConnectorsPageView, ConnectorView } from "../types";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Why a write was refused, as a kind (the caller picks the words). */
export type ConnectorRefusal =
  | "write_off"
  | "unsafe_url"
  | "invalid"
  | "legacy_unacknowledged"
  | "first_connector_active"
  | "legacy_not_deletable"
  | "not_found"
  | "rate_limited"
  | "generic";

/** A status + body → the refusal kind. Unknown codes → "generic". */
export function connectorRefusal(status: number, body: unknown): ConnectorRefusal {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  if (status === 404 && error === "connectors_write_off") return "write_off";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status === 400 && error === "unsafe_url") return "unsafe_url";
  if (status === 400) return "invalid";
  if (status === 409 && error === "legacy_conversion_unacknowledged") return "legacy_unacknowledged";
  if (status === 409 && error === "first_connector_active") return "first_connector_active";
  if (status === 409 && error === "legacy_not_deletable") return "legacy_not_deletable";
  return "generic";
}

export type ConnectorPatchBody = {
  name?: string;
  url?: string;
  mode?: ConnectorMode;
  enabled?: boolean;
  rotateSecret?: boolean;
  acknowledgeLegacyConversion?: boolean;
  /** V6: the picked voice option's id (#483). */
  voiceConfig?: { voiceId: string };
};

export type PatchResult =
  | {
      ok: true;
      connector: ConnectorView | null;
      page: ConnectorsPageView | null;
      /** Only after rotateSecret: the new secret, ONCE. */
      generatedSecret: string | null;
      /** The derived legacy card became this row (B4's conversion). */
      convertedId: string | null;
    }
  | { ok: false; refused: ConnectorRefusal };

export type DeleteResult = { ok: true; numberKept: boolean | undefined } | { ok: false; refused: ConnectorRefusal };

/** The test's outcome. Never a duration, never the remote body. */
export type TestReason = "no_agent_url" | "blocked_address" | "timeout" | "http_status" | "bad_shape" | "too_large" | "network";
export type TestOutcome = { kind: "ok" } | { kind: "failed"; reason: TestReason | "generic" } | { kind: "refused"; refused: ConnectorRefusal };

/** Every reason the test route answers (runClientAgentTest), in one list: the V10 help renders them all. */
export const TEST_REASONS: readonly TestReason[] = ["no_agent_url", "blocked_address", "timeout", "http_status", "bad_shape", "too_large", "network"];

/** A test answer → the outcome (the `ms` field is never read). */
export function testOutcome(status: number, body: unknown): TestOutcome {
  if (status !== 200) return { kind: "refused", refused: connectorRefusal(status, body) };
  const b = (body && typeof body === "object" ? body : {}) as { ok?: unknown; reason?: unknown };
  if (b.ok === true) return { kind: "ok" };
  const reason = TEST_REASONS.find((r) => r === b.reason);
  return { kind: "failed", reason: reason ?? "generic" };
}

const url = (id: string) => `/api/dashboard/connectors/${encodeURIComponent(id)}`;
const JSON_HEADERS = { "Content-Type": "application/json" };
const read = async (res: Response): Promise<unknown> => res.json().catch(() => null);

export function connectorRequests(fetchImpl: FetchLike) {
  return {
    async patch(id: string, body: ConnectorPatchBody): Promise<PatchResult> {
      try {
        const res = await fetchImpl(url(id), { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(body) });
        const data = (await read(res)) as Record<string, unknown> | null;
        if (!res.ok) return { ok: false, refused: connectorRefusal(res.status, data) };
        const secret = data && typeof data.generatedSecret === "string" && data.generatedSecret ? data.generatedSecret : null;
        const converted = data && typeof data.legacyConvertedId === "string" ? data.legacyConvertedId : null;
        return {
          ok: true,
          connector: (data?.connector as ConnectorView | undefined) ?? null,
          page: (data?.page as ConnectorsPageView | undefined) ?? null,
          generatedSecret: body.rotateSecret ? secret : null,
          convertedId: converted,
        };
      } catch {
        return { ok: false, refused: "generic" };
      }
    },
    async remove(id: string): Promise<DeleteResult> {
      try {
        const res = await fetchImpl(url(id), { method: "DELETE" });
        const data = (await read(res)) as { numberKept?: unknown } | null;
        if (!res.ok) return { ok: false, refused: connectorRefusal(res.status, data) };
        return { ok: true, numberKept: typeof data?.numberKept === "boolean" ? data.numberKept : undefined };
      } catch {
        return { ok: false, refused: "generic" };
      }
    },
    async test(id: string, language?: string): Promise<TestOutcome> {
      try {
        const res = await fetchImpl(`${url(id)}/test`, {
          method: "POST",
          headers: JSON_HEADERS,
          body: JSON.stringify(language ? { language } : {}),
        });
        return testOutcome(res.status, await read(res));
      } catch {
        return { kind: "failed", reason: "generic" };
      }
    },
  };
}
