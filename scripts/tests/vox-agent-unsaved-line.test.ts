// The agent page's ONE save bar (VP 16/12), driven as a behaviour: AgentEditor
// (its voice handle state) and components/vox/voice-dirty.ts (the report
// effect) run on the hook driver (scripts/tests/lib/react-hook-driver.ts:
// useState slots survive between renders, useEffect is recorded and run by the
// test as a mount). « Voix et style » (VoxVoiceSection, the ONE voice module)
// has no save button: it reports { dirty, canSave, busy, save } and the
// editor's bar saves the agent AND the voice. (It replaces the header's
// « unsaved voice » line: the mic left the header for the module.)
//   - nothing reported / a clean voice → no marker, the bar disabled;
//   - a dirty voice with a body → the marker, the bar enabled;
//   - a dirty voice with NO body (a language without a voice) → the marker, the bar disabled;
//   - a voice save in flight → « Enregistrement… », the bar disabled;
//   - the section going away → back to clean;
//   - mutants: the report never delivered / always dirty → each RED.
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
  const { driver } = await import("./lib/react-hook-driver-state");
  const { AgentEditor } = await import("../../components/vox/AgentEditor");
  const { voxMessages } = await import("../../components/vox/i18n");
  const { ToastProvider } = await import("../../components/vox/Toast");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { useReportVoiceSave } = await import("../../components/vox/voice-dirty");
  type VoiceSaveHandle = import("../../components/vox/voice-dirty").VoiceSaveHandle;
  type VoxAgent = import("../../components/vox/agents").VoxAgent;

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
  const save = async () => null;
  const voice = (o: Partial<VoiceSaveHandle>): VoiceSaveHandle => ({ dirty: false, canSave: false, busy: false, answer: null, section: {}, saves: 0, save, ...o });
  // The section as the editor sees it: only its report (the module itself is the module agents').
  const Section = ({ handle }: { handle: VoiceSaveHandle }) => {
    useReportVoiceSave(handle);
    return h("div", { "data-voice-style": "" });
  };
  const AlwaysDirty = () => {
    useReportVoiceSave(voice({ dirty: true, canSave: true }));
    return null;
  };
  type Mutant = "none" | "always" | "never";
  const page = (handle: VoiceSaveHandle | null, mutant: Mutant) => {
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
              voiceStyle: h("div", null, handle ? h(Section, { handle }) : null, mutant === "always" ? h(AlwaysDirty) : null),
            }),
          ),
        ),
      ),
    );
  };
  type Bar = { marker: boolean; enabled: boolean; saving: boolean };
  const barOf = (html: string): Bar => {
    const btn = /<button[^>]*data-save-all=""[^>]*>([\s\S]*?)<\/button>/.exec(html);
    assert.ok(btn, "the ONE bar's button renders");
    assert.doesNotMatch(btn[0], /\sdisabled=""/, "never `disabled`: the keyboard's focus would be lost while it saves");
    return { marker: html.includes("data-unsaved"), enabled: !/\saria-disabled="true"/.test(btn[0]), saving: btn[1].includes("Enregistrement") };
  };
  const STEPS: [string, VoiceSaveHandle | null, Bar][] = [
    ["no voice section", null, { marker: false, enabled: false, saving: false }],
    ["a clean voice", voice({}), { marker: false, enabled: false, saving: false }],
    ["a dirty voice with a body", voice({ dirty: true, canSave: true }), { marker: true, enabled: true, saving: false }],
    ["a dirty voice, nothing savable", voice({ dirty: true, canSave: false }), { marker: true, enabled: false, saving: false }],
    ["a voice save in flight", voice({ dirty: true, canSave: true, busy: true }), { marker: false, enabled: false, saving: true }],
    ["saved again (clean)", voice({}), { marker: false, enabled: false, saving: false }],
  ];

  const g = globalThis as { window?: unknown };
  const STUB_WINDOW = { addEventListener() {}, removeEventListener() {} };
  /** One mounted editor through the steps; `mutant` bends the drive. Returns each step whose bar is wrong. */
  const wrongSteps = (mutant: Mutant): string[] => {
    driver.store = [];
    driver.effects = [];
    g.window = STUB_WINDOW;
    const wrong: string[] = [];
    try {
      for (const [name, handle, want] of STEPS) {
        driver.effects = [];
        page(handle, mutant);
        if (mutant !== "never") for (const e of driver.effects) e();
        driver.effects = [];
        const got = barOf(page(handle, mutant));
        if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${name}: ${JSON.stringify(got)}`);
        // The bar sits AFTER « Voix et style » (one bar under both panels).
        const html = page(handle, mutant);
        if (handle && html.indexOf("data-save-bar") < html.indexOf("data-voice-style")) wrong.push(`${name}: the bar is above the voice`);
      }
    } finally {
      driver.store = null;
      driver.effects = null;
      delete g.window;
    }
    return wrong;
  };

  assert.deepEqual(wrongSteps("none"), [], "clean → none, disabled; dirty with a body → marker, enabled; no body → marker, disabled; busy → saving");
  console.log("  ✓ the ONE bar: the voice's dirty / canSave / busy drive the marker and the button; the bar sits under « Voix et style »");
  assert.ok(wrongSteps("always").length >= 3, "mutant: a reporter always dirty → the clean steps go RED");
  assert.ok(wrongSteps("never").some((w) => w.startsWith("a dirty voice with a body")), "mutant: the report never delivered → RED");
  console.log("  ✓ mutants: the voice always dirty / never reported → RED");
  console.log("vox-agent-unsaved-line: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
