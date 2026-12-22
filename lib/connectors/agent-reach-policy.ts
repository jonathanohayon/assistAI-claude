// ONE budget for everything that CAN reach a customer's own agent (the VP's
// rule): the connector "Tester" (POST /api/dashboard/connectors/[id]/test)
// and a microphone test session of any connector, "voice" or "lead"
// (POST /api/vox/mic-session), consume the SAME DB bucket, so together they
// stay within 10 per account per 10 minutes (tamaraVP, 22/12; was 5), and both answer the same
// 429 { error: "rate_limited" } (+ Retry-After). PURE: zero imports, so the
// vox help page reads the numbers without pulling server code.
//
// It counts tests STARTED: one per microphone session, one per « Tester »
// click. It does NOT count the requests sent to the customer's server: a
// « Tester » click sends one, a microphone session one per question asked.

export const AGENT_REACH_LIMIT = {
  bucket: "agent_reach",
  perAccount: 10,
  windowMs: 10 * 60_000,
  // Bounds the ledger's size only (there was no global ceiling before).
  global: 1000,
} as const;
