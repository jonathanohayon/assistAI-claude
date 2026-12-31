// The dashboard's page of a campaign of the call-centres app, rendered in
// each language: it says where the campaign is managed, how far it is, and
// offers one action at most. Mock data only.
// Run with:  npx tsx scripts/tests/managed-campaign-view.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { NextIntlClientProvider } from "next-intl";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: typeof React }).React = React;

async function main() {
  const { ManagedCampaign, managedAction } = await import("../../app/[locale]/dashboard/campaigns/managed-campaign");

  const PAUSE = "pauseCta";
  const HOLD = "campaignBrakeCta";
  const LIFT = "campaignLiftCta";
  for (const [status, pausedByAdmin, owner, admin] of [
    ["draft", false, null, null], ["running", false, PAUSE, HOLD], ["paused", false, null, HOLD], ["paused", true, null, LIFT], ["completed", false, null, null], ["completed", true, null, LIFT], ["archived", true, null, LIFT],
  ] as const) {
    assert.equal(managedAction({ status, pausedByAdmin, forCustomer: false })?.label ?? null, owner, `${status}, its owner`);
    assert.equal(managedAction({ status, pausedByAdmin, forCustomer: true })?.label ?? null, admin, `${status}, an admin`);
  }

  for (const locale of ["en", "fr", "he"]) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
    const said = messages.DashboardCampaigns as Record<string, string>;
    for (const forCustomer of [false, true]) {
      const html = renderToStaticMarkup(
        React.createElement(
          NextIntlClientProvider,
          { locale, messages, timeZone: "UTC", onError: (e: Error) => assert.fail(e.message) } as unknown as React.ComponentProps<typeof NextIntlClientProvider>,
          React.createElement(ManagedCampaign, { campaignId: "c", asUserId: forCustomer ? "u" : undefined, isAdmin: true, status: "paused", pausedByAdmin: true, onChanged: () => {} }),
        ),
      ).replace(/&#x27;/g, "'");
      for (const key of ["campaignManagedTitle", "campaignManagedBody", "campaignPausedByAdmin"]) assert.ok(html.includes(said[key]), `${locale}: ${key}`);
      assert.equal(html.match(/<button/g)?.length ?? 0, forCustomer ? 1 : 0);
      assert.equal(html.includes(said.campaignLiftCta), forCustomer);
      assert.doesNotMatch(html, /<(input|textarea|select|form)\b/);
    }
  }

  // Around it: such a campaign opens on this page, its other steps are locked, and nothing deletes it.
  const screen = readFileSync("app/[locale]/dashboard/campaigns/campaigns-workspace.tsx", "utf8");
  assert.match(screen, /setTab\(c\.managedInApp \? "launch" : "setup"\)/);
  assert.match(screen, /const locked = managed \? s\.key !== "launch"/);
  assert.match(screen, /draft\.id && !preview && !managed && \(\s*<button\s*onClick=\{\(\) =>\s*deleteCampaign/);
  assert.match(readFileSync("app/[locale]/dashboard/campaigns/campaign-list.tsx", "utf8"), /!preview && !c\.managedInApp && \(/);
  console.log("ALL MANAGED-CAMPAIGN-VIEW TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
