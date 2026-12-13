// Connector numbers B5, the pure parts (no DB, no network, a FAKE provider):
//   - the CONNECTOR_NUMBERS switch (unset = off) and the provider per session;
//   - the countries allow-list (IL; FR refused);
//   - lib/phone/provision.ts: buy → trunk → persist, and the rollback (release
//     on any failure after the purchase; the trunk entry removed on request);
//   - the claim body parser (FR → country_unavailable);
//   - claimConnectorId (migration 0070): the column, else the old key form,
//     else null; and a source guard: no other module parses a stored key;
//   - source guards: the dry provider (and the modules the dry / off modes
//     load) never import the Twilio / LiveKit clients; the onboarding route
//     goes through lib/phone/provision.ts with its behaviour unchanged.
// The DB behaviour (routes, idempotency, limits, release on delete) is in
// scripts/tests/connector-numbers-db.test.ts (bash scripts/connector-numbers-db.sh).

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { connectorNumberCountry, connectorNumbersMode, connectorNumbersProvider, CONNECTOR_NUMBER_COUNTRIES } from "../../lib/connectors/numbers-switch";
import { dryNumber, dryProvider, isDryNumber } from "../../lib/phone/dry-provider";
import type { NumberProvider } from "../../lib/phone/provider";
import { provisionNumber } from "../../lib/phone/provision";
import { PurchaseUnknownError } from "../../lib/phone/purchase-unknown";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

