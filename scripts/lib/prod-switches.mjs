// Prod's feature switches, mirrored by the standalone browser server
// (scripts/run-browser-suites.mjs), in ONE place.
// Prod values, measured by tamaraVP on Railway (read-only) 2026-12-13 ~16:10 UTC
// + set ~16:20 with Jonathan's yes; update this block when prod changes.
// Pinned by scripts/tests/browser-prod-switches.test.ts.
//
// Safety under these values (the standalone env carries NO provider
// credential: cleanEnv passes PATH, HOME, LANG and the keys listed in the
// runner only): CAMPAIGN_DISPATCH=dry claims nothing and places no call
// (lib/campaigns/dispatch-mode.ts); the cron route's release pass, which does
// write in dry (stuck calls released, finished campaigns completed), does not
// run here: no cron runs in a browser run;
// CALL_ME / CONNECTOR_NUMBERS / VOX_MIC_TEST / PUBLIC_AGENT_TEST and the
// e-mail switches need provider keys the server does not have. The browser's
// request block is unchanged (no exemption). CONNECTOR_NUMBERS=on opens the
// number routes for a CUSTOMER session too: suite 93 routes its propose /
// claim in-page (routeWizard), so the server's provider path is never reached.

/** SET in prod: passed to the standalone server exactly. */
export const PROD_SWITCHES = Object.freeze({
  CONNECTORS_WRITE: "on",
  CLIENT_AGENT: "all",
  VOX_MIC_TEST: "on",
  BOOKING_HOURS: "on",
  // 14/12: prod's value is "on" (every account; decided 14/12). Rollback: "admin".
  CONNECTOR_NUMBERS: "on",
  CAMPAIGN_DISPATCH: "dry",
  SITES_LIVE: "vox",
  VOX_ENGINE_CHOICE: "on",
  PUBLIC_AGENT_TEST: "on",
  OUTBOUND_COMPANY_SHEET: "all",
  CALL_ME: "all",
  USAGE_WARNINGS_ENABLED: "true",
  RENEWAL_REMINDER_EMAIL: "on",
});

/** UNSET in prod: never passed to the standalone server. */
export const PROD_UNSET = Object.freeze([
  "RECEPTION_STORED_VOICE",
  "PLAN_CHECKOUT",
  "PRODUCT_ORDERS",
  "EXPIRED_NUMBERS_RELEASE",
  "TRIAL_END_EMAIL",
  "OUTBOUND_TOOLS",
  "CAMPAIGN_CAPTURE",
  "VOX_DEMO_NUMBER",
  "VOX_LISTEN_SAMPLE_URL",
]);

/** The server env with prod's switches; throws if an UNSET switch slipped in. */
export function withProdSwitches(env) {
  const out = { ...env, ...PROD_SWITCHES };
  for (const k of PROD_UNSET) if (k in out) throw new Error(`${k} is unset in prod: the standalone server must not pass it`);
  return out;
}
