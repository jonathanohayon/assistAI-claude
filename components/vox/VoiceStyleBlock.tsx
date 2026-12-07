"use client";
// « Voix et style » (voice module, M2 / M3 screens; VP 07/12 + her six changes).
// One panel: the voice (today's VoicePicker), the style scales the SERVER says
// the chosen engine honours for this viewer, the preferred call language, and
// on vox the engine / model with the agent's MEASURED response time.
//
// The six changes, by construction:
// 1. a scale shows only when the server lists it (`scales`): Chaleur /
//    Expressivité reach no tenant until the by-ear test; an admin may see one
//    marked « en test »; Débit only where the engine honours it;
// 2. no adapt switch: the sentence « Tamara s'adapte… » only;
// 3. no « Selon l'appelant »: a preferred language always, among `languages`
//    (the catalogue's languages for this engine AND voice);
// 4. the wizard folds the style under « Personnaliser le style » (`folded`);
// 5. one left edge: every row's content starts at the panel's value column,
//    in the same 34rem column as the voice list;
// 6. the engine rows share one layout (the measured line UNDER the name), and
//    « Le prix est le même quel que soit le moteur. » sits under the list.
//
// Controlled and mock-friendly: no fetch here; the page passes the data and
// receives each change. Supplier / model names appear ONLY in `engines`, which
// the vox server passes (decision 5); reception never passes it.
import { useTranslations } from "next-intl";
import { useId } from "react";

import { Select } from "./Field";
import type { VoxLocale } from "./locales";
import { Panel, PanelRow } from "./Panel";
import { StyleScale, type StyleStop } from "./StyleScale";
import { VoicePicker } from "./VoicePicker";
import type { VoxVoiceChoice } from "./voices";

export const CALL_LANGUAGES = ["fr", "en", "he", "es", "ar", "ru"] as const;
export type CallLanguage = (typeof CALL_LANGUAGES)[number];

export type StyleKey = "speed" | "warmth" | "emotion";
export type VoiceStyleValue = { speed: StyleStop | null; warmth: StyleStop | null; emotion: StyleStop | null };

export type EngineOption = {
  id: string;
  /** The engine's name and model, from the catalogue (vox only). */
  name: string;
  model: string;
  /** The agent's own last test ON THIS ENGINE, or null (« pas encore mesuré »). */
  measured: { ms: number; at: string } | null;
};

export type VoiceStyleBlockProps = {
  locale: VoxLocale;
  idPrefix: string;
  voiceChoice: VoxVoiceChoice;
  voiceId: string;
  /** The scales to show, in order; `inTest` marks an admin-only row (« en test »). */
  scales: readonly { key: StyleKey; inTest?: boolean }[];
  style: VoiceStyleValue;
  /** The preferred languages offered (engine + voice); never empty when shown. */
  languages: readonly CallLanguage[];
  language: CallLanguage;
  /** Vox only: the engines the catalogue serves, with the measured time. Absent = no engine block. */
  engines?: readonly EngineOption[];
  engineId?: string;
  /** The account's display zone, for the measured test's date. */
  timeZone: string;
  /** The account still has an old preset (VP 07/12): the scales show its pair, the current stop marked, never
   *  « par défaut ». The FIRST edit of either scale reports BOTH stops (onStyle) and the page drops the preset. */
  presetActive?: boolean;
  /** The wizard: the style rows under a « Personnaliser le style » fold. */
  folded?: boolean;
  disabled?: boolean;
  onVoice: (id: string) => void;
  onStyle: (next: VoiceStyleValue) => void;
  onLanguage: (lang: CallLanguage) => void;
  onEngine?: (id: string) => void;
};

const ENDS: Record<StyleKey, { label: string; low: string; high: string }> = {
  speed: { label: "speed", low: "speedLow", high: "speedHigh" },
  warmth: { label: "warmth", low: "warmthLow", high: "warmthHigh" },
  emotion: { label: "emotion", low: "emotionLow", high: "emotionHigh" },
};

