// The dashboard's page of an agent made in the call-centres app, rendered in
// each language: it says where the agent is edited, shows its content as text,
// and offers one action, the deletion. Mock data only.
// Run with:  npx tsx scripts/tests/managed-agent-view.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { NextIntlClientProvider } from "next-intl";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { OutboundAgentListItem } from "../../lib/outbound-agents/types";

(globalThis as { React?: typeof React }).React = React;

async function main() {
  const { ManagedAgentView } = await import("../../app/[locale]/dashboard/campaigns/agents/managed-agent-view");
  const agent = { agentName: "Alice", language: "fr", voice: "noa", greeting: "Bonjour <b>x</b>", instructions: "Line 1\nLine 2", knowledge: " ", campaignCount: 0 } as OutboundAgentListItem;
  for (const locale of ["en", "fr", "he"]) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
    const html = renderToStaticMarkup(
      React.createElement(
        NextIntlClientProvider,
        { locale, messages, timeZone: "UTC", onError: (e: Error) => assert.fail(e.message) } as unknown as React.ComponentProps<typeof NextIntlClientProvider>,
        React.createElement(ManagedAgentView, { agent, onDelete: () => {} }),
      ),
    );
    const plain = html.replace(/&#x27;/g, "'");
    for (const key of ["agentManagedTitle", "agentManagedBody", "deleteAgent"]) assert.ok(plain.includes(messages.DashboardCampaigns[key]), `${locale}: ${key}`);
    assert.ok(html.includes("Bonjour &lt;b&gt;x&lt;/b&gt;") && html.includes("Line 1\nLine 2"));
    assert.equal(html.match(/<button/g)?.length, 1);
    assert.doesNotMatch(html, /<(input|textarea|select|form|b)\b/);
    assert.equal(html.match(/<dt/g)?.length, 4, "an empty text has no row");
  }
  // The screens around it: opening such an agent shows this page, its deletion leaves it, and no campaign is offered it.
  const screen = readFileSync("app/[locale]/dashboard/campaigns/agents/agents-workspace.tsx", "utf8");
  assert.match(screen, /if \(a\.managedInApp\) \{\s*setManaged\(a\);\s*setView\("managed"\);\s*return;/);
  assert.match(screen, /managed\?\.id === id\) setView\("list"\)/);
  // A refused deletion says so and leaves nothing.
  assert.match(screen, /if \(res\.status === 409\) \{\s*window\.alert\(t\("deleteAgentOnCall"\)\);\s*return;\s*\}/);
  assert.match(readFileSync("app/[locale]/dashboard/campaigns/campaigns-workspace.tsx", "utf8"), /setAgents\(\(data\.agents \?\? \[\]\)\.filter\(\(a\) => !a\.managedInApp\)\)/);
  console.log("ALL MANAGED-AGENT-VIEW TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
