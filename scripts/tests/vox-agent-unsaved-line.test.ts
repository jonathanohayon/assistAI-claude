// The header's unsaved-voice line (PR 4b, VP 14/12), driven as a behaviour:
// AgentEditor (its voiceDirty state) and components/vox/voice-dirty.ts (the
// report effect) run on the hook driver (scripts/tests/lib/react-hook-driver.ts:
// useState slots survive between renders, useEffect is recorded and run by the
// test as a mount), with the REAL « Voix et style » view inside the editor.
// (Node caches "react"'s resolution per directory, so every components/vox
// file the editor renders is driven too: the effects run against a stub
// window with the two listener methods the leave warning uses.)
//   - saved == draft → no line;
//   - a voice pick, a style edit (warmth), a pace edit (speed) → the line;
//   - a save (the answer's view) → gone;
//   - mutants: the line always shown, never shown → each RED.
// Mock data only (+33 1 99 00 placeholder, agent.example.test), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-agent-unsaved-line.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import { join } from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// "react" as the driven files see it.
const DRIVER = join(__dirname, "lib", "react-hook-driver.ts");
const DRIVEN = [join("components", "vox", "AgentEditor.tsx"), join("components", "vox", "voice-dirty.ts")];
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveNext = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const parent = rest[0] as { filename?: string } | undefined;
  if (req === "react" && DRIVEN.some((f) => parent?.filename?.endsWith(f))) return DRIVER;
  return resolveNext.call(this, req, ...rest);
};

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

