// Creating a connector requires the connect product (409 connect_not_owned),
// the pure parts and source guards:
//   - holdsEntry (lib/product-menu.ts): the entitlement half of menu "owned":
//     an admin account holds every entry; otherwise the entitlement lists it
//     (the product itself, a paid add-on, an ACTIVE per-product trial);
//   - productMenu is unchanged by the refactor (exhaustive table against the
//     former formula);
//   - entitlementOf (lib/products.ts): an active connect trial adds connect,
//     an ended / future one doesn't;
//   - source guards: the create asks THIS rule (no copy of it), in the
//     order switch (route) → wrong_site → connect_not_owned → unsafe_url →
//     planCreate (account 404 → connect_not_owned under the lock → the rest);
//     PATCH / DELETE / test never ask it.
// Mock data only. Run with:  npx tsx scripts/tests/connector-create-needs-connect.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { entitledProducts } from "../../lib/product-entitlement";
import { ownsConnect } from "../../lib/connect-ownership";
import { connectPageView } from "../../lib/connect-page-view";
import { connectProductActive } from "../../lib/connectors/deletable";
import { holdsEntry, productMenu } from "../../lib/product-menu";
import { PRODUCT_ENTRIES, type ProductEntry } from "../../lib/product-values";
import { entitlementOf } from "../../lib/products";
import { clientAgentEnabled, clientAgentMode } from "../../lib/tools/client-agent-switch";

const ROOT = new URL("../../", import.meta.url).pathname;
const src = (f: string) => readFileSync(join(ROOT, f), "utf8");

// ── holdsEntry ──────────────────────────────────────────────────────────
const NOW = new Date("2026-11-30T10:00:00Z");
const day = 86400_000;
const paid = (products: unknown) => ({ subscriptionPlan: "premium", subscriptionStatus: "active", products });
const trialRow = (product: string, startOffsetDays: number, endOffsetDays: number) => ({
  product,
  startedAt: new Date(NOW.getTime() + startOffsetDays * day),
  endsAt: new Date(NOW.getTime() + endOffsetDays * day),
  minutesIncluded: 30,
});
const cases: Array<[string, ReturnType<typeof entitlementOf>, boolean, boolean]> = [
  ["the connect product itself", entitlementOf(paid({ base: "connect", addons: [] }), [], NOW), false, true],
  ["a paid connect add-on", entitlementOf(paid({ base: "reception_multi", addons: ["connect"] }), [], NOW), false, true],
  ["an active connect trial", entitlementOf(paid({ base: "reception", addons: [] }), [trialRow("connect", -1, 6)], NOW), false, true],
  ["an ended connect trial", entitlementOf(paid({ base: "reception", addons: [] }), [trialRow("connect", -8, -1)], NOW), false, false],
  ["a trial not started yet", entitlementOf(paid({ base: "reception", addons: [] }), [trialRow("connect", 1, 8)], NOW), false, false],
  ["another product's trial", entitlementOf(paid({ base: "reception", addons: [] }), [trialRow("sales", -1, 6)], NOW), false, false],
  ["reception only", entitlementOf(paid({ base: "reception", addons: [] }), [], NOW), false, false],
  ["grandfathered (no products record)", entitlementOf(paid(null), [], NOW), false, false],
  ["an admin-role account, no connect", entitlementOf(paid({ base: "reception", addons: [] }), [], NOW), true, true],
  ["an admin-role account, grandfathered", entitlementOf(paid(null), [], NOW), true, true],
];
for (const [label, e, admin, want] of cases) assert.equal(holdsEntry(e, "connect", admin), want, `holds connect: ${label}`);
console.log(`ok: holdsEntry / entitlementOf (${cases.length} cases)`);

// entitlementOf is exactly the former accountProducts composition.
assert.deepEqual(
  entitlementOf(paid({ base: "reception", addons: [] }), [trialRow("connect", -1, 6)], NOW),
  entitledProducts({ ...paid({ base: "reception", addons: [] }), activeTrials: ["connect"] }),
);

// ── productMenu unchanged ───────────────────────────────────────────────
const subsets = <T>(xs: readonly T[]): T[][] => xs.reduce<T[][]>((acc, x) => acc.concat(acc.map((s) => [...s, x])), [[]]);
let checked = 0;
for (const entries of subsets(PRODUCT_ENTRIES)) {
  for (const sales of [false, true]) {
    for (const connect of [false, true]) {
      for (const isAdmin of [false, true]) {
        const menu = productMenu({ entitlement: { entries: entries as ProductEntry[] }, gates: { sales, connect }, isAdmin });
        for (const entry of PRODUCT_ENTRIES) {
          const gate = entry === "reception" ? true : entry === "sales" ? sales : connect;
          const former = isAdmin || (entries.includes(entry) && gate) ? { state: "owned" } : { state: "preview", cta: gate ? "try" : "soon" };
          assert.deepEqual(menu[entry], former, `productMenu ${entry} entries=${entries} gates=${sales}/${connect} admin=${isAdmin}`);
          checked++;
        }
      }
    }
  }
}
console.log(`ok: productMenu unchanged (${checked} cells against the former formula)`);

