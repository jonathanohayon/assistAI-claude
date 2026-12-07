"use client";
// A five-stop style scale (voice module, VP 07/12): a native radio group (arrow
// keys move between stops, one focus ring), the plain words at its two ENDS
// only, the middle stop marked « par défaut ». The middle is "absent" (today's
// behaviour): the value is 0..4, or null for the middle. Choosing the middle
// reports null (absent), even from a preset (the first edit drops the preset).
import { useTranslations } from "next-intl";

/** A stored stop. The middle (2) is normally stored as ABSENT (null); it is explicit only while an account
 *  still shows an old preset's pair (VP 07/12: then the middle is NOT « par défaut »). */
export type StyleStop = 0 | 1 | 2 | 3 | 4;
export const STYLE_STOPS = [0, 1, 2, 3, 4] as const;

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
  /** null = the middle stop (« par défaut », stored as absent). */
  value: StyleStop | null;
  onChange: (next: StyleStop | null) => void;
  disabled?: boolean;
  /** The account still shows an old preset's pair: the current stop is marked, and NO stop reads « par défaut »
   *  (the default is the ABSENT middle, which a preset is not). */
  preset?: boolean;
}) {
  const t = useTranslations("Vox.account.voiceStyle");
  const current = value ?? 2;
  return (
    <div className="vx-acct-scale" role="radiogroup" aria-label={label} data-scale={name}>
      <span className="vx-acct-scale__end" aria-hidden="true">
        {low}
      </span>
      <span className="vx-acct-scale__track">
        {STYLE_STOPS.map((s) => (
          <label key={s} className="vx-acct-scale__stop" data-stop={s} data-on={current === s ? "" : undefined} data-mid={s === 2 && !preset ? "" : undefined}>
            <input
              type="radio"
              name={name}
              value={String(s)}
              checked={current === s}
              disabled={disabled}
              onChange={() => onChange(s === 2 ? null : (s as StyleStop))}
              aria-label={s === 2 && !preset ? t("stopDefault", { label }) : t("stop", { label, n: s + 1, total: STYLE_STOPS.length })}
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
