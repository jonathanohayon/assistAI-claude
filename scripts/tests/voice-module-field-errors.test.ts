// Q2 part B (VP): a refused voice save names WHICH field failed, ON the control, on BOTH sites through the module;
// the failure states (a sample that can't load, the equivalent voice) say so in the module's own words.
//   1. ids ↔ sentences, both ways (keys = VOICE_FIELD_IDS ∪ {profile}), every locale non-empty, VP's Hebrew words;
//   2. each QUOTED label in a sentence (« … » / “…”) = that control's label in that language (presence: a planted
//      wrong quote → RED);
//   3. placement (pure): an id whose control is on screen → placed, an unknown id / a control off screen → the
//      site's generic; an edit clears its own ids only; a new refusal vs a list that only shrank;
//   4. reception, mounted client-side (ReceptionVoiceModule): a 400's fields → the right control gets aria-invalid +
//      its sentence + the focus (its disclosure opened) + one polite announcement; an unknown id → the generic
//      (onUnplacedFieldErrors); a mixed list → both; an edit clears that control's error;
//   5. vox: the PATCH's 400 fields → the adapter's state → the module (aria-invalid + sentence + focus on the pace
//      slider); the status line's generic only when an id is unplaced (unknown → both);
//   6. « Écouter » that can't load → a one-line reason tied to its button (both a refused play and a load error);
//   7. the equivalent voice: vox's module sentence; reception emits none (its language case is unreachable).
// Mock data only (example ids, /mock/ urls), no network. Run with:  npx tsx scripts/tests/voice-module-field-errors.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { DOM_ERRORS, fire, installDom, type FakeElement } from "./lib/voice-states-dom";

