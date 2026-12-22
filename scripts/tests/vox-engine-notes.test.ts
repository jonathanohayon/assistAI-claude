// « Voix et style » on a vox agent's page: what the screen says about two engines (tamaraVP 22/12, after the voice run).
//   Gemini   under the engine row: in testing, it may misreport the customer's agent's answer;
//   GPT-Live under the pace: the pace barely changes, IN PLACE OF « the pace is an instruction » (Gemini keeps that one).
//   1. the server's neutral words, per served engine, only in byOption;
//   2. the draft decides: said as soon as the option is picked, before any save, and with « Comme le compte » when the
//      account really gives that engine in the draft language; an option whose language was cleared still says it;
//   3. the screen, fr / en: plain text, tied to its control, in a live region that is there BEFORE the line;
//   4. reception: neither the lines nor the regions, whatever engine it runs on.
// Mock data only, no DB, no network. Run with:  npx tsx scripts/tests/vox-engine-notes.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import Module from "node:module";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { engineNotes, stateForView, voxModuleProps, withEngine, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import type { VoiceModuleProps } from "../../components/voice-module/types";
import type { ByOption } from "../../components/vox/engine-choice";
import { REALTIME_PROVIDER_MODEL } from "../../lib/realtime-provider";
import { GPT_LIVE_MODEL } from "../../lib/gpt-live";
import { servedNotes, toBrowserView, type BrowserVoiceView, type ConnectorVoiceView } from "../../lib/voice/connector-voice-view";
import { MOCK_BY_OPTION, MOCK_ENGINE_CHOICE, OPT_A, OPT_B } from "./fixtures/engine-choice-mock";

globalThis.fetch = (async () => {
  throw new Error("network blocked in this test");
}) as typeof fetch;
// VoiceModule imports its structure sheet, which Node cannot load.
(Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};

const LINE = {
  fr: { gemini: "En test : cette voix peut mal rapporter la réponse de votre agent.", live: "Avec cette voix, le rythme ne change presque pas.", asked: "le rythme est une consigne" },
  en: { gemini: "In testing: this voice may misreport your agent's answer.", live: "With this voice, the pace barely changes.", asked: "the pace is an instruction" },
} as const;

type Flags = { answerAtRisk?: true; paceBarely?: true };
/** Every entry of an option says `flags` and takes the pace as an instruction. */
const flagged = (key: string, flags: Flags, langs: string[] = ["fr", "en", "he"]): ByOption[string] => {
  const from = Object.entries(MOCK_BY_OPTION[key].byLanguage).filter(([l]) => langs.includes(l));
  const controls = [{ key: "speed" as const, inTest: false, stop: 2, isDefault: true, fromPreset: false, speedKind: "asked" as const }];
  return { byLanguage: Object.fromEntries(from.map(([l, e]) => [l, { ...e!, controls, ...flags }])) };
};
const base = (byOption: ByOption, current = "auto", language = "fr"): BrowserVoiceView =>
  ({
    profile: { voiceId: "liat", language: { preferred: language } },
    engineTag: "tag-a1",
    ifMatch: "0123456789abcdef",
    display: {
      controls: [{ key: "speed", inTest: false, stop: 2, isDefault: true, fromPreset: false, speedKind: "exact" }],
      languages: ["fr", "en", "he"].map((code) => ({ code, isDefault: code === "fr" })),
    },
    byLanguage: MOCK_BY_OPTION.auto.byLanguage,
    engineChoice: { ...MOCK_ENGINE_CHOICE, current },
    byOption,
  }) as unknown as BrowserVoiceView;

const LABELS = { autoEngine: "Comme le compte", language: (c: string) => c };
const props = (s: VoiceStyleState) => voxModuleProps(s, null, {}, { admin: false, micTest: false, labels: LABELS });

