// ONE "owns connect" rule (lib/connect-ownership.ts), asked by THREE callers:
//   1. the connect page (lib/connect-page-view.ts: brick iff owned), fed
//      exactly as app/[locale]/dashboard/agent/page.tsx and the admin tenant
//      view feed it (menuFor + clientAgentEnabled);
//   2. the connector create (lib/connectors/write.ts: 409 connect_not_owned
//      iff not owned), which asks ownsConnect(entitlementOf(...), role, gate);
//   3. the first connector's delete lock (lib/connectors/deletable.ts
//      connectProductActive: owned AND a live subscription status).
// The table: realistic accounts (products record / grandfathered × trials) ×
// role × CLIENT_AGENT (off / admin / all) × subscription status: in every
// cell the three callers agree. Then: the connect page's view is
// byte-identical to the former inline rule over its whole input space, and
// the source guards (one rule, no copy).
// Mock data only. Run with:  npx tsx scripts/tests/connect-ownership.test.ts

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { ownsConnect, ownsConnectFromMenu } from "../../lib/connect-ownership";
import { connectPageView, type ConnectPageInput } from "../../lib/connect-page-view";
import { connectProductActive, connectorDeletable, firstConnectorLocked } from "../../lib/connectors/deletable";
import { entitledProducts } from "../../lib/product-entitlement";
import { menuFor } from "../../lib/product-gates";
import { holdsEntry, type ProductEntryState } from "../../lib/product-menu";
import { activeTrialProducts } from "../../lib/product-trials";
import { entitlementOf } from "../../lib/products";
import { clientAgentEnabled, clientAgentMode, type ClientAgentSwitch } from "../../lib/tools/client-agent-switch";

const ROOT = new URL("../../", import.meta.url).pathname;
const src = (f: string) => readFileSync(join(ROOT, f), "utf8");

// ── The table ───────────────────────────────────────────────────────────
const NOW = new Date("2026-11-30T10:00:00Z");
const day = 86400_000;
const trialRow = (product: string, startOffsetDays: number, endOffsetDays: number) => ({
  product,
  startedAt: new Date(NOW.getTime() + startOffsetDays * day),
  endsAt: new Date(NOW.getTime() + endOffsetDays * day),
  minutesIncluded: 30,
});
const accounts: Array<[string, string | null, unknown]> = [
  ["grandfathered premium", "premium", null],
  ["grandfathered global", "global", null],
  ["grandfathered, invalid record", "premium", { base: "nope", addons: [] }],
  ["connect product", "premium", { base: "connect", addons: [] }],
  ["connect add-on", "premium", { base: "reception_multi", addons: ["connect"] }],
  ["reception only", "premium", { base: "reception", addons: [] }],
  ["reception_multi + sales", "premium", { base: "reception_multi", addons: ["sales"] }],
];
const trialSets: Array<[string, ReturnType<typeof trialRow>[]]> = [
  ["no trial", []],
  ["active connect trial", [trialRow("connect", -1, 6)]],
  ["ended connect trial", [trialRow("connect", -8, -1)]],
  ["active sales trial", [trialRow("sales", -1, 6)]],
];
const MODES: ClientAgentSwitch[] = ["off", "admin", "all"];
const STATUSES: Array<string | null> = ["active", "trialing", "trial_paused", "expired", "canceled", null];
const LIVE = ["active", "trialing", "trial_paused"];

