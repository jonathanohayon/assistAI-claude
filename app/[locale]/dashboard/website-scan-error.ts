// The website scan wizard's error copy: every failure maps to one of OUR
// sentences (WebsiteScan messages), never the server's body, an "HTTP 500"
// or a browser message such as "Failed to fetch". Imports only the
// import-free code list, so the mapping is unit-testable without React
// (scripts/tests/website-scan-errors.test.ts).

import { isScanErrorCode, type ScanErrorCode } from "@/lib/website-scan/scan-error-codes";

/** A code with its own hint (rate_limited keeps the approved 429 sentence). */
export type ScanHintCode = Exclude<ScanErrorCode, "rate_limited">;

export type ScanErrorKey = "errorRateLimited" | "errorScanFailed" | `errors.${ScanHintCode}`;

/**
 * The hint that offers manual entry: its message wraps the offer in
 * <manual>…</manual>, rendered with t.rich as a link to the company sheet
 * (never with plain t, which cannot format a tag).
 */
export const MANUAL_ENTRY_HINT_KEY = "errors.blocked_by_site" as const satisfies ScanErrorKey;

/** A failed scan request (non-OK status or network failure) → its sentence key. */
export function scanErrorKey(status: number | "network"): ScanErrorKey {
  return status === 429 ? "errorRateLimited" : "errorScanFailed";
}

/**
 * A stream `error` event's code → its sentence key: each known code has its
 * hint (WebsiteScan.errors.<code>), rate_limited the 429 sentence, and
 * anything else (an unknown code, free text from an older server, a
 * non-string) the scan-failed sentence. A raw code never reaches the screen.
 */
export function scanStreamErrorKey(code: unknown): ScanErrorKey {
  if (!isScanErrorCode(code)) return "errorScanFailed";
  return code === "rate_limited" ? "errorRateLimited" : `errors.${code}`;
}

/**
 * The text shown for a non-OK answer. Takes the status only: the body is
 * never read, so no server text can reach the screen.
 */
export function scanErrorText(res: { status: number }, t: (key: ScanErrorKey) => string): string {
  return t(scanErrorKey(res.status));
}
