// The browser run's app origin, per engine (scripts/run-browser-suites.mjs,
// scripts/tests/browser/helpers.ts). Pure functions: no process, no socket.
//
// WHY WebKit gets HTTPS (proven 15/12): proxy.ts sends
// `Content-Security-Policy: upgrade-insecure-requests` on every response.
// WebKit applies it to localhost too: on http://localhost:<port> it upgrades
// the page's requests to https://localhost:<port>, where nothing spoke TLS,
// so the sign-in submit never arrived. Chromium does not upgrade localhost.
// The fix is in the HARNESS only: the WebKit pass serves the app over a local
// HTTPS origin (scripts/lib/browser-tls.mjs), like prod; the app's CSP, HSTS
// and cookie settings are untouched. Chromium runs stay on http, as before.
// Pinned by scripts/tests/browser-https.test.ts.

/** Does this engine's standalone run serve the app over the local HTTPS origin? */
export function usesLocalHttps(engine) {
  return engine === "webkit";
}

/** The origin the suites (BROWSER_BASE_URL) and the app (AUTH_URL) use in a standalone run. */
export function appOrigin(engine, port) {
  return `${usesLocalHttps(engine) ? "https" : "http"}://localhost:${port}`;
}

/**
 * `next start`'s arguments. Chromium: unchanged (`-p <port>`, Next's default
 * host). WebKit: the app listens on an INTERNAL loopback port, behind the TLS
 * front that owns the run's port (`next start` has no HTTPS option: the
 * --experimental-https flags are `next dev` only, node_modules/next/dist/docs/
 * 01-app/03-api-reference/06-cli/next.md).
 */
/** The name next start binds and the TLS front / readiness probe reach, for the WebKit pass. */
export const INTERNAL_HOST = "localhost";

export function nextStartArgs(engine, port, internalPort) {
  if (!usesLocalHttps(engine)) return ["start", "-p", String(port)];
  if (!Number.isInteger(internalPort) || internalPort <= 0) throw new Error("the WebKit run needs an internal port for next start");
  // -H localhost, NOT 127.0.0.1: Next builds its own origin from -H (resolve-routes.ts: `${protocol}://${hostname}:${port}`)
  // and keeps a middleware rewrite INTERNAL only when the target shares it. proxy.ts rewrites the vox host to
  // /vox-site from request.url (hostname « localhost »); with -H 127.0.0.1 the two differed, Next proxied the
  // rewrite to https://localhost:<internal> over the network and vox answered 500 (proven 15/12). localhost
  // still binds loopback only (never 0.0.0.0); the front and the readiness probe reach it by the same name.
  return ["start", "-p", String(internalPort), "-H", INTERNAL_HOST];
}

/**
 * The extra Playwright context options for this engine and base URL:
 * `ignoreHTTPSErrors: true` ONLY for WebKit on an https base (the run's
 * per-run self-signed cert); never for Chromium, never for an http base.
 */
export function contextTlsOptions(engine, baseUrl) {
  return usesLocalHttps(engine) && new URL(baseUrl).protocol === "https:" ? { ignoreHTTPSErrors: true } : {};
}
