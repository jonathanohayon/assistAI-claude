"use client";
// « Voix et style » (voice module, mounted on /compte/agents/[id]). Every row
// comes from the server's view (lib/voice/connector-voice-view.ts
// loadConnectorVoiceView through toBrowserView, passed by the page; a 200 or a 409 replaces it):
//   - the voice: today's VoicePicker over the server's voiceChoice, each row's
//     « Écouter » playing that voice's sample on the resolved engine in the
//     SELECTED call language (`samples`, chosen on the server: the browser
//     gets URLs only); one plays at a time, a second click stops it;
//   - one scale per display.controls entry, in its order; an admin's
//     « en test » rows say so. NO style heading: an engine without style rows
//     (Grok on day one) reads as voice + language, nothing empty;
//   - the call language: 2+ offered → a select on the EFFECTIVE value;
//     exactly 1 → the same row with the language as plain text; 0 → nothing.
// Editing builds a local draft (voice-style-draft.ts: editScale's stop logic
// on the visible scales; NO tamara-voice import, the browser bundle names no
// engine); « Enregistrer la voix » PATCHes EXACTLY { profile, engine,
// ifMatch } → EXACTLY { profile, engineTag, ifMatch } through the injectable client (voice-style-client.ts) and
// re-renders from the answer's view, never from the draft. While the draft
// differs from the saved view, the browser's own leave warning is on.
//
// The microphone test mounts through `micTest` (./VoiceStyleWithMic, behind the
// server switch VOX_MIC_TEST=on): it gets the profile the save would send (the
// EDITED keys only, never engine / model) and the voice hint takes its full
// form. Without it, no slot is drawn and the hint stays short.
// This file imports no mic code.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import type { BrowserVoiceView } from "@/lib/voice/connector-voice-view";
import type { VoiceSampleUrls } from "@/lib/voice/connector-voice-samples";

import { Button } from "./Button";
import { Select } from "./Field";
import { useLeaveWarning } from "./leave-warning";
import { ListenToggle, type ListenControl } from "./ListenToggle";
import { Panel, PanelRow } from "./Panel";
import { createListenSession, type ListenSession } from "./sample-player";
import { StyleScale } from "./StyleScale";
import { VoicePicker } from "./VoicePicker";
import { runVoiceSave, sentenceKey, voiceStyleIO, type VoiceRouteTarget, type VoiceSaveOutcome, type VoiceStyleIO, type VoiceStyleSentence } from "./voice-style-client";
import { changeLanguage, draftDirty, draftFromView, editDraftScale, editedProfile, effectiveLanguage, languageEntry, pickVoice, saveBody, shownScales, type StyleStop, type VoiceEditProfile, type VoiceStyleDraft } from "./voice-style-draft";
import { voxCurrentOutsideList, voxPickableVoices, type VoxVoiceChoice } from "./voices";

export type VoiceStyleBlockProps = {
  connectorId: string;
  /** The route the block reads / saves through: the tenant's, or the admin twin for an admin session. */
  target: VoiceRouteTarget;
  /** The server's view at render time. */
  view: BrowserVoiceView;
  /** The voices the picker lists (the server's voiceChoice); null = no voice row. */
  voiceChoice: VoxVoiceChoice | null;
  /** « Écouter »: per listed voice, per call language, its sample URL (the server's selection). */
  samples: VoiceSampleUrls;
  /** The session may write (the agent editor's own rule); false = values only, no control. */
  write: boolean;
  /** The I/O (tests inject fakes); default: same-origin fetch. */
  io?: VoiceStyleIO;
  /** The microphone test's mount point: given the profile « Enregistrer la voix » would send
   *  (the edited keys; {} = the saved voice). Absent = nothing. */
  micTest?: (profile: VoiceEditProfile) => ReactNode;
};

export type VoiceStyleStatus = { kind: "saved" } | { kind: "error"; sentence: VoiceStyleSentence } | null;

