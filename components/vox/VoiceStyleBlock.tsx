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
import { applyPreviewRate } from "./preview-playback";

import { Button } from "./Button";
import { Select } from "./Field";
import { useLeaveWarning } from "./leave-warning";
import { ListenToggle, type ListenControl } from "./ListenToggle";
import { Panel, PanelRow } from "./Panel";
import { changeEngine, engineSaveBody, initialEngineState, viewForOption, type EngineSaveBody } from "./engine-change";
import { servedNow } from "./engine-choice";
import { EngineSelect } from "./EngineSelect";
import { createListenSession, type ListenSession } from "./sample-player";
import { StyleScale } from "./StyleScale";
import { VoicePicker } from "./VoicePicker";
import { runVoiceSave, sentenceKey, voiceStyleIO, type VoiceRouteTarget, type VoiceSaveOutcome, type VoiceStyleIO, type VoiceStyleSentence } from "./voice-style-client";
import { changeLanguage, draftDirty, draftFromView, editDraftScale, editedProfile, effectiveLanguage, languageEntry, pickVoice, saveBody, shownScales, voxListenRate, type StyleStop, type VoiceEditProfile, type VoiceSaveBody, type VoiceStyleDraft } from "./voice-style-draft";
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
  micTest?: (profile: MicProfile) => ReactNode;
  /**
   * M3: the server says VOX_ENGINE_CHOICE=on and the view carries the engine
   * choice: the « Moteur vocal » row is the FIRST row (engine → language →
   * voice → scales), one save. Absent = the block exactly as before M3.
   */
  engineChoiceOn?: true;
};

/** What « Tester au micro » sends: the save's edited keys, + (M3, switch on) the draft engineOption, exactly as the save sends it. */
export type MicProfile = VoiceEditProfile & { engineOption?: string };

export type VoiceStyleStatus = { kind: "saved" } | { kind: "error"; sentence: VoiceStyleSentence } | null;

/**
 * The block's state: the SAVED view, the draft over it, the last answer's
 * line; M3 (engine row on): the option on screen and the saved one.
 */
export type VoiceStyleState = { view: BrowserVoiceView; draft: VoiceStyleDraft; status: VoiceStyleStatus; engine?: { option: string; savedOption: string } };

/** A fresh state for a view (render, a 200, a 409's view); M3 when `engineOn` and the view carries the choice (the legacy state included). */
export function stateForView(view: BrowserVoiceView, pick: string, engineOn: boolean, status: VoiceStyleStatus = null): VoiceStyleState {
  if (engineOn && view.engineChoice && view.byOption) {
    const e = initialEngineState(view, view.engineChoice, pick);
    return { view, draft: e.draft, status, engine: { option: e.option, savedOption: e.savedOption } };
  }
  return { view, draft: draftFromView(view, pick), status };
}

/** The view the screen shows: the saved view, or (M3) the chosen option's. */
export function shownView(state: VoiceStyleState): BrowserVoiceView {
  const { view, engine } = state;
  if (!engine || !view.engineChoice || !view.byOption) return view;
  return viewForOption(view, view.engineChoice, view.byOption, engine.option, engine.savedOption);
}

/** What « Enregistrer la voix » sends: { profile, engineTag, ifMatch } (+ engineOption under M3, when changed); null = nothing. */
export function bodyFor(state: VoiceStyleState): VoiceSaveBody | EngineSaveBody | null {
  const { view, engine, draft } = state;
  if (engine && view.engineChoice && view.byOption) return engineSaveBody(view, view.engineChoice, view.byOption, { ...engine, draft });
  return saveBody(view, draft);
}

/**
 * The mic's profile (« Tester au micro » on what « Enregistrer la voix » would
 * save): the edited keys of the view on screen; under M3 (switch on) the DRAFT
 * engineOption, sent the same way the save sends it (only when it differs from
 * the saved option). Switch off: exactly today's edited profile.
 */
export function micProfileFor(state: VoiceStyleState): MicProfile {
  const profile = editedProfile(shownView(state), state.draft) ?? {};
  const e = state.engine;
  return e && e.option !== e.savedOption ? { ...profile, engineOption: e.option } : profile;
}

/** Unsaved changes on screen (the marker, the leave warning). */
export function stateDirty(state: VoiceStyleState): boolean {
  if (!state.engine) return draftDirty(state.view, state.draft);
  return bodyFor(state) !== null || state.engine.option !== state.engine.savedOption || draftDirty(shownView(state), state.draft);
}

/** M3: the engine select changes (decisions 6-7, the block's own voice rule). */
export function withEngine(state: VoiceStyleState, key: string): VoiceStyleState {
  const { view, engine } = state;
  if (!engine || !view.engineChoice || !view.byOption) return state;
  const next = changeEngine(view, view.engineChoice, view.byOption, { ...engine, draft: state.draft }, key);
  return { ...state, draft: next.draft, engine: { option: next.option, savedOption: next.savedOption }, status: null };
}

