"use client";
// Vox's « Voix et style » on the agent page (/compte/agents/[id]): the ONE voice module mounted whole, over vox's
// own data and save. It replaces components/vox/VoiceStyleBlock.tsx (deleted): the same state (./vox.ts, moved
// unchanged), the same PATCH through the injectable client (components/vox/voice-style-client.ts: ifMatch, the
// 409's saved view, every sentence unchanged), the same leave warning.
// NO save button here (VP 16/12): the section reports { dirty, canSave, busy, save } to the agent editor's bar
// (components/vox/voice-dirty.ts), and that ONE bar saves the agent and the voice. « Enregistrer la voix » is gone.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import type { VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale, VoiceTestSession } from "@/components/voice-module/types";
import { stopVoicePreview, VoiceModule } from "@/components/voice-module/VoiceModule";
import type { BrowserVoiceView } from "@/lib/voice/connector-voice-view";
import type { VoiceSampleUrls } from "@/lib/voice/connector-voice-samples";

import { optionText } from "@/components/vox/engine-choice";
import { useLeaveWarning } from "@/components/vox/leave-warning";
import { ListenToggle } from "@/components/vox/ListenToggle";
import { createListenSession, type ListenSession } from "@/components/vox/sample-player";
import { voxVoiceCurrent } from "@/components/vox/voice-label";
import { useReportVoiceSave } from "@/components/vox/voice-dirty";
import { sentenceKey, voiceStyleIO, type VoiceRouteTarget, type VoiceStyleIO } from "@/components/vox/voice-style-client";
import type { VoxVoiceChoice } from "@/components/vox/voices";

import { createVoxStartTest } from "./vox-test";
import { initialPick, saveVoxVoice, stateDirty, stateForView, voxApply, voxExtras, voxModuleProps, voxNoteKeys, voxSaveBody, type VoiceStyleState } from "./vox";

export type VoxVoiceSectionProps = {
  locale: VoiceModuleLocale;
  connectorId: string;
  /** The route the section reads / saves through: the tenant's, or the admin twin for an admin session. */
  target: VoiceRouteTarget;
  /** The server's view at render time (toBrowserView(view, "vox")). */
  view: BrowserVoiceView;
  /** The voices the cards list (the server's voiceChoice); null = the view's per-language lists only. */
  voiceChoice: VoxVoiceChoice | null;
  /** « Écouter »: per listed voice (by SLUG), per call language, its sample URL (the server's selection). */
  samples: VoiceSampleUrls;
  /** The session may write (the agent editor's own rule); false = every control disabled. */
  write: boolean;
  /** The I/O (tests inject fakes); default: same-origin fetch. */
  io?: VoiceStyleIO;
  /** The page's mic rule (VOX_MIC_TEST=on, the tenant's own session that may write): the module's mic card. */
  micTest?: boolean;
  /** The mic test's transport (tests inject one); default: the mic adapter's (./vox-test.ts, the live vox transport). */
  startTest?: () => Promise<VoiceTestSession>;
  /** M3: VOX_ENGINE_CHOICE=on and the view carries the engine choice: the engine row. Absent = none. */
  engineChoiceOn?: true;
};

/** What the mic sends as `profile`: {} = the SAVED voice and style (the route reads the stored voice), as the header's mic did. */
const SAVED_MIC_PROFILE = {};