async function main() {
  const { DEFAULT_VOICE_V2, parseVoiceV2 } = await import("tamara-voice");
  const { scaleState, styleControls } = await import("tamara-voice/ui-core/voice-style");
  const { driver } = await import("./lib/react-hook-driver-state");
  const { AgentEditor } = await import("../../components/vox/AgentEditor");
  const { voxMessages } = await import("../../components/vox/i18n");
  const { ToastProvider } = await import("../../components/vox/Toast");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { draftFromView, editDraftScale, pickVoice } = await import("../../components/vox/voice-style-draft");
  const { useReportVoiceDirty } = await import("../../components/vox/voice-dirty");
  const { initialPick, stateAfterSave, VoiceStyleBlockView } = await import("../../components/vox/VoiceStyleBlock");
  const { tenantVoiceProfile, toBrowserView } = await import("../../lib/voice/connector-voice-view");
  type VoiceStyleState = import("../../components/vox/VoiceStyleBlock").VoiceStyleState;
  type VoxAgent = import("../../components/vox/agents").VoxAgent;

  // A saved OpenAI voice (speed 3, warmth 4), the browser view the block receives (speed = the pace, warmth = a style).
  const parsed = parseVoiceV2({ ...DEFAULT_VOICE_V2, engine: "openai", style: { speed: 3, warmth: 4 } });
  assert.ok(parsed.ok);
  const voice = parsed.value;
  // Warmth opened to tenants (as the admin can open a style), so a STYLE edit is one a customer can make.
  const controls = styleControls("openai", "tenant", { openai: ["warmth"] }).flatMap((c) => {
    const s = scaleState(voice, c.key);
    return s ? [{ key: c.key, inTest: c.inTest, stop: s.stop, isDefault: s.isDefault, fromPreset: s.fromPreset }] : [];
  });
  const view = toBrowserView({
    profile: tenantVoiceProfile(voice),
    engine: "openai",
    model: "mock-model-1",
    ifMatch: "0000000000000001",
    display: { controls, languages: [{ code: "fr", isDefault: true }] },
  });
  const choice = {
    current: "voice-101",
    options: [
      { id: "voice-101", number: 1, gender: "f" as const, recommended: true },
      { id: "voice-102", number: 2, gender: "m" as const, recommended: true },
    ],
  };
  const saved: VoiceStyleState = { view, draft: draftFromView(view, initialPick(choice)), status: null };
  const edit = (f: (d: VoiceStyleState["draft"]) => VoiceStyleState["draft"]): VoiceStyleState => ({ ...saved, draft: f(saved.draft) });
  const STEPS: [string, VoiceStyleState, boolean][] = [
    ["saved == draft", saved, false],
    ["a voice pick", edit((d) => pickVoice(d, "voice-102")), true],
    ["a style edit (warmth)", edit((d) => editDraftScale(view, d, "warmth", 0)), true],
    ["a pace edit (speed)", edit((d) => editDraftScale(view, d, "speed", 0)), true],
    ["after a save (the answer's view)", stateAfterSave(edit((d) => editDraftScale(view, d, "speed", 0)), { kind: "saved", view }), false],
  ];

  type Mutant = "none" | "always" | "never";
  const g = globalThis as { window?: unknown };
  const STUB_WINDOW = { addEventListener() {}, removeEventListener() {} };
  const AGENT: VoxAgent = {
    id: "22222222-2222-4222-8222-222222222222",
    name: "agent-mock",
    derived: false,
    number: "+33199000001",
    numberLine: "own",
    mainNumber: null,
    state: "online",
    pill: "online",
    setupLine: null,
    resume: false,
    unreachable: false,
    mode: "voice",
    enabled: true,
    secretSet: true,
    deletable: false,
    deleteReleasesNumber: false,
    lastCallAt: null,
    lastTestAt: null,
    lastTestOk: null,
  };
  // The "always" mutant: a second reporter that ignores the block's dirty flag (it says true, after the block).
  const AlwaysDirty = () => {
    useReportVoiceDirty(true);
    return null;
  };
  const page = (state: VoiceStyleState, mutant: Mutant) => {
    driver.cursor = 0;
    return renderToStaticMarkup(
      h(
        AppRouterContext.Provider,
        { value: ROUTER },
        h(
          VoxIntlProvider,
          { locale: "fr", messages: voxMessages("fr") },
          h(
            ToastProvider,
            null,
            h(AgentEditor, {
              locale: "fr",
              timeZone: "Europe/Paris",
              agent: AGENT,
              write: true,
              lastCallText: null,
              lastTestText: null,
              savedUrl: "https://agent.example.test/tamara",
              voiceChoice: null,
              micTest: h("div", { "data-vx-mic": "idle" }, "MIC-SLOT"),
              voiceStyle: h(
                "div",
                null,
                h(VoiceStyleBlockView, { state, voiceChoice: choice, samples: {}, playing: null, onListen() {}, write: true, busy: false, micTest: true, onDraft() {}, onSave() {} }),
                mutant === "always" ? h(AlwaysDirty) : null,
              ),
            }),
          ),
        ),
      ),
    );
  };
  const LINE = "data-mic-unsaved";
  const TEXT = "Des changements ne sont pas enregistrés";

  /** One mounted editor through the steps; `mutant` bends the drive. Returns each step whose line is wrong. */
  const wrongSteps = (mutant: Mutant): string[] => {
    driver.store = [];
    driver.effects = [];
    g.window = STUB_WINDOW;
    const wrong: string[] = [];
    try {
      for (const [name, state, want] of STEPS) {
        // A render (the effects it registers), then the effects as React would run them, then the next paint.
        driver.effects = [];
        page(state, mutant);
        // "never": the report is never delivered (its effects do not run).
        if (mutant !== "never") for (const e of driver.effects) e();
        driver.effects = [];
        const html = page(state, mutant);
        const shown = html.includes(LINE) && html.includes(TEXT);
        if (shown !== want) wrong.push(`${name}: line ${shown ? "shown" : "absent"}`);
        // The line sits in the header, beside the mic, never inside « Voix et style ».
        if (shown) {
          const at = html.indexOf(LINE);
          if (!(at > html.indexOf("data-agent-mic") && at < html.indexOf("data-voice-style"))) wrong.push(`${name}: the line is not in the header`);
        }
      }
    } finally {
      driver.store = null;
      driver.effects = null;
      delete g.window;
    }
    return wrong;
  };

  assert.deepEqual(wrongSteps("none"), [], "saved → none; voice / style / pace edit → the line; a save → gone");
  console.log("  ✓ the line: none when saved, shown after a voice pick / a style edit / a pace edit, gone after a save (in the header, beside the mic)");
  assert.deepEqual(wrongSteps("always"), ["saved == draft: line shown", "after a save (the answer's view): line shown"], "mutant: always shown");
  assert.deepEqual(wrongSteps("never"), ["a voice pick: line absent", "a style edit (warmth): line absent", "a pace edit (speed): line absent"], "mutant: never shown");
  console.log("  ✓ mutants: the line always shown / never shown → RED");
  console.log("vox-agent-unsaved-line: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