/** The block's state: the view on screen, the draft over it, the last answer's line. */
export type VoiceStyleState = { view: BrowserVoiceView; draft: VoiceStyleDraft; status: VoiceStyleStatus };

/**
 * The state after a save's answer. 200: the answer's view, the draft rebuilt
 * from it (never the old draft), the saved line. A refusal with a view (409):
 * that SAVED view in place, the draft reset to it, its sentence. Any other
 * refusal: the draft is kept, its sentence.
 */
export function stateAfterSave(prev: VoiceStyleState, out: VoiceSaveOutcome): VoiceStyleState {
  if (out.kind === "saved") return { view: out.view, draft: draftFromView(out.view, prev.draft.pick), status: { kind: "saved" } };
  if (out.view) return { view: out.view, draft: draftFromView(out.view, prev.draft.savedPick), status: { kind: "error", sentence: out.sentence } };
  return { ...prev, status: { kind: "error", sentence: out.sentence } };
}

/** The picker's value for a view: the server's current voice when the picker lists it, else "" (none). */
export function initialPick(choice: VoxVoiceChoice | null): string {
  const listed = voxPickableVoices(choice);
  return choice?.current && listed.some((v) => v.id === choice.current) ? choice.current : "";
}

/**
 * One « Enregistrer la voix »: playback stops FIRST, then the PATCH, then the
 * state from the answer. null = nothing to send (no profile).
 */
export async function saveVoiceStyle(
  state: VoiceStyleState,
  deps: { io: VoiceStyleIO; connectorId: string; stopPlayback: () => void },
): Promise<VoiceStyleState | null> {
  deps.stopPlayback();
  const body = saveBody(state.view, state.draft);
  if (!body) return null;
  return stateAfterSave(state, await runVoiceSave(deps.io, deps.connectorId, body));
}

/** The URL « Écouter » plays for a voice: its sample in the selected call language, else none. */
export function listenUrl(samples: VoiceSampleUrls, voiceId: string, language: string | null): string | null {
  return language ? (samples[voiceId]?.[language] ?? null) : null;
}

export function VoiceStyleBlock({ connectorId, target, view: initialView, voiceChoice, samples, write, io, micTest }: VoiceStyleBlockProps) {
  const targetKey = target.viewer === "admin" ? `admin:${target.userId}` : "tenant";
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the target is keyed by its value
  const client = useMemo(() => io ?? voiceStyleIO(target), [io, targetKey]);
  const [state, setState] = useState<VoiceStyleState>(() => ({ view: initialView, draft: draftFromView(initialView, initialPick(voiceChoice)), status: null }));
  const [busy, setBusy] = useState(false);
  const dirty = write && draftDirty(state.view, state.draft);

  useLeaveWarning(dirty);

  // « Écouter »: one sample at a time; stopped when the language changes, on a
  // save, when the page is left (pagehide) or the block goes away.
  const [playing, setPlaying] = useState<string | null>(null);
  const session = useRef<ListenSession | null>(null);
  useEffect(() => {
    const s = createListenSession(window, (u) => new Audio(u), setPlaying);
    session.current = s;
    return () => s.dispose();
  }, []);
  const listen = (key: string, url: string) => session.current?.toggle(key, url);
  useEffect(() => session.current?.stop(), [state.draft.language]);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setState((s) => ({ ...s, status: null }));
    const next = await saveVoiceStyle(state, { io: client, connectorId, stopPlayback: () => session.current?.stop() });
    setBusy(false);
    if (next) setState(next);
  };

  return (
    <VoiceStyleBlockView
      state={state}
      voiceChoice={voiceChoice}
      samples={samples}
      playing={playing}
      onListen={listen}
      write={write}
      busy={busy}
      micTest={micTest}
      onDraft={(draft) => setState((s) => ({ ...s, draft, status: null }))}
      onSave={() => void save()}
    />
  );
}

