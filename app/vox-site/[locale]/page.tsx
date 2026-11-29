import type { Metadata } from "next";

import { Button } from "@/components/vox/Button";
import { FigureCaption } from "@/components/vox/FigureCaption";
import { voxT } from "@/components/vox/i18n";
import { voxHref } from "@/components/vox/routes";
import { SpecTable } from "@/components/vox/SpecTable";

import { requireVox } from "./guard";

// V0 home: the shell + a short hero in C3's type. The landing proper is V2.
// LAUNCH GATE (tokens v1 §13): no latency figure. The only figures here are
// the contract's limits, set in Plex Mono, and the caption says they are
// limits, not measurements.
// Metadata is guarded too: Next resolves a page's metadata even when the
// layout answers 404, so a static `metadata` would leak the title into the
// 404 payload of a direct /vox-site request.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return { title: t("meta.title"), description: t("meta.description"), robots: { index: false, follow: false } };
}

export default async function VoxHome({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  // The layout guards already; the page guards too so it never renders alone.
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return (
    <section className="vx:pt-9 vx:pb-12 vx:wide:pt-11 vx:wide:pb-13" aria-labelledby="vx-hero-title">
      <div className="vx-wrap">
        <h1 id="vx-hero-title" className="vx:text-display-xl vx:max-w-[13.2em]">
          {t("home.title")}
        </h1>
        <div className="vx-grid vx:mt-9 vx:gap-y-9 vx:items-start">
          <div className="vx:wide:col-start-1 vx:wide:col-end-6">
            <p className="vx:text-lede vx:max-w-[34em] vx:m-0">{t("home.lede")}</p>
            <div className="vx:flex vx:flex-wrap vx:items-center vx:gap-x-6 vx:gap-y-3 vx:mt-6">
              <Button href={voxHref(locale, "signup")}>{t("home.cta")}</Button>
              <Button href={voxHref(locale, "how")} variant="ghost">
                {t("home.secondary")}
              </Button>
            </div>
          </div>
          <figure className="vx:m-0 vx:wide:col-start-7 vx:wide:col-end-13">
            <SpecTable
              label={t("home.limitsLabel")}
              head={{ key: t("home.limitsHead.key"), value: t("home.limitsHead.value"), meta: t("home.limitsHead.meta") }}
              rows={[
                { key: t("home.limits.hold"), value: <LimitValue v={t("home.limits.holdValue")} note={t("home.limits.holdNote")} />, meta: t("home.limits.editable") },
                { key: t("home.limits.voice"), value: <LimitValue v={t("home.limits.voiceValue")} note={t("home.limits.voiceNote")} />, meta: t("home.limits.fixed"), fixed: true },
                { key: t("home.limits.lead"), value: <LimitValue v={t("home.limits.leadValue")} note={t("home.limits.leadNote")} />, meta: t("home.limits.fixed"), fixed: true },
              ]}
            />
            <FigureCaption label={t("home.limitsCaptionLabel")}>{t("home.limitsCaption")}</FigureCaption>
          </figure>
        </div>
      </div>
    </section>
  );
}

function LimitValue({ v, note }: { v: string; note: string }) {
  return (
    <>
      <span className="vx:block vx:text-data-lg vx:font-medium vx:text-ultramarine vx:whitespace-nowrap" dir="ltr">
        {v}
      </span>
      <em>{note}</em>
    </>
  );
}
