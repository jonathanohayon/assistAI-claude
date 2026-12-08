// The website scan's DB rate limit (POST /api/dashboard/scan-website). Each
// scan crawls a site through a reader service and runs the OpenAI
// sub-agents, so it is capped for EVERY account, reception included:
//   - 5 scans per account per rolling hour, counted on the TARGET account
//     (an admin acting ?asUserId= spends that account's scans; admins are not
//     exempt);
//   - 100 scans per rolling hour across all accounts.
// Over the limit → 429 { error: "rate_limited", scope } + Retry-After, before
// anything is crawled or sent to OpenAI. The ledger is the shared DB limiter
// (lib/rate-limit-db.ts, bucket "website_scan"), so it holds across replicas
// and restarts.
export const WEBSITE_SCAN_LIMITS = {
  bucket: "website_scan",
  windowMs: 60 * 60_000,
  perAccount: 5,
  /** All accounts together, per rolling hour. */
  global: 100,
} as const;