export type VoiceStyleBlockViewProps = {
  state: VoiceStyleState;
  voiceChoice: VoxVoiceChoice | null;
  samples: VoiceSampleUrls;
  /** The voice whose sample plays (null = none). */
  playing: string | null;
  onListen: (voiceId: string, url: string) => void;
  write: boolean;
  busy: boolean;
  micTest?: VoiceStyleBlockProps["micTest"];
  /** M3: the « Moteur vocal » row (EngineSelect), the FIRST row of the panel (engine → language → voice → scales). Absent = none. */
  engineRow?: ReactNode;
  onDraft: (draft: VoiceStyleDraft) => void;
  onSave: () => void;
};

/**
 * The voices the picker lists for the DRAFT language (#598): that language's
 * served engine's (view.byLanguage), the saved voice as « current » only on
 * the saved language; without an entry, the server's voiceChoice.
 */
export function voiceChoiceFor(view: BrowserVoiceView, draft: VoiceStyleDraft, voiceChoice: VoxVoiceChoice | null): VoxVoiceChoice | null {
  const entry = languageEntry(view, draft.language);
  if (!entry) return voiceChoice;
  const onSaved = draft.language === effectiveLanguage(view);
  return { current: onSaved ? (voiceChoice?.current ?? null) : null, options: entry.voices.map((v) => ({ ...v })) };
}

