// « Nothing lost » on the OUTBOUND agent editor (app/[locale]/dashboard/campaigns/agents/agent-editor.tsx): the
// module as mounted there (ReceptionVoiceModule, surface = outboundAgentSurface(draft.id)) against TODAY's VoiceBrick
// on that surface (no showPace; a saved agent's « Tester en direct » link), frozen in
// scripts/tests/fixtures/voice-brick-controls/today.json (see scripts/tests/voice-module-reception-order.test.ts):
//   - admin, saved agent, developer fixture: top / « Plus de réglages » / « Réglages développeur », every control of
//     today present in today's order;
//   - owner, saved agent: the same for top / « Plus de réglages » (no developer section, as today);
//   - owner, NEW agent: the same, and NO test card (today: no link, no panel);
//   - the ONE replaced control: « Tester en direct » (a link scrolling to the Live Test under the editor) → the
//     module's own test card « Démarrer le test vocal » (the Live Test is not rendered on the voice tile). It must be
//     the only lost control, and only where the card is there.
//   Presence: a planted swap → RED; a planted removal → RED naming the control; the replacement without the card → RED.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-outbound-order.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";

import { createElement } from "react";

import { ReceptionVoiceModule } from "../../components/bricks/voice/ReceptionVoiceModule";
import { outboundAgentSurface } from "../../components/voice-module-adapters/outbound-agent";
import { compare, controls, key, sections, type Control } from "./lib/voice-order";
import { adminKit, readToday, render, VOICE } from "./lib/voice-order-fixture";

const LINK = "link « Tester en direct »";
const CARD = "button « Démarrer le test vocal »";

async function moduleOn(opts: { isAdmin: boolean; agentId: string | null; developerMode: boolean }) {
  const kit = opts.isAdmin ? await adminKit() : undefined;
  const html = await render(
    createElement(ReceptionVoiceModule, {
      value: VOICE,
      onChange() {},
      isAdmin: opts.isAdmin,
      asUserId: opts.isAdmin ? "u1" : null,
      primaryLanguage: "fr",
      developerMode: opts.developerMode,
      surface: outboundAgentSurface(opts.agentId),
      ...(kit ? { adminKit: kit } : {}),
      startTest: async () => {
        throw new Error("mock: no test transport");
      },
    }),
  );
  kit?.dispose();
  const cut = html.indexOf("data-voice-test-column");
  return { panel: controls(cut >= 0 ? html.slice(0, cut) : html), card: cut >= 0 ? controls(html.slice(cut)) : [], html };
}

/** The judgement, pure: every section kept in order; the only lost control is the link, and only with the card. */
function judge(today: Control[], mod: { panel: Control[]; card: Control[] }, developer: "present" | "absent") {
  const t = sections(today, { developer });
  const m = sections(mod.panel, { developer });
  const out: Record<string, ReturnType<typeof compare>> = {};
  for (const s of ["top", "more", "developer"] as const) out[s] = compare(t[s], m[s]);
  const linkToday = t.top.map(key).includes(LINK);
  const cardNow = mod.card.map(key).includes(CARD);
  const okTop = linkToday ? cardNow && JSON.stringify(out.top.lost) === JSON.stringify([LINK]) : !cardNow && out.top.lost.length === 0;
  return { out, okTop, t, m };
}

async function main() {
  console.log("voice module × outbound agent editor: today's VoiceBrick control order, nothing lost");
  const today = readToday().fixtures;

  const cases = [
    { name: "admin, saved agent", fixture: "outboundAdminSaved", isAdmin: true, agentId: "agent-example", developerMode: true, developer: "present" as const },
    { name: "owner, saved agent", fixture: "outboundOwnerSaved", isAdmin: false, agentId: "agent-example", developerMode: false, developer: "absent" as const },
    { name: "owner, new agent", fixture: "outboundOwnerNew", isAdmin: false, agentId: null, developerMode: false, developer: "absent" as const },
  ];
  let admin: { mod: Awaited<ReturnType<typeof moduleOn>>; today: Control[] } | null = null;
  for (const c of cases) {
    const t = today[c.fixture];
    assert.ok(t && t.length >= 15, `sensor: today's ${c.fixture} read (${t?.length})`);
    const mod = await moduleOn(c);
    const { out, okTop, t: ts } = judge(t, mod, c.developer);
    assert.ok(okTop, `${c.name}: top lost ${JSON.stringify(out.top.lost)} (only « Tester en direct », replaced by the card, may go); card: ${mod.card.map(key).join(", ") || "none"}`);
    for (const s of ["more", "developer"] as const) assert.deepEqual(out[s].lost, [], `${c.name}: ${s}: nothing lost`);
    for (const s of ["top", "more", "developer"] as const) assert.ok(out[s].order, `${c.name}: ${s}: today's order`);
    assert.ok(!/data-vm-pace|Rythme de parole/.test(mod.html), `${c.name}: no pace (VoiceBrick had no showPace here)`);
    if (c.agentId === null) assert.doesNotMatch(mod.html, /data-voice-test-column/, `${c.name}: no test card (no live test today)`);
    console.log(`  ✓ ${c.name}: ${ts.top.length}/${ts.more.length}/${ts.developer.length} controls of today, all present (the link → the card: ${mod.card.length ? "yes" : "no link, no card"}), in order${out.top.added.length ? `; additions: ${out.top.added.join(", ")}` : ""}`);
    if (c.isAdmin) admin = { mod, today: t };
  }
  if (!admin) throw new Error("the admin case ran");

  // Sensors on today's admin record: the developer block of VoiceAdminFields is there.
  const tdev = sections(admin.today).developer.map(key);
  for (const must of ["combobox « Moteur vocal »", "link « Finance »", "button « Générer les extraits de voix »", "spinbutton « Silence avant de raccrocher »"])
    assert.ok(tdev.includes(must), `sensor: today's outbound developer section has ${must}`);
  assert.ok(sections(admin.today).top.map(key).includes(LINK), "sensor: today's saved agent has the « Tester en direct » link");

  // Presence controls.
  const m = sections(admin.mod.panel);
  const t = sections(admin.today);
  const dev = [...m.developer];
  const a = dev.findIndex((c) => c.name === "Moteur vocal");
  const b = dev.findIndex((c) => c.name === "Indice de langue");
  [dev[a], dev[b]] = [dev[b], dev[a]];
  assert.equal(compare(t.developer, dev).order, false, "RED: two controls swapped");
  assert.deepEqual(compare(t.more, m.more.filter((c) => c.name !== "Mots à bien reconnaître")).lost, ["textbox « Mots à bien reconnaître »"], "RED: a lost control is named");
  assert.equal(judge(admin.today, { panel: admin.mod.panel, card: [] }, "present").okTop, false, "RED: the link gone with no card in its place");
  console.log("  ✓ presence: a planted swap → RED; a planted removal → RED naming it; the link replaced by nothing → RED");

  console.log("\nvoice-module-outbound-order: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
