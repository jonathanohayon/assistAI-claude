// The landing's hero, simplified (Jonathan, 22/12; VP's 8 points). Left: the
// h1 in Jonathan's words (three lines, the last in ultramarine), one lede,
// three one-line points (the conference tagged « Bientôt »: it is not built
// yet), two pills (sign up / the sample agent, down to the try band) and ONE
// trial line when the price source is read. Right: the hands-free photo in a
// rounded frame, a sample call over it where TWO agents answer (the motion
// layer loops the bubbles; the static render shows all) and a bottom bar that
// says what it is: the conference, its « Bientôt » tag, who is in it. Right under the hero, full width: the flagged TRY card (J3
// seam, `extras.tryField`, #essai) and the other flagged blocks. No tryField
// = no band and no second pill (never a dead link). The developer material
// is reached from its section and the footer.
// No « Recevoir un appel » button: placing a call is a separate decision (VP).
// Server component, complete without JS: one h1 #vx-hero-title with three
// data-vx-line spans, the sign-up CTA. An absent extra
// renders NOTHING.
import { Fragment, type ReactNode } from "react";

import { signUpPath } from "@/lib/auth/sign-in-path";

import { VOX_ANCHORS } from "./anchors";
import { Button } from "./Button";
import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { Photo } from "./Photo";
import type { VoxPricing } from "./pricing";
import { VoiceBars } from "./VoiceBars";

export type HeroExtras = {
  tryField?: ReactNode;
  /** The try card offers the real voice (the page's server-read `voiceTry`): the second pill says « Parler ». */
  tryVoice?: boolean;
  listen?: ReactNode;
  demo?: ReactNode;
};

/** The sample call over the photo: who speaks each bubble, in order (two different agents answer). */
export const HERO_BUBBLES = [
  { key: "q1", who: "you" },
  { key: "a1", who: "support" },
  { key: "a2", who: "billing" },
] as const;

/** The hero's three points, in order; `soon`: not built yet, so tagged. */
export const HERO_POINTS = [
  { key: "number", soon: false },
  { key: "voice", soon: false },
  { key: "conference", soon: true },
] as const;

const POINT_ICONS: Record<(typeof HERO_POINTS)[number]["key"], ReactNode> = {
  number: <path d="M6 3h2.5l1.2 3.6-1.7 1.3a9 9 0 0 0 4.1 4.1l1.3-1.7L17 11.5V14a3 3 0 0 1-3 3A11 11 0 0 1 3 6a3 3 0 0 1 3-3Z" />,
  voice: <path d="M3 8.5v3M6.5 5.5v9M10 3v14M13.5 6.5v7M17 8.5v3" />,
  conference: (
    <>
      <circle cx="7" cy="7" r="2.75" />
      <path d="M2 16c0-2.8 2.2-4.5 5-4.5s5 1.7 5 4.5M12.5 4.5a2.75 2.75 0 0 1 0 5M14.5 11.9c2 .5 3.5 2 3.5 4.1" />
    </>
  ),
};

export function Hero({ locale, pricing, extras = {} }: { locale: VoxLocale; pricing: VoxPricing | null; extras?: HeroExtras }) {
  const t = voxT(locale);
  const side = extras.listen || extras.demo;
  return (
    <>
      <section className="vx-hero vx-hero--c" aria-labelledby="vx-hero-title" data-vx-scene="hero">
        <div className="vx-wrap">
          <div className="vx-hero-c">
            <div className="vx-hero-c__txt">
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
              {/* One line when it fits; else it breaks between the two sentences. */}
              <p className="vx-hero__lede">
                {t("promise.lede").split(/(?<=\.) /).map((s, i) => (
                  <Fragment key={i}>
                    {i ? " " : null}
                    <span className="vx-hero-c__s">{s}</span>
                  </Fragment>
                ))}
              </p>
              <ul className="vx-hero-c__points">
                {HERO_POINTS.map((p) => (
                  <li key={p.key} data-vx-point={p.key}>
                    <svg className="vx-hero-c__ic" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                      {POINT_ICONS[p.key]}
                    </svg>
                    <span>{t(`home.points.${p.key}`)}</span>
                    {p.soon ? <SoonTag locale={locale} /> : null}
                  </li>
                ))}
              </ul>
              <div className="vx-acts">
                <Button href={signUpPath("vox", locale)}>{t("promise.cta")}</Button>
                {extras.tryField ? (
                  <Button href={`#${VOX_ANCHORS.try}`} variant="secondary">
                    {t(extras.tryVoice ? "home.tryVoice" : "home.tryWritten")}
                  </Button>
                ) : null}
              </div>
              {pricing ? <p className="vx-note vx-hero__trial">{t("trial.hero", { ...pricing.trial })}</p> : null}
            </div>
            <HeroMedia locale={locale} />
          </div>
        </div>
      </section>
      {extras.tryField || side ? (
        <div className="vx-tryband" id={VOX_ANCHORS.try}>
          <div className="vx-wrap">
            {extras.tryField ?? null}
            {side ? (
              <div className="vx-hero__side">
                {extras.listen ?? null}
                {extras.demo ?? null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

/** The small « Bientôt » tag, the feature grid's own (one look, one string). */
function SoonTag({ locale }: { locale: VoxLocale }) {
  return <span className="vx-feat__badge">{voxT(locale)("home.features.meeting.badge")}</span>;
}

/** The photo frame: the hands-free photo, the sample call with two agents, the conference's bar (tagged « Bientôt »). */
export function HeroMedia({ locale }: { locale: VoxLocale }) {
  const t = voxT(locale);
  return (
    <figure className="vx-media" data-vx-scene="handsfree">
      <Photo name="handsfree" alt={t("photos.handsfree")} sizes="(min-width: 56.25rem) 44rem, 100vw" priority />
      {/* The motion layer loops the bubbles (in one by one, hold, fade); reduced motion = all three shown. */}
      <ol className="vx-media__convo" aria-label={t("home.media.label")} data-vx-convo="">
        {HERO_BUBBLES.map((b) => (
          <li key={b.key} className={`vx-bubble vx-bubble--${b.who === "you" ? "you" : "agent"}`} data-vx-bubble="" data-vx-speaker={b.who}>
            {b.who === "you" ? (
              <span className="vx-sr">{t("home.media.speaker", { who: t("home.media.you") })}</span>
            ) : (
              <strong className="vx-bubble__who">
                {t(`home.media.agents.${b.who}`)}
                <span className="vx-sr">: </span>
              </strong>
            )}
            {t(`home.media.bubbles.${b.key}`)}
          </li>
        ))}
      </ol>
      <figcaption className="vx-media__bar">
        <span className="vx-media__ic" aria-hidden="true">
          <VoiceBars n={4} className="vx-media__bars" />
        </span>
        <span className="vx-media__who">
          <span className="vx-media__title">
            <strong>{t("home.media.title")}</strong> <SoonTag locale={locale} />
          </span>
          <span className="vx-media__num">
            {t("home.media.agents.support")}, {t("home.media.agents.billing")} · <span className="vx-nowrap">{t("home.media.mode")}</span>
          </span>
        </span>
        <i className="vx-dot" data-vx-dot="" aria-hidden="true" />
      </figcaption>
    </figure>
  );
}