/** What the block draws for a state (pure: the suite renders it for each answer). */
export function VoiceStyleBlockView({ state, voiceChoice: serverChoice, samples, playing, onListen, write, busy, micTest, engineRow, onDraft, onSave }: VoiceStyleBlockViewProps) {
  const t = useTranslations("Vox");
  const ids = useId();
  const { view, draft, status } = state;
  const voiceChoice = voiceChoiceFor(view, draft, serverChoice);
  const voices = voxPickableVoices(voiceChoice);
  const outside = voxCurrentOutsideList(voiceChoice);
  const scales = shownScales(view, draft);
  const languages = view.display.languages;
  const dirty = write && draftDirty(view, draft);
  // « Enregistrer la voix »: only with something to send (a language changed with no voice picked: disabled).
  const canSave = write && saveBody(view, draft) !== null;
  const edit = onDraft;
  const save = onSave;

  const langName = (code: string) => t(`account.voiceStyle.languages.${code}`);
  const voiceLabelId = `${ids}-voice-label`;
  const langId = `${ids}-lang`;
  // The admin-only line shows ONCE, under the panel title, when a scale is « en test ».
  const anyInTest = scales.some((s) => s.inTest);
  const control = (v: { id: string }): ListenControl => ({
    url: listenUrl(samples, v.id, draft.language),
    playing: playing === v.id,
    onListen: (url) => onListen(v.id, url),
  });
  const anySample = voices.some((v) => listenUrl(samples, v.id, draft.language)) || (outside ? listenUrl(samples, outside.id, draft.language) !== null : false);

  return (
    <div className="vx-acct-voice" data-voice-style>
      <Panel
        title={
          anyInTest ? (
            <>
              {t("account.voiceStyle.title")}
              <small className="vx-acct-voice__titlehint" data-in-test-hint>
                {t("account.voiceStyle.inTestHint")}
              </small>
            </>
          ) : (
            t("account.voiceStyle.title")
          )
        }
      >
        {/* The cause above its effect (VP, #598 / M3): the engine (when shown), the call language, then the voice, then the scales. */}
        {engineRow ?? null}
        {languages.length >= 2 && (draft.language || draft.languageNote === "choose") ? (
          <PanelRow label={write ? <label htmlFor={langId}>{t("account.voiceStyle.languageLabel")}</label> : t("account.voiceStyle.languageLabel")}>
            <div className="vx-acct-voice__col">
              {write ? (
                <Select
                  id={langId}
                  value={draft.language ?? ""}
                  disabled={busy}
                  onChange={(e) => edit(changeLanguage(view, draft, e.target.value as NonNullable<VoiceStyleDraft["language"]>))}
                  options={[...(draft.language ? [] : [{ value: "", label: "" }]), ...languages.map((l) => ({ value: l.code, label: langName(l.code) }))]}
                  data-language-select
                />
              ) : (
                <span className="vx-editor__value">{draft.language ? langName(draft.language) : ""}</span>
              )}
              {draft.languageNote === "choose" ? (
                <p className="vx-note" data-language-note="choose">
                  {t("account.engineSelect.chooseLanguage")}
                </p>
              ) : null}
            </div>
          </PanelRow>
        ) : null}
        {languages.length === 1 ? (
          <PanelRow label={t("account.voiceStyle.languageLabel")}>
            <span className="vx-editor__value" data-language-text>
              {langName(languages[0].code)}
            </span>
          </PanelRow>
        ) : null}
        {voices.length ? (
          <PanelRow label={<span id={voiceLabelId}>{t("account.voiceStyle.voice")}</span>} hint={anySample ? t(micTest ? "account.voiceStyle.voiceHintMic" : "account.voiceStyle.voiceHint") : undefined}>
            <div className="vx-acct-voice__col">
              {outside ? (
                <div className="vx-editor__line" data-voice-outside-row>
                  <p className="vx-editor__value" data-voice-outside>
                    {t("account.agent.voiceCurrent", { n: outside.number })}
                  </p>
                  <ListenToggle number={outside.number} control={control(outside)} />
                </div>
              ) : null}
              {draft.voiceNote ? (
                <p className="vx-note" data-voice-note={draft.voiceNote}>
                  {t(
                    draft.voiceNote === "choose"
                      ? "account.voiceStyle.chooseVoice"
                      : listenUrl(samples, draft.pick, draft.language)
                        ? "account.voiceStyle.closestVoice"
                        : "account.voiceStyle.closestVoiceNoSample",
                  )}
                </p>
              ) : null}
              {write ? (
                <VoicePicker idPrefix={`${ids}-vs`} choice={voiceChoice!} value={draft.pick} onChange={(id) => edit(pickVoice(draft, id))} disabled={busy} labelledBy={voiceLabelId} listen={control} />
              ) : (
                <span className="vx-editor__value" data-voice-current>
                  {(() => {
                    const v = voices.find((o) => o.id === draft.pick);
                    return v ? t("account.wizard.details.voiceOption", { n: v.number, gender: t(`account.wizard.details.gender.${v.gender}`) }) : outside ? null : t("account.agent.voiceAccount");
                  })()}
                </span>
              )}
            </div>
          </PanelRow>
        ) : null}
        {scales.map((s) => {
          const label = t(`account.voiceStyle.${s.key}`);
          return (
            <PanelRow
              key={s.key}
              label={
                <>
                  {label}
                  {s.inTest ? <span className="vx-acct-voice__intest" data-in-test> {t("account.voiceStyle.inTest")}</span> : null}
                </>
              }
            >
              <StyleScale
                name={`${ids}-${s.key}`}
                label={label}
                low={t(`account.voiceStyle.${s.key}Low`)}
                high={t(`account.voiceStyle.${s.key}High`)}
                value={s.stop as StyleStop}
                disabled={!write || busy}
                preset={s.fromPreset}
                onChange={(stop) => edit(editDraftScale(view, draft, s.key, stop))}
              />
            </PanelRow>
          );
        })}
      </Panel>
      {micTest ? micTest(editedProfile(view, draft) ?? {}) : null}
      {write ? (
        <div className="vx-editor__actions">
          <Button onClick={save} disabled={!canSave || busy} data-voice-save>
            {busy ? t("account.voiceStyle.saving") : t("account.voiceStyle.save")}
          </Button>
          {dirty && !busy ? (
            <span className="vx-note" data-unsaved>
              {t("account.voiceStyle.unsaved")}
            </span>
          ) : null}
        </div>
      ) : null}
      <p className={status?.kind === "error" ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" data-voice-status={status ? (status.kind === "saved" ? "saved" : sentenceKey(status.sentence)) : ""}>
        {status?.kind === "saved" ? t("account.voiceStyle.saved") : status?.kind === "error" ? t(sentenceKey(status.sentence)) : ""}
      </p>
    </div>
  );
}
