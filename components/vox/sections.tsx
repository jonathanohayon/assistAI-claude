// The sections of the vox public pages (V2), in C3's order (the hero lives in
// Hero.tsx, behind the skin slots of components/vox/skin): § La réunion (J1),
// § Technologie, § Fonctionnement, § Réglages, § Les deux rôles, § Le
// contrat, § Tarifs, end band. Server components: each page composes the ones
// it shows and numbers them (§ n) in its own order. Built from the kit only;
// J1 adds the landing's photos (Photo.tsx) and still voice bars (VoiceBars).
//
// LAUNCH GATE 5: no latency figure, no measured claim. The only durations
// are the contract's limits (contract-facts.ts), labelled as limits.
// Prices come from components/vox/pricing.ts only (formatted here).
import { Fragment } from "react";

import { SIGN_IN_PATH, signUpPath } from "@/lib/auth/sign-in-path";

import { ActivationLine } from "./ActivationLine";
import { VOX_ANCHORS } from "./anchors";
import { Band } from "./Band";
import { Button, TextLink } from "./Button";
import { CodeBlock } from "./CodeBlock";
import { VOX_CONTRACT, voxEnginePerAgent, voxLanguageFieldText, VOX_LIMITS, voxRequestExample, voxResponseExample, voxVerifySnippet } from "./contract-facts";
import { FigureCaption } from "./FigureCaption";
import { VOX_MESSAGES, voxT } from "./i18n";
import { LimitNote } from "./LimitNote";
import { MOCK_AGENT_URL, MOCK_NUMBERS } from "./mock";
import type { VoxLocale } from "./locales";
import { PriceBlock } from "./PriceBlock";
import { formatVoxAmount, formatVoxMoney, type VoxPricing } from "./pricing";
import { voxHref } from "./routes";
import { Script } from "./Script";
import { Section } from "./Section";
import { SoonTag } from "./SoonTag";
import type { LimitMark } from "./LimitRule";
import { LimitRule, SignalPath } from "./skin";
import { Photo } from "./Photo";
import { SpecTable } from "./SpecTable";
import { SpecimenField, SpecimenNumber, SpecimenResult, Steps } from "./Steps";
import { VoiceBars } from "./VoiceBars";

type Props = { locale: VoxLocale; n: number; flush?: boolean };

/** Anchors, shared by the pages and the links that point at them (components/vox/anchors.ts). */
export { VOX_ANCHORS } from "./anchors";

/** Mock numbers and address (components/vox/mock.ts). */
export { MOCK_AGENT_URL, MOCK_NUMBERS };

// ── § La réunion (J1, F4 #reunion) ──────────────────────────────────────────
// The meeting being built: one call, several agents taking turns. Marked
// "en construction"; the tiles and the transcript are a STILL picture today
// (one speaker on, the others idle). J2 animates the turns through
// data-vx-speaker / data-vx-turn / data-vx-on / data-vx-bars.
const SPEAKERS = ["you", "sales", "support", "finance"] as const;
const MEETING_ON: (typeof SPEAKERS)[number] = "support";

