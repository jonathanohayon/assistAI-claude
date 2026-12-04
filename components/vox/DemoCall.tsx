// J3, "Appelez la démonstration" (F4 .demo, the yellow block): the demo
// number as a tel: link, formatted, and one line on what happens. Server
// component. The page renders it ONLY when the server validated
// VOX_DEMO_NUMBER as E.164 (hero-flags.ts). No figure of ours, no claim of
// speed: the visitor judges by calling.
import { formatPhone } from "@/lib/format-phone";

import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";

export function DemoCall({ locale, e164 }: { locale: VoxLocale; e164: string }) {
  const t = voxT(locale);
  const shown = formatPhone(e164);
  return (
    <div className="vx-demo" data-vx-demo="">
      <h2 className="vx-demo__t">{t("demo.title")}</h2>
      <a className="vx-demo__num" href={`tel:${e164}`} dir="ltr" aria-label={t("demo.callLabel", { number: shown })}>
        {shown}
      </a>
      <p className="vx-demo__p">{t("demo.text")}</p>
    </div>
  );
}
