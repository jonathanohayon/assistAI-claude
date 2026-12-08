// A number is never shared between two connectors (B1: the pure rule only).
// Zero imports. The caller passes the connector numbers it has.

export type NumberConflict = "connector_number";

const norm = (e164: string) => e164.replace(/[^\d+]/g, "");

export function numberConflict(args: {
  e164: string;
  /** Numbers already held by a connector (any account). */
  connectorNumbers: Iterable<string>;
}): NumberConflict | null {
  const n = norm(args.e164);
  for (const x of args.connectorNumbers) if (norm(x) === n) return "connector_number";
  return null;
}
