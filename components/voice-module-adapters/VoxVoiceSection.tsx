"use client";
// Vox's « Voix et style » on the agent page (/compte/agents/[id]): the ONE voice module mounted whole, over vox's
// own data and save. It replaces components/vox/VoiceStyleBlock.tsx (deleted): the same state (./vox.ts, moved
// unchanged), the same PATCH through the injectable client (components/vox/voice-style-client.ts: ifMatch, the
// 409's saved view, every sentence unchanged), the same leave warning.
// NO save button here (VP 16/12): the section reports { dirty, canSave, busy, save } to the agent editor's bar
// (components/vox/voice-dirty.ts), and that ONE bar saves the agent and the voice. « Enregistrer la voix » is gone.
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import type { VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale, VoiceModuleProps, VoiceTestSession } from "@/components/voice-module/types";
import type { BrowserVoiceView } from "@/lib/voice/connector-voice-view";
import type { VoiceSampleUrls } from "@/lib/voice/connector-voice-samples";

import { useLeaveWarning } from "@/components/vox/leave-warning";
import { useReportVoiceSave } from "@/components/vox/voice-dirty";
import { sentenceKey, voiceStyleIO, type VoiceRouteTarget, type VoiceStyleIO } from "@/components/vox/voice-style-client";
import type { VoxVoiceChoice } from "@/components/vox/voices";

import { initialPick, saveVoxVoice, stateDirty, stateForView, voxApply, voxModuleProps, voxNoteKeys, voxSaveBody, type VoiceStyleState } from "./vox";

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
  /** The page's mic rule (VOX_MIC_TEST=on, the tenant's own session): the mic card shows only with `startTest` too. */
  micTest?: boolean;
  /** The mic test's transport (the mic adapter's; absent = no mic card). */
  startTest?: () => Promise<VoiceTestSession>;
  /** M3: VOX_ENGINE_CHOICE=on and the view carries the engine choice: the engine row. Absent = none. */
  engineChoiceOn?: true;
};

/**
 * TODO(integrator): components/voice-module/VoiceModule.tsx does not exist on this branch's base yet. Replace this
 * body with `return <VoiceModule {...props} />` (import { VoiceModule } from "@/components/voice-module/VoiceModule").
 */
function VoiceModuleMount(props: VoiceModuleProps): ReactNode {
  void props;
  return null;
}

export function VoxVoiceSection({ locale, connectorId, target, view: initialView, voiceChoice, samples, write, io, micTest = false, startTest, engineChoiceOn }: VoxVoiceSectionProps) {
  const t = useTranslations("Vox");
  const targetKey = target.viewer === "admin" ? `admin:${target.userId}` : "tenant";
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the target is keyed by its value
  const client = useMemo(() => io ?? voiceStyleIO(target), [io, targetKey]);
  const [state, setState] = useState<VoiceStyleState>(() => stateForView(initialView, initialPick(voiceChoice), engineChoiceOn === true));
  // The controls edited since the last saved (or reset) view: the body keeps only theirs (v2 rule).
  const [edits, setEdits] = useState<VoiceModuleEdit[]>([]);
  const [busy, setBusy] = useState(false);
  const dirty = write && stateDirty(state);
  const canSave = write && voxSaveBody(state, state.draft, edits) !== null;

  useLeaveWarning(dirty);

  // The bar calls the latest state's save (a ref: the handle stays the same function between renders).
  const latest = useRef({ state, edits, busy });
  latest.current = { state, edits, busy };
  const save = useCallback(async () => {
    const cur = latest.current;
    if (cur.busy) return;
    setBusy(true);
    setState((s) => ({ ...s, status: null }));
    const next = await saveVoxVoice(cur.state, cur.edits, { io: client, connectorId });
    setBusy(false);
    if (!next) return;
    setState(next);
    // A new saved view (200, or a 409's): the draft was rebuilt from it, so no edit is pending any more.
    if (next.view !== cur.state.view) setEdits([]);
  }, [client, connectorId]);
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
  // The block's lines after a language / engine change (the module has no slot for them yet: drawn under it).
  const notes = voxNoteKeys(state, samples);

  return (
    <div className="vx-acct-voice" data-voice-style>
      <VoiceModuleMount
        locale={locale}
        capabilities={data.capabilities}
        voices={data.voices}
        {...(data.engines ? { engines: data.engines } : {})}
        {...(data.languages ? { languages: data.languages } : {})}
        value={data.value}
        onChange={onChange}
        {...(data.capabilities.micTest && startTest ? { startTest } : {})}
        disabled={!write || busy}
      />
      {notes.language ? (
        <p className="vx-note" data-language-note="choose">
          {t(notes.language)}
        </p>
      ) : null}
      {notes.voice ? (
        <p className="vx-note" data-voice-note={state.draft.voiceNote ?? ""}>
          {t(notes.voice)}
        </p>
      ) : null}
      <p className={status?.kind === "error" ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" data-voice-status={status ? (status.kind === "saved" ? "saved" : sentenceKey(status.sentence)) : ""}>
        {status?.kind === "saved" ? t("account.voiceStyle.saved") : status?.kind === "error" ? t(sentenceKey(status.sentence)) : ""}
      </p>
    </div>
  );
}
