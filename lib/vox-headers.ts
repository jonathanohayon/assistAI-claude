// The headers proxy.ts sets on EVERY response it serves for the vox site
// (resolved by lib/site-resolve.ts resolveSite, never guessed from a path):
// pages, redirects, 404s and public files, served directly on the vox host
// or relayed by the Cloudflare Worker. The reception and leads sites keep
// the global headers (proxy.ts applySecurityHeaders) unchanged.
//
// API routes are outside the proxy matcher (proxy.ts config): their JSON
// responses keep today's headers. A CSP governs documents, not JSON.
//
// The CSP is lib/csp.ts strictCsp() plus ONE vox directive: media-src 'self'
// (J3: the landing's "Écouter un appel" plays a same-origin /vox/ sample;
// media already fell back to default-src 'self', the directive makes it
// explicit and keeps it own-origin if default-src ever changes). Only the
// app's own origin, no third-party script, frame, media, form target or base
// URL; ONE third-party connection: the LiveKit server of LIVEKIT_URL (the mic
// test and the voice try join a room there), exact host (voxPageCsp below). Vox loads nothing from a third party: next/font
// self-hosts Archivo and IBM Plex Mono under /_next/static/media, there is
// no remote image and no analytics. The shared builder's base is unchanged:
// the reset page's and reception's policies do not get media-src. The reset page (SITE7) keeps its own
// stricter set (base-uri 'none', no-referrer, no-store), applied after this.

import { strictCsp } from "@/lib/csp";

/** The vox-only additions to the strict base (lib/csp.ts). */
export const VOX_CSP_OVERRIDES = { "media-src": ["'self'"] } as const;

/** The vox CSP with no voice host (LIVEKIT_URL unset): own origin only. */
export const VOX_PAGE_CSP = strictCsp(VOX_CSP_OVERRIDES);

/** The vox headers with no voice host (LIVEKIT_URL unset). */
export const VOX_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": VOX_PAGE_CSP,
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

/**
 * The connect-src origins the vox mic test / voice try need for the LiveKit room join (15/12: with
 * connect-src 'self' only, the browser blocked the join and every mic test failed with « Le test n'a
 * pas pu démarrer »). From the installed livekit-client 2.19.0 (dist/livekit-client.esm.mjs):
 *   - the signal WebSocket to the server URL itself (`new WebSocket(url)`, :16147): the wss:// origin;
 *   - https fetches on the SAME host: connection checks (`fetch(toHttpUrl(url))`, :21269, :30712) and,
 *     on LiveKit Cloud, `<host>/settings/regions` (getCloudConfigUrl :22804, fetchRegionSettings :22623).
 * The exact host always. PLUS, only when that host is a LiveKit Cloud host (`*.livekit.cloud`, the
 * client's own isCloud rule, :13640), `wss://*.livekit.cloud https://*.livekit.cloud`: on a failed
 * first connection the client fails over to the Cloud REGION hosts named by /settings/regions at run
 * time (getNextBestRegionUrl :22772, then fetch(toHttpUrl(regionUrl)) :30706), and a CSP host pattern
 * can only wildcard the leftmost label. VP's decision (15/12): « a blocked region failover would surface
 * as the same "n'a pas pu démarrer", exactly when LiveKit is degraded; the cost (our own first-party
 * scripts could reach another LiveKit project) is bounded by script-src 'self' ». A non-Cloud host gets
 * its exact host only. To narrow to the real region shape once a dev join shows it (board follow-up).
 * Returns [] when the URL is absent or not ws(s) / http(s): the CSP then stays 'self' (fail-closed).
 */
export function livekitConnectSources(livekitUrl: string | undefined): string[] {
  if (!livekitUrl) return [];
  let u: URL;
  try {
    u = new URL(livekitUrl.trim());
  } catch {
    return [];
  }
  const secure = u.protocol === "wss:" || u.protocol === "https:";
  const plain = u.protocol === "ws:" || u.protocol === "http:";
  if (!secure && !plain) return [];
  // host keeps a non-default port; never a path, query or credentials.
  const exact = secure ? [`wss://${u.host}`, `https://${u.host}`] : [`ws://${u.host}`, `http://${u.host}`];
  const cloud = secure && u.hostname.endsWith(".livekit.cloud");
  return cloud ? [...exact, "wss://*.livekit.cloud", "https://*.livekit.cloud"] : exact;
}

/** The vox CSP for a given LiveKit server URL (the server's LIVEKIT_URL). */
export function voxPageCsp(livekitUrl: string | undefined): string {
  const lk = livekitConnectSources(livekitUrl);
  return lk.length ? strictCsp({ ...VOX_CSP_OVERRIDES, "connect-src": ["'self'", ...lk] }) : VOX_PAGE_CSP;
}

/** The headers set on every proxied response for the vox site (replacing the global CSP). */
export function voxPageHeaders(livekitUrl: string | undefined): Readonly<Record<string, string>> {
  return { ...VOX_PAGE_HEADERS, "Content-Security-Policy": voxPageCsp(livekitUrl) };
}
