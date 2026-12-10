"use client";

/**
 * Shared brick primitive #1: the account-level "developer mode" switch.
 * Lives in account settings; every brick reads the same flag through
 * useDeveloperMode() to show its level-3 fields. A display preference only.
 */

import { useId } from "react";
import { useTranslations } from "next-intl";

import { Switch } from "./Switch";
import { useDeveloperMode } from "./use-developer-mode";

export function DeveloperModeSwitch({ asUserId }: { asUserId?: string | null }) {
  const t = useTranslations("Bricks");
  const { enabled, on, saving, error, set } = useDeveloperMode(asUserId);
  const labelId = useId();
  const descId = useId();
  const loading = enabled === null;

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p id={labelId} className="text-sm font-semibold text-[var(--color-foreground)]">
          {t("developerModeLabel")}
        </p>
        <p id={descId} className="mt-1 text-xs leading-relaxed text-[var(--color-muted-foreground)]">
          {t("developerModeHint")}
        </p>
        {error === "save" && (
          <p role="alert" className="mt-2 text-xs font-semibold text-[#b91c1c]">
            {t("developerModeSaveError")}
          </p>
        )}
      </div>
      <Switch
        checked={on}
        onCheckedChange={(next) => void set(next)}
        aria-labelledby={labelId}
        aria-describedby={descId}
        busy={saving || loading}
        disabled={loading || saving}
      />
    </div>
  );
}
