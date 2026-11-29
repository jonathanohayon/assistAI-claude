// B7 (BE half): the connector card's real states, computed from the SAME
// checks the call path applies.
//   1. The state table (lib/connectors/state.ts): every state, the VP's
//      precedence off > no_number > no_secret > secret_unreadable >
//      unsafe_url > unreachable > online.
//   2. unreachable from a failed test vs a failed last call: the more recent
//      wins (a tie: the test).
//   3. The static serving checks (lib/connectors/serving-checks.ts) on mock
//      secrets (plain, sealed, sealed under another key) and urls; NO DNS.
//   4. The row card + the legacy card (on, off with an address, setup issues).
//   5. numberLabel: dropped for a tenant viewer, kept for an admin.
//   6. Guards: the call path and the card share the checks (never a copy).
// Mock data only; no request, no DNS, no database.
// Run with:  npx tsx scripts/tests/connectors-state-b7-be.test.ts

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sealSecret } from "../../lib/crypto/secret-box";
import { connectorRowView, legacyConnectorView, type ConnectorRowPick } from "../../lib/connectors/legacy";
import { forViewer } from "../../lib/connectors/page";
import { connectorOwnsNumber, routeForCall } from "../../lib/connectors/route";
import { clientAgentSecretMissing, clientAgentSetupIssue, connectorSetupIssue } from "../../lib/connectors/serving-checks";
import { connectorState, lastTestOutcome, type ConnectorOutcome } from "../../lib/connectors/state";
import { openClientAgentSecret, openClientAgentTools } from "../../lib/tools/client-agent-secret";
import { clientAgentUrlOk, clientAgentUrlShapeOk } from "../../lib/tools/store";