// ── The same table, extended: CLIENT_AGENT (off / admin / all) as the connect
// gate, and the THREE callers of the one "owns connect" rule
// (lib/connect-ownership.ts): the page (connectPageView brick), the create
// (refused iff not owned) and deletable (connectProductActive, a live
// subscription). Every cell: the menu matches the former formula, and the
// three callers agree.
const recordOf = (entries: readonly ProductEntry[]) =>
  entries.length === 0 ? null : { base: entries[0], addons: entries.slice(1) };
let extended = 0;
for (const entries of subsets(PRODUCT_ENTRIES)) {
  for (const sales of [false, true]) {
    for (const mode of ["off", "admin", "all"] as const) {
      for (const isAdmin of [false, true]) {
        const connect = clientAgentEnabled(clientAgentMode({ CLIENT_AGENT: mode }), isAdmin);
        const entitlement = { entries: entries as ProductEntry[] };
        const menu = productMenu({ entitlement, gates: { sales, connect }, isAdmin });
        const cell = `entries=${entries} sales=${sales} CLIENT_AGENT=${mode} admin=${isAdmin}`;
        for (const entry of PRODUCT_ENTRIES) {
          const gate = entry === "reception" ? true : entry === "sales" ? sales : connect;
          const former = isAdmin || (entries.includes(entry) && gate) ? { state: "owned" } : { state: "preview", cta: gate ? "try" : "soon" };
          assert.deepEqual(menu[entry], former, `productMenu ${entry} ${cell}`);
          extended++;
        }
        const owns = ownsConnect(entitlement, isAdmin, connect);
        assert.equal(connectPageView({ menu: menu.connect, showClientAgent: connect, isAdmin }).kind === "brick", owns, `page ${cell}`);
        assert.equal(!ownsConnect(entitlement, isAdmin, connect), !owns, `create refused iff not owned ${cell}`);
        const record = recordOf(entries as ProductEntry[]);
        if (record) {
          const input = { subscriptionPlan: "premium", subscriptionStatus: "active", products: record };
          assert.deepEqual(entitledProducts(input).entries, entries, `record reproduces the entries ${cell}`);
          assert.equal(connectProductActive(input, isAdmin, connect), owns && !isAdmin, `deletable: locked iff owned and not an admin account ${cell}`);
        } else {
          // No record = grandfathered: never holds connect (refused unless admin), the three agree too.
          const input = { subscriptionPlan: "premium", subscriptionStatus: "active", products: null };
          const g = ownsConnect(entitledProducts(input), isAdmin, connect);
          assert.equal(g, isAdmin && connect, `grandfathered ${cell}`);
          assert.equal(connectProductActive(input, isAdmin, connect), false, `deletable grandfathered: never locked ${cell}`);
        }
      }
    }
  }
}
console.log(`ok: extended table (${extended} menu cells with CLIENT_AGENT off / admin / all; page, create and deletable agree in every cell)`);

// ── Source guards ───────────────────────────────────────────────────────
const write = src("lib/connectors/write.ts");
const fnBody = (name: string) => {
  const start = write.indexOf(`export async function ${name}(`);
  assert.ok(start >= 0, `${name} found`);
  const next = write.indexOf("\nexport async function ", start + 1);
  return write.slice(start, next < 0 ? undefined : next);
};
// Plain includes (never assert.match on the whole file: a failure would print it).
const has = (text: string, needle: string, msg: string) => assert.ok(text.includes(needle), msg);
has(write, 'import { ownsConnect } from "@/lib/connect-ownership";', "the create reuses the page's rule (lib/connect-ownership.ts)");
has(write, "ownsConnect(entitlementOf(account, trials, new Date()), accountIsAdmin, clientAgentEnabled(clientAgentMode(), accountIsAdmin))", "connect, from entitlementOf, the TARGET account's own role and its CLIENT_AGENT result");
assert.ok(!/entries\.includes\(\s*"connect"\s*\)/.test(write), "no copy of the entitlement rule in write.ts");
has(src("lib/products.ts"), "...entitlementOf(u, rows, now)", "accountProducts uses entitlementOf (one composition)");

const create = fnBody("createConnector");
const at = (s: string) => {
  const i = create.indexOf(s);
  assert.ok(i >= 0, `createConnector calls ${s}`);
  return i;
};
assert.ok(at("siteRefusal(") < at("connectRefusal(") && at("connectRefusal(") < at("urlRefusal(") && at("urlRefusal(") < at("planCreate("),
  "createConnector: wrong_site → connect_not_owned → unsafe_url (DNS) → planCreate");
const planStart = write.indexOf("async function planCreate(");
const plan = write.slice(planStart, write.indexOf("\n}\n", planStart));
const p = (s: string) => {
  const i = plan.indexOf(s);
  assert.ok(i >= 0, `planCreate has ${s}`);
  return i;
};
assert.ok(p(`refuse(404, { error: "not_found" })`) < p("ownsConnectNow(r, a.userId") && p("ownsConnectNow(r, a.userId") < p("rowCount(r"),
  "planCreate: account 404 → connect_not_owned (on the locked reader) → every other check");
assert.ok(!/\.(insert|update|delete)\(/.test(plan), "planCreate writes nothing: the check runs before any write (the inserts follow it in createConnector)");
for (const name of ["patchConnector", "deleteConnector", "testConnector"]) {
  assert.doesNotMatch(fnBody(name), /ownsConnectNow|connectRefusal|connect_not_owned|CONNECT_NOT_OWNED/, `${name} never asks for connect`);
}
console.log("ok: source guards (one rule, the order, PATCH / DELETE / test untouched)");
