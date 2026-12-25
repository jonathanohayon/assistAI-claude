"use client";
// Vox's « Voix et style » on the agent page (/compte/agents/[id]): the ONE voice module mounted whole, over vox's
// own data and save. It replaces components/vox/VoiceStyleBlock.tsx (deleted): the same state (./vox.ts, moved
// unchanged), the same PATCH through the injectable client (components/vox/voice-style-client.ts: ifMatch, the
// 409's saved view, every sentence unchanged), the same leave warning.
// NO save button here (VP 16/12): the section reports { dirty, canSave, busy, save } to the agent editor's bar
// (components/vox/voice-dirty.ts), and that ONE bar saves the agent and the voice. « Enregistrer la voix » is gone.
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import type { VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale, VoiceTestAccountAction, VoiceTestSession } from "@/components/voice-module/types";
import { stopVoicePreview, VoiceModule } from "@/components/voice-module/VoiceModule";
import { remainingFieldErrors } from "@/components/voice-module/field-errors";
// Vox's CSS for the module, in this order after the module: its utilities (vox's own Tailwind build is prefix(vx)
// and never scans the module), then vox's token theme. Both scope themselves to data-voice-site="vox" below.
import "@/app/vox-site/voice-module-utilities.vox.css";
import "@/app/vox-site/voice-module-theme.vox.css";
import type { BrowserVoiceView } from "@/lib/voice/connector-voice-view";
import type { VoiceSampleUrls } from "@/lib/voice/connector-voice-samples";

import { useAnchorFocus } from "@/components/vox/anchor-focus";
import { useLeaveWarning } from "@/components/vox/leave-warning";
import { VOX_LIVE_TEST_ANCHOR } from "@/components/vox/routes";
import { SignInAgain } from "@/components/vox/SignInAgain";
import { forgetUnsaved, keepUnsaved, unsavedFor, voiceUnsavedOf } from "@/components/vox/unsaved-memory";
import { useReportVoiceSave, VoiceAgentRole, VoiceAnswerAtBar, type VoiceAnswer } from "@/components/vox/voice-dirty";
import { sentenceKey, voiceStyleIO, type VoiceRouteTarget, type VoiceStyleIO } from "@/components/vox/voice-style-client";
import type { VoxVoiceChoice } from "@/components/vox/voices";

import { createVoxStartTest } from "./vox-test";
import { voxDevFields, VOX_TEST_CARRIES } from "./vox-more";
import { TONE_IN_TEST } from "./vox-tone";
import { initialPick, lendsVoice, micProfileFor, saveVoxVoice, stateDirty, stateForView, voxAcceptsEdit, voxApply, voxModuleProps, voxSaveBody, voxStatusLine, type VoiceStyleState, type VoiceStyleStatus } from "./vox";

export type VoxVoiceSectionProps = {
  locale: VoiceModuleLocale;
  connectorId: string;
  /** The account the page was rendered for: what is typed and not saved is kept for it (unsaved-memory.ts); absent = not kept. */
  accountId?: string | null;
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
  /** The account's display zone: when a new mic test can start, after a day's limit. */
  timeZone?: string;
  /** The link of a mic test refused for the account's state (the page's server decides: plans or support). */
  testAccountAction?: VoiceTestAccountAction | null;
  /** The mic test's transport (tests inject one); default: the mic adapter's (./vox-test.ts, the live vox transport). */
  startTest?: (draft: VoiceModuleDraft) => Promise<VoiceTestSession>;
  /** M3: VOX_ENGINE_CHOICE=on and the view carries the engine choice: the engine row. Absent = none. */
  engineChoiceOn?: true;
};

/** What is kept of this section while the visitor is elsewhere in the app. */
type KeptVoice = { state: VoiceStyleState; edits: VoiceModuleEdit[] };

/** The last save's answer for the bar: its sentence only when it is not already on the refused controls. */
function voiceAnswer(status: VoiceStyleStatus, screen: Parameters<typeof voxStatusLine>[1]): VoiceAnswer | null {
  if (!status) return null;
  if (status.kind === "saved") return { kind: "saved" };
  const key = sentenceKey(status.sentence);
  const shown = voxStatusLine(status, screen) === "error";
  return { kind: "refused", key: shown ? key : null, general: shown && GENERAL_SENTENCES.has(key), signedOut: status.sentence.kind === "signedOut" };
}
/** The sentences that only say « not saved, try again ». */
const GENERAL_SENTENCES: ReadonlySet<string> = new Set(["account.voiceStyle.errors.failed", "account.agent.refused.generic"]);