async function main() {
  const { VoiceModule } = await import("../../components/voice-module/VoiceModule");
  const render = (p: Partial<VoiceModuleProps>, locale: "fr" | "en" | "he") =>
    renderToStaticMarkup(createElement(VoiceModule, { locale, onChange: () => {}, ...p } as VoiceModuleProps)).replace(/&#x27;/g, "'");

  // 1. the server.
  const words = (engine: Parameters<typeof servedNotes>[0], model: string) => {
    const { served, ...flags } = servedNotes(engine, model);
    assert.ok(served, "the public name stays");
    return flags;
  };
  assert.deepEqual(words("gemini", REALTIME_PROVIDER_MODEL.gemini), { answerAtRisk: true });
  assert.deepEqual(words("openai", GPT_LIVE_MODEL), { paceBarely: true });
  assert.deepEqual(words("openai", "gpt-realtime-2.1"), {});
  assert.deepEqual(words("xai", REALTIME_PROVIDER_MODEL.xai), {});
  console.log("ok: 1. one neutral word per engine");

  // 2. the draft decides.
  const by: ByOption = { ...MOCK_BY_OPTION, [OPT_A]: flagged(OPT_A, { answerAtRisk: true }), [OPT_B]: flagged(OPT_B, { paceBarely: true }) };
  const start = stateForView(base(by), "liat", true);
  assert.deepEqual(engineNotes(start), { engineInTest: false, paceBarely: false });
  const gemini = withEngine(start, OPT_A);
  assert.deepEqual(engineNotes(gemini), { engineInTest: true, paceBarely: false }, "picked, not saved");
  const live = withEngine(start, OPT_B);
  assert.deepEqual(engineNotes(live), { engineInTest: false, paceBarely: true });
  assert.deepEqual(engineNotes(withEngine(gemini, "auto")), { engineInTest: false, paceBarely: false }, "gone with the choice");
  // « Comme le compte »: what the draft language really gets.
  const autoBy: ByOption = { ...by, auto: { byLanguage: { ...MOCK_BY_OPTION.auto.byLanguage, fr: flagged("auto", { answerAtRisk: true }, ["fr"]).byLanguage.fr } } };
  assert.equal(engineNotes(stateForView(base(autoBy), "liat", true)).engineInTest, true, "« Comme le compte » gives it in French");
  assert.equal(engineNotes(stateForView(base(autoBy, "auto", "he"), "liat", true)).engineInTest, false, "not in Hebrew (another engine)");
  // A language the option does not speak is cleared: the line does not wait for the next one.
  const only: ByOption = { ...by, [OPT_B]: flagged(OPT_B, { answerAtRisk: true }) };
  const cleared = withEngine(stateForView(base(only, "auto", "he"), "liat", true), OPT_B);
  assert.equal(cleared.draft.language, null, "premise: no language on screen");
  assert.equal(engineNotes(cleared).engineInTest, true);
  // No engine row: no words at all.
  const off = props(stateForView(base(by), "liat", false));
  assert.ok(!("engineInTest" in off) && !("paceBarely" in off), "without the engine row: absent");
  console.log("ok: 2. said for the option on screen, before the save");

  // 3. the screen.
  for (const l of ["fr", "en"] as const) {
    // Hebrew on « Comme le compte »: the mock engine there has a pace row.
    const none = render(props(stateForView(base(by, "auto", "he"), "liat", true)), l);
    assert.match(none, /<div role="status"[^>]*data-voice-engine-in-test="off"><\/div>/, `${l}: the region waits, empty`);
    for (const t of Object.values(LINE[l])) assert.ok(!none.includes(t), `${l}: nothing said on another engine`);
    assert.ok(none.includes('<div role="status"></div>'), `${l}: the pace's region waits too`);

    const g = render(props(gemini), l);
    const at = /<div role="status"[^>]*data-voice-engine-in-test="on"><p id="([^"]+)"[^>]*>([^<]*)<\/p><\/div>/.exec(g);
    assert.equal(at?.[2], LINE[l].gemini, `${l}: Gemini's line, in the region`);
    const select = /<select[^>]*data-voice-engine="?[^>]*>/.exec(g)![0];
    assert.ok(select.includes(`aria-describedby="${at![1]}"`), `${l}: tied to the engine select`);
    assert.ok(g.includes(LINE[l].asked) && !g.includes(LINE[l].live), `${l}: Gemini's pace sentence as it was`);

    const v = render(props(live), l);
    assert.match(v, new RegExp(`<div role="status"><p id="[^"]+" data-vm-pace-note[^>]*>${LINE[l].live}</p></div>`), `${l}: GPT-Live's pace line`);
    assert.ok(!v.includes(LINE[l].asked), `${l}: in place of the old one`);
    assert.ok(!v.includes(LINE[l].gemini), `${l}: no testing line`);
  }
  console.log("ok: 3. the screen, fr / en");

  // 4. reception: its adapter and its payload never carry the words, so its page is what it was.
  const { receptionModuleProps } = await import("../../components/voice-module-adapters/reception");
  const { CLIENT_DEFAULT_VOICE } = await import("../../components/bricks/voice/voice-client");
  for (const speedKind of ["exact", "steps", "asked"] as const) {
    const p = receptionModuleProps({ value: CLIENT_DEFAULT_VOICE, isAdmin: true, developerMode: true, showPace: true, choice: { current: null, options: [], speedKind }, nameOf: (x: string) => x } as never);
    assert.ok(!("engineInTest" in p) && !("paceBarely" in p), `reception ${speedKind}: no such prop`);
    for (const l of ["fr", "en", "he"] as const) {
      const html = render(p as Partial<VoiceModuleProps>, l);
      assert.ok(!/<div role="status"/.test(html) && !html.includes("data-voice-engine-in-test"), `reception ${l} ${speedKind}: neither region`);
      assert.equal(/data-vm-pace-note/.test(html), speedKind === "asked", `reception ${l} ${speedKind}: the pace note as before`);
      if (l !== "he") {
        assert.equal(html.includes(LINE[l].asked), speedKind === "asked");
        assert.ok(!html.includes(LINE[l].live) && !html.includes(LINE[l].gemini));
      }
    }
  }
  const view = { ...base(by), engine: "gemini", model: REALTIME_PROVIDER_MODEL.gemini, byLanguage: {}, profile: null, byOption: { auto: { byLanguage: {} } } } as unknown as ConnectorVoiceView;
  assert.ok("byOption" in toBrowserView(view, "vox") && !("byOption" in toBrowserView(view, "reception")), "the words travel to vox only");
  console.log("ok: 4. reception unchanged");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
