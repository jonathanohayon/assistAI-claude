"use client";
// « Voix et style » (voice module, mounted on /compte/agents/[id]). Every row
// comes from the server's view (lib/voice/connector-voice-view.ts
// loadConnectorVoiceView, passed by the page; a 200 or a 409 replaces it):
//   - the voice: today's VoicePicker over the server's voiceChoice;
//   - one scale per display.controls entry, in its order; an admin's
//     « en test » rows say so. NO style heading: an engine without style rows
//     (Grok on day one) reads as voice + language, nothing empty;
//   - the call language: 2+ offered → a select on the EFFECTIVE value;
//     exactly 1 → one plain line « Langue de l'appel : … »; 0 → nothing.
// Editing builds a local draft through ui-core editScale only
// (voice-style-draft.ts); « Enregistrer » PATCHes EXACTLY { profile, engine,
// ifMatch } through the injectable client (voice-style-client.ts) and
// re-renders from the answer's view, never from the draft. While the draft
// differs from the saved view, the browser's own leave warning is on.
//
// The microphone test mounts here LATER (`micTest`): no slot is drawn and
// nothing is rendered for it until then.
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { StyleViewer } from "tamara-voice/ui-core/voice-style";

import type { ConnectorVoiceView, TenantVoiceProfile } from "@/lib/voice/connector-voice-view";

import { Button } from "./Button";
import { Select } from "./Field";
import { ListenButton } from "./ListenButton";
import { Panel, PanelRow } from "./Panel";
import { StyleScale } from "./StyleScale";
import { VoicePicker } from "./VoicePicker";
import { runVoiceSave, sentenceKey, voiceStyleIO, type VoiceSaveOutcome, type VoiceStyleIO, type VoiceStyleSentence } from "./voice-style-client";
import { draftDirty, draftFromView, draftProfile, editDraftScale, saveBody, shownScales, type StyleStop, type VoiceStyleDraft } from "./voice-style-draft";
import { voxCurrentOutsideList, voxPickableVoices, type VoxVoiceChoice } from "./voices";

export type VoiceStyleBlockProps = {
  connectorId: string;
  /** "admin" for an admin session, else "tenant" (the server's word). */
  viewer: StyleViewer;
  /** The server's view at render time. */
  view: ConnectorVoiceView;
  /** The voices the picker lists (the server's voiceChoice); null = no voice row. */
  voiceChoice: VoxVoiceChoice | null;
  /** The session may write (the agent editor's own rule); false = values only, no control. */
  write: boolean;
  /** The I/O (tests inject fakes); default: same-origin fetch. */
  io?: VoiceStyleIO;
  /** The microphone test's mount point (a later PR): given the profile the block would send. Absent = nothing. */
  micTest?: (profile: TenantVoiceProfile | null) => ReactNode;
};

export type VoiceStyleStatus = { kind: "saved" } | { kind: "error"; sentence: VoiceStyleSentence } | null;

/** The block's state: the view on screen, the draft over it, the last answer's line. */
export type VoiceStyleState = { view: ConnectorVoiceView; draft: VoiceStyleDraft; status: VoiceStyleStatus };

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

/**
 * The browser's OWN leave warning while `dirty` (no custom modal). Returns
 * the cleanup. Pure over the window so the suite drives it.
 */
export function mountLeaveWarning(win: Pick<Window, "addEventListener" | "removeEventListener">, dirty: boolean): () => void {
  if (!dirty) return () => {};
  const onLeave = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = "";
  };
  win.addEventListener("beforeunload", onLeave as EventListener);
  return () => win.removeEventListener("beforeunload", onLeave as EventListener);
}

/** The picker's value for a view: the server's current voice when the picker lists it, else "" (none). */
export function initialPick(choice: VoxVoiceChoice | null): string {
  const listed = voxPickableVoices(choice);
  return choice?.current && listed.some((v) => v.id === choice.current) ? choice.current : "";
}