let cells = 0;
const counts = { owned: 0, notOwned: 0 };
for (const [accLabel, plan, products] of accounts) {
  for (const [trialLabel, rows] of trialSets) {
    for (const role of ["user", "admin"] as const) {
      for (const mode of MODES) {
        for (const status of STATUSES) {
          const label = `${accLabel} / ${trialLabel} / ${role} / CLIENT_AGENT=${mode} / ${status}`;
          const account = { subscriptionPlan: plan, subscriptionStatus: status, products };
          const accountIsAdmin = role === "admin";
          const env = { CLIENT_AGENT: mode === "off" ? undefined : mode };
          const gate = clientAgentEnabled(clientAgentMode(env), accountIsAdmin);
          const entitlement = entitlementOf(account, rows, NOW);
          const owns = ownsConnect(entitlement, accountIsAdmin, gate);

          // The rule itself: holds connect AND the gate; grandfathered never holds it.
          assert.equal(owns, gate && holdsEntry(entitlement, "connect", accountIsAdmin), `rule: ${label}`);
          if (entitlement.source === "grandfathered" && !accountIsAdmin && trialLabel !== "active connect trial") {
            assert.equal(owns, false, `grandfathered refused: ${label}`);
          }

          // 1. The page, own dashboard (viewer = the account) and admin tenant view (viewer admin).
          const menu = menuFor(entitlement, role, null, env);
          for (const viewerIsAdmin of [accountIsAdmin, true]) {
            const view = connectPageView({ menu: menu.connect, showClientAgent: gate, isAdmin: viewerIsAdmin });
            assert.equal(view.kind === "brick", owns, `page (viewer admin=${viewerIsAdmin}): ${label}`);
          }
          assert.equal(ownsConnectFromMenu(menu.connect, gate), owns, `menu form: ${label}`);

          // 2. The create: refused (409 connect_not_owned) iff not owned, from entitlementOf as write.ts does.
          const createRefused = !ownsConnect(entitlementOf(account, rows, NOW), accountIsAdmin, clientAgentEnabled(clientAgentMode(env), accountIsAdmin));
          assert.equal(createRefused, !owns, `create: ${label}`);

          // 3. The delete lock: the first connector is kept iff owned and the subscription is live.
          const active = connectProductActive({ ...account, activeTrials: activeTrialProducts(rows, NOW) }, accountIsAdmin, gate);
          // Ownership is the same rule in all three; the LOCK is firstConnectorLocked: live AND owned AND not an admin-role account.
          assert.equal(active, owns && status !== null && LIVE.includes(status) && !accountIsAdmin, `deletable: ${label}`);
          assert.equal(active, firstConnectorLocked(status, owns, accountIsAdmin), `the lock is firstConnectorLocked: ${label}`);
          if (status !== null && LIVE.includes(status)) {
            assert.equal(connectorDeletable({ derived: false, index: 0, productActive: active }), !owns || accountIsAdmin, `first connector deletable iff not owned or an admin account: ${label}`);
          }
          counts[owns ? "owned" : "notOwned"]++;
          cells++;
        }
      }
    }
  }
}
assert.ok(counts.owned > 0 && counts.notOwned > 0, "both outcomes are exercised");
console.log(`ok: the three callers agree in every cell (${cells} cells: ${counts.owned} owned, ${counts.notOwned} not owned)`);

// connectProductActive's activeTrials: the plain entitledProducts input (the loaders pass activeTrialProducts).
assert.equal(connectProductActive({ subscriptionPlan: "premium", subscriptionStatus: "active", products: null, activeTrials: ["connect"] }, false, true), true, "grandfathered + an active connect trial, gate open → active");
assert.equal(connectProductActive({ subscriptionPlan: "premium", subscriptionStatus: "active", products: null }, false, true), false, "grandfathered, gate open → not active (first connector deletable)");
assert.equal(connectProductActive({ subscriptionPlan: "premium", subscriptionStatus: "active", products: { base: "connect", addons: [] } }, false, false), false, "connect, gate closed → not active");
// The admin's OWN account (role admin): owns connect in all three callers, and its first connector is deletable.
for (const products of [null, { base: "reception", addons: [] }, { base: "connect", addons: [] }]) {
  for (const status of LIVE) {
    const adminAccount = { subscriptionPlan: "premium", subscriptionStatus: status, products };
    const gate = clientAgentEnabled(clientAgentMode({ CLIENT_AGENT: "all" }), true);
    const e = entitledProducts(adminAccount);
    const l = `admin's own account, products=${JSON.stringify(products)}, ${status}`;
    assert.equal(ownsConnect(e, true, gate), true, `create: owns (${l})`);
    assert.equal(connectPageView({ menu: menuFor(e, "admin", null, { CLIENT_AGENT: "all" }).connect, showClientAgent: gate, isAdmin: true }).kind, "brick", `page: owns (${l})`);
    assert.equal(connectProductActive(adminAccount, true, gate), false, `deletable: not locked (${l})`);
    assert.equal(connectorDeletable({ derived: false, index: 0, productActive: connectProductActive(adminAccount, true, gate) }), true, `first connector deletable (${l})`);
  }
}
// An admin via ?asUserId: every input is the TARGET's (its role false here), never the admin's.
const target = (products: unknown) => ({ subscriptionPlan: "premium", subscriptionStatus: "active", products });
assert.equal(ownsConnect(entitledProducts(target({ base: "connect", addons: [] })), false, true), true, "asUserId, target owns connect → owned");
assert.equal(connectProductActive(target({ base: "connect", addons: [] }), false, true), true, "asUserId, target owns connect → its first connector locked");
assert.equal(ownsConnect(entitledProducts(target(null)), false, true), false, "asUserId, grandfathered target → not owned");
assert.equal(connectProductActive(target(null), false, true), false, "asUserId, grandfathered target → its first connector deletable");
assert.equal(connectProductActive(target({ base: "reception", addons: [] }), false, true), false, "asUserId, target without connect → deletable");
assert.equal(entitledProducts({ subscriptionPlan: "premium", subscriptionStatus: "active", products: null }).entries.includes("connect"), false, "a grandfathered entitlement never lists connect");
console.log("ok: connectProductActive spot checks (grandfathered refused, gate, the admin's own account owns + deletable, asUserId follows the target)");