export function MeetingSection({ locale, n }: Props) {
  const t = voxT(locale);
  const name = (s: (typeof SPEAKERS)[number]) => (s === "you" ? t("meeting.you") : t(`phone.agents.${s}`));
  const role = (s: (typeof SPEAKERS)[number]) => (s === "you" ? t("meeting.youRole") : t(`meeting.roles.${s}`));
  const on = (s: (typeof SPEAKERS)[number]) => (s === MEETING_ON ? "" : undefined);
  return (
    <Section id={VOX_ANCHORS.meeting} n={n} label={t("meeting.rail")} title={t("meeting.title")} ground="accent">
      <div className="vx-grid">
        <p className="vx-intro">{t("meeting.intro")}</p>
      </div>
      <div className="vx-meet" data-vx-scene="meeting">
        <p className="vx-meet__h">
          <span className="vx-meet__live">
            <i aria-hidden="true" />
            {t("meeting.live")}
          </span>
          <span className="vx-meet__status">{t("meeting.status")}</span>
        </p>
        <div className="vx-meet__b">
          <figure className="vx-meet__ph">
            <Photo name="meeting" alt={t("photos.meeting")} sizes="(min-width: 56.25rem) 40rem, 100vw" />
            <figcaption className="vx-meet__cap">{t("meeting.caption")}</figcaption>
          </figure>
          <div className="vx-meet__c">
            <ol className="vx-meet__tiles" aria-label={t("meeting.tilesLabel")}>
              {SPEAKERS.map((s) => (
                <li key={s} className="vx-meet__tile" data-vx-speaker={s} data-vx-on={on(s)}>
                  <div>
                    <b>
                      <i className={s === "you" ? "vx-glyph vx-glyph--caller" : "vx-glyph vx-glyph--agent"} aria-hidden="true" />
                      {name(s)}
                    </b>
                    <small>{role(s)}</small>
                    {on(s) === "" ? <span className="vx-sr">{` (${t("meeting.speaking")})`}</span> : null}
                  </div>
                  <VoiceBars n={11} className="vx-meet__bars" />
                </li>
              ))}
            </ol>
            <ol className="vx-meet__tr" aria-label={t("meeting.transcriptLabel")}>
              {SPEAKERS.map((s) => (
                <li key={s} data-vx-turn={s} data-vx-on={on(s)}>
                  <span>{name(s)}</span>
                  {t(`meeting.lines.${s}`)}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </Section>
  );
}

// ── § Technologie ───────────────────────────────────────────────────────────
const STAGES = ["caller", "network", "noise", "engine", "agent", "voice"] as const;

/** `label`: the rail's words (J1 landing: "Pour les développeurs", the hero's link target). */
// `engines`: what Tamara RUNS ON, never a choice; the list the page resolved on the server (engines.ts).
export function TechSection({ locale, n, fig, label, engines }: Props & { fig: number; label?: string; engines: string }) {
  const t = voxT(locale);
  return (
    <Section id={VOX_ANCHORS.tech} n={n} label={label ?? t("tech.rail")} title={t("tech.title")} ground="accent">
      <div className="vx-grid">
        <p className="vx-intro">{t("tech.intro")}</p>
      </div>
      <figure className="vx-fig" data-vx-hair="">
        <SignalPath
          label={t("tech.pathLabel")}
          stages={STAGES.map((s) => ({ name: t(`tech.stages.${s}.name`), sub: t(`tech.stages.${s}.sub`), text: t(`tech.stages.${s}.text`) }))}
        />
        <FigureCaption label={t("labels.fig", { n: fig })}>{t("tech.caption")}</FigureCaption>
      </figure>
      <p className="vx-hosting vx-engines">{t("promise.models", { engines })}</p>
      <p className="vx-hosting">{t("tech.hosting")}</p>
    </Section>
  );
}

// ── § Fonctionnement (J1: F4's three steps beside the hands-free photo) ─────
export function HowSection({ locale, n, flush }: Props) {
  const t = voxT(locale);
  return (
    <Section id={VOX_ANCHORS.how} n={n} label={t("how.rail")} title={t("how.title")} flush={flush}>
      <div className="vx-grid vx-how">
        <div className="vx-how__steps">
          <Steps
            rail
            items={[
              { title: t("how.address.title"), text: t("how.address.text"), specimen: <SpecimenField label={t("how.address.field")} value={MOCK_AGENT_URL} /> },
              { title: t("how.test.title"), text: t("how.test.text"), specimen: <SpecimenResult note={t("how.test.example")}>{t("how.test.result")}</SpecimenResult> },
              { title: t("how.call.title"), text: t("how.call.text"), specimen: <SpecimenNumber>{MOCK_NUMBERS[0]}</SpecimenNumber> },
            ]}
          />
        </div>
        <figure className="vx-fig vx-how__fig vx-shot" data-vx-scene="handsfree" data-vx-hair="">
          <div className="vx-shot__f" dir="ltr">
            <Photo name="handsfree" alt={t("photos.handsfree")} sizes="(min-width: 56.25rem) 32rem, 100vw" />
            {/* The voices on the photo: decorative (the alt text and the caption say it). */}
            <span className="vx-voice vx-voice--you" aria-hidden="true">
              <i className="vx-glyph vx-glyph--caller" />
              {t("how.handsfree.you")}
            </span>
            <span className="vx-voice vx-voice--agent" aria-hidden="true">
              <span>
                <i className="vx-glyph vx-glyph--agent" />
                {t("phone.agents.support")}
              </span>
              <VoiceBars n={13} className="vx-voice__bars" />
            </span>
          </div>
          <FigureCaption label={t("how.handsfree.label")}>{t("how.handsfree.caption")}</FigureCaption>
        </figure>
      </div>
      <div className="vx-acts">
        <TextLink href={voxHref(locale, "how")}>{t("how.more")}</TextLink>
      </div>
    </Section>
  );
}


// ── § Fonctionnement, direction C (VP 14/12): the home's three steps ───────
// The only place the home explains how it works, and the header nav's
// « Fonctionnement » lands on its anchor (VOX_ANCHORS.how) from the home.
// The same three steps as J1's HowSection, restyled in the kit: one white
// card per step (radius / shadow tokens, no border), the wizard's ROUND
// marker (ultramarine, the yellow ring), then the specimen. No photo: the
// hero's frame carries the hands-free scene now.
export const HOME_STEPS = ["address", "test", "call"] as const;

export function HowStepsSection({ locale, n }: Props) {
  const t = voxT(locale);
  const specimen = {
    address: <SpecimenField label={t("how.address.field")} value={MOCK_AGENT_URL} />,
    test: <SpecimenResult note={t("how.test.example")}>{t("how.test.result")}</SpecimenResult>,
    call: <SpecimenNumber>{MOCK_NUMBERS[0]}</SpecimenNumber>,
  } as const;
  return (
    <Section id={VOX_ANCHORS.how} n={n} label={t("how.rail")} title={t("how.title")}>
      <ol className="vx-hsteps" data-vx-cards="">
        {HOME_STEPS.map((k, i) => (
          <li key={k} className="vx-hsteps__card" data-vx-card="" data-vx-step={k}>
            <span className="vx-hsteps__k" aria-hidden="true">
              {i + 1}
            </span>
            <h3 className="vx-hsteps__t">{t(`how.${k}.title`)}</h3>
            <p className="vx-hsteps__p">{t(`how.${k}.text`)}</p>
            <div className="vx-hsteps__in">{specimen[k]}</div>
          </li>
        ))}
      </ol>
      <div className="vx-acts">
        <TextLink href={voxHref(locale, "how")}>{t("how.more")}</TextLink>
      </div>
    </Section>
  );
}


// ── § Réglages par agent ────────────────────────────────────────────────────
export function SettingsSection({ locale, n, tabl, flush = true, enginePerAgent = voxEnginePerAgent() }: Props & { tabl: number; enginePerAgent?: boolean }) {
  const t = voxT(locale);
  const or = <span className="vx-or">{t("settings.or")}</span>;
  const bar = <span className="vx-or">|</span>;
  const per = t("settings.perAgent");
  const rows = [
    { key: t("settings.role"), value: <>{t("roles.lead")}{or}{t("roles.voice")}</>, meta: per },
    { key: t("settings.voice"), value: t("settings.voiceValue"), meta: per },
    { key: t("settings.language"), value: <><span dir="ltr">fr{bar}he{bar}en</span> <em>{t("settings.languageNote")}</em></>, meta: per },
    // Off (default): the engine is an ACCOUNT setting (plus an admin override). M3 on (VOX_ENGINE_CHOICE): chosen per agent.
    { key: t("settings.engine"), value: <>{t("settings.engineValue")} <em>{t(enginePerAgent ? "settings.engineNoteChoice" : "settings.engineNote")}</em></>, meta: enginePerAgent ? per : t("settings.perAccount") },
    { key: t("settings.hold"), value: <>{t("settings.holdValue")} <em>{t("settings.holdNote")}</em></>, meta: t("settings.fixed"), fixed: true },
    {
      key: t("settings.limit"),
      value: <>{t("limits.leadValue")} <em>{t("settings.limitLead")}</em> {t("limits.voiceValue")} <em>{t("settings.limitVoice")}</em></>,
      meta: t("settings.fixed"),
      fixed: true,
    },
    { key: t("settings.number"), value: <>{t("settings.numberValue")} <em>{t("settings.numberNote")}</em></>, meta: t("settings.assigned") },
    { key: t("settings.secret"), value: <>{t("settings.secretValue")} <em>{t("settings.secretNote")}</em></>, meta: per },
    { key: t("settings.onOff"), value: <>{t("kit.pill.online")}{bar}{t("kit.pill.off")}</>, meta: per },
  ].map((r, i) => ({ ...r, ref: `R${i + 1}` }));
  return (
    <Section id={VOX_ANCHORS.settings} n={n} label={t("settings.rail")} title={t("settings.title")} flush={flush}>
      <div className="vx-grid vx-settings">
        <div className="vx-settings__table">
          <SpecTable label={t("settings.label")} head={VOX_MESSAGES[locale].Vox.settings.head} rows={rows} />
          <FigureCaption as="p" label={t("labels.tabl", { n: tabl })}>
            {t("settings.caption")}
          </FigureCaption>
        </div>
        <p className="vx-note vx-settings__side">{t("settings.side")}</p>
      </div>
    </Section>
  );
}

// ── § Les deux rôles ────────────────────────────────────────────────────────
export function ModesSection({ locale, n, flush = true }: Props) {
  const t = voxT(locale);
  const who = (k: "caller" | "toAgent" | "fromAgent" | "tamara") => t(`modes.who.${k}`);
  return (
    <Section id={VOX_ANCHORS.modes} n={n} label={t("modes.rail")} title={t("modes.title")} flush={flush}>
      <div className="vx-grid">
        <article className="vx-mode vx-mode--lead">
          <h3>{t("roles.lead")}</h3>
          <p>{t("modes.leadText")}</p>
          <p className="vx-mode__lim">{t("modes.leadLimit")}</p>
          <Script
            lines={[
              { who: "caller", label: who("caller"), text: t("modes.lead.caller") },
              { who: "toAgent", label: who("toAgent"), field: "question", text: JSON.stringify(t("modes.lead.question")) },
              { who: "fromAgent", label: who("fromAgent"), field: "answer", text: JSON.stringify(t("modes.lead.answer")) },
              { who: "tamara", label: who("tamara"), text: t("modes.lead.tamara") },
            ]}
          />
        </article>
        <Band ground="signal" as="div" className="vx-mode vx-mode--voice">
          <article>
            <h3>{t("roles.voice")}</h3>
            <p>{t("modes.voiceText")}</p>
            <p className="vx-mode__lim">{t("modes.voiceLimit")}</p>
            <Script
              lines={[
                { who: "caller", label: who("caller"), text: t("modes.voice.caller") },
                { who: "toAgent", label: who("toAgent"), field: "caller_said", text: JSON.stringify(t("modes.voice.caller")) },
                { who: "fromAgent", label: who("fromAgent"), field: "answer", text: JSON.stringify(t("modes.voice.answer")) },
                { who: "tamara", label: who("tamara"), text: t("modes.voice.tamara") },
              ]}
            />
          </article>
        </Band>
      </div>
    </Section>
  );
}

// ── § Le contrat ────────────────────────────────────────────────────────────
export function ContractSection({ locale, n, tabl, flush = true }: Props & { tabl: number }) {
  const t = voxT(locale);
  const words = VOX_MESSAGES[locale].Vox.contract.example;
  type FieldKey = "history";
  const fieldRows = [
    ...VOX_CONTRACT.fields.map((f) => ({
      key: <code>{f}</code>,
      // `language`: the ONE text the OpenAPI document also carries (M7, contract-facts.ts).
      value: f === "language" ? voxLanguageFieldText(locale) : t(`contract.fields.${f}.text` as `contract.fields.${FieldKey}.text`, { turns: VOX_CONTRACT.historyTurns }),
      meta: t(`contract.fields.${f}.type` as `contract.fields.${FieldKey}.type`, { hex: VOX_CONTRACT.callIdHex }),
    })),
    { key: <code>{VOX_CONTRACT.header}</code>, value: t("contract.fields.signature.text"), meta: t("contract.fields.signature.type") },
  ];
  return (
    <Section id={VOX_ANCHORS.contract} n={n} label={t("contract.rail")} title={t("contract.title")} flush={flush}>
      <div className="vx-grid vx-contract">
        <div className="vx-contract__l">
          <div className="vx-blk">
            {/* J2: the request types itself, the signature header last (computed over the body). */}
            <CodeBlock label={t("contract.request")} meta={t("contract.requestMeta")} typed={VOX_CONTRACT.header}>
              {voxRequestExample(locale, words)}
            </CodeBlock>
          </div>
          <div className="vx-blk">
            <CodeBlock label={t("contract.response")} meta={t("contract.responseMeta", { status: VOX_CONTRACT.okStatus })}>
              {voxResponseExample(words)}
            </CodeBlock>
          </div>
          <div className="vx-blk">
            <CodeBlock label={t("contract.verify")} meta={t("contract.verifyMeta")}>
              {voxVerifySnippet()}
            </CodeBlock>
          </div>
        </div>
        <div className="vx-contract__r">
          <div className="vx-blk">
            <SpecTable label={t("contract.fieldsLabel")} head={VOX_MESSAGES[locale].Vox.contract.fieldsHead} rows={fieldRows} />
            <FigureCaption as="p" label={t("labels.tabl", { n: tabl })}>
              {t("contract.fieldsCaption")}
            </FigureCaption>
          </div>
        </div>
      </div>
    </Section>
  );
}

// ── § Le contrat, short (landing): one paragraph + the link to the full one ──
export function ContractShortSection({ locale, n, flush = true }: Props) {
  const t = voxT(locale);
  return (
    <Section id={VOX_ANCHORS.contract} n={n} label={t("contractShort.rail")} title={t("contractShort.title")} flush={flush}>
      <div className="vx-grid">
        <div className="vx-short">
          <p>{t("contractShort.text")}</p>
          <div className="vx-acts">
            <TextLink href={`${voxHref(locale, "how")}#${VOX_ANCHORS.contract}`}>{t("contractShort.link")}</TextLink>
          </div>
        </div>
      </div>
    </Section>
  );
}

// ── § Les délais (/fonctionnement): the timing rules in full ────────────────
/** The contract's three limits (+ the POST) as LimitRule marks: the ONLY figures it places. */
function limitMarks(t: ReturnType<typeof voxT>): LimitMark[] {
  return [
    { kind: "start", at: 0, value: t("limits.zero"), label: t("limits.start") },
    { kind: "hold", at: VOX_LIMITS.holdSeconds, value: t("limits.holdValue"), label: t("limits.hold") },
    { kind: "voice", at: VOX_LIMITS.voiceSeconds, value: t("limits.voiceValue"), label: t("limits.voice") },
    { kind: "lead", at: VOX_LIMITS.leadSeconds, value: t("limits.leadValue"), label: t("limits.lead") },
  ];
}

export function TimingSection({ locale, n, tabl, flush = true }: Props & { tabl: number }) {
  const t = voxT(locale);
  const v = (s: string) => (
    <span className="vx-nowrap" dir="ltr">
      {s}
    </span>
  );
  return (
    <Section id={VOX_ANCHORS.timing} n={n} label={t("timing.rail")} title={t("timing.title")} flush={flush}>
      <div className="vx-grid vx-timing">
        <div className="vx-timing__table">
          <SpecTable
            label={t("timing.label")}
            head={VOX_MESSAGES[locale].Vox.timing.head}
            rows={[
              { key: t("timing.hold"), value: v(t("limits.holdValue")), meta: t("timing.holdWhat") },
              { key: t("timing.voice"), value: v(t("limits.voiceValue")), meta: t("timing.voiceWhat") },
              { key: t("timing.lead"), value: v(t("limits.leadValue")), meta: t("timing.leadWhat") },
            ]}
          />
          <FigureCaption as="p" label={t("labels.tabl", { n: tabl })}>
            {t("timing.caption")}
          </FigureCaption>
        </div>
        <div className="vx-timing__note">
          {/* J2: the limits as a live timing diagram (the page's one canvas); limits only, never a measure. */}
          <figure className="vx-fig vx-timing__fig" data-vx-hair="">
            <LimitRule marks={limitMarks(t)} />
            <FigureCaption label={t("labels.fig", { n: 1 })}>{t("hero.figCaption")}</FigureCaption>
          </figure>
          <LimitNote title={t("timing.knownTitle")}>{t("timing.known")}</LimitNote>
        </div>
      </div>
    </Section>
  );
}

// ── § Tarifs, short (landing) ───────────────────────────────────────────────
// `extraOrderable`, here and in PricingSection: the page's one read (pricing-source.ts
// extraAgentOrderable). False = an extra agent cannot be ordered: its price carries « Bientôt ».
export function PricingShortSection({ locale, n, pricing, extraOrderable, flush = true }: Props & { pricing: VoxPricing | null; extraOrderable: boolean }) {
  const t = voxT(locale);
  const money = (x: number) => formatVoxMoney(x, locale);
  const soon = extraOrderable ? null : <SoonTag locale={locale} />;
  const priced = pricing ? t("pricing.title", { base: money(pricing.base), extra: money(pricing.extra) }) : t("pricing.titleNone");
  // The tag stays on the line of the title's last word: alone on its own line it would read as the first agent's too.
  const cut = priced.lastIndexOf(" ") + 1;
  const title =
    pricing && soon ? (
      <>
        {priced.slice(0, cut)}
        <span className="vx-nowrap">
          {priced.slice(cut)} {soon}
        </span>
      </>
    ) : (
      priced
    );
  return (
    <Section id={VOX_ANCHORS.pricing} n={n} label={t("pricing.rail")} title={title} flush={flush}>
      <div className="vx-grid">
        <div className="vx-short">
          <p>{pricing ? t.rich("pricingShort.text", { soon: () => (soon ? <Fragment key="soon"> {soon}</Fragment> : null) }) : t("pricing.unavailable")}</p>
          <div className="vx-acts">
            <Button href={signUpPath("vox", locale)}>{t("pricing.cta")}</Button>
            <TextLink href={voxHref(locale, "pricing")}>{t("pricingShort.link")}</TextLink>
          </div>
        </div>
      </div>
    </Section>
  );
}

// ── Tarifs, full (/tarifs) ──────────────────────────────────────────────────
// No display heading of its own: it follows the page's h1, and the
// "49 € le premier agent…" line is the price table's plain caption (VP nit).
// `ordersOn`: the server's product-orders decision, computed by the page
// (never the env name). Overage is only invoiced as an order line when orders
// are on; until then the page states no per-minute charge.
export function PricingSection({
  locale,
  tabl,
  pricing,
  ordersOn,
  extraOrderable,
  supportEmail,
  supportUrl,
}: {
  locale: VoxLocale;
  tabl: number;
  pricing: VoxPricing | null;
  ordersOn: boolean;
  extraOrderable: boolean;
  /** The support address (the page reads VOX_SUPPORT_EMAIL: lib/vox-support-email.ts); null = none yet. */
  supportEmail: string | null;
  /** The support WhatsApp link (built by the page: lib/support-contact.ts); null = none. */
  supportUrl: string | null;
}) {
  const t = voxT(locale);
  const money = (v: number) => formatVoxMoney(v, locale);
  const dash = "—";
  return (
    <Band ground="surface" id={VOX_ANCHORS.pricing} className="vx-sec vx-sec--flush" aria-label={t("pricing.rail")}>
      <div className="vx-wrap">
      <div className="vx-grid vx-pricing">
        <div className="vx-pricing__block">
          <PriceBlock
            amount={pricing ? money(pricing.base) : null}
            period={t("pricing.perMonth")}
            unavailable={t("pricing.unavailable")}
            items={[
              { label: t("pricing.agent"), value: pricing ? pricing.included : dash },
              { label: t("pricing.number"), value: pricing ? t("pricing.numberValue", { n: pricing.included }) : dash },
              { label: t("pricing.minutes"), value: pricing ? t("pricing.minutesValue", { minutes: pricing.minutes }) : dash },
              { label: t("pricing.languages"), value: <span dir="ltr">{t("pricing.languagesValue")}</span> },
            ]}
          />
        </div>
        <div className="vx-pricing__r">
          {pricing ? (
            <>
              <SpecTable
                label={t("pricing.ladderLabel")}
                head={VOX_MESSAGES[locale].Vox.pricing.ladderHead}
                rows={pricing.ladder.map((r) => ({
                  key: (
                    <>
                      {r.agents}
                      {r.agents === pricing.maxAgents ? <small className="vx-pricing__max">{t("pricing.max")}</small> : null}
                    </>
                  ),
                  value: (
                    <span dir="ltr">
                      {r.extras === 0
                        ? formatVoxAmount(pricing.base, locale)
                        : r.extras === 1
                          ? `${formatVoxAmount(pricing.base, locale)} + ${formatVoxAmount(pricing.extra, locale)}`
                          : `${formatVoxAmount(pricing.base, locale)} + ${r.extras} × ${formatVoxAmount(pricing.extra, locale)}`}
                    </span>
                  ),
                  meta: <span className="vx-pricing__total">{formatVoxAmount(r.total, locale)}</span>,
                }))}
              />
              <FigureCaption as="p" label={t("labels.tabl", { n: tabl })}>
                {t("pricing.tableCaption", { base: money(pricing.base), extra: money(pricing.extra) })}. {t("pricing.ladderCaption", { extra: money(pricing.extra) })}
                {extraOrderable ? null : <> <SoonTag locale={locale} /></>}
              </FigureCaption>
              <p className="vx-note vx-pricing__overage">
                {t("pricing.minutesShared", { minutes: pricing.minutes })}{" "}
                {ordersOn ? t("pricing.overage", { price: formatVoxMoney(pricing.overagePerMin, locale) }) : t("pricing.overageClosed")}
              </p>
              <p className="vx-note vx-pricing__overage">{t("trial.full", { ...pricing.trial })}</p>
            </>
          ) : (
            <p className="vx-note">{t("pricing.unavailable")}</p>
          )}
          <div className="vx-acts">
            <Button href={signUpPath("vox", locale)}>{t("pricing.cta")}</Button>
            <TextLink href={SIGN_IN_PATH.vox(locale)}>{t("pricing.login")}</TextLink>
          </div>
          {/* Activation while online payment is closed; a contact link only once a contact is set. */}
          <ActivationLine t={t} email={supportEmail} waUrl={supportUrl} />
        </div>
      </div>
      </div>
    </Band>
  );
}

// ── End band ────────────────────────────────────────────────────────────────
export function EndBand({ locale }: { locale: VoxLocale }) {
  const t = voxT(locale);
  return (
    <Band ground="accent" className="vx-end" aria-labelledby="vx-end-title">
      <div className="vx-wrap">
        <div className="vx-grid">
          <div className="vx-end__in">
            <h2 id="vx-end-title">
              <span>{t("end.l1")}</span> <span>{t("end.l2")}</span> <span>{t("end.l3")}</span>
            </h2>
            <p>{t("end.text")}</p>
            <div className="vx-acts">
              <Button href={signUpPath("vox", locale)} variant="signal" ground="accent">
                {t("end.cta")}
              </Button>
              <TextLink href={`${voxHref(locale, "how")}#${VOX_ANCHORS.contract}`}>{t("end.docs")}</TextLink>
            </div>
          </div>
          {/* J1: the walking photo (F4 .end-ph). */}
          <figure className="vx-end__ph vx-shot" data-vx-scene="walking">
            <div className="vx-shot__f vx-shot__f--tall">
              <Photo name="walking" alt={t("photos.walking")} sizes="(min-width: 56.25rem) 26rem, 100vw" />
            </div>
            <FigureCaption label={t("end.photoLabel")}>{t("end.photoCaption")}</FigureCaption>
          </figure>
        </div>
      </div>
    </Band>
  );
}
