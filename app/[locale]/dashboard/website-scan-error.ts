// The website scan wizard's error copy: every failure maps to one of OUR
// sentences (WebsiteScan messages), never the server's body, an "HTTP 500"
// or a browser message such as "Failed to fetch". Import-free so the mapping
// is unit-testable without React (scripts/tests/website-scan-errors.test.ts).

export type ScanErrorKey = "errorRateLimited" | "errorScanFailed";

/** A failed scan request (non-OK status or network failure) → its sentence key. */
export function scanErrorKey(status: number | "network"): ScanErrorKey {
  return status === 429 ? "errorRateLimited" : "errorScanFailed";
}

/**
 * A stream `error` event → its sentence key. The scan service sends free text
 * today (French ScanError messages, exception messages), so only a known code
 * maps to a specific sentence; anything else is the scan-failed one.
 */
export function scanStreamErrorKey(message: unknown): ScanErrorKey {
  return message === "rate_limited" ? "errorRateLimited" : "errorScanFailed";
}

/**
 * The text shown for a non-OK answer. Takes the status only: the body is
 * never read, so no server text can reach the screen.
 */
export function scanErrorText(res: { status: number }, t: (key: ScanErrorKey) => string): string {
  return t(scanErrorKey(res.status));
}
