// The campaign's refusal list does not exist yet (nothing reads
// callWindow.respectDnc): the setup step says so in a plain line with the
// « Bientôt » tag, in fr / en / he, and offers no checkbox for it.
// The day a dialler file reads respectDnc, this test fails: put the control back then.
// Renders the REAL component to static HTML. Mock data only.
// Run with:  npx tsx scripts/tests/campaign-dnc-soon.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CampaignSetupStep } from "../../app/[locale]/dashboard/campaigns/campaign-setup-step";
import { DEFAULT_CALL_WINDOW, DEFAULT_CONCURRENCY, DEFAULT_RETRY_RULES } from "../../lib/campaigns/constants";
import type { CampaignDraft } from "../../lib/campaigns/types";

const ROOT = new URL("../../", import.meta.url).pathname;
const draft: CampaignDraft = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Mock campaign",
  goalPreset: "custom",
  objective: "Mock objective",
  fromNumber: "",
  agentId: null,
  successCriteria: "",
  extractionSchema: [],
  concurrency: DEFAULT_CONCURRENCY,
  retryRules: { ...DEFAULT_RETRY_RULES },
  callWindow: { ...DEFAULT_CALL_WINDOW },
};
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

for (const [locale, tag] of [["fr", "Bientôt"], ["en", "Soon"], ["he", "בקרוב"]] as const) {
  const messages = JSON.parse(readFileSync(join(ROOT, `messages/${locale}.json`), "utf8"));
  const M = messages.DashboardCampaigns as Record<string, string>;
  const html = renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale, messages, timeZone: "UTC" } as ComponentProps<typeof NextIntlClientProvider>,
      createElement(CampaignSetupStep, { draft, onChange: () => {}, agents: [], fromNumbers: [], isAdmin: false, captureOn: false }),
    ),
  );
  assert.ok(text(html).includes(`${M.dncLabel} ${tag} ${M.dncHint}`), `${locale}: the line, its tag, its sentence`);
  assert.doesNotMatch(html, /type="checkbox"/, `${locale}: no checkbox promises it`);
  assert.ok(html.includes("<button"), `${locale}: presence: the step's other controls are there`);
}

const readers = readdirSync(join(ROOT, "lib"), { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && /respectDnc/.test(readFileSync(join(ROOT, "lib", f), "utf8")))
  .sort();
assert.deepEqual(readers, ["campaigns/constants.ts", "campaigns/patch-plan.ts", "campaigns/validate.ts", "db/schema.ts", "preview-samples.ts"], "stored and validated only: no dialler reads it");
console.log("campaign-dnc-soon: ok");
