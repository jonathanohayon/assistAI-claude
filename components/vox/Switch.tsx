"use client";

// Switch (C2 .switch): a pill track (direction C, 13/12), round knob (v1 decision 4). A native
// <button role="switch">: Space and Enter toggle it with no key handler of
// ours, and it is focusable and labelled by its own text. The state is also
// written out (mono, beside the track), so it never rests on colour alone.
import { useState } from "react";
import { useTranslations } from "next-intl";

export function Switch({
  label,
  checked,
  defaultChecked = false,
  onCheckedChange,
  stateLabels,
  disabled,
  waiting,
  id,
}: {
  label: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (next: boolean) => void;
  /** Words for the two states; default "Activé" / "Désactivé". "" where the label already says it. */
  stateLabels?: { on: string; off: string };
  disabled?: boolean;
  /** Its own change is running: no effect meanwhile, but the keyboard's focus stays (Button.tsx). */
  waiting?: boolean;
  id?: string;
}) {
  const t = useTranslations("Vox.kit");
  const [inner, setInner] = useState(defaultChecked);
  const on = checked ?? inner;
  const words = stateLabels ?? { on: t("switchOn"), off: t("switchOff") };
  const word = on ? words.on : words.off;
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={on}
      disabled={disabled}
      aria-disabled={waiting || undefined}
      className="vx-switch"
      onClick={() => {
        if (waiting) return;
        const next = !on;
        if (checked === undefined) setInner(next);
        onCheckedChange?.(next);
      }}
    >
      <span className="vx-switch__track" aria-hidden="true" />
      <span>{label}</span>
      {word ? (
        <span className="vx-switch__state" aria-hidden="true">
          {word}
        </span>
      ) : null}
    </button>
  );
}
