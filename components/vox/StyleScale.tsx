"use client";
// A five-stop style scale (voice module, VP 07/12): a native radio group (arrow
// keys move between stops, one focus ring), the plain words at its two ENDS
// only, the middle stop marked « par défaut » (never on an old preset's
// scale). Controlled: the value is the stop the draft shows (0..4); a choice
// reports the stop and the block runs it through ui-core editScale.
import { useTranslations } from "next-intl";

import type { StyleStop } from "./voice-style-draft";

const STOPS: readonly StyleStop[] = [0, 1, 2, 3, 4];

export function StyleScale({
  name,
  label,
  low,
  high,
  value,
  onChange,
  disabled,
  preset = false,
}: {
  /** The radio group's name (unique on the page). */
  name: string;
  label: string;
  low: string;
  high: string;
  /** The stop the draft shows. */
  value: StyleStop;
  onChange: (next: StyleStop) => void;
  disabled?: boolean;
  /** The account still shows an old preset's pair: the current stop is marked, and NO stop reads « par défaut »
   *  (the default is the ABSENT middle, which a preset is not). */
  preset?: boolean;
}) {
  const t = useTranslations("Vox.account.voiceStyle");
  const current = value;
  return (
    <div className="vx-acct-scale" role="radiogroup" aria-label={label} data-scale={name}>
      <span className="vx-acct-scale__end" aria-hidden="true">
        {low}
      </span>
      <span className="vx-acct-scale__track">
        {STOPS.map((s) => (
          <label key={s} className="vx-acct-scale__stop" data-stop={s} data-on={current === s ? "" : undefined} data-mid={s === 2 && !preset ? "" : undefined}>
            <input
              type="radio"
              name={name}
              value={String(s)}
              checked={current === s}
              disabled={disabled}
              onChange={() => onChange(s)}
              aria-label={s === 2 && !preset ? t("stopDefault", { label }) : t("stop", { label, n: s + 1, total: STOPS.length })}
            />
            <span className="vx-acct-scale__dot" aria-hidden="true" />
          </label>
        ))}
        {preset ? null : (
          <span className="vx-acct-scale__default" aria-hidden="true">
            {t("default")}
          </span>
        )}
      </span>
      <span className="vx-acct-scale__end" aria-hidden="true">
        {high}
      </span>
    </div>
  );
}
