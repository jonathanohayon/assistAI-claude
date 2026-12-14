// The landing's hero, direction C (Jonathan, 13/12; board « Accueil C »),
// behind the Hero skin slot (components/vox/skin). Left: the badge « Essai
// gratuit, sans carte », the h1 in Jonathan's words (its last line in
// ultramarine), the lede, two pills (sign up / for developers), the trial
// line when the price source is read, then the flagged TRY card (J3 seam,
// `extras.tryField`) and the other flagged blocks. Right: the hands-free
// photo in a rounded frame, a sample conversation over it (three bubbles;
// the motion layer loops them, the static render shows all three) and a
// bottom bar (the agent's name, a mock number, a live dot). No « Recevoir un
// appel » button: placing a call is a separate decision (VP).
// Server component, complete without JS. Same props and accessible content
// as the earlier heroes: one h1 #vx-hero-title with three data-vx-line
// spans, the sign-up CTA, the engines line. An absent extra renders NOTHING.
import type { ReactNode } from "react";

import { signUpPath } from "@/lib/auth/sign-in-path";

import { VOX_ANCHORS } from "./anchors";
import { Button } from "./Button";
import { voxEngineList } from "./engines";
import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { MOCK_NUMBERS } from "./mock";
import { Photo } from "./Photo";
import type { VoxPricing } from "./pricing";
import { VoiceBars } from "./VoiceBars";

export type HeroExtras = { tryField?: ReactNode; listen?: ReactNode; demo?: ReactNode };

/** The sample conversation over the photo: who speaks each bubble, in order. */
export const HERO_BUBBLES = [
  { key: "q1", who: "you" },
  { key: "a1", who: "agent" },
  { key: "q2", who: "you" },
] as const;

export function Hero({ locale, pricing, extras = {} }: { locale: VoxLocale; pricing: VoxPricing | null; extras?: HeroExtras }) {
  const t = voxT(locale);
  const side = extras.listen || extras.demo;
  return (
    <section className="vx-hero vx-hero--c" aria-labelledby="vx-hero-title" data-vx-scene="hero">
      <div className="vx-wrap">
        <div className="vx-hero-c">
          <div className="vx-hero-c__txt">
            <p className="vx-hero-c__badge">
              <i aria-hidden="true" />
              {t("home.badge")}
            </p>
            <h1 id="vx-hero-title" className="vx-hero__h1">
              <span className="vx-line" data-vx-line="0">
                {t("promise.l1")}
              </span>{" "}
              <span className="vx-line" data-vx-line="1">
                {t("promise.l2")}
              </span>{" "}
              <span className="vx-line vx-hero-c__accent" data-vx-line="2">
                {t("promise.l3")}
              </span>
            </h1>
            <p className="vx-hero__lede">{t("promise.lede")}</p>
            <div className="vx-acts">
              <Button href={signUpPath("vox", locale)}>{t("promise.cta")}</Button>
              <Button href={`#${VOX_ANCHORS.tech}`} variant="secondary">
                {t("promise.developers")}
              </Button>
            </div>
            {pricing ? <p className="vx-note vx-hero__trial">{t("trial.hero", { ...pricing.trial })}</p> : null}
            {extras.tryField ?? null}
            {side ? (
              <div className="vx-hero__side">
                {extras.listen ?? null}
                {extras.demo ?? null}
              </div>
            ) : null}
          </div>
          <HeroMedia locale={locale} />
        </div>
        {/* What Tamara RUNS ON (the served engines only, engines.ts), never a choice. */}
        <p className="vx-models">{t("promise.models", { engines: voxEngineList(locale) })}</p>
      </div>
    </section>
  );
}

/** The photo frame: the hands-free photo, the sample conversation, the agent's bar. */
export function HeroMedia({ locale }: { locale: VoxLocale }) {
  const t = voxT(locale);
  const agent = t("phone.agents.support");
  const you = t("home.media.you");
  return (
    <figure className="vx-media" data-vx-scene="handsfree">
      <Photo name="handsfree" alt={t("photos.handsfree")} sizes="(min-width: 56.25rem) 44rem, 100vw" priority />
      {/* The motion layer loops the bubbles (in one by one, hold, fade); reduced motion = all three shown. */}
      <ol className="vx-media__convo" aria-label={t("home.media.label")} data-vx-convo="">
        {HERO_BUBBLES.map((b) => (
          <li key={b.key} className={`vx-bubble vx-bubble--${b.who}`} data-vx-bubble="">
            <span className="vx-sr">{t("home.media.speaker", { who: b.who === "you" ? you : agent })}</span>
            {t(`home.media.bubbles.${b.key}`)}
          </li>
        ))}
      </ol>
      <figcaption className="vx-media__bar">
        <span className="vx-media__ic" aria-hidden="true">
          <VoiceBars n={4} className="vx-media__bars" />
        </span>
        <span className="vx-media__who">
          <strong>{agent}</strong>
          <span className="vx-media__num">
            <span dir="ltr">{MOCK_NUMBERS[1]}</span> · {t("home.media.mode")}
          </span>
        </span>
        <i className="vx-dot" data-vx-dot="" aria-hidden="true" />
      </figcaption>
    </figure>
  );
}