export function VoxVoiceSection({ locale, connectorId, target, view: initialView, voiceChoice, samples, write, io, micTest = false, startTest: injectedStart, engineChoiceOn }: VoxVoiceSectionProps) {
  const t = useTranslations("Vox");
  const targetKey = target.viewer === "admin" ? `admin:${target.userId}` : "tenant";
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the target is keyed by its value
  const client = useMemo(() => io ?? voiceStyleIO(target), [io, targetKey]);
  // The mic: only with the page's rule (never opened wider); the transport is the mic adapter's.
  const startTest = useMemo(() => (micTest ? (injectedStart ?? createVoxStartTest({ connectorId, profile: SAVED_MIC_PROFILE })) : undefined), [micTest, injectedStart, connectorId]);
  const [state, setState] = useState<VoiceStyleState>(() => stateForView(initialView, initialPick(voiceChoice), engineChoiceOn === true));
  // The controls edited since the last saved (or reset) view: the body keeps only theirs (v2 rule).
  const [edits, setEdits] = useState<VoiceModuleEdit[]>([]);
  const [busy, setBusy] = useState(false);
  const dirty = write && stateDirty(state);
  const canSave = write && voxSaveBody(state, state.draft, edits) !== null;

  useLeaveWarning(dirty);

  // « Écouter » on the current voice outside the list (vox's own player, as the block had): one at a time, stopped on
  // a language change, on pagehide, on a save and when the section goes away.
  const [playing, setPlaying] = useState<string | null>(null);
  const session = useRef<ListenSession | null>(null);
  useEffect(() => {
    const s = createListenSession(window, (u) => new Audio(u), setPlaying);
    session.current = s;
    return () => s.dispose();
  }, []);
  useEffect(() => session.current?.stop(), [state.draft.language]);

  // The bar calls this state's save (a new handle whenever the state changes: the report follows it).
  const save = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setState((s) => ({ ...s, status: null }));
    // Playback stops FIRST (the module's cards and the outside voice), then the PATCH (saveVoxVoice's order).
    const next = await saveVoxVoice(state, edits, {
      io: client,
      connectorId,
      stopPlayback: () => {
        stopVoicePreview();
        session.current?.stop();
      },
    });
    setBusy(false);
    if (!next) return;
    setState(next);
    // A new saved view (200, or a 409's): the draft was rebuilt from it, so no edit is pending any more.
    if (next.view !== state.view) setEdits([]);
  }, [busy, state, edits, client, connectorId]);
  useReportVoiceSave({ dirty, canSave, busy, save });

  const data = voxModuleProps(state, voiceChoice, samples, {
    admin: target.viewer === "admin",
    micTest: micTest && !!startTest,
    labels: { autoEngine: t("account.engineSelect.auto"), language: (code) => t(`account.voiceStyle.languages.${code}`) },
  });
  const onChange = (next: VoiceModuleDraft, edit: VoiceModuleEdit) => {
    setState((s) => voxApply(s, next, edit));
    setEdits((list) => [...list, edit]);
  };
  const { status } = state;
  // The block's / EngineSelect's lines, in the module's slots, with today's words.
  const notes = voxNoteKeys(state, samples);
  const extras = voxExtras(state, voiceChoice, samples, micTest && !!startTest);
  const engineName = (chunks: ReactNode) => <span className="vx-acct-engine-name">{chunks}</span>;
  const engineNote =
    extras.engine && (extras.engine.adminPin || extras.engine.autoMeans || extras.engine.mismatch || notes.language) ? (
      // data-vx-engine-select: the bundle guard's cut-out (tenant-bundle-match.mjs), the ONE other place names render.
      <div className="vx-acct-voice__col" data-vx-engine-select="">
        {extras.engine.adminPin ? (
          <span className="vx-acct-engine-tag" data-engine-admin-only>
            {t("account.engineSelect.adminOnly")}
          </span>
        ) : null}
        {extras.engine.autoMeans ? (
          <p className="vx-note" data-engine-auto-means>
            {t.rich("account.engineSelect.autoMeans", { name: optionText(extras.engine.autoMeans), engine: engineName })}
          </p>
        ) : null}
        {extras.engine.mismatch ? (
          <p className="vx-note" data-engine-mismatch>
            {t.rich("account.engineSelect.storedMismatch", {
              language: t(`account.voiceStyle.languages.${extras.engine.mismatch.language}`),
              name: optionText(extras.engine.mismatch.served),
              engine: engineName,
            })}
          </p>
        ) : null}
        {notes.language ? (
          <p className="vx-note" data-language-note="choose">
            {t(notes.language)}
          </p>
        ) : null}
      </div>
    ) : null;
  const outside = extras.outside;
  const voiceNote =
    outside || notes.voice || extras.voiceHintKey ? (
      <div className="vx-acct-voice__col">
        {outside ? (
          <div className="vx-editor__line" data-voice-outside-row>
            <p className="vx-editor__value" data-voice-outside>
              {voxVoiceCurrent(t, outside.voice)}
            </p>
            <ListenToggle voice={outside.voice} control={{ url: outside.sampleUrl, playing: playing === outside.voice.slug, onListen: (url) => session.current?.toggle(outside.voice.slug, url) }} />
          </div>
        ) : null}
        {notes.voice ? (
          <p className="vx-note" data-voice-note={state.draft.voiceNote ?? ""}>
            {t(notes.voice)}
          </p>
        ) : null}
        {extras.voiceHintKey ? (
          <p className="vx-note" data-voice-hint>
            {t(extras.voiceHintKey)}
          </p>
        ) : null}
      </div>
    ) : null;
  // « en test » (an admin's view only: the server sends inTest controls to an admin): a tag per scale + the hint once.
  const scaleTags = Object.fromEntries(extras.inTest.map((k) => [k, t("account.voiceStyle.inTest")]));
  const inTestHint = extras.inTest.length ? (
    <p className="vx-note" data-in-test-hint>
      {t("account.voiceStyle.inTestHint")}
    </p>
  ) : null;

  return (
    <div className="vx-acct-voice" data-voice-style>
      <VoiceModule
        locale={locale}
        capabilities={data.capabilities}
        voices={data.voices}
        {...(data.engines ? { engines: data.engines } : {})}
        {...(data.languages ? { languages: data.languages } : {})}
        value={data.value}
        onChange={onChange}
        {...(data.capabilities.micTest && startTest ? { startTest } : {})}
        disabled={!write || busy}
        {...(extras.inTest.length ? { scaleTags } : {})}
        slots={{
          ...(engineNote ? { engineNote } : {}),
          ...(voiceNote ? { voiceNote } : {}),
          ...(inTestHint ? { moreSettings: inTestHint } : {}),
        }}
      />
      <p className={status?.kind === "error" ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" data-voice-status={status ? (status.kind === "saved" ? "saved" : sentenceKey(status.sentence)) : ""}>
        {status?.kind === "saved" ? t("account.voiceStyle.saved") : status?.kind === "error" ? t(sentenceKey(status.sentence)) : ""}
      </p>
    </div>
  );
}
