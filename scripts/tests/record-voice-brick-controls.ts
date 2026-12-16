// ONE-OFF recorder (deleted together with VoiceBrick): renders TODAY's VoiceBrick on each surface's props, with
// the fixture of scripts/tests/lib/voice-order-fixture.ts, and writes the ordered control lists to
// scripts/tests/fixtures/voice-brick-controls/today.json, which the « nothing lost » order units compare the module
// against once VoiceBrick is gone. Run with:  npx tsx scripts/tests/record-voice-brick-controls.ts <commit>
import "./lib/voice-order-harness";

import { writeFileSync } from "node:fs";
import { createElement } from "react";

import { VoiceBrick } from "../../components/bricks/voice/VoiceBrick";
import { controls } from "./lib/voice-order";
import { COSTS, GPT_LIVE, render, TODAY_PATH, VOICE, WOW_VOICE } from "./lib/voice-order-fixture";
import { fakeDynamicProps } from "./lib/fake-next-dynamic";

async function main() {
  fakeDynamicProps.VoiceAdminFields = { engineCosts: COSTS, gptLive: GPT_LIVE };
  const common = { value: VOICE, onChange() {}, primaryLanguage: "fr" };
  const outboundLink = { targetId: "agent-live-test", direction: "down" as const };
  const fixtures = {
    // config-form.tsx (main 53aac268) passed showPace + choice/savedValue/hasOwnVoiceAgents + a liveTestLink; the
    // reception unit always rendered it without the link (its test card is the module's own).
    receptionAdmin: await render(createElement(VoiceBrick, { ...common, isAdmin: true, asUserId: "u1", showPace: true })),
    // agent-editor.tsx: no showPace; a SAVED agent has the « Tester en direct » link to its Live Test.
    outboundAdminSaved: await render(createElement(VoiceBrick, { ...common, isAdmin: true, asUserId: "u1", liveTestLink: outboundLink })),
    outboundOwnerSaved: await render(createElement(VoiceBrick, { ...common, isAdmin: false, liveTestLink: outboundLink })),
    outboundOwnerNew: await render(createElement(VoiceBrick, { ...common, isAdmin: false })),
    // wow/client.tsx: <VoiceBrick value onChange isAdmin={false} />.
    wow: await render(createElement(VoiceBrick, { value: WOW_VOICE, onChange() {}, isAdmin: false })),
  };
  const rec = {
    recordedFrom: `components/bricks/voice/VoiceBrick.tsx at ${process.argv[2] ?? "?"} (git show <commit>:components/bricks/voice/VoiceBrick.tsx), by scripts/tests/record-voice-brick-controls.ts`,
    fixtures: Object.fromEntries(Object.entries(fixtures).map(([k, html]) => [k, controls(html)])),
  };
  writeFileSync(TODAY_PATH, JSON.stringify(rec, null, 2) + "\n");
  for (const [k, v] of Object.entries(rec.fixtures)) console.log(`${k}: ${v.length} controls`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