const ROOT = new URL("../../", import.meta.url).pathname;
{
  const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
  const prev = M._resolveFilename;
  M._resolveFilename = function (req: string, ...rest: unknown[]) {
    if (req === "next/link") return join(ROOT, "scripts/tests/lib/fake-next-link.tsx");
    return prev.call(this, req, ...rest);
  };
}
const doc = installDom();
// The fake DOM's focus() is a no-op: record it as a browser would (document.activeElement).
{
  const proto = Object.getPrototypeOf(doc.createElement("div")) as { focus: () => void };
  proto.focus = function (this: FakeElement) {
    doc.activeElement = this;
  };
}
const messages = JSON.parse(readFileSync(join(ROOT, "messages/fr.json"), "utf8"));

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  const req = Module.createRequire(import.meta.url);
  const React = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { NextIntlClientProvider } = req("next-intl") as typeof import("next-intl");
  const { renderToStaticMarkup } = req("react-dom/server") as typeof import("react-dom/server");
  const { act, createElement: h, useState } = React;

  const { VOICE_FIELD_SENTENCES, fieldSentence } = req("../../components/voice-module/field-sentences") as typeof import("../../components/voice-module/field-sentences");
  const fe = req("../../components/voice-module/field-errors") as typeof import("../../components/voice-module/field-errors");
  const { VOICE_FIELD_IDS, PROFILE_WIRE_ID } = req("../../lib/voice/field-ids") as typeof import("../../lib/voice/field-ids");
  const { STYLE_MESSAGES } = req("../../components/voice-module/style-messages") as typeof import("../../components/voice-module/style-messages");
  const { MORE_FIELDS_MESSAGES } = req("../../components/voice-module/more-fields/messages") as typeof import("../../components/voice-module/more-fields/messages");
  const { DEV_MESSAGES } = req("../../components/voice-module/dev-fields/dev-messages") as typeof import("../../components/voice-module/dev-fields/dev-messages");
  const { ADMIN_MESSAGES } = req("../../components/voice-module/dev-fields/admin-messages") as typeof import("../../components/voice-module/dev-fields/admin-messages");
  const { VOICE_MODULE_MESSAGES } = req("../../components/voice-module/messages") as typeof import("../../components/voice-module/messages");
  const { VoiceModule } = req("../../components/voice-module/VoiceModule") as typeof import("../../components/voice-module/VoiceModule");
  const { VoiceCards } = req("../../components/voice-module/VoiceCards") as typeof import("../../components/voice-module/VoiceCards");
  const { ReceptionVoiceModule } = req("../../components/bricks/voice/ReceptionVoiceModule") as typeof import("../../components/bricks/voice/ReceptionVoiceModule");
  const { CLIENT_DEFAULT_VOICE } = req("../../components/bricks/voice/voice-client") as typeof import("../../components/bricks/voice/voice-client");
  const { receptionModuleProps, receptionVoiceFieldErrors } = req("../../components/voice-module-adapters/reception") as typeof import("../../components/voice-module-adapters/reception");
  const { neutralFieldIds, UNKNOWN_FIELD } = req("../../components/voice-module-adapters/field-ids") as typeof import("../../components/voice-module-adapters/field-ids");
  const vox = req("../../components/voice-module-adapters/vox") as typeof import("../../components/voice-module-adapters/vox");
  const { runVoiceSave } = req("../../components/vox/voice-style-client") as typeof import("../../components/vox/voice-style-client");
  const { draftFromView } = req("../../components/vox/voice-style-draft") as typeof import("../../components/vox/voice-style-draft");
  const { __resetSamples } = req("../../components/bricks/voice/voice-samples-store") as typeof import("../../components/bricks/voice/voice-samples-store");
  const { __resetDeveloperModeStore } = req("../../components/bricks/developer-mode-store") as typeof import("../../components/bricks/developer-mode-store");
  type VoiceModuleProps = import("../../components/voice-module/types").VoiceModuleProps;
  type ClientVoice = import("../../components/bricks/voice/voice-client").ClientVoice;
  type BrowserVoiceView = import("../../lib/voice/connector-voice-view").BrowserVoiceView;
  const LOCALES = ["fr", "en", "he"] as const;
  const RX0 = receptionModuleProps({ value: CLIENT_DEFAULT_VOICE as ClientVoice, isAdmin: false, developerMode: false, showPace: true });

  console.log("voice module × refused save fields + failure states (Q2 part B)");

  // ── 1. ids ↔ sentences ────────────────────────────────────────────────────────────────────────────────────────
  await test("the sentence map is keyed EXACTLY by the server's ids + « profile », every locale non-empty", () => {
    const expected = [...VOICE_FIELD_IDS, PROFILE_WIRE_ID].sort();
    assert.deepEqual(Object.keys(VOICE_FIELD_SENTENCES).sort(), expected);
    for (const [id, row] of Object.entries(VOICE_FIELD_SENTENCES)) for (const l of LOCALES) assert.ok(row[l].trim().length > 10, `${id}.${l}`);
    assert.equal(fieldSentence("fr", "nope"), null, "an unknown id has no sentence");
    assert.equal(fieldSentence("he", "advanced.model"), VOICE_FIELD_SENTENCES["advanced.model"].he);
  });

  await test("VP's Hebrew words: a slider is « מחוון », a toggle « הפעילו או כבו אותה שוב », « המודל »", () => {
    const he = Object.values(VOICE_FIELD_SENTENCES).map((r) => r.he);
    for (const bad of ["סרגל", "החליפו אותה שוב", "הדגם", "דגם אחר"]) assert.ok(!he.some((s) => s.includes(bad)), `no « ${bad} »`);
    // Presence: the words VP chose are there.
    assert.ok(he.some((s) => s.includes("מחוון")) && he.some((s) => s.includes("הפעילו או כבו אותה שוב")) && he.some((s) => s.includes("המודל")));
  });

  await test("« profile » (VP 17/12) = the generic voice-save sentence, word for word (reception's errVoiceSave), no line of its own", () => {
    for (const l of LOCALES) {
      const generic = (JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8")) as { DashboardConfig: { errVoiceSave: string } }).DashboardConfig.errVoiceSave;
      assert.equal(VOICE_FIELD_SENTENCES.profile[l], generic, l);
    }
    assert.equal(fe.controlFor("profile", { ...RX0 }), null, "never placed on a control");
  });

  // ── 2. Quoted label = the control's label ─────────────────────────────────────────────────────────────────────
  // The module's own label of the control each id names, per locale (the words a sentence may quote).
  const LABEL_OF: Record<string, (l: (typeof LOCALES)[number]) => string> = {
    "style.warmth": (l) => STYLE_MESSAGES[l].scale.warmth.label,
    "style.emotion": (l) => STYLE_MESSAGES[l].scale.emotion.label,
    pace: (l) => STYLE_MESSAGES[l].paceLabel,
    "style.speed": (l) => STYLE_MESSAGES[l].paceLabel,
    patience: (l) => MORE_FIELDS_MESSAGES[l].patienceLabel,
    bargeIn: (l) => MORE_FIELDS_MESSAGES[l].bargeInLabel,
    languageLock: (l) => MORE_FIELDS_MESSAGES[l].languageLockLabel,
    noiseReduction: (l) => MORE_FIELDS_MESSAGES[l].noiseLabel,
    keyTerms: (l) => MORE_FIELDS_MESSAGES[l].keyTermsLabel,
    pronunciations: (l) => MORE_FIELDS_MESSAGES[l].pronunciationsLabel,
    "advanced.speed": (l) => DEV_MESSAGES[l].label.speed,
    "advanced.minInterruptionMs": (l) => DEV_MESSAGES[l].label.minInterruptionMs,
    "advanced.idleHangupSec": (l) => DEV_MESSAGES[l].label.idleHangupSec,
    "advanced.maxDurationMin": (l) => DEV_MESSAGES[l].label.maxDurationMin,
    "advanced.languageHint": (l) => ADMIN_MESSAGES[l].languageHint,
    "advanced.fillers": (l) => ADMIN_MESSAGES[l].fillers,
    "advanced.speakingStyle": (l) => ADMIN_MESSAGES[l].speakingStyle,
    voiceId: (l) => VOICE_MODULE_MESSAGES[l].voiceLabel,
    "language.preferred": (l) => VOICE_MODULE_MESSAGES[l].languageLabel,
    engine: (l) => VOICE_MODULE_MESSAGES[l].engineLabel,
  };
  const quotes = (s: string) => [...s.matchAll(/«\s*([^»]+?)\s*»|“([^”]+)”/g)].map((m) => (m[1] ?? m[2]).trim());
  const quoteProblems = (map: Record<string, Record<string, string>>): string[] => {
    const out: string[] = [];
    for (const [id, row] of Object.entries(map))
      for (const l of LOCALES)
        for (const q of quotes(row[l])) {
          const label = LABEL_OF[id]?.(l);
          if (label !== q) out.push(`${id}.${l}: quotes « ${q} », the control reads « ${label ?? "<no control label>"} »`);
        }
    return out;
  };
  await test("each sentence's QUOTED label = that control's label in that language (presence: a wrong quote → RED)", () => {
    assert.deepEqual(quoteProblems(VOICE_FIELD_SENTENCES), []);
    const quoted = Object.values(VOICE_FIELD_SENTENCES).flatMap((r) => LOCALES.flatMap((l) => quotes(r[l])));
    assert.ok(quoted.length >= 12, `the sensor reads the quotes (${quoted.length}: 4 controls × 3 locales)`);
    const planted = { ...VOICE_FIELD_SENTENCES, bargeIn: { ...VOICE_FIELD_SENTENCES.bargeIn, fr: "Le réglage « Couper la parole » n'a pas pu être enregistré." } };
    assert.equal(quoteProblems(planted).length, 1, "a planted wrong quote is RED");
  });

  // ── 3. Placement (pure) ───────────────────────────────────────────────────────────────────────────────────────
  const RX = receptionModuleProps({ value: CLIENT_DEFAULT_VOICE as ClientVoice, isAdmin: false, developerMode: false, showPace: true });
  await test("placement: on-screen control → placed; unknown / no control / off screen → the site's generic", () => {
    const screen = { ...RX };
    assert.deepEqual(fe.fieldErrorPlacement(["patience", "voiceId", "pace"], screen), { placed: ["patience", "voiceId", "pace"], unplaced: [] });
    // engine row off on reception (a tenant: no described fields), developer panel closed to a tenant, unknown.
    assert.deepEqual(fe.fieldErrorPlacement(["engine", "advanced.minInterruptionMs", UNKNOWN_FIELD, "advanced", "profile"], screen), {
      placed: [],
      unplaced: ["engine", "advanced.minInterruptionMs", UNKNOWN_FIELD, "advanced", "profile"],
    });
    assert.deepEqual(fe.fieldErrorPlacement(["voiceId", "voiceId", UNKNOWN_FIELD], screen), { placed: ["voiceId"], unplaced: [UNKNOWN_FIELD] }, "duplicates dropped, mixed");
    // A described admin field carrying the neutral id (reception's engine block) places it.
    const adminScreen = { ...receptionModuleProps({ value: CLIENT_DEFAULT_VOICE as ClientVoice, isAdmin: true, developerMode: false, showPace: true }), adminFields: { fields: [{ type: "select" as const, id: "model", fieldId: "advanced.model", label: "M", value: "", options: [] }] } };
    assert.deepEqual(fe.fieldErrorPlacement(["advanced.model", "advanced.turnMode"], adminScreen), { placed: ["advanced.model"], unplaced: ["advanced.turnMode"] });
    // Plan: one entry per control, the first id wins (pace + style.speed share the slider).
    const plan = fe.planFieldErrors(["style.speed", "pace"], screen, "fr", "p");
    assert.deepEqual(Object.keys(plan), ["pace"]);
    assert.equal(plan.pace.text, VOICE_FIELD_SENTENCES["style.speed"].fr);
  });

  await test("an edit clears its own control's ids only; a shrinking list is not a new refusal", () => {
    const ids = ["patience", "voiceId", "style.speed"] as const;
    assert.deepEqual(fe.remainingFieldErrors(ids, { kind: "patience" }), ["voiceId", "style.speed"]);
    assert.deepEqual(fe.remainingFieldErrors(ids, { kind: "pace" }), ["patience", "voiceId"]);
    assert.equal(fe.remainingFieldErrors(ids, { kind: "keyTerms" }), ids, "nothing cleared → the same array");
    assert.equal(fe.isNewRefusal(undefined, ["voiceId"]), true);
    assert.equal(fe.isNewRefusal(["voiceId", "patience"], ["voiceId"]), false, "shrank: no re-focus");
    assert.equal(fe.isNewRefusal(["voiceId"], ["voiceId"]), true, "the same refusal again (a new save): re-focus");
    assert.equal(fe.isNewRefusal(["voiceId"], []), false);
  });

  await test("forceFocusRing: set once, cleared by input / change / click / blur, listeners removed", () => {
    for (const ev of ["input", "change", "click", "blur"]) {
      const el = doc.createElement("input");
      fe.forceFocusRing(el as never);
      assert.equal(el.getAttribute(fe.FORCE_RING_ATTR), "", `${ev}: set`);
      fire(el, ev);
      assert.equal(el.getAttribute(fe.FORCE_RING_ATTR), null, `${ev}: cleared`);
      el.setAttribute(fe.FORCE_RING_ATTR, "planted");
      fire(el, "input");
      assert.equal(el.getAttribute(fe.FORCE_RING_ATTR), "planted", `${ev}: the listeners went with the clear`);
    }
  });

  await test("the adapters map the wire through fieldIdOf: « voice.<id> », indexes, the tail; unlisted → unknown", () => {
    assert.deepEqual(receptionVoiceFieldErrors(400, { error: "invalid_voice_config", fields: ["voice.patience", "voice.keyTerms.3", "voice.zzz", "voice.patience"] }), ["patience", "keyTerms", UNKNOWN_FIELD]);
    assert.equal(receptionVoiceFieldErrors(409, { error: "invalid_voice_config", fields: ["voice.patience"] }), null, "not a 400");
    assert.equal(receptionVoiceFieldErrors(400, { error: "invalid_ai_disclosure_text" }), null, "not the voice refusal");
    assert.deepEqual(receptionVoiceFieldErrors(400, { error: "invalid_voice_config" }), [], "no fields → [] (the generic)");
    // The NEUTRAL wire maps precisely (what tenants receive).
    assert.deepEqual(neutralFieldIds(["voice.advanced.turnMode"]), ["advanced.turnMode"]);
    // An INTERNAL, supplier-named path (the admin case) has NO map on the client any more (#808's leak fix: the
    // supplier-path map is server-side only, lib/voice/field-ids-internal.ts): it reads back as its longest LISTED
    // prefix, the generic « advanced » sentence. Precision lost for admins, nothing leaked (VP: admins keep full detail).
    assert.deepEqual(neutralFieldIds(["voice.advanced.openaiTurnMode: Invalid option"]), ["advanced"]);
  });

  // ── 4. Reception, mounted ─────────────────────────────────────────────────────────────────────────────────────
  const settle = async () => {
    for (let k = 0; k < 12; k++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
  };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (url.startsWith("/api/dashboard/account")) return json({ developerMode: false });
    if (url === "/api/voice/samples") return json({ samples: [], admin: { engines: {} } });
    return json({}, 404);
  }) as typeof fetch;

  type Mounted = { container: FakeElement; unmount(): Promise<void>; setErrors(ids: readonly string[]): Promise<void>; unplaced: string[][]; changes: Array<readonly string[]> };
  async function mountReception(initial: readonly string[]): Promise<Mounted> {
    __resetSamples();
    __resetDeveloperModeStore();
    const unplaced: string[][] = [];
    const changes: Array<readonly string[]> = [];
    let setOuter: (ids: readonly string[]) => void = () => {};
    function Host() {
      const [v, setV] = useState(CLIENT_DEFAULT_VOICE as ClientVoice);
      const [ids, setIds] = useState<readonly string[]>(initial);
      setOuter = setIds;
      return h(ReceptionVoiceModule, {
        value: v,
        onChange: setV,
        isAdmin: false,
        fieldErrors: ids,
        onFieldErrorsChange: (next: readonly string[]) => {
          changes.push(next);
          setIds(next);
        },
        onUnplacedFieldErrors: (u: string[]) => unplaced.push(u),
        startTest: async () => {
          throw new Error("mock: no transport");
        },
      });
    }
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container as never);
    await act(async () => {
      root.render(h(NextIntlClientProvider as never, { locale: "fr", messages, timeZone: "UTC" } as never, h(Host)));
    });
    await settle();
    return {
      container,
      unplaced,
      changes,
      setErrors: async (ids) => {
        await act(async () => setOuter(ids));
        await settle();
      },
      unmount: async () => {
        await act(async () => root.unmount());
        container.parentNode?.removeChild(container);
      },
    };
  }
  const invalid = (c: FakeElement) => c.querySelectorAll('[aria-invalid="true"]');
  const errorLine = (c: FakeElement, id: string) => c.querySelector(`[data-vm-field-error="${id}"]`);
  const live = (c: FakeElement) => c.querySelector("[data-vm-field-errors-live]")?.textContent ?? "";

  await test("reception: a 400 naming « patience » → the slider is invalid, described by its sentence, focused, its disclosure open, announced", async () => {
    doc.activeElement = null;
    const m = await mountReception(receptionVoiceFieldErrors(400, { error: "invalid_voice_config", fields: ["voice.patience: Number must be less than or equal to 5"] })!);
    const bad = invalid(m.container);
    assert.equal(bad.length, 1, "exactly one control in error");
    const slider = bad[0];
    assert.equal(slider.getAttribute("type"), "range");
    const line = errorLine(m.container, "patience")!;
    assert.ok(line, "the sentence is on the control");
    assert.equal(line.textContent, VOICE_FIELD_SENTENCES.patience.fr);
    assert.ok((slider.getAttribute("aria-describedby") ?? "").split(" ").includes(line.getAttribute("id")!), "aria-describedby → the sentence");
    assert.equal(doc.activeElement, slider, "the focus is on the first control in error");
    // VP 17/12: visible without :focus-visible: the error border attribute + the FORCED ring, set by the move.
    assert.equal(slider.getAttribute("data-vm-invalid"), "", "data-vm-invalid (the danger border)");
    assert.equal(slider.getAttribute("data-vm-force-ring"), "", "data-vm-force-ring set on the refusal's focus move");
    assert.equal(m.container.querySelector('[data-vm-disclosure="more"]')!.querySelector("button")!.getAttribute("aria-expanded"), "true", "« Plus de réglages » opened");
    assert.equal(live(m.container), VOICE_FIELD_SENTENCES.patience.fr, "announced once (polite)");
    assert.equal(m.container.querySelector("[data-vm-field-errors-live]")!.getAttribute("aria-live"), "polite");
    assert.deepEqual(m.unplaced.at(-1), [], "nothing for the generic sentence");
    // The owner moves the slider: its error clears (the form keeps the rest, here none).
    (slider as unknown as { value: string }).value = "3";
    await act(async () => fire(slider, "input"));
    await settle();
    assert.deepEqual(m.changes.at(-1), [], "the edit cleared patience");
    assert.equal(invalid(m.container).length, 0);
    assert.equal(slider.getAttribute("data-vm-force-ring"), null, "the forced ring cleared by the control's input");
    assert.equal(slider.getAttribute("data-vm-invalid"), null, "the error border gone with the error");
    assert.deepEqual(DOM_ERRORS.splice(0).map(String), []);
    await m.unmount();
  });

  await test("reception: an UNKNOWN id → no control in error, the form's generic sentence (unplaced)", async () => {
    const m = await mountReception(receptionVoiceFieldErrors(400, { error: "invalid_voice_config", fields: ["voice.zzz"] })!);
    assert.equal(invalid(m.container).length, 0);
    assert.deepEqual(m.unplaced.at(-1), [UNKNOWN_FIELD], "→ DashboardConfig.errVoiceSave");
    // config-form: unplaced → errVoiceSave where it shows it today (its dock error).
    const form = readFileSync(join(ROOT, "app/[locale]/dashboard/config-form.tsx"), "utf8");
    assert.match(form, /onUnplacedFieldErrors=\{\(unplaced\) => setError\(unplaced\.length > 0 \? t\("errVoiceSave"\) : null\)\}/);
    await m.unmount();
  });

  await test("reception: a MIXED list (voice + unknown) → the cards' group invalid + its sentence + focus on the selected card, AND the generic", async () => {
    doc.activeElement = null;
    const m = await mountReception(["voiceId", UNKNOWN_FIELD]);
    const bad = invalid(m.container);
    assert.equal(bad.length, 1);
    assert.equal(bad[0].getAttribute("role"), "radiogroup");
    assert.equal(errorLine(m.container, "voiceId")!.textContent, VOICE_FIELD_SENTENCES.voiceId.fr);
    const focused = doc.activeElement as FakeElement | null;
    assert.ok(focused && focused.getAttribute("role") === "radio" && focused.getAttribute("tabindex") === "0", "the group's tab stop has the focus");
    assert.equal(bad[0].getAttribute("data-vm-invalid"), "", "the cards' group carries the danger border");
    assert.equal(focused!.getAttribute("data-vm-force-ring"), "", "the focused card radio carries the forced ring");
    await act(async () => fire(focused!, "blur"));
    assert.equal(focused!.getAttribute("data-vm-force-ring"), null, "blur clears the forced ring");
    assert.equal(bad[0].getAttribute("data-vm-invalid"), "", "…the error border stays while the error stands");
    assert.deepEqual(m.unplaced.at(-1), [UNKNOWN_FIELD]);
    // A list that only SHRANK (the unknown dropped by the form) neither re-focuses nor re-announces.
    doc.activeElement = null;
    await m.setErrors(["voiceId"]);
    assert.equal(doc.activeElement, null, "no re-focus on a shrink");
    // A NEW refusal (a new save) does.
    await m.setErrors(["voiceId"]);
    assert.ok(doc.activeElement, "a new refusal re-focuses");
    await m.unmount();
  });

  // ── 5. Vox ────────────────────────────────────────────────────────────────────────────────────────────────────
  const VIEW: BrowserVoiceView = {
    profile: { voiceId: "liat" },
    engineTag: "mock-tag",
    ifMatch: "0000000000000001",
    display: {
      controls: [{ key: "speed", inTest: false, stop: 2, isDefault: true, fromPreset: false }],
      languages: [
        { code: "fr", isDefault: true },
        { code: "en", isDefault: false },
      ],
    },
  } as unknown as BrowserVoiceView;
  const CHOICE = { current: "liat", options: [{ slug: "liat", label: "Liat", gender: "f" as const, recommended: true }, { slug: "noam", label: "Noam", gender: "m" as const, recommended: true }] };
  const voxState = () => ({ view: VIEW, draft: draftFromView(VIEW, "liat"), status: null }) as import("../../components/voice-module-adapters/vox").VoiceStyleState;
  const voxProps = (s: ReturnType<typeof voxState>) => vox.voxModuleProps(s, CHOICE, {}, { admin: false, micTest: false, labels: { autoEngine: "AUTO", language: (c) => `LANG-${c}` } });
  const io400 = (fields: unknown) => ({
    saveVoice: async () => ({ status: 400, body: { error: "invalid_profile", fields } }),
    fetchVoiceView: async () => ({ status: 500, body: null }),
  });

  await test("vox: the PATCH's 400 fields → neutral ids in the state; a 400 with none → no fields (the generic)", async () => {
    const out = await runVoiceSave(io400(["voice.style.speed", "voice.zzz"]), "c1", { profile: {}, engineTag: "t", ifMatch: "i" } as never);
    assert.deepEqual(out.kind === "refused" && out.fields, ["voice.style.speed", "voice.zzz"], "the wire list, as sent (never shown)");
    const s = vox.stateAfterSave(voxState(), out);
    assert.deepEqual(s.status, { kind: "error", sentence: { kind: "error", key: "invalid" }, fields: ["style.speed", UNKNOWN_FIELD] });
    const none = vox.stateAfterSave(voxState(), await runVoiceSave(io400(undefined), "c1", { profile: {}, engineTag: "t", ifMatch: "i" } as never));
    assert.deepEqual(none.status, { kind: "error", sentence: { kind: "error", key: "invalid" } });
  });

  await test("vox: the status line keeps the generic only when an id is unplaced (all placed → none; unknown / mixed → shown)", () => {
    const p = voxProps(voxState());
    const err = (fields?: string[]) => ({ kind: "error" as const, sentence: { kind: "error" as const, key: "invalid" as const }, ...(fields ? { fields } : {}) });
    assert.equal(vox.voxStatusLine(err(["style.speed"]), p), null, "all on their controls");
    assert.equal(vox.voxStatusLine(err(["style.speed", UNKNOWN_FIELD]), p), "error", "mixed → both");
    assert.equal(vox.voxStatusLine(err([UNKNOWN_FIELD]), p), "error", "unknown → the generic");
    assert.equal(vox.voxStatusLine(err(["patience"]), p), "error", "a control vox does not show → the generic");
    assert.equal(vox.voxStatusLine(err(), p), "error", "no fields → the generic, as today");
    const section = readFileSync(join(ROOT, "components/voice-module-adapters/VoxVoiceSection.tsx"), "utf8");
    assert.match(section, /voxStatusLine\(status, data\)/, "VoxVoiceSection words its status line through it");
    assert.match(section, /fieldErrors\.length \? \{ fieldErrors \} : \{\}/, "…and hands the ids to the module");
  });

  async function mountModule(props: Omit<VoiceModuleProps, "onChange" | "locale">, locale: "fr" | "en" | "he" = "fr") {
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container as never);
    await act(async () => root.render(h(VoiceModule, { locale, onChange: () => {}, ...props } as VoiceModuleProps)));
    await settle();
    return {
      container,
      unmount: async () => {
        await act(async () => root.unmount());
        container.parentNode?.removeChild(container);
      },
    };
  }

  await test("vox: « style.speed » → the pace slider invalid + its sentence + focus (he: the module's Hebrew)", async () => {
    doc.activeElement = null;
    const s = vox.stateAfterSave(voxState(), await runVoiceSave(io400(["voice.style.speed"]), "c1", { profile: {}, engineTag: "t", ifMatch: "i" } as never));
    const p = voxProps(s);
    const m = await mountModule({ ...p, fieldErrors: s.status?.kind === "error" ? s.status.fields : [] }, "he");
    const bad = invalid(m.container);
    assert.equal(bad.length, 1);
    assert.equal(bad[0].getAttribute("type"), "range");
    assert.equal(errorLine(m.container, "style.speed")!.textContent, VOICE_FIELD_SENTENCES["style.speed"].he);
    assert.equal(doc.activeElement, bad[0]);
    await m.unmount();
  });

  // ── 6. « Écouter » that cannot load ───────────────────────────────────────────────────────────────────────────
  await test("« Écouter »: a sample that can't load → one line naming the voice, tied to its button; the next click clears it", async () => {
    const g = globalThis as unknown as { Audio: unknown };
    const prevAudio = g.Audio;
    for (const mode of ["refused", "error"] as const) {
      class FailingAudio {
        src: string;
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        playbackRate = 1;
        defaultPlaybackRate = 1;
        preservesPitch = true;
        constructor(src: string) {
          this.src = src;
        }
        play() {
          if (mode === "error") {
            setTimeout(() => this.onerror?.(), 0);
            return new Promise<void>(() => {});
          }
          return Promise.reject(new Error("NotSupportedError"));
        }
        pause() {}
      }
      g.Audio = FailingAudio;
      const container = doc.createElement("div");
      doc.body.appendChild(container);
      const root = createRoot(container as never);
      const voices = [{ id: "liat", name: "Liat", gender: "female" as const, sampleUrl: "/mock/samples/liat.mp3", featured: true }];
      const value = { engineId: null, language: null, voiceId: "liat", preset: null, pace: 2, scales: {} };
      // With Q2a's one-language line on screen too: the toggle is described by BOTH (one space-separated list).
      await act(async () => root.render(h(VoiceCards, { locale: "fr", voices, value, onChange: () => {}, sampleLanguage: "he" })));
      assert.equal(container.querySelector("[data-voice-listen-failed]"), null, "nothing before a click");
      const button = container.querySelector('[data-voice-listen="liat"]')!;
      await act(async () => fire(button, "click"));
      await settle();
      const line = container.querySelector('[data-voice-listen-failed="liat"]');
      assert.ok(line, `${mode}: the reason line shows`);
      assert.equal(line!.textContent, VOICE_MODULE_MESSAGES.fr.listenFailed.replace("{name}", "Liat"));
      assert.equal(line!.getAttribute("role"), "status");
      assert.ok((button.getAttribute("aria-describedby") ?? "").split(" ").includes(line!.getAttribute("id")!), "tied to its « Écouter »");
      const langLine = container.querySelector("[data-voice-sample-language]")!;
      assert.deepEqual((button.getAttribute("aria-describedby") ?? "").split(" "), [langLine.getAttribute("id"), line!.getAttribute("id")], "the language line AND the failure, one list");
      assert.equal(button.getAttribute("data-state"), "idle", "not shown as playing (Q2a's toggle state)");
      // A new click clears the line (then fails again, here).
      g.Audio = class {
        src = "";
        onended = null;
        onerror = null;
        play() {
          return new Promise<void>(() => {});
        }
        pause() {}
      };
      await act(async () => fire(button, "click"));
      await settle();
      assert.equal(container.querySelector("[data-voice-listen-failed]"), null, `${mode}: the next click clears it`);
      await act(async () => root.unmount());
      container.parentNode?.removeChild(container);
    }
    g.Audio = prevAudio;
    for (const l of LOCALES) assert.ok(VOICE_MODULE_MESSAGES[l].listenFailed.includes("{name}"), `${l}: names the voice`);
  });

  // ── 7. The equivalent voice: vox only (reception can't reach the « language » case) ──
  await test("the equivalent voice: vox words it with the module's sentence; reception emits NO voice note (no reachable language case)", () => {
    // Reception's language guard serves an OpenAI voice ON the stored voiceId (an OpenAI name), which its choice always
    // offers, so « the saved voice not offered for the call's language » never happens there (see the Q2 report).
    const choice = { current: "voice-101", options: [{ id: "voice-101", gender: "f" as const, recommended: true }] };
    const rx = receptionModuleProps({ value: { ...(CLIENT_DEFAULT_VOICE as ClientVoice), voiceId: "mock-not-offered" }, isAdmin: false, developerMode: false, showPace: true, choice });
    assert.equal((rx as { voiceNote?: unknown }).voiceNote, undefined, "reception: no voice note");
    const s = voxState();
    const vx = voxProps({ ...s, draft: { ...s.draft, voiceNote: "closest" } });
    assert.equal(vx.voiceNote, "closestLanguage");
    for (const l of LOCALES) {
      const html = renderToStaticMarkup(h(VoiceModule, { locale: l, onChange: () => {}, ...vx } as VoiceModuleProps));
      const line = /data-voice-note="[^"]*"[^>]*>([^<]*)</.exec(html)?.[1]?.replace(/&#x27;/g, "'");
      assert.ok(line && (line === VOICE_MODULE_MESSAGES[l].closestLanguage || line === VOICE_MODULE_MESSAGES[l].closestLanguageNoSample), `${l}: vox shows the module's sentence (${line})`);
    }
  });

  console.log(`voice-module-field-errors: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