const ROOT = join(__dirname, "..", "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

const KEY = { SECRETS_KEY: randomBytes(32).toString("base64"), SECRETS_KEY_ID: "k1" };
const OTHER_KEY = { SECRETS_KEY: randomBytes(32).toString("base64"), SECRETS_KEY_ID: "k2" };
const NO_KEY = {};
const URL_OK = "https://agent.example.com/hook";
const PLAIN = "mock-plain-secret-0123456789";
const SEALED = sealSecret(PLAIN, KEY);
const SEALED_ELSEWHERE = sealSecret(PLAIN, OTHER_KEY);

const at = (iso: string) => new Date(iso);
const ok = (iso: string): ConnectorOutcome => ({ at: at(iso), ok: true });
const ko = (iso: string): ConnectorOutcome => ({ at: at(iso), ok: false });

// ── 1. The state table ──────────────────────────────────────────────────
{
  const table: Array<[string, Parameters<typeof connectorState>[0], ReturnType<typeof connectorState>]> = [
    ["off, nothing else", { enabled: false, setupIssue: null, lastTest: null, lastCall: null }, { state: "off" }],
    ["off wins over no_number + a failure", { enabled: false, setupIssue: "no_number", lastTest: ko("2026-11-20T10:00:00Z"), lastCall: null }, { state: "off" }],
    ["no_number", { enabled: true, setupIssue: "no_number", lastTest: null, lastCall: null }, { state: "setup_incomplete", setupIssue: "no_number" }],
    ["no_secret", { enabled: true, setupIssue: "no_secret", lastTest: null, lastCall: null }, { state: "setup_incomplete", setupIssue: "no_secret" }],
    ["secret_unreadable", { enabled: true, setupIssue: "secret_unreadable", lastTest: null, lastCall: null }, { state: "setup_incomplete", setupIssue: "secret_unreadable" }],
    ["unsafe_url", { enabled: true, setupIssue: "unsafe_url", lastTest: null, lastCall: null }, { state: "setup_incomplete", setupIssue: "unsafe_url" }],
    ["setup issue wins over a failure", { enabled: true, setupIssue: "unsafe_url", lastTest: ko("2026-11-20T10:00:00Z"), lastCall: ko("2026-11-21T10:00:00Z") }, { state: "setup_incomplete", setupIssue: "unsafe_url" }],
    ["no signal → online", { enabled: true, setupIssue: null, lastTest: null, lastCall: null }, { state: "online" }],
    ["test ok", { enabled: true, setupIssue: null, lastTest: ok("2026-11-20T10:00:00Z"), lastCall: null }, { state: "online" }],
    ["test failed", { enabled: true, setupIssue: null, lastTest: ko("2026-11-20T10:00:00Z"), lastCall: null }, { state: "unreachable" }],
    ["call ok", { enabled: true, setupIssue: null, lastTest: null, lastCall: ok("2026-11-20T10:00:00Z") }, { state: "online" }],
    ["call failed", { enabled: true, setupIssue: null, lastTest: null, lastCall: ko("2026-11-20T10:00:00Z") }, { state: "unreachable" }],
  ];
  for (const [label, input, want] of table) assert.deepEqual(connectorState(input), want, label);
  for (const [, input, want] of table) assert.equal("setupIssue" in connectorState(input), want.state === "setup_incomplete", "setupIssue only with setup_incomplete");
  console.log(`ok: state table (${table.length} rows)`);
}

// ── 2. unreachable: the more recent of the test and the last call ───────
{
  const s = (lastTest: ConnectorOutcome, lastCall: ConnectorOutcome) => connectorState({ enabled: true, setupIssue: null, lastTest, lastCall }).state;
  assert.equal(s(ko("2026-11-20T10:00:00Z"), ok("2026-11-21T10:00:00Z")), "online", "failed test, then a call that reached the agent → online");
  assert.equal(s(ok("2026-11-20T10:00:00Z"), ko("2026-11-21T10:00:00Z")), "unreachable", "test ok, then a call that did not → unreachable");
  assert.equal(s(ko("2026-11-22T10:00:00Z"), ok("2026-11-21T10:00:00Z")), "unreachable", "a call ok, then a failed test → unreachable");
  assert.equal(s(ok("2026-11-22T10:00:00Z"), ko("2026-11-21T10:00:00Z")), "online", "a failed call, then a passing test → online");
  assert.equal(s(ok("2026-11-21T10:00:00Z"), ko("2026-11-21T10:00:00Z")), "online", "a tie: the test wins");
  assert.equal(s(ko("2026-11-21T10:00:00Z"), ok("2026-11-21T10:00:00Z")), "unreachable", "a tie: the test wins (failed)");
  assert.equal(lastTestOutcome(null, null), null, "never tested");
  assert.equal(lastTestOutcome(at("2026-11-21T10:00:00Z"), null), null, "a date without a result: no signal");
  assert.deepEqual(lastTestOutcome(at("2026-11-21T10:00:00Z"), false), ko("2026-11-21T10:00:00Z"));
  console.log("ok: unreachable from the more recent of test / call");
}

// ── 3. The static serving checks (no DNS) ───────────────────────────────
{
  const issue = (url: string, secret: string | null, env: Record<string, string | undefined>) => clientAgentSetupIssue({ url, secret }, env);
  assert.equal(issue(URL_OK, PLAIN, NO_KEY), null, "plain secret + https url → servable");
  assert.equal(issue(URL_OK, SEALED, KEY), null, "sealed under the current key → servable");
  assert.equal(issue(URL_OK, null, KEY), "no_secret");
  assert.equal(issue(URL_OK, "", KEY), "no_secret", "an empty secret is none");
  assert.equal(issue(URL_OK, SEALED, NO_KEY), "secret_unreadable", "sealed, no key on this server");
  assert.equal(issue(URL_OK, SEALED_ELSEWHERE, KEY), "secret_unreadable", "sealed under another key");
  for (const bad of ["", "http://agent.example.com/hook", "https://localhost/hook", "https://127.0.0.1/hook", "https://agent.example.com:22/hook", "https://u:p@agent.example.com/", "not a url"]) {
    assert.equal(issue(bad, PLAIN, NO_KEY), "unsafe_url", `unsafe url: ${JSON.stringify(bad)}`);
  }
  // A public name that may not even exist: the card does NOT resolve it (no DNS).
  assert.equal(issue("https://does-not-resolve.invalid-tld-mock/hook", PLAIN, NO_KEY), null, "no DNS on a page load");
  // Precedence among the issues: no_secret > secret_unreadable > unsafe_url.
  assert.equal(issue("http://x.example.com", null, KEY), "no_secret", "no_secret before unsafe_url");
  assert.equal(issue("http://x.example.com", SEALED_ELSEWHERE, KEY), "secret_unreadable", "secret_unreadable before unsafe_url");
  // no_number first, from the routing rule itself.
  const row = (phoneNumberId: string | null, accountPhoneRowId: string | null, secret: string | null = null, url = "") => connectorSetupIssue({ phoneNumberId, accountPhoneRowId, url, secret }, KEY);
  assert.equal(row(null, null), "no_number", "no number (and nothing else) → no_number first");
  assert.equal(row("p1", null, PLAIN, URL_OK), "no_number", "a number id that is none of the account's rows → no_number");
  assert.equal(row("p1", "p1", null, URL_OK), "no_secret");
  assert.equal(row("p1", "p1", PLAIN, URL_OK), null);
  // The same rule as routing: a connector without a number is never routed.
  assert.equal(connectorOwnsNumber({ phoneNumberId: null }, null), false);
  assert.equal(routeForCall({ connectorRows: [{ id: "c", enabled: true, phoneNumberId: null }], dialedPhoneRowId: null, accountClientAgent: null }).kind, "reception", "no number: never routed");
  assert.equal(routeForCall({ connectorRows: [{ id: "c", enabled: true, phoneNumberId: "p1" }], dialedPhoneRowId: "p1", accountClientAgent: null }).kind, "connector");
  console.log("ok: static serving checks (secret plain / sealed / unreadable, url shape, no_number, no DNS)");
}

// ── 3b. The shared checks agree with the call path's own functions ──────
{
  const tools = (url: string, secret: string | null) =>
    ({
      version: 1,
      booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
      contacts: { enabled: true },
      transfer: { enabled: false, when: "always" },
      orders: { enabled: false, ask: "" },
      clientAgent: { enabled: true, url, mode: "lead", secret },
    }) as Parameters<typeof openClientAgentTools>[0];
  const urls = [URL_OK, "", "http://a.example.com", "https://10.0.0.1/", "https://a.example.com:8443/x"];
  const secrets = [null, "", PLAIN, SEALED, SEALED_ELSEWHERE];
  let n = 0;
  for (const env of [KEY, NO_KEY]) {
    for (const url of urls) {
      for (const secret of secrets) {
        const t = tools(url, secret);
        const opened = openClientAgentTools(t, () => {}, env);
        // What the call path serves (statically): url ok, readable, a secret.
        const served = clientAgentUrlOk(t) && !opened.unreadable && !clientAgentSecretMissing(opened.tools.clientAgent.secret);
        assert.equal(clientAgentSetupIssue({ url, secret }, env) === null, served, `agree: ${url} / ${secret ? "set" : String(secret)}`);
        assert.equal(clientAgentUrlShapeOk(url), clientAgentUrlOk(t));
        assert.deepEqual(openClientAgentSecret(secret, () => {}, env).unreadable, opened.unreadable);
        n++;
      }
    }
  }
  console.log(`ok: the card's checks = the call path's (${n} combinations)`);
}

// ── 4. The row card + the legacy card ───────────────────────────────────
{
  const base: ConnectorRowPick = {
    id: "00000000-0000-4000-8000-000000000c01",
    name: "Mock bot",
    mode: "lead",
    enabled: true,
    secretSet: true,
    lastTestAt: at("2026-11-20T10:00:00Z"),
    lastTestOk: false,
    phoneNumber: "+15550000102",
    phoneLabel: "Mock label",
    setupIssue: null,
    deleteReleasesNumber: false,
  };
  const failedTest = connectorRowView(base, null);
  assert.equal(failedTest.state, "unreachable", "failed test, no call");
  assert.equal(failedTest.lastCallAt, null);
  const reachedLater = connectorRowView(base, { lastCallAt: at("2026-11-22T10:00:00Z"), lastOutcome: ok("2026-11-21T10:00:00Z") });
  assert.deepEqual([reachedLater.state, reachedLater.lastCallAt], ["online", "2026-11-22T10:00:00.000Z"], "a later call reached it; lastCallAt = the newest call");
  assert.deepEqual(connectorRowView({ ...base, setupIssue: "no_number", phoneNumber: null }, null), {
    ...connectorRowView({ ...base, setupIssue: "no_number", phoneNumber: null }, null),
    state: "setup_incomplete",
    setupIssue: "no_number",
  });
  assert.equal(connectorRowView({ ...base, enabled: false, setupIssue: null }, null).state, "off");

  const tools = (clientAgent: unknown) => ({
    version: 1,
    booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
    contacts: { enabled: true },
    transfer: { enabled: false, when: "always" },
    orders: { enabled: false, ask: "" },
    clientAgent,
  });
  const MAIN = { phoneNumber: "+15550000101", label: "Mock main" };
  const legacy = (ca: unknown, env: Record<string, string | undefined> = KEY) => legacyConnectorView({ connectorRowCount: 0, toolsConfig: tools(ca), mainNumber: MAIN }, env);
  const on = legacy({ enabled: true, url: URL_OK, mode: "voice", secret: SEALED });
  assert.deepEqual([on?.state, on?.enabled, on && "setupIssue" in on], ["online", true, false], "legacy on, servable → online");
  const off = legacy({ enabled: false, url: URL_OK, mode: "voice", secret: null });
  assert.deepEqual([off?.id, off?.derived, off?.state, off?.enabled, off && "setupIssue" in off], ["legacy", true, "off", false, false], "legacy off with an address → an off card");
  assert.equal(legacy({ enabled: false, url: "", mode: "voice", secret: null }), null, "no address → no card");
  assert.deepEqual([legacy({ enabled: true, url: URL_OK, mode: "lead", secret: null })?.setupIssue], ["no_secret"]);
  assert.deepEqual([legacy({ enabled: true, url: URL_OK, mode: "lead", secret: SEALED }, NO_KEY)?.setupIssue], ["secret_unreadable"]);
  assert.deepEqual([legacy({ enabled: true, url: "http://agent.example.com", mode: "lead", secret: PLAIN })?.setupIssue], ["unsafe_url"]);
  assert.equal(legacyConnectorView({ connectorRowCount: 1, toolsConfig: tools({ enabled: false, url: URL_OK, mode: "lead", secret: null }), mainNumber: MAIN }), null, "rows ever → no derived card, even off");
  for (const c of [on, off]) assert.ok(!JSON.stringify(c).includes(PLAIN) && !JSON.stringify(c).includes(SEALED), "no secret in a card");
  console.log("ok: row card + legacy card (on / off / setup issues)");
}

// ── 5. numberLabel: tenant hidden, admin kept ───────────────────────────
{
  const cards = [
    { id: "a", numberLabel: "Mock past customer" },
    { id: "b" },
  ];
  const tenant = forViewer(cards, false);
  assert.ok(tenant.every((c) => !("numberLabel" in c)), "tenant: no numberLabel key at all");
  assert.ok(!JSON.stringify(tenant).includes("numberLabel"));
  assert.deepEqual(forViewer(cards, true), cards, "admin: kept as is");
  console.log("ok: numberLabel tenant-hidden / admin-shown");
}

// ── 6. Guards: shared, never copied ─────────────────────────────────────
{
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const inbound = strip(read("lib/agent/session-config/inbound.ts"));
  assert.match(inbound, /import \{ clientAgentSecretMissing \} from "@\/lib\/connectors\/serving-checks";/, "the call path imports the shared secret check");
  assert.match(inbound, /clientAgentSecretMissing\(opened\.tools\.clientAgent\.secret\)/, "and uses it on the opened secret");
  assert.doesNotMatch(inbound, /!opened\.tools\.clientAgent\.secret/, "no inline copy of the secret check");
  assert.match(inbound, /openClientAgentTools\(tools, fx\.reportUnreadable\)/, "the call path opens through openClientAgentTools");
  const secretSrc = strip(read("lib/tools/client-agent-secret.ts"));
  assert.match(secretSrc, /openClientAgentTools[\s\S]*openClientAgentSecret\(stored, report, env\)/, "openClientAgentTools delegates to openClientAgentSecret");
  const storeSrc = strip(read("lib/tools/store.ts"));
  assert.match(storeSrc, /function clientAgentUrlOk\(tools: Tools\): boolean \{\s*return clientAgentUrlShapeOk\(tools\.clientAgent\.url\);/, "clientAgentUrlOk delegates to clientAgentUrlShapeOk");
  const routeSrc = strip(read("lib/connectors/route.ts"));
  assert.match(routeSrc, /connectorRows\.find\(\(r\) => connectorOwnsNumber\(r, dialedPhoneRowId\)\)/, "routing uses connectorOwnsNumber");
  const checks = strip(read("lib/connectors/serving-checks.ts"));
  assert.match(checks, /openClientAgentSecret\(/);
  assert.match(checks, /clientAgentUrlShapeOk\(/);
  assert.match(checks, /connectorOwnsNumber\(/);
  assert.doesNotMatch(checks, /checkAgentUrl\(|systemResolver|node:dns|resolver/, "no DNS on the card's path");
  const page = strip(read("lib/connectors/page.ts"));
  assert.match(page, /connectorSetupIssue\(\{ phoneNumberId, accountPhoneRowId, url, secret \}, env\)/, "the rows loader uses the shared checks");
  assert.match(strip(read("lib/connectors/legacy.ts")), /clientAgentSetupIssue\(\{ url: ca\.url, secret: ca\.secret \}, env\)/, "the legacy card uses the shared checks");
  // ONE statement for every connector's calls: called once with all ids, never in a loop.
  assert.equal(page.match(/loadConnectorCalls\(/g)?.length, 2, "defined once, called once");
  assert.match(page, /loadConnectorCalls\(userId, rows\.map\(\(r\) => r\.id\)\)/);
  // deleteReleasesNumber: ONE predicate shared by the DELETE and the card.
  const claims = strip(read("lib/connectors/number-claims.ts"));
  assert.match(claims, /\.where\(releasingClaimWhere\(userId, phoneNumberId\)\)/, "the DELETE's release flip uses releasingClaimWhere");
  assert.match(claims, /EXISTS \(SELECT 1 FROM \$\{connectorNumberClaims\} WHERE \$\{releasingClaimWhere\(userId, phoneNumberId\)\}\)/, "the card's EXISTS uses the same predicate");
  assert.equal(claims.match(/eq\(connectorNumberClaims\.status, "active"\)/g)?.length, 1, "the 'active claim' test is written once");
  assert.match(strip(read("lib/connectors/write.ts")), /markClaimReleasing\(tx, a\.userId, phoneNumberId\)/, "the DELETE goes through markClaimReleasing");
  assert.match(page, /deleteReleasesNumber: deleteReleasesNumberSql\(userId, connectors\.phoneNumberId\),/, "batched in the rows query (no N+1)");
  console.log("ok: guards (shared checks, no copy, no DNS, one calls query, one release predicate)");
}

console.log("\nALL CONNECTOR STATE (BE) TESTS PASSED");