/**
 * The state after a save's answer. 200: the answer's view, the draft rebuilt
 * from it (never the old draft), the saved line. A refusal with a view (409):
 * that SAVED view in place, the draft reset to it, its sentence. Any other
 * refusal: the draft is kept, its sentence.
 */
export function stateAfterSave(prev: VoiceStyleState, out: VoiceSaveOutcome): VoiceStyleState {
  const engineOn = !!prev.engine;
  if (out.kind === "saved") return stateForView(out.view, prev.draft.pick, engineOn, { kind: "saved" });
  if (out.view) return stateForView(out.view, prev.draft.savedPick, engineOn, { kind: "error", sentence: out.sentence });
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
  const body = bodyFor(state);
  if (!body) return null;
  return stateAfterSave(state, await runVoiceSave(deps.io, deps.connectorId, body));
}

/** The URL « Écouter » plays for a voice: its sample in the selected call language, else none. */
export function listenUrl(samples: VoiceSampleUrls, voiceId: string, language: string | null): string | null {
  return language ? (samples[voiceId]?.[language] ?? null) : null;
}

export function VoiceStyleBlock({ connectorId, target, view: initialView, voiceChoice, samples, write, io, micTest, engineChoiceOn }: VoiceStyleBlockProps) {
  const targetKey = target.viewer === "admin" ? `admin:${target.userId}` : "tenant";
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the target is keyed by its value
  const client = useMemo(() => io ?? voiceStyleIO(target), [io, targetKey]);
  const [state, setState] = useState<VoiceStyleState>(() => stateForView(initialView, initialPick(voiceChoice), engineChoiceOn === true));
  const [busy, setBusy] = useState(false);
  const dirty = write && stateDirty(state);

  useLeaveWarning(dirty);

  // « Écouter »: one sample at a time; stopped when the language changes, on a
  // save, when the page is left (pagehide) or the block goes away.
  const [playing, setPlaying] = useState<string | null>(null);
  const session = useRef<ListenSession | null>(null);
  // The sample plays at the call's tempo (server-computed numbers: voxListenRate on the view
  // and the draft on screen; 1 when the calls are not OpenAI-served), the pitch kept.
  const rate = voxListenRate(shownView(state), state.draft);
  const rateNow = useRef(rate);
  const lastAudio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const s = createListenSession(
      window,
      (u) => {
        const a = new Audio(u);
        applyPreviewRate(a, rateNow.current);
        lastAudio.current = a;
        return a;
      },
      setPlaying,
    );
    session.current = s;
    return () => s.dispose();
  }, []);
  // The speed scale moved while it plays: the playing sample follows.
  useEffect(() => {
    rateNow.current = rate;
    if (lastAudio.current) applyPreviewRate(lastAudio.current, rate);
  }, [rate]);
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
      onEngine={(key) => setState((s) => withEngine(s, key))}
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
  /** M3: the engine select changed (the state carries `engine`). */
  onEngine?: (key: string) => void;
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
export function VoiceStyleBlockView({ state, voiceChoice: serverChoice, samples, playing, onListen, write, busy, micTest, engineRow, onEngine, onDraft, onSave }: VoiceStyleBlockViewProps) {
  const t = useTranslations("Vox");
  const ids = useId();
  const { draft, status } = state;
  // The view on screen: the saved one, or (M3) the chosen engine option's.
  const view = shownView(state);
  const saved = state.view;
  const voiceChoice = voiceChoiceFor(view, draft, serverChoice);
  const voices = voxPickableVoices(voiceChoice);
  const outside = voxCurrentOutsideList(voiceChoice);
  const scales = shownScales(view, draft);
  const languages = view.display.languages;
  // VP: the voices (and the scales) stay hidden until a language is picked (the legacy state, decision 6).
  const awaitingLanguage = languages.length > 0 && !draft.language && !!draft.languageNote;
  const dirty = write && stateDirty(state);
  // « Enregistrer la voix »: only with something to send (a language changed with no voice picked: disabled).
  const canSave = write && bodyFor(state) !== null;
  // M3: the « Moteur vocal » row, first (the state carries the engine option only when the server switch is on).
  const engineSelect =
    state.engine && saved.engineChoice && saved.byOption ? (
      <EngineSelect
        engineChoice={saved.engineChoice}
        value={state.engine.option}
        onChange={(k) => onEngine?.(k)}
        servedNow={servedNow(saved.byOption, draft.language)}
        mismatchOpen={draft.languageNote === "mismatch"}
        disabled={!write || busy}
      />
    ) : (engineRow ?? null);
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
        {engineSelect}
        {languages.length >= 2 && (draft.language || draft.languageNote) ? (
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
        {voices.length && !awaitingLanguage ? (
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
                      : `account.voiceStyle.${draft.voiceNote === "closestEngine" ? "closestEngineVoice" : "closestVoice"}${listenUrl(samples, draft.pick, draft.language) ? "" : "NoSample"}`,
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
        {(awaitingLanguage ? [] : scales).map((s) => {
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
      {micTest ? micTest(micProfileFor(state)) : null}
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
