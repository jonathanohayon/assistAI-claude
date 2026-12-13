// The admin voice counts' SIXTH segment: « accounts with a stored model on
// the retiring list: n », an ICU plural (messages AdminVoiceCounts.retiringModel)
// formatted through next-intl. The admin console renders in French (app/admin/page.tsx
// passes the fr messages), hence the default locale. Client-safe: no catalogue,
// no database, no model id.
import { createTranslator } from "next-intl";

export function formatRetiringModelLine(template: string, n: number, locale: string = "fr"): string {
  const t = createTranslator({
    locale,
    messages: { AdminVoiceCounts: { retiringModel: template } },
    namespace: "AdminVoiceCounts",
  });
  return t("retiringModel", { n });
}

/** The SEVENTH segment: « fallback config: n uses in the last 30 days » (AdminVoiceCounts.configFallbacks), same ICU path. */
export function formatConfigFallbacksLine(template: string, n: number, locale: string = "fr"): string {
  const t = createTranslator({
    locale,
    messages: { AdminVoiceCounts: { configFallbacks: template } },
    namespace: "AdminVoiceCounts",
  });
  return t("configFallbacks", { n });
}

/** The EIGHTH segment: « languages: n stored rows dropping a default language » (AdminVoiceCounts.languageRows). */
export function formatLanguageRowsLine(template: string, n: number, locale: string = "fr"): string {
  const t = createTranslator({
    locale,
    messages: { AdminVoiceCounts: { languageRows: template } },
    namespace: "AdminVoiceCounts",
  });
  return t("languageRows", { n });
}