export function VoxVoiceSection({ locale, connectorId, accountId, target, view: initialView, voiceChoice, samples, write, io, micTest = false, timeZone, testAccountAction, startTest: injectedStart, engineChoiceOn }: VoxVoiceSectionProps) {
  const t = useTranslations("Vox");
  const targetKey = target.viewer === "admin" ? `admin:${target.userId}` : "tenant";
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the target is keyed by its value
  const client = useMemo(() => io ?? voiceStyleIO(target), [io, targetKey]);
  const unsavedKey = useMemo(() => ({ account: accountId, of: voiceUnsavedOf(connectorId) }), [accountId, connectorId]);
  const [back] = useState(() => (write ? unsavedFor<KeptVoice>(unsavedKey, initialView.ifMatch) : null));
  const [state, setState] = useState<VoiceStyleState>(() => (back ? { ...back.state, view: initialView, status: null } : stateForView(initialView, initialPick(voiceChoice), engineChoiceOn === true)));
  // The edits put back on arrival, until they are saved or cancelled.
  const [restored, setRestored] = useState(back !== null);
  // The mic tests WHAT IS ON SCREEN (VP « test what you see », Q1): the profile is micProfileFor of the state on
  // screen (the edited keys of the view shown; the draft engine option under M3). The module's draft IS that state
  // (voxDraft), so startTest follows it (a new handle per state; the card reads its latest props at the click).
  // The mic: only with the page's rule (never opened wider); the transport is the mic adapter's.
  const startTest = useMemo(
    () => (micTest ? (injectedStart ?? createVoxStartTest({ connectorId, profile: micProfileFor(state), timeZone })) : undefined),
    [micTest, injectedStart, connectorId, state, timeZone],
  );
  // The controls edited since the last saved (or reset) view: the body keeps only theirs (v2 rule).
  const [edits, setEdits] = useState<VoiceModuleEdit[]>(back?.edits ?? []);
  const [busy, setBusy] = useState(false);
  const [saves, setSaves] = useState(0);
  const [section] = useState(() => ({}));
  // Q2 (VP): the last refused save's neutral field ids, ON their controls (the module); an edit clears its own.
  const [fieldErrors, setFieldErrors] = useState<readonly string[]>([]);
  // The agent's role, live from the editor's role select (no editor = "lead"). Lend-voice: the voice controls are
  // hidden, so only what that role may save counts as unsaved (a voice edit made before the flip waits, unsent).
  const role = useContext(VoiceAgentRole) ?? "lead";
  const canSave = write && voxSaveBody(state, state.draft, edits, role) !== null;
  const dirty = write && (lendsVoice(role) ? canSave : stateDirty(state));

  const typed = write && stateDirty(state);
  if (restored && !dirty) setRestored(false);

  useLeaveWarning(dirty);
  useEffect(() => {
    // Not `dirty`: an edit waiting under the lend-voice role is kept too.
    if (typed) keepUnsaved(unsavedKey, state.view.ifMatch, { state, edits } satisfies KeptVoice);
    else forgetUnsaved(unsavedKey);
  }, [typed, unsavedKey, state, edits]);
  useAnchorFocus(VOX_LIVE_TEST_ANCHOR);

  const admin = target.viewer === "admin";
  const testable = micTest && !!startTest;
  const moduleProps = useCallback(
    (s: VoiceStyleState) =>
      voxModuleProps(s, voiceChoice, samples, {
        admin,
        micTest: testable,
        labels: { autoEngine: t("account.engineSelect.auto"), language: (code) => t(`account.voiceStyle.languages.${code}`) },
      }, role),
    [voiceChoice, samples, admin, testable, t, role],
  );

  // The bar calls this state's save (a new handle whenever the state changes: the report follows it).
  const save = useCallback(async () => {
    if (busy) return null;
    setBusy(true);
    setState((s) => ({ ...s, status: null }));
    // Playback stops FIRST (every « Écouter » of the module), then the PATCH (saveVoxVoice's order).
    const next = await saveVoxVoice(state, edits, { io: client, connectorId, stopPlayback: stopVoicePreview, role });
    setBusy(false);
    if (!next) return null;
    // Saved, or the saved values shown instead: said here too, the visitor may have left the page meanwhile.
    if (next.view !== state.view) forgetUnsaved(unsavedKey);
    setState(next);
    setSaves((n) => n + 1);
    setFieldErrors(next.status?.kind === "error" && next.status.fields?.length ? [...next.status.fields] : []);
    // A new saved view (200, or a 409's): the draft was rebuilt from it, so no edit is pending any more.
    if (next.view !== state.view) setEdits([]);
    return voiceAnswer(next.status, moduleProps(next));
  }, [busy, state, edits, client, connectorId, role, moduleProps, unsavedKey]);
  const discard = useCallback(() => {
    if (busy) return;
    setState((s) => stateForView(s.view, s.draft.savedPick, !!s.engine));
    setEdits([]);
    setFieldErrors([]);
  }, [busy]);

  const data = moduleProps(state);
  const onChange = (next: VoiceModuleDraft, edit: VoiceModuleEdit) => {
    // Lend-voice: a control it hides is never applied nor recorded (only the language).
    if (!voxAcceptsEdit(role, edit)) return;
    setState((s) => voxApply(s, next, edit, role));
    setEdits((list) => [...list, edit]);
    setFieldErrors((ids) => (ids.length ? remainingFieldErrors(ids, edit) : ids));
  };
  const { status } = state;
  // The generic « invalid » sentence stays where it is today (the status line) unless EVERY refused id is on its control.
  const own = voxStatusLine(status, data);
  // The bar may say this answer with the agent's, in one message: then nothing here.
  const line = useContext(VoiceAnswerAtBar) ? null : own;
  // Kept while the state is the same: the report below runs on a change only.
  const answer = useMemo(() => voiceAnswer(state.status, moduleProps(state)), [state, moduleProps]);
  useReportVoiceSave({ dirty, canSave, busy, answer, section, saves, save, restored, discard });
  return (
    <div className="vx-acct-voice" data-voice-style data-voice-site="vox">
      <VoiceModule
        locale={locale}
        capabilities={data.capabilities}
        voices={data.voices}
        {...(data.engines ? { engines: data.engines } : {})}
        {...(data.languages ? { languages: data.languages } : {})}
        value={data.value}
        onChange={onChange}
        {...(data.capabilities.devLimits || data.capabilities.devSpeed ? { devFields: voxDevFields(data.speedKind) } : {})}
        {...(data.speedKind ? { speedKind: data.speedKind } : {})}
        {...(data.capabilities.micTest && startTest ? { startTest, testUsesDraft: true, testCarries: TONE_IN_TEST ? [...VOX_TEST_CARRIES, "tone"] : VOX_TEST_CARRIES, dirty, testAnchor: VOX_LIVE_TEST_ANCHOR, ...(testAccountAction ? { testAccountAction } : {}), ...(data.testEngine ? { testEngine: data.testEngine } : {}) } : {})}
        disabled={!write || busy}
        {...(data.engineStatus ? { engineStatus: data.engineStatus } : {})}
        {...(data.engineInTest !== undefined ? { engineInTest: data.engineInTest } : {})}
        {...(data.paceBarely !== undefined ? { paceBarely: data.paceBarely } : {})}
        {...(data.languageNote ? { languageNote: data.languageNote } : {})}
        {...(data.voiceNote ? { voiceNote: data.voiceNote } : {})}
        {...(data.currentVoiceOutsideList ? { currentVoiceOutsideList: data.currentVoiceOutsideList } : {})}
        {...(data.listenHint ? { listenHint: true } : {})}
        {...(data.testingScales ? { testingScales: data.testingScales } : {})}
        {...(data.voiceChoiceNote ? { voiceChoiceNote: data.voiceChoiceNote } : {})}
        {...(fieldErrors.length ? { fieldErrors } : {})}
        {...(data.saved ? { saved: data.saved } : {})}
        {...(data.engineHidden ? { engineHidden: data.engineHidden } : {})}
      />
      <p className={status?.kind === "error" ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" data-voice-status={status ? (status.kind === "saved" ? "saved" : sentenceKey(status.sentence)) : ""}>
        {line === "saved" ? t("account.voiceStyle.saved") : line === "error" && status?.kind === "error" ? t(sentenceKey(status.sentence)) : ""}
        <SignInAgain locale={locale === "en" ? "en" : "fr"} refused={line === "error" && status?.kind === "error" && status.sentence.kind === "signedOut" ? "signed_out" : null} />
      </p>
    </div>
  );
}