/** A preset's first edit writes BOTH stops; a stop at the middle is then stored ABSENT (today's behaviour). */
export function firstEdit(next: VoiceStyleValue, fromPreset: boolean): VoiceStyleValue {
  if (!fromPreset) return next;
  const absentMid = (v: StyleStop | null) => (v === 2 ? null : v);
  return { speed: absentMid(next.speed), warmth: absentMid(next.warmth), emotion: absentMid(next.emotion) };
}

export function VoiceStyleBlock(p: VoiceStyleBlockProps) {
  const t = useTranslations("Vox.account.voiceStyle");
  const uid = useId();
  const voiceLabelId = `${p.idPrefix}-voice-label${uid}`;
  const langId = `${p.idPrefix}-lang${uid}`;
  const seconds = new Intl.NumberFormat(p.locale === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 1 });
  const day = new Intl.DateTimeFormat(p.locale === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short", timeZone: p.timeZone });

  const scaleRows = p.scales.map(({ key, inTest }) => {
    const e = ENDS[key];
    const label = t(e.label);
    return (
      <PanelRow
        key={key}
        label={
          <>
            {label}
            {inTest ? <span className="vx-acct-voice__intest"> {t("inTest")}</span> : null}
          </>
        }
      >
        <StyleScale
          name={`${p.idPrefix}-${key}`}
          label={label}
          low={t(e.low)}
          high={t(e.high)}
          value={p.style[key]}
          disabled={p.disabled}
          preset={p.presetActive === true}
          onChange={(v) => p.onStyle(firstEdit({ ...p.style, [key]: v }, p.presetActive === true))}
        />
      </PanelRow>
    );
  });

  const languageRow = (
    <PanelRow label={<label htmlFor={langId}>{t("language")}</label>} hint={t("languageHint")}>
      <div className="vx-acct-voice__col">
        <Select
          id={langId}
          value={p.language}
          disabled={p.disabled}
          onChange={(e) => p.onLanguage(e.target.value as CallLanguage)}
          options={p.languages.map((l) => ({ value: l, label: t(`languages.${l}`) }))}
        />
        <p className="vx-note" data-adapts>
          {t("adapts")}
        </p>
      </div>
    </PanelRow>
  );

  return (
    <div className="vx-acct-voice" data-voice-style>
      <Panel title={t("title")}>
        <PanelRow label={<span id={voiceLabelId}>{t("voice")}</span>} hint={t("voiceHint")}>
          <div className="vx-acct-voice__col">
            <VoicePicker idPrefix={p.idPrefix} choice={p.voiceChoice} value={p.voiceId} onChange={p.onVoice} disabled={p.disabled} labelledBy={voiceLabelId} />
          </div>
        </PanelRow>
        {p.folded && scaleRows.length ? (
          <PanelRow label={t("styleRow")}>
            <details className="vx-acct-voice__fold" data-style-fold>
              <summary>{t("fold")}</summary>
              <dl className="vx-panel__rows">{scaleRows}</dl>
            </details>
          </PanelRow>
        ) : (
          scaleRows
        )}
        {languageRow}
      </Panel>
      {p.engines && p.engines.length ? (
        <Panel title={t("engine")}>
          <PanelRow label={t("engineRow")} hint={t("engineHint")}>
            <div className="vx-acct-voice__col">
              <div className="vx-acct-engines" role="radiogroup" aria-label={t("engine")}>
                {p.engines.map((e) => (
                  <label key={e.id} className="vx-acct-engines__opt" data-engine={e.id}>
                    <input type="radio" name={`${p.idPrefix}-engine`} value={e.id} checked={p.engineId === e.id} disabled={p.disabled} onChange={() => p.onEngine?.(e.id)} />
                    <span className="vx-acct-engines__text">
                      <span className="vx-acct-engines__name">
                        {e.name} <span className="vx-acct-engines__model">· {e.model}</span>
                      </span>
                      <span className="vx-acct-engines__measure" data-measured={e.measured ? "true" : "false"}>
                        {e.measured ? t("measured", { seconds: seconds.format(e.measured.ms / 1000), date: day.format(new Date(e.measured.at)) }) : t("notMeasured")}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="vx-note" data-same-price>
                {t("samePrice")}
              </p>
            </div>
          </PanelRow>
        </Panel>
      ) : null}
    </div>
  );
}
