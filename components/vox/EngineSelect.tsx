"use client";
// M3, the vox « Moteur vocal » row (the agent page, behind VOX_ENGINE_CHOICE).
// The FIRST row of « Voix et style » (VoiceStyleBlockView's engineRow: engine →
// language → voice → scales, one save). A select, first « Comme le compte
// (recommandé) », then the engine options GROUPED by engine (a group of one =
// one option, as today; several = listed together under the group). ONLY
// while « Comme le compte » is selected, one line names the model the calls
// use today WITH THE DRAFT LANGUAGE (`servedNow`: it changes with the language). Every supplier / model word comes ONLY from the
// `engineChoice` prop (options[].label / .version): this file holds none, so
// the bundle allow-list can admit names for this component and those two
// keys only (components/vox/engine-choice.ts documents the shape).
import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";

import { PRICES_NOTE, anyCostKey, withCostLabel, type AdminLocale } from "@/lib/admin-engine-cost";

import { engineGroups, optionText, type EngineChoice, type EngineName, type EngineOption, type OptionKey } from "./engine-choice";
import { PanelRow } from "./Panel";

export type EngineSelectProps = {
  engineChoice: EngineChoice;
  /** The option on screen ("auto" = as the account). */
  value: "auto" | OptionKey;
  onChange: (key: "auto" | OptionKey) => void;
  /** The engine a call in the DRAFT language is served on « as the account » (engine-choice.ts servedNow); null = no line. */
  servedNow: EngineName | null;
  /** The legacy line (engineChoice.storedMismatch) shows while the stored pair is still on screen (no language picked). */
  mismatchOpen?: boolean;
  disabled?: boolean;
};

export function EngineSelect({ engineChoice, value, onChange, servedNow, mismatchOpen, disabled }: EngineSelectProps) {
  const t = useTranslations("Vox");
  const id = useId();
  // An option an admin set (not offered to tenants): « (réglage administrateur) » after its name; a tenant
  // whose agent carries that pin sees it as the current option and can keep it.
  // The SELECTED option shows its full label only (the closed select must not truncate at 390); its marker is the tag
  // under the select. Every other adminOnly option keeps the suffix inside the open list.
  const admin = (o: { key: string; adminOnly?: true }) => (o.adminOnly && o.key !== value ? ` ${t("account.engineSelect.adminOnly")}` : "");
  const selected = engineChoice.options.find((o) => o.key === value);
  // Issue #670: the per-minute cost, ADMIN responses only. The tenant response has no `cost` key → nothing at all
  // (no price, no « prix inconnu », no line); null → « prix inconnu » (lib/admin-engine-cost.ts).
  const appLocale = useLocale();
  const costLocale: AdminLocale = appLocale === "en" || appLocale === "he" ? appLocale : "fr";
  const priced = anyCostKey(engineChoice.options);
  const text = (o: EngineOption) => withCostLabel(optionText(o) + admin(o), o.cost, costLocale);
  return (
    // data-vx-engine-select on the ROOT: scripts/tenant-bundle-match.mjs (outsideEngineSelect) cuts out this subtree, the ONE place names render.
    <PanelRow label={<label htmlFor={`${id}-engine`}>{t("settings.engine")}</label>} data-vx-engine-select>
      <div className="vx-acct-voice__col">
        <span className="vx-select">
          <select id={`${id}-engine`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} data-engine-select>
            <option value="auto">{t("account.engineSelect.auto")}</option>
            {engineGroups(engineChoice).map((g) =>
              g.options.length === 1 ? (
                <option key={g.options[0].key} value={g.options[0].key}>
                  {text(g.options[0])}
                </option>
              ) : (
                <optgroup key={g.group} label={g.options[0].supplier} data-engine-group={g.group}>
                  {g.options.map((o) => (
                    <option key={o.key} value={o.key}>
                      {text(o)}
                    </option>
                  ))}
                </optgroup>
              ),
            )}
          </select>
        </span>
        {priced ? (
          <p className="vx-note" data-prices-note>
            {PRICES_NOTE[costLocale].before + PRICES_NOTE[costLocale].finance + PRICES_NOTE[costLocale].after}
          </p>
        ) : null}
        {selected?.adminOnly ? (
          <span className="vx-acct-engine-tag" data-engine-admin-only>
            {t("account.engineSelect.adminOnly")}
          </span>
        ) : null}
        {servedNow && value === "auto" ? (
          <p className="vx-note" data-engine-auto-means>
            {/* The engine's name never breaks inside itself (the line still wraps around it). Native <option> text can't carry markup (and doesn't wrap). */}
            {t.rich("account.engineSelect.autoMeans", { name: optionText(servedNow), engine: (chunks) => <span className="vx-acct-engine-name">{chunks}</span> })}
          </p>
        ) : null}
        {engineChoice.storedMismatch && mismatchOpen ? (
          <p className="vx-note" data-engine-mismatch>
            {t.rich("account.engineSelect.storedMismatch", {
              language: t(`account.voiceStyle.languages.${engineChoice.storedMismatch.language}`),
              name: optionText(engineChoice.storedMismatch.served),
              engine: (chunks) => <span className="vx-acct-engine-name">{chunks}</span>,
            })}
          </p>
        ) : null}
      </div>
    </PanelRow>
  );
}
