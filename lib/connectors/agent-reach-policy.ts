// ONE budget for everything that reaches a customer's own agent (the VP's
// rule): the connector "Tester" (POST /api/dashboard/connectors/[id]/test)
// and a microphone test session of a "Tamara lends her voice" connector
// (POST /api/vox/mic-session) consume the SAME DB bucket, so together they
// stay within 5 per account per 10 minutes, and both answer the same
// 429 { error: "rate_limited" } (+ Retry-After). PURE: zero imports, so the
// vox help page reads the numbers without pulling server code.

export const AGENT_REACH_LIMIT = {
  bucket: "agent_reach",
  perAccount: 5,
  windowMs: 10 * 60_000,
  // Bounds the ledger's size only (there was no global ceiling before).
  global: 1000,
} as const;
