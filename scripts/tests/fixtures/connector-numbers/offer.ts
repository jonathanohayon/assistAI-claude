// A valid offer token for the suites that claim WITHOUT going through propose
// (lib/connectors/offer-token.ts): the same signer and key the propose route
// uses (SECRETS_KEY, set by the suite), naming ONE number for one account and
// one connector. Throws when the suite set no SECRETS_KEY (a claim would then
// fail closed with 400 offer_invalid, hiding what the suite tests).
import { issueOffer } from "../../../../lib/connectors/offer-token";

export function offerFor(userId: string, connectorId: string, e164: string, country = "IL"): string {
  const token = issueOffer({ userId, connectorId, e164s: [e164], terms: { country, type: "local", monthlyUsd: country === "IL" ? null : 1.15 } });
  if (!token) throw new Error("offerFor: no SECRETS_KEY in this suite (set a mock one before claiming)");
  return token;
}

/**
 * The claim body with a valid offerToken added when it has none (a string
 * connectorId and e164 only; anything else is returned as is, so the body
 * checks still see exactly what the suite sent).
 */
export function withOffer(userId: string, body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const b = body as Record<string, unknown>;
  if ("offerToken" in b || typeof b.connectorId !== "string" || typeof b.e164 !== "string") return body;
  return { ...b, offerToken: offerFor(userId, b.connectorId, b.e164, typeof b.country === "string" ? b.country : "IL") };
}
