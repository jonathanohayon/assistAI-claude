// The number's label (ConnectorView.numberLabel) is written by ADMINS; on a
// real account it carried a former customer's name. VP rule: a customer's
// card shows the number and a label ONLY if the customer wrote it, and no
// customer-label field exists yet, so customer cards show NO label.
//   1. Tenant render (the tenant's own Connect page: ConnectPageContent
//      without showAdminLabel), for EVERY mock page in fr/en/he, every
//      connector carrying a distinctive label: the label's text never appears.
//   2. Admin tenant view (showAdminLabel, set by its server page): the label
//      shows on every page that has a card with its own number.
//   3. The pure view: numberLabel is null unless showAdminLabel.
//   4. Source guard: only the admin tenant page passes showAdminLabel; the
//      tenant's page never does.
// Mock data only, no request.
// Run with:  npx tsx scripts/tests/connectors-admin-label.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ConnectPageContent } from "../../app/[locale]/dashboard/agent/connect-view";
import { connectorsListView } from "../../lib/connectors/list-view";
import { MOCK_EXTRA_PRICE, MOCK_NOW, MOCK_PAGES } from "../../lib/connectors/mock";
import type { ConnectorsMount } from "../../lib/connectors/mount";
import type { ConnectorsPageView } from "../../lib/connectors/types";

type ProviderProps = ComponentProps<typeof NextIntlClientProvider>;

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const code = (p: string) => read(p).replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`));
const LOCALES = ["fr", "en", "he"] as const;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const LABEL = "LABEL-ADMIN-ONLY";

const html = (l: string, node: ReactNode) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: ROUTER as never },
      createElement(NextIntlClientProvider, { locale: l, messages: messages(l), timeZone: "UTC", now: new Date(MOCK_NOW) } as ProviderProps, node),
    ),
  );

/** Every connector of the page carries the distinctive admin label. */
const labelled = (page: ConnectorsPageView): ConnectorsPageView => ({
  ...page,
  connectors: page.connectors.map((c) => ({ ...c, numberLabel: LABEL })),
});
const mount = (page: ConnectorsPageView): ConnectorsMount => ({ page, extraPrice: MOCK_EXTRA_PRICE.EUR, basePrice: null, now: MOCK_NOW });
const render = (l: string, page: ConnectorsPageView, showAdminLabel?: boolean) =>
  html(
    l,
    createElement(ConnectPageContent, {
      view: { kind: "brick" },
      title: messages(l).DashboardNav.connect,
      connectors: mount(labelled(page)),
      ...(showAdminLabel === undefined ? {} : { showAdminLabel }),
    }),
  );
/** A card with its own number (the only kind that shows a number line). */
const hasOwnNumber = (page: ConnectorsPageView) => page.connectors.some((c) => !c.derived && c.numberE164);

// ── 1 + 2. Tenant vs admin render, every mock page, fr/en/he ────────────────
let adminPagesWithLabel = 0;
for (const l of LOCALES) {
  for (const [name, page] of Object.entries(MOCK_PAGES)) {
    const tenant = render(l, page);
    assert.ok(!tenant.includes(LABEL), `${l} ${name}: the tenant's page never shows the admin label`);
    assert.ok(!render(l, page, false).includes(LABEL), `${l} ${name}: showAdminLabel=false → no label`);
    const admin = render(l, page, true);
    if (hasOwnNumber(page)) {
      assert.ok(admin.includes(LABEL), `${l} ${name}: the admin tenant view shows the label`);
      // The number itself still shows for the tenant.
      assert.ok(tenant.includes("data-number"), `${l} ${name}: the tenant still sees the number`);
      adminPagesWithLabel++;
    } else {
      assert.ok(!admin.includes(LABEL), `${l} ${name}: no own number → no label line, even for an admin`);
    }
  }
}
assert.ok(adminPagesWithLabel >= 3 * 4, "the admin assertions ran on several pages per locale");

// ── 3. The pure view ────────────────────────────────────────────────────────
for (const [name, page] of Object.entries(MOCK_PAGES)) {
  const p = labelled(page);
  const tenant = connectorsListView({ page: p, extraPrice: null, basePrice: null });
  const admin = connectorsListView({ page: p, extraPrice: null, basePrice: null, showAdminLabel: true });
  if (tenant.kind !== "list" || admin.kind !== "list") continue;
  for (const c of tenant.cards) assert.equal(c.numberLabel, null, `${name}: tenant card → null label`);
  for (const c of admin.cards) assert.equal(c.numberLabel, c.numberLine === "own" ? LABEL : null, `${name}: admin card → label on own numbers`);
}

// ── 4. Source guard: who passes showAdminLabel ──────────────────────────────
assert.ok(/<ConnectPageContent[\s\S]*?\bshowAdminLabel\b[\s\S]*?\/>/.test(code("app/admin/users/[userId]/agent/page.tsx")), "the admin tenant page passes showAdminLabel");
assert.ok(!code("app/[locale]/dashboard/agent/page.tsx").includes("showAdminLabel"), "the tenant's own page never passes showAdminLabel");

console.log("connectors-admin-label: OK");