async function main() {
  // ── The switch ─────────────────────────────────────────────────────────
  assert.equal(connectorNumbersMode({}), "off", "unset = off");
  for (const v of ["", " ", "yes", "true", "1", "real", "ON2"]) assert.equal(connectorNumbersMode({ CONNECTOR_NUMBERS: v }), "off", `${JSON.stringify(v)} = off`);
  assert.equal(connectorNumbersMode({ CONNECTOR_NUMBERS: " DRY " }), "dry");
  assert.equal(connectorNumbersMode({ CONNECTOR_NUMBERS: "admin" }), "admin");
  assert.equal(connectorNumbersMode({ CONNECTOR_NUMBERS: "on" }), "on");
  assert.equal(connectorNumbersProvider("off", true), null, "off refuses even an admin");
  assert.equal(connectorNumbersProvider("dry", false), "dry");
  assert.equal(connectorNumbersProvider("dry", true), "dry", "dry never reaches the real provider, even for an admin");
  assert.equal(connectorNumbersProvider("admin", false), null, "admin mode: a tenant is refused");
  assert.equal(connectorNumbersProvider("admin", true), "twilio", "admin mode: an admin gets the real path");
  assert.equal(connectorNumbersProvider("on", false), "twilio");
  console.log("ok: CONNECTOR_NUMBERS off | dry | admin | on, unset = off");

  // ── The countries ──────────────────────────────────────────────────────
  assert.deepEqual([...CONNECTOR_NUMBER_COUNTRIES], ["IL"], "IL only at launch");
  assert.equal(connectorNumberCountry("il"), "IL");
  assert.equal(connectorNumberCountry("FR"), null, "FR stays off until G2");
  assert.equal(connectorNumberCountry("US"), null);
  assert.equal(connectorNumberCountry(undefined), null);
  console.log("ok: countries (IL; FR refused)");

  // ── The dry provider ───────────────────────────────────────────────────
  assert.equal(dryNumber("IL", 1), "+15559720001");
  assert.ok(isDryNumber("+15559720001") && !isDryNumber("+972355500001"));
  const found = await dryProvider.search({ countryCode: "IL", limit: 3 });
  assert.deepEqual(found.map((n) => n.e164), ["+15559720001", "+15559720002", "+15559720003"], "deterministic mock numbers");
  assert.deepEqual(await dryProvider.purchase({ phoneNumber: "+15559720001", friendlyName: "x" }), { sid: "", phoneNumber: "+15559720001", friendlyName: "x" }, "a dry purchase has no Twilio SID");
  console.log("ok: dry provider (deterministic +1555 mocks, sid empty)");

  // ── provisionNumber (a fake provider) ──────────────────────────────────
  const fake = (fail: Partial<Record<"purchase" | "purchaseUnknown" | "release" | "addToTrunk" | "removeFromTrunk", boolean>> = {}) => {
    const calls: string[] = [];
    const p: NumberProvider = {
      kind: "twilio",
      search: async () => [],
      listOwned: async () => [],
      purchase: async ({ phoneNumber, friendlyName }) => {
        calls.push(`purchase ${phoneNumber} ${friendlyName}`);
        if (fail.purchase) throw new Error("mock purchase error");
        if (fail.purchaseUnknown) throw new PurchaseUnknownError("mock timeout");
        return { sid: "PNmock1", phoneNumber, friendlyName };
      },
      release: async (sid) => {
        calls.push(`release ${sid}`);
        if (fail.release) throw new Error("mock release error");
      },
      addToTrunk: async (e) => {
        calls.push(`trunk+ ${e}`);
        if (fail.addToTrunk) throw new Error("mock trunk error");
      },
      removeFromTrunk: async (e) => {
        calls.push(`trunk- ${e}`);
        if (fail.removeFromTrunk) throw new Error("mock trunk remove error");
      },
    };
    return { p, calls };
  };
  const N = "+15550000001";
  {
    const { p, calls } = fake();
    const r = await provisionNumber({ provider: p, phoneNumber: N, friendlyName: "f", persist: async (b) => `row:${b.sid}` });
    assert.deepEqual(r, { ok: true, purchased: { sid: "PNmock1", phoneNumber: N, friendlyName: "f" }, value: "row:PNmock1" });
    assert.deepEqual(calls, [`purchase ${N} f`, `trunk+ ${N}`], "buy, then trunk, nothing released");
  }
  {
    const { p, calls } = fake({ purchase: true });
    let persisted = false;
    const r = await provisionNumber({ provider: p, phoneNumber: N, friendlyName: "f", persist: async () => (persisted = true) });
    assert.deepEqual(r, { ok: false, stage: "purchase", error: "mock purchase error", unknown: false });
    assert.deepEqual(calls, [`purchase ${N} f`], "a failed purchase releases nothing");
    assert.equal(persisted, false);
  }
  {
    // A purchase whose outcome is unknown (timeout, lost answer): flagged, never "nothing bought".
    const { p, calls } = fake({ purchaseUnknown: true });
    const r = await provisionNumber({ provider: p, phoneNumber: N, friendlyName: "f", persist: async () => "x" });
    assert.deepEqual(r, { ok: false, stage: "purchase", error: "mock timeout", unknown: true });
    assert.deepEqual(calls, [`purchase ${N} f`], "nothing released: no SID to release");
  }
  {
    const { p, calls } = fake({ addToTrunk: true });
    let persisted = false;
    const r = await provisionNumber({ provider: p, phoneNumber: N, friendlyName: "f", rollbackTrunk: true, persist: async () => (persisted = true) });
    assert.equal(r.ok, false);
    assert.deepEqual(r.ok ? null : [r.stage, r.error, "released" in r ? r.released : null], ["rollback", "mock trunk error", true]);
    assert.deepEqual(calls, [`purchase ${N} f`, `trunk+ ${N}`, "release PNmock1"], "trunk failure → released; not trunked → no trunk removal; no persist");
    assert.equal(persisted, false);
  }
  {
    const { p, calls } = fake();
    const r = await provisionNumber({
      provider: p,
      phoneNumber: N,
      friendlyName: "f",
      rollbackTrunk: true,
      persist: async () => {
        throw new Error("mock db error");
      },
    });
    assert.deepEqual(r.ok ? null : [r.stage, r.error], ["rollback", "mock db error"]);
    assert.deepEqual(calls, [`purchase ${N} f`, `trunk+ ${N}`, `trunk- ${N}`, "release PNmock1"], "persist failure → trunk entry removed, number released");
  }
  {
    // The onboarding route's mode: no trunk removal on rollback (unchanged behaviour).
    const { p, calls } = fake();
    await provisionNumber({ provider: p, phoneNumber: N, friendlyName: "f", persist: async () => Promise.reject(new Error("x")) });
    assert.deepEqual(calls, [`purchase ${N} f`, `trunk+ ${N}`, "release PNmock1"], "rollbackTrunk unset → release only");
  }
  {
    const { p } = fake({ release: true });
    const seen: unknown[] = [];
    const r = await provisionNumber({ provider: p, phoneNumber: N, friendlyName: "f", persist: async () => Promise.reject(new Error("x")), onReleaseError: (e) => seen.push(e) });
    assert.deepEqual(r.ok ? null : [r.stage, "released" in r ? r.released : null], ["rollback", false]);
    assert.equal(seen.length, 1, "a failed release is reported, never thrown");
    // The default reporter is the onboarding route's console.error line.
    const errs: unknown[][] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => void errs.push(a);
    try {
      await provisionNumber({ provider: p, phoneNumber: N, friendlyName: "f", persist: async () => Promise.reject(new Error("x")) });
    } finally {
      console.error = orig;
    }
    assert.equal(errs[0]?.[0], "[provision] rollback release failed:", "the default reporter keeps the onboarding log line");
  }
  {
    // discard (the onboarding route's row delete): runs in the failure path, BEFORE the release.
    const { p, calls } = fake();
    const r = await provisionNumber({
      provider: p,
      phoneNumber: N,
      friendlyName: "f",
      persist: async () => Promise.reject(new Error("x")),
      discard: async (b) => void calls.push(`discard ${b.phoneNumber} ${b.sid}`),
    });
    assert.deepEqual(calls, [`purchase ${N} f`, `trunk+ ${N}`, `discard ${N} PNmock1`, "release PNmock1"], "failure → our row deleted, then the number released");
    assert.deepEqual(r.ok ? null : [r.stage, "released" in r ? r.released : null, "discarded" in r ? r.discarded : null], ["rollback", true, true]);
  }
  {
    // Never on success; never on a failed purchase (nothing persisted, nothing bought).
    const ok = fake();
    await provisionNumber({ provider: ok.p, phoneNumber: N, friendlyName: "f", persist: async () => "row", discard: async () => void ok.calls.push("discard") });
    assert.ok(!ok.calls.includes("discard"), "success: nothing discarded");
    const bad = fake({ purchase: true });
    await provisionNumber({ provider: bad.p, phoneNumber: N, friendlyName: "f", persist: async () => "row", discard: async () => void bad.calls.push("discard") });
    assert.ok(!bad.calls.includes("discard"), "failed purchase: nothing discarded");
  }
  {
    // A failing discard is reported, never thrown, and the number is STILL released.
    const { p, calls } = fake();
    const errs: unknown[][] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => void errs.push(a);
    let r: Awaited<ReturnType<typeof provisionNumber>>;
    try {
      r = await provisionNumber({ provider: p, phoneNumber: N, friendlyName: "f", persist: async () => Promise.reject(new Error("x")), discard: async () => Promise.reject(new Error("mock delete error")) });
    } finally {
      console.error = orig;
    }
    assert.deepEqual(r.ok ? null : [r.stage, "released" in r ? r.released : null, "discarded" in r ? r.discarded : null], ["rollback", true, false]);
    assert.ok(calls.includes("release PNmock1"), "released although the discard failed");
    assert.equal(errs[0]?.[0], "[provision] rollback discard failed:");
  }
  {
    // No discard given (the connector claim: its row is inside persist's transaction) → discarded null.
    const { p } = fake();
    const r = await provisionNumber({ provider: p, phoneNumber: N, friendlyName: "f", persist: async () => Promise.reject(new Error("x")) });
    assert.equal(r.ok ? undefined : "discarded" in r ? r.discarded : undefined, null);
  }
  console.log("ok: provisionNumber (buy → trunk → persist; rollback releases; failed release reported)");

  // ── The claim parser ───────────────────────────────────────────────────
  {
    // Imported lazily: numbers.ts loads the DB module (no connection is opened by an import).
    process.env.DATABASE_URL ??= "postgres://mock@127.0.0.1:1/none";
    const { attachTargetRefusal, parseClaim } = await import("../../lib/connectors/numbers");
    const { claimConnectorId, oldLinkedKey } = await import("../../lib/connectors/claim-connector");
    const key = "00000000-0000-4000-8000-000000000001";
    const conn = "00000000-0000-4000-8000-0000000000c1";
    const bad = (b: unknown) => {
      const r = parseClaim(b);
      return r.ok ? null : [r.outcome.status, r.outcome.body];
    };
    assert.deepEqual(bad({ e164: "+33612345678", country: "FR", idempotencyKey: key, connectorId: conn }), [400, { error: "country_unavailable" }], "FR → 400 country_unavailable");
    assert.deepEqual(bad({}), [400, { error: "invalid_body", fields: ["country", "e164", "idempotencyKey", "connectorId"] }]);
    assert.deepEqual(bad({ e164: "0501234567", country: "IL", idempotencyKey: "nope", connectorId: conn }), [400, { error: "invalid_body", fields: ["e164", "idempotencyKey"] }]);
    assert.deepEqual(bad({ e164: "+972355500001", country: "IL", idempotencyKey: key }), [400, { error: "invalid_body", fields: ["connectorId"] }], "connectorId is required");
    assert.deepEqual(bad({ e164: "+972355500001", country: "IL", idempotencyKey: key, connectorId: "legacy" }), [400, { error: "invalid_body", fields: ["connectorId"] }], "the derived legacy card is not a target");
    const ok = parseClaim({ e164: "+972355500001", country: "il", idempotencyKey: key.toUpperCase(), connectorId: conn.toUpperCase() });
    assert.deepEqual(ok, { ok: true, value: { e164: "+972355500001", country: "IL", idempotencyKey: key, connectorId: conn, offerToken: "" } }, "no token → \"\" (the claim refuses it: offer_invalid)");
    const withTok = parseClaim({ e164: "+972355500001", country: "IL", idempotencyKey: key, connectorId: conn, offerToken: "body.mac" });
    assert.equal(withTok.ok && withTok.value.offerToken, "body.mac", "the offer token passed through as is");

    // The claim's connector (0070): the column first, else the old key form, else none.
    const other = "00000000-0000-4000-8000-0000000000c2";
    assert.equal(oldLinkedKey(key, conn), `${key}:${conn}`, "the old stored form");
    assert.equal(claimConnectorId({ connectorId: conn, idempotencyKey: key }), conn, "a new row: the column");
    assert.equal(claimConnectorId({ connectorId: null, idempotencyKey: oldLinkedKey(key, conn) }), conn, "an old row: parsed from the old key form");
    assert.equal(claimConnectorId({ connectorId: other, idempotencyKey: oldLinkedKey(key, conn) }), other, "the column wins over the key");
    assert.equal(claimConnectorId({ connectorId: null, idempotencyKey: key }), null, "a claim made before the link has no connector");
    assert.equal(claimConnectorId({ connectorId: null, idempotencyKey: `${key}:` }), null, "an empty suffix is no connector");

    // Source guard: lib/connectors/claim-connector.ts is the ONLY place that
    // parses a stored key; nothing else matches on its shape.
    const walkTs = (dir: string): string[] =>
      readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((d) => {
        const rel = path.join(dir, d.name);
        if (d.isDirectory()) return d.name === "node_modules" ? [] : walkTs(rel);
        return /\.tsx?$/.test(d.name) ? [rel] : [];
      });
    const KEY_SHAPE = /idempotency_?[kK]ey[^\n]*(like\(|ilike\(|position\(|split_part|indexOf\(|split\(|slice\(|":%|%:|`\$\{[^}]*\}:)|keyConnector|linkedKey/;
    const offenders = walkTs("lib")
      .concat(walkTs("app"))
      .filter((f) => f !== path.join("lib", "connectors", "claim-connector.ts"))
      .filter((f) => KEY_SHAPE.test(strip(read(f))));
    assert.deepEqual(offenders, [], "no module but claim-connector.ts parses a claim's stored key");
    assert.ok(KEY_SHAPE.test(strip(read("lib/connectors/claim-connector.ts"))), "the guard sees the parsing it allows (else it passes vacuously)");
    assert.ok(KEY_SHAPE.test("like(connectorNumberClaims.idempotencyKey, `%:${id}`)"), "the guard catches the old inline LIKE");

    // The attach target, in order: 404 (missing / foreign / deleted), site 409, numbered 409.
    const me = { userId: "u1", site: "vox" };
    const target = { userId: "u1", ownerSite: "vox", deletedAt: null, phoneNumberId: null };
    const refusal = (t: typeof target | (Omit<typeof target, "deletedAt" | "phoneNumberId"> & { deletedAt: Date | null; phoneNumberId: string | null }) | null) => {
      const r = attachTargetRefusal(t, me);
      return r ? [r.status, r.body] : null;
    };
    assert.equal(refusal(target), null, "own, live, same site, numberless → attachable");
    assert.deepEqual(refusal(null), [404, { error: "not_found" }], "missing → 404");
    assert.deepEqual(refusal({ ...target, userId: "u2" }), [404, { error: "not_found" }], "another user's → 404 (even on another site: no oracle)");
    assert.deepEqual(refusal({ ...target, userId: "u2", ownerSite: "reception" }), [404, { error: "not_found" }]);
    assert.deepEqual(refusal({ ...target, deletedAt: new Date() }), [404, { error: "not_found" }], "soft-deleted → 404");
    assert.deepEqual(refusal({ ...target, ownerSite: "reception" }), [409, { error: "number_wrong_site" }], "another site → 409 number_wrong_site");
    assert.deepEqual(refusal({ ...target, phoneNumberId: "n1" }), [409, { error: "connector_has_number" }], "already numbered → 409 connector_has_number");
    assert.deepEqual(refusal({ ...target, deletedAt: new Date(), phoneNumberId: "n1" }), [404, { error: "not_found" }], "deleted wins over numbered");
  }
  console.log("ok: the claim parser (FR → country_unavailable; connectorId required) + the attach target refusals");

  // ── Source guards ──────────────────────────────────────────────────────
  // The static import graph (dynamic import() excluded) of what the dry / off
  // modes load never reaches a Twilio / LiveKit client.
  const FORBIDDEN = /(^|\/)(twilio-numbers|livekit-sip|twilio-provider)$|^livekit-server-sdk$|^@livekit\/|^twilio$/;
  const resolveSpec = (from: string, spec: string): string | null => {
    let base: string | null = null;
    if (spec.startsWith("@/")) base = path.join(ROOT, spec.slice(2));
    else if (spec.startsWith(".")) base = path.join(path.dirname(from), spec);
    if (!base) return null;
    for (const c of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) if (existsSync(c)) return c;
    return null;
  };
  const staticImports = (file: string): string[] =>
    [...strip(readFileSync(file, "utf8")).matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/g)].map((m) => m[1]);
  const graphHits = (entry: string): string[] => {
    const seen = new Set<string>();
    const hits: string[] = [];
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const spec of staticImports(file)) {
        if (FORBIDDEN.test(spec)) hits.push(`${path.relative(ROOT, file)} → ${spec}`);
        const next = resolveSpec(file, spec);
        if (next) walk(next);
      }
    };
    walk(path.join(ROOT, entry));
    return hits;
  };
  const dryImports = staticImports(path.join(ROOT, "lib/phone/dry-provider.ts"));
  assert.deepEqual(dryImports, ["./provider"], "the dry provider imports the type contract only");
  assert.match(read("lib/phone/dry-provider.ts"), /import type \{ NumberProvider \} from "\.\/provider";/, "…as a type-only import");
  for (const entry of ["lib/phone/dry-provider.ts", "lib/phone/provision.ts", "lib/phone/provider.ts", "lib/connectors/numbers-provider.ts", "lib/connectors/numbers-switch.ts"]) {
    assert.deepEqual(graphHits(entry), [], `${entry}: no static path to a Twilio / LiveKit client`);
  }
  for (const entry of ["lib/connectors/numbers.ts", "lib/connectors/number-claims.ts", "lib/connectors/number-reconcile.ts", "lib/connectors/number-entitlement.ts", "lib/connectors/numbers-gate.ts", "app/api/dashboard/connectors/numbers/propose/route.ts", "app/api/dashboard/connectors/numbers/claim/route.ts"]) {
    assert.deepEqual(graphHits(entry), [], `${entry}: the real provider only through numbers-provider's lazy import`);
  }
  // The guard itself catches a real import (else it would pass vacuously).
  assert.ok(graphHits("lib/phone/twilio-provider.ts").length >= 2, "the guard sees twilio-provider's client imports");
  assert.ok(graphHits("app/api/onboarding/provision/route.ts").length >= 1, "the guard sees the onboarding route's real provider");
  const np = strip(read("lib/connectors/numbers-provider.ts"));
  assert.match(np, /await import\("@\/lib\/phone\/twilio-provider"\)/, "the real provider is loaded lazily");
  assert.match(np, /if \(kind === "dry"\) return dryProvider;/, "dry returns the fake before any import");
  console.log("ok: source guards (dry / off never import Twilio / LiveKit)");

  // The onboarding route: through lib/phone/provision.ts on the real provider, its behaviour unchanged.
  const route = strip(read("app/api/onboarding/provision/route.ts"));
  assert.match(route, /import \{ provisionNumber \} from "@\/lib\/phone\/provision";/);
  assert.match(route, /import \{ twilioProvider \} from "@\/lib\/phone\/twilio-provider";/);
  assert.match(route, /provisionNumber\(\{\s*provider: twilioProvider,/, "the route provisions through the shared implementation");
  assert.doesNotMatch(route, /purchaseNumber|releaseNumber|addNumberToTrunk|@\/lib\/livekit-sip/, "no second copy of buy / release / trunk in the route");
  assert.doesNotMatch(route, /rollbackTrunk/, "the route keeps its rollback (release only)");
  assert.match(route, /import \{ searchAvailableNumbers \} from "@\/lib\/twilio-numbers";/, "step 1 (search) unchanged");
  for (const ev of ["provision_search_failed", "provision_purchase_failed", "provision_rollback", "provision_success", "welcome_email_sent"]) {
    assert.ok(route.includes(`event: "${ev}"`), `the route still logs ${ev}`);
  }
  assert.match(route, /friendlyName: `\$\{session\.user\.email\} — onboarding`/, "the same Twilio friendly name");
  const tp = strip(read("lib/phone/twilio-provider.ts"));
  assert.match(tp, /purchase: \(\{ phoneNumber, friendlyName \}\) => purchaseNumber\(\{ phoneNumber, friendlyName \}\)/, "the same purchaseNumber call as before (no trunkSid: TWILIO_TRUNK_SID)");
  assert.match(tp, /addToTrunk: \(e164\) => addNumberToTrunk\(e164\)/);
  assert.match(tp, /release: \(sid\) => releaseNumber\(sid\)/);
  console.log("ok: the onboarding route uses lib/phone/provision.ts (behaviour unchanged)");
  console.log("connector-numbers: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
