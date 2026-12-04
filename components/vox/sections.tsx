// The sections of the vox public pages (V2), in C3's order: hero, § Technologie,
// § Fonctionnement, § Réglages, § Les deux rôles, § Le contrat, § Tarifs, end
// band. Server components: each page composes the ones it shows and numbers
// them (§ n) in its own order. Built from the kit only.
//
// LAUNCH GATE 5: no latency figure, no measured claim. The only durations
// are the contract's limits (contract-facts.ts), labelled as limits.
// Prices come from components/vox/pricing.ts only (formatted here).
import { SIGN_IN_PATH, signUpPath } from "@/lib/auth/sign-in-path";

import { Band } from "./Band";
import { Button, TextLink } from "./Button";
import { CodeBlock } from "./CodeBlock";
import { VOX_CONTRACT, VOX_ENGINE_PER_AGENT, VOX_LIMITS, voxRequestExample, voxResponseExample, voxVerifySnippet } from "./contract-facts";
import { FigureCaption } from "./FigureCaption";
import { VOX_MESSAGES, voxT } from "./i18n";
import { LimitNote } from "./LimitNote";
import { LimitRule, type LimitMark } from "./LimitRule";
import type { VoxLocale } from "./locales";
import { PriceBlock } from "./PriceBlock";
import { formatVoxAmount, formatVoxMoney, type VoxPricing } from "./pricing";
import { voxHref } from "./routes";
import { Script } from "./Script";
import { Section } from "./Section";
import { SignalPath } from "./SignalPath";
import { SlotList, type Slot } from "./SlotList";
import { SpecTable } from "./SpecTable";
import { SpecimenChoice, SpecimenField, SpecimenNumber, Steps } from "./Steps";
import { VOX_SUPPORT_EMAIL, voxSupportHref } from "./support";

type T = ReturnType<typeof voxT>;

/**
 * The activation line while online payment is closed (pricing page and
 * billing page): « Le paiement en ligne ouvre bientôt. », plus « Une question ?
 * Écrivez-nous. » with a mailto ONLY when a support address is set
 * (components/vox/support.ts VOX_SUPPORT_EMAIL; null today → the sentence alone).
 * Vox's own keys: reception's DashboardBilling.checkoutClosed is not reused.
 */
export function ActivationLine({ t, email = VOX_SUPPORT_EMAIL, className }: { t: T; email?: string | null; className?: string }) {
  const href = voxSupportHref(t("activate.greeting"), email);
  return (
    <div className={className ? `vx-activate ${className}` : "vx-activate"} data-activate>
      <p className="vx-note">
        {t("activate.text")}
        {href ? (
          <>
            {" "}
            {t("activate.ask")}{" "}
            <a className="vx-lnk" href={href} data-support>
              {t("activate.write")}
            </a>
          </>
        ) : null}
      </p>
    </div>
  );
}
type Props = { locale: VoxLocale; n: number; flush?: boolean };

/** Anchors, shared by the pages and the links that point at them. */
export const VOX_ANCHORS = { tech: "technologie", how: "fonctionnement", settings: "reglages", modes: "roles", contract: "contrat", timing: "delais", pricing: "tarifs" } as const;

/** Mock phone numbers (the +33 1 00 00 00 0x reserved-looking range), never real lines. */
export const MOCK_NUMBERS = ["+33 1 00 00 00 01", "+33 1 00 00 00 02", "+33 1 00 00 00 03", "+33 1 00 00 00 04"] as const;
/** Mock agent address of the specimens. */
export const MOCK_AGENT_URL = "https://agent.example.test/voix";

function limitMarks(t: T): LimitMark[] {
  return [
    { kind: "start", at: 0, value: t("limits.zero"), label: t("limits.start") },
    { kind: "hold", at: VOX_LIMITS.holdSeconds, value: t("limits.holdValue"), label: t("limits.hold") },
    { kind: "voice", at: VOX_LIMITS.voiceSeconds, value: t("limits.voiceValue"), label: t("limits.voice") },
    { kind: "lead", at: VOX_LIMITS.leadSeconds, value: t("limits.leadValue"), label: t("limits.lead") },
  ];
}

// ── Hero (landing only: it holds the page's h1) ─────────────────────────────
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

// ── § Technologie ───────────────────────────────────────────────────────────
const STAGES = ["caller", "network", "noise", "engine", "agent", "voice"] as const;

export function TechSection({ locale, n, fig }: Props & { fig: number }) {
  const t = voxT(locale);
  return (
    <Section id={VOX_ANCHORS.tech} n={n} label={t("tech.rail")} title={t("tech.title")} ground="ultramarine">
      <div className="vx-grid">
        <p className="vx-intro">{t("tech.intro")}</p>
      </div>
      <figure className="vx-fig">
        <SignalPath
          label={t("tech.pathLabel")}
          stages={STAGES.map((s) => ({ name: t(`tech.stages.${s}.name`), sub: t(`tech.stages.${s}.sub`), text: t(`tech.stages.${s}.text`) }))}
        />
        <FigureCaption label={t("labels.fig", { n: fig })}>{t("tech.caption")}</FigureCaption>
      </figure>
      <p className="vx-hosting">{t("tech.hosting")}</p>
    </Section>
  );
}

