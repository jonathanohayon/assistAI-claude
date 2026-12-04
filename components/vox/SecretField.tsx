"use client";

// SecretField: secrets are WRITE-ONLY. A secret value is shown ONCE, right
// after it is created or regenerated (state="revealed": the CopyField plus
// "copy it now, it won't be shown again"); afterwards the field only says it
// is set (state="set": the label, a mono "Défini" and a "Régénérer" button).
// The type is a discriminated union: in state="set" a `value` does not
// compile, so a page cannot hand a stored secret back to the browser through
// this component.
// Reuses: CopyField (revealed), Button secondary/sm, the vx-field / vx-copy
// classes and the mono data utilities; no new CSS, no new class.
import { useId } from "react";
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import { CopyField } from "./CopyField";

// V5: `readOnly` (state="set" only) draws the status without the button, for
// a page where regenerating is not open (CONNECTORS_WRITE closed): no
// control that looks usable. `labelHidden`: a row heading already shows the
// label; it stays for assistive tech.
export type SecretFieldProps =
  | { state: "set"; label: string; onRegenerate: () => void; help?: string; value?: never; readOnly?: never; labelHidden?: boolean }
  | { state: "set"; label: string; readOnly: true; onRegenerate?: never; help?: string; value?: never; labelHidden?: boolean }
  | { state: "revealed"; label: string; value: string; onRegenerate?: never; help?: never; readOnly?: never; labelHidden?: boolean };

export function SecretField(props: SecretFieldProps) {
  const t = useTranslations("Vox.kit");
  const id = useId();
  if (props.state === "revealed") {
    return (
      <div data-state="revealed">
        <CopyField label={props.label} value={props.value} help={t("secretOnce")} labelHidden={props.labelHidden} />
      </div>
    );
  }
  return (
    <div className="vx-field vx-field--wide" data-state="set">
      <span className={props.labelHidden ? "vx-field__label vx-sr" : "vx-field__label"} id={`${id}-label`}>
        {props.label}
      </span>
      <div className="vx-copy">
        <output className="vx:flex vx:items-center vx:min-h-(--vx-hit) vx:font-mono vx:text-data vx:font-medium" aria-labelledby={`${id}-label`}>
          {t("secretSet")}
        </output>
        {props.readOnly ? null : (
          <Button variant="secondary" size="sm" aria-describedby={`${id}-label`} onClick={props.onRegenerate}>
            {t("regenerate")}
          </Button>
        )}
      </div>
      {props.help ? <p className="vx-field__help">{props.help}</p> : null}
    </div>
  );
}
