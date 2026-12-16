// « Nothing reception has today may be lost » (VP's merge rule), as a RENDER test, not a reading:
//   the reception mount (ReceptionVoiceModule → VoiceModule, its admin descriptors from the admin kit) is rendered
//   with the admin + developer-mode fixture (every disclosure's panel is in the markup: closed panels stay mounted,
//   hidden); its ordered control identities (role + accessible name) are extracted per section — top / « Plus de
//   réglages » / « Réglages développeur » (with the admin descriptors) — and compared with TODAY's VoiceBrick:
//     - every control VoiceBrick had must have its counterpart in the module's same section (else RED, listed);
//     - those counterparts come in TODAY's order (else RED);
//     - the module's own additions (e.g. the mic test card's button) are listed, allowed.
//   TODAY = VoiceBrick's controls, rendered with the SAME fixture (its admin chunks VoiceAdminFields /
//   VoiceSamplesAdmin drawn too) and frozen in scripts/tests/fixtures/voice-brick-controls/today.json before
//   VoiceBrick was deleted (the follow-up PR; recordedFrom names the commit). Until then this unit rendered it live.
//   Presence controls: a planted swap of two controls → RED; a planted removal → RED naming the lost control.
// Mock data only (example.com). Run with:  npx tsx scripts/tests/voice-module-reception-order.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";

import { createElement } from "react";

import { ReceptionVoiceModule } from "../../components/bricks/voice/ReceptionVoiceModule";
import { compare, controls, key, sections } from "./lib/voice-order";
import { adminKit, readToday, render, VOICE } from "./lib/voice-order-fixture";

async function main() {
  console.log("voice module × reception: today's VoiceBrick control order, nothing lost");

  const kit = await adminKit();
  const moduleHtml = await render(
    createElement(ReceptionVoiceModule, {
      value: VOICE,
      onChange() {},
      isAdmin: true,
      asUserId: "u1",
      primaryLanguage: "fr",
      developerMode: true,
      adminKit: kit,
      startTest: async () => {
        throw new Error("mock: no test transport");
      },
    }),
  );
  kit.dispose();
  // The module's panel only: the mic test card (a column of its own, new) is listed apart.
  const cut = moduleHtml.indexOf("data-voice-test-column");
  assert.ok(cut > 0, "the test column is found");
  const today = sections(readToday().fixtures.receptionAdmin);
  const mod = sections(controls(moduleHtml.slice(0, cut)));
  const testCard = controls(moduleHtml.slice(cut));

  // Sensors: each section saw real controls (an empty extraction would pass vacuously).
  assert.ok(today.top.length >= 10 && today.more.length >= 6 && today.developer.length >= 15, `today's sections read: ${today.top.length}/${today.more.length}/${today.developer.length}`);
  for (const must of ["combobox « Moteur vocal »", "link « Page du compte »", "link « Finance »", "button « Générer les extraits de voix »", "spinbutton « Silence avant de raccrocher »", "combobox « Empressement »"])
    assert.ok(today.developer.map(key).includes(must), `sensor: today's developer section has ${must}`);
  assert.ok(today.top.map(key).includes("button « Réinitialiser »") && today.more.map(key).some((k) => k.startsWith("textbox")), "sensor: reset + the level-2 text fields");

  for (const s of ["top", "more", "developer"] as const) {
    const r = compare(today[s], mod[s]);
    assert.deepEqual(r.lost, [], `${s}: controls VoiceBrick has today with NO counterpart in the module`);
    assert.ok(r.order, `${s}: today's order\n today: ${today[s].map(key).join(" | ")}\n module: ${mod[s].map(key).join(" | ")}`);
    console.log(`  ✓ ${s}: ${today[s].length} controls of today, all present, in today's order${r.added.length ? `; module additions: ${r.added.join(", ")}` : ""}`);
  }
  console.log(`  ✓ the mic test card (new, beside the panel): ${testCard.map(key).join(", ")}`);

  // Presence controls: a planted swap and a planted removal are caught, naming the control.
  const dev = mod.developer;
  const a = dev.findIndex((c) => c.name === "Moteur vocal");
  const b = dev.findIndex((c) => c.name === "Indice de langue");
  const swapped = [...dev];
  [swapped[a], swapped[b]] = [swapped[b], swapped[a]];
  assert.equal(compare(today.developer, swapped).order, false, "RED: two controls swapped");
  const removed = dev.filter((c) => c.name !== "Finance");
  assert.deepEqual(compare(today.developer, removed).lost, ["link « Finance »"], "RED: a lost control is named");
  const topSwap = [...mod.top];
  const p = topSwap.findIndex((c) => c.name === "Chaleureux");
  const q = topSwap.findIndex((c) => c.name === "Rythme de parole");
  [topSwap[p], topSwap[q]] = [topSwap[q], topSwap[p]];
  assert.equal(compare(today.top, topSwap).order, false, "RED: a swap in the top section");
  console.log("  ✓ presence: a planted swap → RED; a planted removal → RED naming « Finance »");

  console.log("\nvoice-module-reception-order: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
