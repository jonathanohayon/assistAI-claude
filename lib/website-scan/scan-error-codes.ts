// The website scan's error CODES: the only thing a failed scan sends to the
// browser. Shared by the server (lib/website-scan/crawl.ts ScanError,
// lib/knowledge/learn.ts, the scan-website route) and the wizard
// (app/[locale]/dashboard/website-scan-error.ts maps each code to a
// WebsiteScan.errors.<code> hint). Import-free so the client bundle can use
// it. The detail (French text, exception message) stays in the server logs.

export const SCAN_ERROR_CODES = [
  /** Empty, malformed or non-http(s) address. */
  "invalid_url",
  /** A local / private address (localhost, 10.x, 192.168.x ...): never fetched. */
  "not_allowed",
  /** The domain does not resolve (with or without "www."). */
  "dns_not_found",
  /** Network failure or an unexpected HTTP status on the home page. */
  "unreachable",
  /** The home page did not answer in time. */
  "timeout",
  /** The site refuses automated visits (401 / 403 / 429 / 451 on the home page). */
  "blocked_by_site",
  /** The home page answers 404 / 410. */
  "page_not_found",
  /** The home page is not an HTML page (PDF, image, JSON ...). */
  "not_html",
  /** Too many redirects, or a redirect to a non-http(s) scheme. */
  "bad_redirect",
  /** HTTP 429 from OUR route: 5 scans per account per hour. */
  "rate_limited",
  /** Anything unexpected. */
  "internal",
] as const;

export type ScanErrorCode = (typeof SCAN_ERROR_CODES)[number];

export function isScanErrorCode(value: unknown): value is ScanErrorCode {
  return typeof value === "string" && (SCAN_ERROR_CODES as readonly string[]).includes(value);
}
