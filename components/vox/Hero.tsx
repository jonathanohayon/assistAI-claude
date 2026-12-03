// The landing's hero (V2, C3 .hero; it holds the page's h1). Behind the skin
// slot components/vox/skin: an animated hero replaces this file's export
// there. Its figure is the LimitRule SLOT (imported from the skin), so a new
// limits figure re-skins it too. LAUNCH GATE 5: the figure shows the
// contract's limits only.
import { VOX_ANCHORS } from "./anchors";
import { Button, TextLink } from "./Button";
import { VOX_LIMITS } from "./contract-facts";
import { FigureCaption } from "./FigureCaption";
import { voxT } from "./i18n";
import type { LimitMark } from "./LimitRule";
import type { VoxLocale } from "./locales";
import type { VoxPricing } from "./pricing";
import { voxHref } from "./routes";
import { LimitRule } from "./skin";
import { signUpPath } from "@/lib/auth/sign-in-path";

type T = ReturnType<typeof voxT>;

function limitMarks(t: T): LimitMark[] {
  return [
    { kind: "start", at: 0, value: t("limits.zero"), label: t("limits.start") },
    { kind: "hold", at: VOX_LIMITS.holdSeconds, value: t("limits.holdValue"), label: t("limits.hold") },
    { kind: "voice", at: VOX_LIMITS.voiceSeconds, value: t("limits.voiceValue"), label: t("limits.voice") },
    { kind: "lead", at: VOX_LIMITS.leadSeconds, value: t("limits.leadValue"), label: t("limits.lead") },
  ];
}

export function Hero({ locale, pricing }: { locale: VoxLocale; pricing: VoxPricing | null }) {
  const t = voxT(locale);
  return (
    <section className="vx-hero" aria-labelledby="vx-hero-title">
      <div className="vx-wrap">
        <h1 id="vx-hero-title" className="vx-hero__h1">
          {t("hero.title")}
        </h1>
        <div className="vx-grid vx-hero__b">
          <div className="vx-hero__txt">
            <p className="vx-hero__lede">{t("hero.lede")}</p>
            <div className="vx-acts">
              <Button href={signUpPath("vox", locale)}>{t("hero.cta")}</Button>
              <TextLink href={`${voxHref(locale, "how")}#${VOX_ANCHORS.contract}`}>{t("hero.contract")}</TextLink>
            </div>
            {pricing ? <p className="vx-note vx-hero__trial">{t("trial.hero", { ...pricing.trial })}</p> : null}
            <p className="vx-note vx-hero__limit">
              <b>{t("hero.limitLabel")}</b> {t("hero.limit")}
            </p>
          </div>
          <figure className="vx-fig vx-hero__fig">
            <LimitRule marks={limitMarks(t)} />
            <FigureCaption label={t("labels.fig", { n: 1 })}>{t("hero.figCaption")}</FigureCaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