export function VoiceStyleBlock({ connectorId, viewer, view: initialView, voiceChoice, write, io, micTest }: VoiceStyleBlockProps) {
  const client = useMemo(() => io ?? voiceStyleIO(), [io]);
  const [state, setState] = useState<VoiceStyleState>(() => ({ view: initialView, draft: draftFromView(initialView, initialPick(voiceChoice)), status: null }));
  const [busy, setBusy] = useState(false);
  const dirty = write && draftDirty(state.view, state.draft);

  useEffect(() => mountLeaveWarning(window, dirty), [dirty]);

  const save = async () => {
    const body = saveBody(state.view, state.draft);
    if (!body || busy) return;
    setBusy(true);
    setState((s) => ({ ...s, status: null }));
    const out = await runVoiceSave(client, connectorId, body);
    setBusy(false);
    setState((s) => stateAfterSave(s, out));
  };

  return (
    <VoiceStyleBlockView
      state={state}
      viewer={viewer}
      voiceChoice={voiceChoice}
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
  viewer: StyleViewer;
  voiceChoice: VoxVoiceChoice | null;
  write: boolean;
  busy: boolean;
  micTest?: VoiceStyleBlockProps["micTest"];
  onDraft: (draft: VoiceStyleDraft) => void;
  onSave: () => void;
};

/** What the block draws for a state (pure: the suite renders it for each answer). */
export function VoiceStyleBlockView({ state, viewer, voiceChoice, write, busy, micTest, onDraft, onSave }: VoiceStyleBlockViewProps) {
  const t = useTranslations("Vox");
  const ids = useId();
  const { view, draft, status } = state;
  const voices = voxPickableVoices(voiceChoice);
  const outside = voxCurrentOutsideList(voiceChoice);
  const scales = shownScales(view, draft);
  const languages = view.display.languages;
  const dirty = write && draftDirty(view, draft);
  const edit = onDraft;
  const save = onSave;

  const langName = (code: string) => t(`account.voiceStyle.languages.${code}`);
  const voiceLabelId = `${ids}-voice-label`;
  const langId = `${ids}-lang`;

  return (
    <div className="vx-acct-voice" data-voice-style data-engine={view.engine ?? ""}>
      <Panel title={t("account.voiceStyle.title")}>
        {voices.length ? (
          <PanelRow label={<span id={voiceLabelId}>{t("account.voiceStyle.voice")}</span>}>
            <div className="vx-acct-voice__col">
              {outside ? (
                <div className="vx-editor__line" data-voice-outside-row>
                  <p className="vx-editor__value" data-voice-outside>
                    {t("account.agent.voiceCurrent", { n: outside.number })}
                  </p>
                  <ListenButton voice={outside} />
                </div>
              ) : null}
              {write ? (
                <VoicePicker idPrefix={`${ids}-vs`} choice={voiceChoice!} value={draft.pick} onChange={(id) => edit({ ...draft, pick: id })} disabled={busy} labelledBy={voiceLabelId} />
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
              hint={s.inTest ? t("account.voiceStyle.inTestHint") : undefined}
            >
              <StyleScale
                name={`${ids}-${s.key}`}
                label={label}
                low={t(`account.voiceStyle.${s.key}Low`)}
                high={t(`account.voiceStyle.${s.key}High`)}
                value={s.stop as StyleStop}
                disabled={!write || busy}
                preset={s.fromPreset}
                onChange={(stop) => edit(editDraftScale(view, draft, viewer, s.key, stop))}
              />
            </PanelRow>
          );
        })}
        {languages.length >= 2 && draft.language ? (
          <PanelRow label={write ? <label htmlFor={langId}>{t("account.voiceStyle.languageLabel")}</label> : t("account.voiceStyle.languageLabel")}>
            <div className="vx-acct-voice__col">
              {write ? (
                <Select
                  id={langId}
                  value={draft.language}
                  disabled={busy}
                  onChange={(e) => edit({ ...draft, language: e.target.value as VoiceStyleDraft["language"] })}
                  options={languages.map((l) => ({ value: l.code, label: langName(l.code) }))}
                  data-language-select
                />
              ) : (
                <span className="vx-editor__value">{langName(draft.language)}</span>
              )}
            </div>
          </PanelRow>
        ) : null}
      </Panel>
      {languages.length === 1 ? (
        <p className="vx-note" data-language-text>
          {t("account.voiceStyle.languageText", { language: langName(languages[0].code) })}
        </p>
      ) : null}
      {micTest ? micTest(draftProfile(view, draft)) : null}
      {write ? (
        <div className="vx-editor__actions">
          <Button onClick={save} disabled={!dirty || busy} data-voice-save>
            {busy ? t("account.voiceStyle.saving") : t("account.agent.save")}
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