// ── The connect page: byte-identical view ──────────────────────────────
// The former inline rule of connectPageView (before this PR), verbatim.
function formerConnectPageView(input: ConnectPageInput) {
  const { menu, showClientAgent, isAdmin } = input;
  if (menu.state === "owned" && showClientAgent) return { kind: "brick" };
  return { kind: "preview", cta: menu.state === "preview" ? menu.cta : "soon", notify: !isAdmin, adminNote: isAdmin };
}
const menuStates: ProductEntryState[] = [{ state: "owned" }, { state: "preview", cta: "try" }, { state: "preview", cta: "soon" }];
let pageCells = 0;
for (const menu of menuStates) {
  for (const showClientAgent of [false, true]) {
    for (const isAdmin of [false, true]) {
      const input = { menu, showClientAgent, isAdmin };
      assert.equal(JSON.stringify(connectPageView(input)), JSON.stringify(formerConnectPageView(input)), `page view byte-identical: ${JSON.stringify(input)}`);
      pageCells++;
    }
  }
}
console.log(`ok: the connect page's view is byte-identical (${pageCells} inputs, the whole input space)`);

// ── Source guards ───────────────────────────────────────────────────────
const has = (text: string, needle: string, msg: string) => assert.ok(text.includes(needle), msg);
const own = src("lib/connect-ownership.ts");
has(own, 'holdsEntry(entitlement, "connect", accountIsAdmin)', "the rule is holdsEntry(connect)");
has(own, "clientAgentGate && ", "the rule needs the CLIENT_AGENT gate");

const page = src("lib/connect-page-view.ts");
has(page, "ownsConnectFromMenu(menu, showClientAgent)", "the page asks the rule");
assert.ok(!page.includes('menu.state === "owned" &&'), "no inline copy of the rule in the page view");

const write = src("lib/connectors/write.ts");
has(write, 'import { ownsConnect } from "@/lib/connect-ownership";', "the create imports the rule");
has(write, "ownsConnect(entitlementOf(account, trials, new Date()), accountIsAdmin, clientAgentEnabled(clientAgentMode(), accountIsAdmin))", "the create: the TARGET's entitlement, role and CLIENT_AGENT");
assert.ok(!write.includes("holdsEntry"), "the create never asks holdsEntry directly");

const del = src("lib/connectors/deletable.ts");
has(del, "ownsConnect(entitledProducts(input), accountIsAdmin, clientAgentGate)", "deletable asks the rule");
assert.ok(!del.includes('"grandfathered"') && !del.includes('includes("connect")'), "deletable: no grandfathered / entitlement logic of its own");
has(del, "return firstConnectorLocked(input.subscriptionStatus, ownsConnect(", "connectProductActive is the named lock rule over ownsConnect");
has(del, "/** Protects the connector included in a customer's plan. */", "the lock's one-line reason");
assert.equal(del.split("ACTIVE_STATUSES.includes(").length - 1, 1, "deletable: the live-status check only in firstConnectorLocked");
for (const f of ["lib/connectors/page.ts", "lib/connectors/write.ts"]) {
  has(src(f), "clientAgentEnabled(clientAgentMode(", `${f}: connectProductActive gets the account's CLIENT_AGENT result`);
}

// Nowhere else: no other module decides "connect" from the entitlement or the grandfathered source.
const walk = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((n) => {
    const rel = `${dir}/${n}`;
    if (n === "node_modules" || n.startsWith(".")) return [];
    return statSync(join(ROOT, rel)).isDirectory() ? walk(rel) : /\.tsx?$/.test(n) ? [rel] : [];
  });
const ALLOWED = new Set(["lib/connect-ownership.ts", "lib/product-menu.ts"]);
for (const f of [...walk("lib"), ...walk("app"), ...walk("components")]) {
  if (ALLOWED.has(f)) continue;
  const text = src(f);
  assert.ok(!/entries\.includes\(\s*"connect"\s*\)/.test(text), `${f}: no direct entitlement check for connect`);
  assert.ok(!/holdsEntry\([^)]*"connect"/.test(text), `${f}: no direct holdsEntry(connect) outside the rule`);
  assert.ok(!/source\s*===\s*"grandfathered"[^\n]*connect|connect[^\n]*source\s*===\s*"grandfathered"/.test(text), `${f}: no grandfathered logic for connect`);
}
for (const f of [...walk("lib"), ...walk("app"), ...walk("components")]) {
  if (f === "lib/connectors/deletable.ts") continue;
  assert.ok(!/first_connector_active[^\n]*(subscriptionStatus|role)|ACTIVE_STATUSES/.test(src(f)), `${f}: no other place decides the first-connector lock`);
}
console.log("ok: source guards (one rule; the page, the create and deletable ask it; no copy anywhere else)");
