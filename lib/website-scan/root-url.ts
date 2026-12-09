// The website address rule of a scan, import-free so the browser checks an
// address with the SAME rule as the server (crawl.ts normalizeRootUrl, which
// throws ScanError("invalid_url") exactly when this returns null; a parity
// test holds them together). A bare domain ("example.com") is valid: https
// is assumed. The server stays the source of truth.

/** The address as the scan would fetch it, or null when it is unusable. */
export function parseRootUrl(raw: string): URL | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  const schemeMatch = candidate.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== "http" && scheme !== "https") return null;
  } else {
    candidate = `https://${candidate}`;
  }
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return url;
}
