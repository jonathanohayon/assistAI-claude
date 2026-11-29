"use client";

// CopyField: a read-only mono value (white field, LTR, scrolls inside its
// box) and a small secondary "Copier" button. The result is announced in a
// polite live region, in words.
import { useId, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "./Button";

export function CopyField({ label, value, help }: { label: string; value: string; help?: string }) {
  const t = useTranslations("Vox.kit");
  const id = useId();
  const [status, setStatus] = useState<"" | "copied" | "failed">("");
  return (
    <div className="vx-field vx-field--wide">
      <span className="vx-field__label" id={`${id}-label`}>
        {label}
      </span>
      <div className="vx-copy">
        <output className="vx-copy__value" dir="ltr" tabIndex={0} aria-labelledby={`${id}-label`} id={`${id}-value`}>
          {value}
        </output>
        <Button
          variant="secondary"
          size="sm"
          aria-describedby={`${id}-label`}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setStatus("copied");
            } catch {
              setStatus("failed");
            }
          }}
        >
          {t("copy")}
        </Button>
      </div>
      {help ? <p className="vx-field__help">{help}</p> : null}
      <p className="vx-copy__status" role="status">
        {status === "copied" ? t("copied") : status === "failed" ? t("copyFailed") : ""}
      </p>
    </div>
  );
}