// ── § Fonctionnement ────────────────────────────────────────────────────────
export function HowSection({ locale, n, fig, maxAgents, flush }: Props & { fig: number; maxAgents: number | null }) {
  const t = voxT(locale);
  const slots: Slot[] = [
    { number: MOCK_NUMBERS[0], name: t("how.agents.orders"), state: "online" },
    { number: MOCK_NUMBERS[1], name: t("how.agents.quotes"), state: "off" },
    { number: MOCK_NUMBERS[2], name: t("how.agents.support"), state: "unreachable" },
    { number: MOCK_NUMBERS[3], name: t("how.agents.trial"), state: "setup_incomplete" },
  ];
  return (
    <Section id={VOX_ANCHORS.how} n={n} label={t("how.rail")} title={t("how.title")} flush={flush}>
      <div className="vx-grid vx-how">
        <div className="vx-how__steps">
          <Steps
            items={[
              { title: t("how.address.title"), text: t("how.address.text"), specimen: <SpecimenField label={t("how.address.field")} value={MOCK_AGENT_URL} /> },
              {
                title: t("how.role.title"),
                text: t("how.role.text"),
                specimen: <SpecimenChoice options={[t("roles.lead"), t("roles.voice")]} selected={0} selectedLabel={t("how.role.selected")} />,
              },
              { title: t("how.call.title"), text: t("how.call.text"), specimen: <SpecimenNumber>{MOCK_NUMBERS[0]}</SpecimenNumber> },
            ]}
          />
        </div>
        <figure className="vx-fig vx-how__fig" aria-label={t("how.slotsLabel")}>
          <SlotList slots={slots} max={maxAgents ?? slots.length} freeLabel={t("how.free")} />
          <FigureCaption label={t("labels.fig", { n: fig })}>{maxAgents === null ? t("how.slotsCaptionNone") : t("how.slotsCaption", { max: maxAgents })}</FigureCaption>
        </figure>
      </div>
      <div className="vx-acts">
        <TextLink href={voxHref(locale, "how")}>{t("how.more")}</TextLink>
      </div>
    </Section>
  );
}

// ── § Réglages par agent ────────────────────────────────────────────────────
export function SettingsSection({ locale, n, tabl, flush = true }: Props & { tabl: number }) {
  const t = voxT(locale);
  const or = <span className="vx-or">{t("settings.or")}</span>;
  const bar = <span className="vx-or">|</span>;
  const per = t("settings.perAgent");
  const rows = [
    { key: t("settings.role"), value: <>{t("roles.lead")}{or}{t("roles.voice")}</>, meta: per },
    { key: t("settings.voice"), value: t("settings.voiceValue"), meta: per },
    { key: t("settings.language"), value: <><span dir="ltr">fr{bar}he{bar}en</span> <em>{t("settings.languageNote")}</em></>, meta: per },
    // The engine is an ACCOUNT setting (plus an admin override): a connector has its own voice, no engine.
    { key: t("settings.engine"), value: <>{t("settings.engineValue")} <em>{t("settings.engineNote")}</em></>, meta: VOX_ENGINE_PER_AGENT ? per : t("settings.perAccount") },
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
      value: t(`contract.fields.${f}.text` as `contract.fields.${FieldKey}.text`, { turns: VOX_CONTRACT.historyTurns }),
      meta: t(`contract.fields.${f}.type` as `contract.fields.${FieldKey}.type`, { hex: VOX_CONTRACT.callIdHex }),
    })),
    { key: <code>{VOX_CONTRACT.header}</code>, value: t("contract.fields.signature.text"), meta: t("contract.fields.signature.type") },
  ];
  return (
    <Section id={VOX_ANCHORS.contract} n={n} label={t("contract.rail")} title={t("contract.title")} flush={flush}>
      <div className="vx-grid vx-contract">
        <div className="vx-contract__l">
          <div className="vx-blk">
            <CodeBlock label={t("contract.request")} meta={t("contract.requestMeta")}>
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
          <LimitNote title={t("timing.knownTitle")}>{t("timing.known")}</LimitNote>
        </div>
      </div>
    </Section>
  );
}

// ── § Tarifs, short (landing) ───────────────────────────────────────────────
export function PricingShortSection({ locale, n, pricing, flush = true }: Props & { pricing: VoxPricing | null }) {
  const t = voxT(locale);
  const money = (x: number) => formatVoxMoney(x, locale);
  const title = pricing ? t("pricing.title", { base: money(pricing.base), extra: money(pricing.extra) }) : t("pricing.titleNone");
  return (
    <Section id={VOX_ANCHORS.pricing} n={n} label={t("pricing.rail")} title={title} flush={flush}>
      <div className="vx-grid">
        <div className="vx-short">
          <p>{pricing ? t("pricingShort.text") : t("pricing.unavailable")}</p>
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
  supportEmail = VOX_SUPPORT_EMAIL,
}: {
  locale: VoxLocale;
  tabl: number;
  pricing: VoxPricing | null;
  ordersOn: boolean;
  /** VOX_SUPPORT_EMAIL by default; tests inject one. */
  supportEmail?: string | null;
}) {
  const t = voxT(locale);
  const money = (v: number) => formatVoxMoney(v, locale);
  const dash = "—";
  return (
    <Band ground="paper" id={VOX_ANCHORS.pricing} className="vx-sec vx-sec--flush" aria-label={t("pricing.rail")}>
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
          {/* Activation while online payment is closed; a contact link only once an address is set. */}
          <ActivationLine t={t} email={supportEmail} />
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
    <Band ground="ultramarine" className="vx-end" aria-labelledby="vx-end-title">
      <div className="vx-wrap">
        <div className="vx-grid">
          <div className="vx-end__in">
            <h2 id="vx-end-title">
              <span>{t("end.l1")}</span> <span>{t("end.l2")}</span> <span>{t("end.l3")}</span>
            </h2>
            <p>{t("end.text")}</p>
            <div className="vx-acts">
              <Button href={signUpPath("vox", locale)} variant="signal" ground="ultramarine">
                {t("end.cta")}
              </Button>
              <TextLink href={`${voxHref(locale, "how")}#${VOX_ANCHORS.contract}`}>{t("end.docs")}</TextLink>
            </div>
          </div>
        </div>
      </div>
    </Band>
  );
}
