// The landing's PROMISE-FIRST hero (J1, mockup F4), behind the Hero skin
// slot (components/vox/skin): the h1 in Jonathan's words, the lede, the
// sign-up action and the way down to the developer material, the phone
// scene (fig. 1), then one sober line saying which realtime voice engines
// Tamara runs on (engines.ts: the served ones only; names only, no logo,
// no ranking, no version). Server component, complete
// without JS; J2 animates the hooks (data-vx-scene, data-vx-line).
// Same props and accessible content as the V2 hero (Hero.tsx): one h1
// #vx-hero-title, the sign-up CTA, the trial line when the price source is read.
//
// J3 SEAM: `extras` takes the flagged blocks (the "Collez l'adresse + Tester"
// field, "Écouter un appel", "Appelez la démonstration"). The landing passes
// each one only when its server flag is on (app/vox-site/[locale]/hero-flags.ts),
// and an absent extra renders NOTHING (no wrapper, no placeholder).
import type { ReactNode } from "react";

import { signUpPath } from "@/lib/auth/sign-in-path";

import { VOX_ANCHORS } from "./anchors";
import { Button, TextLink } from "./Button";
import { voxEngineList } from "./engines";
import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { PhoneScene } from "./PhoneScene";
import type { VoxPricing } from "./pricing";

export type HeroExtras = { tryField?: ReactNode; listen?: ReactNode; demo?: ReactNode };

export function Hero({ locale, pricing, extras = {} }: { locale: VoxLocale; pricing: VoxPricing | null; extras?: HeroExtras }) {
  const t = voxT(locale);
  const side = extras.listen || extras.demo;
  return (
    <section className="vx-hero vx-hero--promise" aria-labelledby="vx-hero-title" data-vx-scene="hero">
      <div className="vx-wrap">
        {/* One composition: the h1 and the text in one column, the phone
            beside them, centred on both (vox.css grid areas, from 900 px).
            Under 900 the source order reads h1, phone, text. */}
        <div className="vx-grid vx-hero__b">
          <h1 id="vx-hero-title" className="vx-hero__h1">
            <span className="vx-line" data-vx-line="0">
              {t("promise.l1")}
            </span>{" "}
            <span className="vx-line" data-vx-line="1">
              {t("promise.l2")}
            </span>{" "}
            <span className="vx-line" data-vx-line="2">
              {t("promise.l3")}
            </span>
          </h1>
          <PhoneScene locale={locale} fig={1} />
          <div className="vx-hero__txt">
            <p className="vx-hero__lede">{t("promise.lede")}</p>
            {extras.tryField ?? null}
            <div className="vx-acts">
              <Button href={signUpPath("vox", locale)}>{t("promise.cta")}</Button>
              <TextLink href={`#${VOX_ANCHORS.tech}`}>{t("promise.developers")}</TextLink>
            </div>
            {pricing ? <p className="vx-note vx-hero__trial">{t("trial.hero", { ...pricing.trial })}</p> : null}
          </div>
          {side ? (
            <div className="vx-hero__side">
              {extras.listen ?? null}
              {extras.demo ?? null}
            </div>
          ) : null}
        </div>
        {/* What Tamara RUNS ON (the served engines only, engines.ts), never a choice. */}
        <p className="vx-models">{t("promise.models", { engines: voxEngineList(locale) })}</p>
      </div>
    </section>
  );
}
