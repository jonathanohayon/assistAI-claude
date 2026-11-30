// The ONE builder of the app's strict Content-Security-Policy strings: the
// password-reset page (lib/password-reset/page-headers.ts, SITE7) and every
// vox page (lib/vox-headers.ts) are built here, never as two hand-written
// copies.
//
// The strict base allows only the app's own origin:
//   - script-src 'self' 'unsafe-inline': Next's App Router inlines its
//     hydration payload (self.__next_f.push(...)) and there is no nonce
//     pipeline today; inline code is the app's own, never a third party's;
//   - style-src 'self' 'unsafe-inline': React style={} props and next/font's
//     inlined @font-face rules;
//   - img-src / font-src add data: (inlined SVG and font fallbacks) and
//     img-src blob: (object URLs);
//   - no third-party origin in any directive, no wildcard.
// Pure: no imports, no env.

export type CspDirective =
  | "default-src"
  | "script-src"
  | "style-src"
  | "img-src"
  | "font-src"
  | "connect-src"
  | "media-src"
  | "frame-src"
  | "object-src"
  | "base-uri"
  | "form-action"
  | "frame-ancestors"
  | "upgrade-insecure-requests";

/** The strict base, in emitted order. An empty list = a value-less directive. */
const STRICT_BASE: ReadonlyArray<readonly [CspDirective, readonly string[]]> = [
  ["default-src", ["'self'"]],
  ["script-src", ["'self'", "'unsafe-inline'"]],
  ["style-src", ["'self'", "'unsafe-inline'"]],
  ["img-src", ["'self'", "data:", "blob:"]],
  ["font-src", ["'self'", "data:"]],
  ["connect-src", ["'self'"]],
  ["frame-src", ["'none'"]],
  ["object-src", ["'none'"]],
  ["base-uri", ["'self'"]],
  ["form-action", ["'self'"]],
  ["frame-ancestors", ["'none'"]],
  ["upgrade-insecure-requests", []],
];

/**
 * The strict CSP, with `overrides` replacing a base directive's sources (in
 * place) or adding one the base lacks (before upgrade-insecure-requests).
 */
export function strictCsp(overrides: Partial<Record<CspDirective, readonly string[]>> = {}): string {
  const entries: [CspDirective, readonly string[]][] = STRICT_BASE.map(([k, v]) => [k, overrides[k] ?? v]);
  for (const [k, v] of Object.entries(overrides) as [CspDirective, readonly string[]][]) {
    if (!STRICT_BASE.some(([b]) => b === k)) entries.splice(entries.length - 1, 0, [k, v]);
  }
  return entries.map(([k, v]) => (v.length ? `${k} ${v.join(" ")}` : k)).join("; ");
}
