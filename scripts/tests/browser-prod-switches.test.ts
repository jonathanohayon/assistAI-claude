// The standalone browser server mirrors PROD's switches, in ONE block
// (scripts/lib/prod-switches.mjs): the set values and the unset list are
// pinned here, and the runner reads that block (never a second copy).
// No DB, no browser. Run with:  npx tsx scripts/tests/browser-prod-switches.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { PROD_SWITCHES, PROD_UNSET, withProdSwitches } from "../lib/prod-switches.mjs";

const ROOT = path.resolve(__dirname, "..", "..");

assert.deepEqual(
  { ...PROD_SWITCHES },
  {
    CONNECTORS_WRITE: "on",
    CLIENT_AGENT: "all",
    VOX_MIC_TEST: "on",
    BOOKING_HOURS: "on",
    CONNECTOR_NUMBERS: "on",
    CAMPAIGN_DISPATCH: "dry",
    SITES_LIVE: "vox",
    VOX_ENGINE_CHOICE: "on",
    PUBLIC_AGENT_TEST: "on",
    OUTBOUND_COMPANY_SHEET: "all",
    CALL_ME: "all",
    USAGE_WARNINGS_ENABLED: "true",
    RENEWAL_REMINDER_EMAIL: "on",
  },
  "the prod switches block",
);
assert.deepEqual(
  [...PROD_UNSET],
  ["RECEPTION_STORED_VOICE", "PLAN_CHECKOUT", "PRODUCT_ORDERS", "EXPIRED_NUMBERS_RELEASE", "TRIAL_END_EMAIL", "OUTBOUND_TOOLS", "CAMPAIGN_CAPTURE", "VOX_DEMO_NUMBER", "VOX_LISTEN_SAMPLE_URL"],
  "the unset list",
);
for (const k of PROD_UNSET) assert.ok(!(k in PROD_SWITCHES), `${k} is both set and unset`);
console.log("ok: the block = prod's 13 set switches; the 8 unset ones are not in it");

// CONNECTOR_NUMBERS: prod's value since 14/12 is "on" (rollback "admin"). The same check as the
// block's, run on the real block and on one with "admin" planted back: the planted one is RED.
const numbersIsProd = (block: Record<string, string>) => block.CONNECTOR_NUMBERS === "on";
assert.ok(numbersIsProd(PROD_SWITCHES), "the mirror says CONNECTOR_NUMBERS=on (prod's value since 14/12)");
assert.ok(!numbersIsProd({ ...PROD_SWITCHES, CONNECTOR_NUMBERS: "admin" }), "presence: a planted \"admin\" is RED");
assert.throws(
  () => assert.deepEqual({ ...PROD_SWITCHES, CONNECTOR_NUMBERS: "admin" }, { ...PROD_SWITCHES }),
  "presence: the block comparison sees a planted \"admin\"",
);
console.log("ok: CONNECTOR_NUMBERS = \"on\" (prod, 14/12); presence: a planted \"admin\" is RED");

const env = withProdSwitches({ NODE_ENV: "production" });
for (const [k, v] of Object.entries(PROD_SWITCHES)) assert.equal(env[k], v, `${k} passed`);
for (const k of PROD_UNSET) assert.ok(!(k in env), `${k} not passed`);
assert.throws(() => withProdSwitches({ PLAN_CHECKOUT: "on" }), /PLAN_CHECKOUT is unset in prod/, "an unset switch slipping in throws");
console.log("ok: withProdSwitches passes the set values, never an unset one (a planted one throws)");

const runner = readFileSync(path.join(ROOT, "scripts", "run-browser-suites.mjs"), "utf8");
assert.match(runner, /env: cleanEnv\(withProdSwitches\(appEnv\(base, databaseUrl\)\)\)/, "the standalone server's env goes through the block");
// The ONE other server start is the opt-in --numbers-dry pass (scripts/lib/numbers-dry.mjs; pinned by browser-numbers-dry.test.ts).
assert.equal((runner.match(/await startServer\(/g) ?? []).length, 2, "two server starts: the run's, and the --numbers-dry pass's");
for (const k of [...Object.keys(PROD_SWITCHES), ...PROD_UNSET]) assert.ok(!new RegExp(`\\b${k}\\s*:`).test(runner), `the runner does not set ${k} itself (one place)`);
console.log("ok: the runner reads the one block and sets no switch itself");
