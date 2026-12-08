"use client";
// M3, the vox « Moteur vocal » row (MOCK, UNMOUNTED: no page renders it yet).
// The FIRST row of « Voix et style » (VoiceStyleBlockView's engineRow: engine →
// language → voice → scales, one save). A select, first « Comme le compte
// (recommandé) », then the engine options GROUPED by engine (a group of one =
// one option, as today; several = listed together under the group). ONLY
// while « Comme le compte » is selected, one line names what it means today. Every supplier / model word comes ONLY from the
// `engineChoice` prop (options[].label / .version): this file holds none, so
// the bundle allow-list can admit names for this component and those two
// keys only (components/vox/engine-choice.ts documents the shape).
import { useId } from "react";
import { useTranslations } from "next-intl";

import { autoMeansOption, engineGroups, optionText, type EngineChoice, type OptionKey } from "./engine-choice";
import { PanelRow } from "./Panel";

export type EngineSelectProps = {
  engineChoice: EngineChoice;
  /** The option on screen ("auto" = as the account). */
  value: "auto" | OptionKey;
  onChange: (key: "auto" | OptionKey) => void;
  disabled?: boolean;
};

export function EngineSelect({ engineChoice, value, onChange, disabled }: EngineSelectProps) {
  const t = useTranslations("Vox");
  const id = useId();
  const auto = autoMeansOption(engineChoice);
  return (
    <PanelRow label={<label htmlFor={`${id}-engine`}>{t("settings.engine")}</label>}>
      <div className="vx-acct-voice__col">
        <span className="vx-select">
          <select id={`${id}-engine`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} data-engine-select>
            <option value="auto">{t("account.engineSelect.auto")}</option>
            {engineGroups(engineChoice).map((g) =>
              g.options.length === 1 ? (
                <option key={g.options[0].key} value={g.options[0].key}>
                  {optionText(g.options[0])}
                </option>
              ) : (
                <optgroup key={g.group} label={g.options[0].label} data-engine-group={g.group}>
                  {g.options.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.known ? o.version : o.label}
                    </option>
                  ))}
                </optgroup>
              ),
            )}
          </select>
        </span>
        {auto && value === "auto" ? (
          <p className="vx-note" data-engine-auto-means>
            {/* The engine's name never breaks inside itself (the line still wraps around it). Native <option> text can't carry markup (and doesn't wrap). */}
            {t.rich("account.engineSelect.autoMeans", { name: optionText(auto), engine: (chunks) => <span className="vx-acct-engine-name">{chunks}</span> })}
          </p>
        ) : null}
      </div>
    </PanelRow>
  );
}
