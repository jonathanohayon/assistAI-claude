// SITE11: the ONE-OFF recorder of fixtures/site11-reception-main.json, run
// against an origin/main snapshot (main's own proxy.ts and lib/*, with
// main's signatures: no site / moved arguments), e.g.
//   mkdir -p <scratch>/main && git archive origin/main | tar -x -C <scratch>/main
//   ln -s <repo>/node_modules <scratch>/main/node_modules
//   cd <scratch>/main && npx tsx <repo>/scripts/tests/lib/site11-reception-record.ts "$PWD" <repo>/scripts/tests/fixtures/site11-reception-main.json
// Never part of `npm test` (no *.test.ts name). Mock data only.

import { AsyncLocalStorage } from "node:async_hooks";
import { writeFileSync } from "node:fs";
import path from "node:path";

import { packData, probeData, probeProxy, type Adapter } from "./site11-reception-probe";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

async function main() {
  const [root, out] = process.argv.slice(2);
  if (!root || !out) throw new Error("usage: site11-reception-record.ts <main snapshot root> <out.json>");
  const at = (rel: string) => path.join(root, rel);
  const proxy = (await import(at("proxy.ts"))).default;
  const nav = await import(at("lib/dashboard-nav.ts"));
  const gates = await import(at("lib/product-gates.ts"));
  const offers = await import(at("lib/site-offers.ts"));
  const trial = await import(at("lib/product-trial-decision.ts"));
  const caps = await import(at("lib/product-trial-caps.ts"));
  const legacy = await import(at("lib/connectors/legacy.ts"));
  const ent = await import(at("lib/connectors/entitlement.ts"));
  const limits = await import(at("lib/connectors/limits.ts"));

  // Main's signatures (SITE10: menuFor / navBlocks take the site; no `moved`).
  const adapter: Adapter = {
    nav: (i) => nav.navBlocks(i.door, gates.menuFor({ entries: i.entries }, i.role, i.features, i.env, i.site), i.asUserId, i.trials, i.site),
    siteAllows: (site, offer) => offers.siteAllows(site, offer),
    siteAllowsProducts: (site, products) => offers.siteAllowsProducts(site, products),
    trialStart: (product, account, env) => trial.trialStartDecision(product, account, env, caps.TRIAL_CAPS_ENFORCED),
    legacyCard: (input, _account, env) => legacy.legacyConnectorView(input, env),
    canAdd: (account, count, env) =>
      ent.canAddConnector({ subscriptionStatus: account.subscriptionStatus, role: account.role }, count, limits.defaultConnectorLimits(), env),
  };
  const data = packData(probeData(adapter));
  const proxyRows = await probeProxy(proxy);
  writeFileSync(out, `${JSON.stringify({ recordedFrom: "origin/main", proxy: proxyRows, data }, null, 0)}\n`);
  console.log(`recorded ${proxyRows.length} proxy responses and ${data.rows} data rows (${data.values.length} distinct values) → ${out}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
