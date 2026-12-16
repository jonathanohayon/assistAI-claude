// « Nothing lost » on the dashboard « wow » preview (app/[locale]/dashboard-preview/wow/client.tsx): the module as
// mounted there (ReceptionVoiceModule, isAdmin false, surface WOW_PREVIEW_SURFACE) against TODAY's
// `<VoiceBrick value onChange isAdmin={false} />` on the default voice, frozen in
// scripts/tests/fixtures/voice-brick-controls/today.json (see scripts/tests/voice-module-reception-order.test.ts):
// top / « Plus de réglages », every control of today present, in today's order; no developer section (developer mode
// off), no presets, no pace, NO test card (the page had no live test). The viewer in developer mode: the developer
// section opens with our limits + the exact speed, never an admin field (presence of the sensor).
//   Presence: a planted swap → RED; a planted removal → RED naming the control.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-wow-order.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";

import { createElement } from "react";

import { ReceptionVoiceModule } from "../../components/bricks/voice/ReceptionVoiceModule";
import { WOW_PREVIEW_IS_ADMIN, WOW_PREVIEW_SURFACE } from "../../components/voice-module-adapters/wow-preview";
import { compare, controls, key, sections } from "./lib/voice-order";
import { readToday, render, WOW_VOICE } from "./lib/voice-order-fixture";

const mount = (developerMode: boolean) =>
  render(createElement(ReceptionVoiceModule, { value: WOW_VOICE, onChange() {}, isAdmin: WOW_PREVIEW_IS_ADMIN, developerMode, surface: WOW_PREVIEW_SURFACE }));

async function main() {
  console.log("voice module × « wow » preview: today's VoiceBrick control order, nothing lost");
  const todayList = readToday().fixtures.wow;
  assert.ok(todayList && todayList.length >= 15, `sensor: today's wow record read (${todayList?.length})`);
  const html = await mount(false);
  const today = sections(todayList, { developer: "absent" });
  const mod = sections(controls(html), { developer: "absent" });
  assert.ok(today.top.length >= 8 && today.more.length >= 6, `sensor: today's sections read ${today.top.length}/${today.more.length}`);

  for (const s of ["top", "more"] as const) {
    const r = compare(today[s], mod[s]);
    assert.deepEqual(r.lost, [], `${s}: controls VoiceBrick has today with NO counterpart in the module`);
    assert.ok(r.order, `${s}: today's order\n today: ${today[s].map(key).join(" | ")}\n module: ${mod[s].map(key).join(" | ")}`);
    console.log(`  ✓ ${s}: ${today[s].length} controls of today, all present, in today's order${r.added.length ? `; module additions: ${r.added.join(", ")}` : ""}`);
  }
  assert.equal(WOW_PREVIEW_IS_ADMIN, false);
  assert.doesNotMatch(html, /data-voice-test-column|data-vm-test=/, "no test card (no live test on the preview)");
  assert.doesNotMatch(html, /data-vm-presets|data-vm-disclosure="developer"|Rythme de parole/, "no presets, no developer section, no pace");
  assert.match(html, /data-voice-module/, "presence: the module renders");
  console.log("  ✓ no test card, no presets, no pace, no developer section (as today)");

  // Developer mode (the viewer's own): our limits + the exact speed, no admin field.
  const dev = sections(controls(await mount(true))).developer.map(key);
  assert.ok(dev.includes("spinbutton « Silence avant de raccrocher »") && dev.some((k) => k.includes("Vitesse")), `developer mode: our limits + the speed (${dev.join(" | ")})`);
  assert.ok(!dev.includes("combobox « Moteur vocal »") && !dev.some((k) => k.includes("Indice de langue")), "developer mode: never an admin field");
  console.log("  ✓ developer mode: our limits + the exact speed only");

  // Presence controls.
  const top = [...mod.top];
  const a = top.findIndex((c) => c.name === "Toutes");
  const b = top.findIndex((c) => c.role === "radio" && c.name.includes(","));
  [top[a], top[b]] = [top[b], top[a]];
  assert.equal(compare(today.top, top).order, false, "RED: two controls swapped");
  const gone = mod.more[0];
  assert.deepEqual(compare(today.more, mod.more.slice(1)).lost, [key(gone)], "RED: a lost control is named");
  console.log(`  ✓ presence: a planted swap → RED; a planted removal → RED naming ${key(gone)}`);

  console.log("\nvoice-module-wow-order: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
