// V9: "/compte/facturation" over injected dependencies (the page file passes
// the real ones; the tests pass mocks). SERVER ONLY.
//
// READ-ONLY while online payment is closed (PRODUCT_ORDERS / PLAN_CHECKOUT
// unset in prod): no pay button, no card form, no amount history of our own.
// It shows the subscription state as the server knows it, what the offer
// includes and the price of each agent (the catalogue row only, MONTHLY), the
// agent limit that applies to the account (maxConnectors), the period's usage
// (billing-stats usageByProduct), the activation sentence (« Le paiement en
// ligne ouvre bientôt. ») with a contact link only when VOX_SUPPORT_EMAIL is
// set, and the account's paid orders when the server has any.
import { AccountNav } from "@/components/vox/AccountNav";
import { agentName } from "@/components/vox/AgentList";
import { formatPaymentAmount, voxAgentPrices, voxDay, voxShowsActivation, type VoxPlanState } from "@/components/vox/billing";
import { ActivationLine } from "@/components/vox/ActivationLine";
import { TextLink } from "@/components/vox/Button";
import { EmptyState } from "@/components/vox/EmptyState";
import { voxT } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { NumberReleasedNotice } from "@/components/vox/NumberReleasedNotice";
import { Panel, PanelRow } from "@/components/vox/Panel";
import { formatVoxMoney } from "@/components/vox/pricing";
import { voxHref } from "@/components/vox/routes";
import { graceAction, graceEndsLabel } from "@/lib/grace-banner";
import { voxAccountHeadLabel } from "@/components/vox/app-shell-switch";
import { VOX_APP_SHELL_SERVED } from "@/lib/vox-app-shell-switch";
import { PageHead } from "@/components/vox/Section";
import { SpecTable } from "@/components/vox/SpecTable";
import { voxTrialDeferred } from "@/components/vox/trial-deferred";
import { TrialDeferredLine } from "@/components/vox/TrialDeferredLine";
import { voxTrialReused } from "@/components/vox/trial-reused";
import { ZoneLine } from "@/components/vox/ZoneLine";

import { requireVox } from "../guard";
import { loadVoxBilling, type VoxBillingData, type VoxBillingDeps } from "./billing-source";

type T = ReturnType<typeof voxT>;

function PlanPanel({
  plan,
  numberReleased,
  locale,
  timeZone,
  t,
  reused = false,
  deferred = false,
  supportUrl = null,
}: {
  plan: VoxPlanState;
  numberReleased: boolean;
  locale: VoxLocale;
  timeZone: string;
  t: T;
  reused?: boolean;
  /** VP 17/12: the trial is deferred (a boolean, never the cause): its line in place of the state, no trial line. */
  deferred?: boolean;
  /** The support WhatsApp link (lib/support-contact.ts, null while unset): the released notice's and the deferred line's link. */
  supportUrl?: string | null;
}) {
  const B = "account.billing.plan";
  // VP 17/12: a deferred trial never started: its line (with the support link when set), no « Essai terminé », no trial line.
  if (deferred) {
    return (
      <div data-plan={plan.kind}>
        <Panel title={t(`${B}.title`)}>
          <PanelRow label={t(`${B}.state`)}>
            <TrialDeferredLine t={t} waUrl={supportUrl} inPanel />
          </PanelRow>
        </Panel>
      </div>
    );
  }
  // #562: a returning e-mail's account never had a trial: its sentence (no link, this IS the offer page), no trial line.
  if (reused) {
    return (
      <div data-plan={plan.kind}>
        <Panel title={t(`${B}.title`)}>
          <PanelRow label={t(`${B}.state`)}>
            <span data-trial-reused>{t("account.trialReused.line")}</span>
          </PanelRow>
        </Panel>
      </div>
    );
  }
  const state = {
    trial: t(`${B}.trial`),
    trial_over: t(`${B}.trialOver`),
    active: t(`${B}.active`),
    expired: t(`${B}.expired`),
    check: t(`${B}.check`),
  }[plan.kind];
  return (
    <div data-plan={plan.kind}>
      <Panel title={t(`${B}.title`)}>
        <PanelRow label={t(`${B}.state`)}>{state}</PanelRow>
        {plan.kind === "trial" && plan.endsAt ? <PanelRow label={t(`${B}.trialEnds`)}>{voxDay(plan.endsAt, locale, timeZone)}</PanelRow> : null}
        {plan.kind === "active" && plan.until ? <PanelRow label={t(`${B}.activeUntil`)}>{voxDay(plan.until, locale, timeZone)}</PanelRow> : null}
      </Panel>
      {/* F4: a date shown above → its zone named once (display only; the period boundaries stay UTC). */}
      {(plan.kind === "trial" && plan.endsAt) || (plan.kind === "active" && plan.until) ? <ZoneLine zone={timeZone} t={t} dates /> : null}
      {/* The TRIAL cap: lib/trial.ts TRIAL_SECONDS_LIMIT (= TRIAL_MINUTES_INCLUDED × 60) minus the gate's count,
          via voxPlanState; never the catalogue's minutes (what the paid plan includes, IncludedPanel). */}
      {plan.kind === "trial" ? (
        <p className="vx-note vx-billing__trial" data-trial-left>
          {t(`${B}.trialLeft`, { days: plan.daysLeft, minutes: plan.minutesLeft })}
        </p>
      ) : null}
      {/* VP 04/12: the paused trial's agent number was released at the pause
          (billing-source numberReleasedAtPause, true only then). */}
      {numberReleased === true ? <NumberReleasedNotice t={t} waUrl={supportUrl} /> : null}
    </div>
  );
}

/**
 * What the offer includes. A PAID account: one table (subscription, minutes,
 * extra agent, its limit). During the sign-up TRIAL the main table holds the
 * trial's facts ONLY (VP, day-one F3): its length and minutes (lib/trial.ts,
 * via data.trialTerms), the trial's agent cap (maxConnectors), no card, and
 * « Total aujourd'hui : 0 € »; the paid plan (subscription, its catalogue
 * minutes, the extra agent, the paid limit) sits under « Après l'essai », so
 * nobody reads the plan's price as due today.
 */
function IncludedPanel({ data, locale, t }: { data: VoxBillingData; locale: VoxLocale; t: T }) {
  const B = "account.billing.included";
  const p = data.pricing;
  const money = (v: number) => formatVoxMoney(v, locale);
  const maxRow = (max: number | null) => (max !== null ? <PanelRow label={t(`${B}.max`)}>{t(`${B}.maxValue`, { max })}</PanelRow> : null);
  const unavailable = (
    <p className="vx-note" data-pricing="none">
      {t("pricing.unavailable")}
    </p>
  );
  const planRows = p ? (
    <>
      <PanelRow label={t(`${B}.subscription`)} hint={t(`${B}.subscriptionHint`)}>
        {t(`${B}.perMonth`, { price: money(p.base) })}
      </PanelRow>
      {/* The PAID plan's minutes (catalogue connect.EUR.minutes), never the trial cap (lib/trial.ts). */}
      <PanelRow label={t(data.trialGate ? `${B}.minutesPlan` : "pricing.minutes")}>{t("pricing.minutesValue", { minutes: p.minutes })}</PanelRow>
      <PanelRow label={t(`${B}.extra`)} hint={t(`${B}.extraHint`)}>
        {t(`${B}.perMonth`, { price: money(p.extra) })}
      </PanelRow>
    </>
  ) : null;
  if (!data.trialGate) {
    if (!p) return unavailable;
    return (
      <div data-pricing="catalogue">
        <Panel title={t(`${B}.title`)}>
          {planRows}
          {/* The limit that APPLIES to this account: the server's maxConnectors. */}
          {maxRow(data.agentLimit)}
        </Panel>
      </div>
    );
  }
  const trial = data.trialTerms;
  return (
    <div data-pricing={p ? "catalogue" : "none"}>
      <div data-trial-facts>
        <Panel title={t(`${B}.trialTitle`)}>
          <PanelRow label={t(`${B}.trialLength`)}>{t(`${B}.trialDays`, { days: trial.days })}</PanelRow>
          <PanelRow label={t(`${B}.trialMinutes`)}>{t("account.billing.usage.minutes", { n: trial.minutes })}</PanelRow>
          {/* The trial's cap: the server's maxConnectors for this account (in trial). */}
          {maxRow(data.agentLimit)}
          <PanelRow label={t(`${B}.card`)}>{t(`${B}.cardValue`)}</PanelRow>
          <PanelRow label={t(`${B}.totalToday`)}>
            <span data-total-today>{money(0)}</span>
          </PanelRow>
        </Panel>
      </div>
      {p ? (
        // The paid plan, once the trial ends (catalogue, maxConnectors outside the trial; never typed).
        <div data-after-trial>
          <Panel title={t(`${B}.afterTrial`)}>
            {planRows}
            {maxRow(data.agentLimitAfterTrial)}
          </Panel>
        </div>
      ) : (
        unavailable
      )}
    </div>
  );
}

/**
 * The period's usage (the server's usageByProduct connect entry) and the
 * overage rule. Not during the sign-up trial: the gate refuses calls at the
 * trial cap (no overage; lib/usage-by-product.ts), the trial line says what is left.
 */
function UsagePanel({ data, locale, t }: { data: VoxBillingData; locale: VoxLocale; t: T }) {
  const B = "account.billing.usage";
  const p = data.pricing;
  // In its place during the trial: where the trial stops (lib/trial.ts, via data.trialTerms).
  if (data.trialGate) {
    return (
      <p className="vx-note vx-billing__overage" data-trial-stops>
        {t(`${B}.trialStops`, { n: data.trialTerms.minutes, d: data.trialTerms.days })}
      </p>
    );
  }
  const u = data.usage;
  return (
    <div data-usage={u ? "server" : "none"}>
      {u ? (
        <Panel title={t(`${B}.title`)}>
          <PanelRow label={t(`${B}.used`)}>{t(`${B}.minutes`, { n: u.usedMinutes })}</PanelRow>
          <PanelRow label={t(`${B}.included`)}>{t(`${B}.minutes`, { n: u.includedMinutes })}</PanelRow>
          <PanelRow label={t(`${B}.overage`)}>
            <span data-overage-minutes={u.overageMinutes}>{t(`${B}.overageValue`, { n: u.overageMinutes })}</span>
          </PanelRow>
        </Panel>
      ) : (
        <p className="vx-note" data-usage-none>
          {t(`${B}.unavailable`)}
        </p>
      )}
      {/* Overage: V2's rule over V2's boolean (pricing-source voxOrdersOn). "Shown here" only when the usage is. */}
      {p ? (
        <p className="vx-note vx-billing__overage" data-overage={data.ordersOn ? "priced" : "counted"}>
          {t("pricing.minutesShared", { minutes: p.minutes })}
          {data.ordersOn ? ` ${t("pricing.overage", { price: formatVoxMoney(p.overagePerMin, locale) })}` : u ? ` ${t(`${B}.counted`)}` : null}
        </p>
      ) : null}
    </div>
  );
}

function AgentPrices({ data, locale, t }: { data: VoxBillingData; locale: VoxLocale; t: T }) {
  const B = "account.billing.agents";
  const p = data.pricing;
  const agents = data.account.view.agents;
  const bar = (
    <div className="vx-account__bar">
      <h2 className="vx-account__title">{t(`${B}.title`)}</h2>
    </div>
  );
  if (agents.length === 0) {
    return (
      <div className="vx-account" data-agent-prices="empty">
        {bar}
        <EmptyState title={t(`${B}.emptyTitle`)} action={<TextLink href={voxHref(locale, "agents")}>{t(`${B}.open`)}</TextLink>}>
          {t(`${B}.emptyBody`)}
        </EmptyState>
      </div>
    );
  }
  // VP (day-one F3): during the trial nothing here reads as a subscription or an amount due.
  // Each agent is included in the trial; no monthly price, no total (the plan sits under « Après l'essai »).
  if (data.plan.kind === "trial" || data.plan.kind === "trial_over") {
    const trialRows = agents.map((a) => ({ key: agentName(a, t), value: t(`${B}.includedTrial`) }));
    return (
      <div className="vx-account" data-agent-prices="trial">
        {bar}
        <SpecTable label={t(`${B}.labelTrial`)} head={{ key: t(`${B}.head.key`), value: t(`${B}.head.trial`) }} rows={trialRows} />
      </div>
    );
  }
  if (!p) {
    return (
      <div className="vx-account" data-agent-prices="none">
        {bar}
        <p className="vx-note">{t("pricing.unavailable")}</p>
      </div>
    );
  }
  const money = (v: number) => formatVoxMoney(v, locale);
  const prices = voxAgentPrices(agents, p, data.firstConnectorId);
  const rows = prices.rows.map((r) => ({
    key: agentName(r.agent, t),
    value: r.included ? t(`${B}.included`) : money(r.monthly),
  }));
  if (prices.total !== null) rows.push({ key: t(`${B}.total`), value: money(prices.total) });
  return (
    <div className="vx-account" data-agent-prices="list">
      {bar}
      <SpecTable label={t(`${B}.label`)} head={{ key: t(`${B}.head.key`), value: t(`${B}.head.value`) }} rows={rows} />
    </div>
  );
}

function Payments({ data, locale, t }: { data: VoxBillingData; locale: VoxLocale; t: T }) {
  const B = "account.billing.payments";
  const period = (v: string) => (v === "monthly" || v === "annual" ? t(`${B}.${v}`) : v);
  return (
    <div className="vx-account" data-payments={data.payments.length ? "list" : "empty"}>
      <div className="vx-account__bar">
        <h2 className="vx-account__title">{t(`${B}.title`)}</h2>
      </div>
      {data.payments.length ? (
        <SpecTable
          label={t(`${B}.label`)}
          head={{ key: t(`${B}.head.key`), value: t(`${B}.head.value`), meta: t(`${B}.head.meta`) }}
          rows={data.payments.map((i) => ({
            key: voxDay(i.paidAt ?? i.createdAt, locale, data.account.timeZone),
            value: <span dir="ltr">{formatPaymentAmount(i.amount, i.currency, locale)}</span>,
            meta: period(i.period),
          }))}
        />
      ) : null}
      {data.payments.length ? <ZoneLine zone={data.account.timeZone} t={t} dates /> : (
        <EmptyState title={t(`${B}.empty`)} />
      )}
    </div>
  );
}

/**
 * #562: a returning e-mail's account pays nothing and has no active offer. The
 * offer it CAN take, worded as an offer (catalogue prices, never typed), and
 * « Total aujourd'hui 0 € »; no usage, no per-agent total, no subscription wording.
 */
function ReusedOfferPanel({ data, locale, t }: { data: VoxBillingData; locale: VoxLocale; t: T }) {
  const B = "account.billing.included";
  const p = data.pricing;
  if (!p) return <p className="vx-note" data-pricing="none">{t("pricing.unavailable")}</p>;
  const money = (v: number) => formatVoxMoney(v, locale);
  return (
    <div data-pricing="offer">
      <Panel title={t("account.trialReused.offerTitle")}>
        <PanelRow label={t("account.trialReused.offer")} hint={t(`${B}.subscriptionHint`)}>
          {t(`${B}.perMonth`, { price: money(p.base) })}
        </PanelRow>
        <PanelRow label={t(`${B}.minutesPlan`)}>{t("pricing.minutesValue", { minutes: p.minutes })}</PanelRow>
        <PanelRow label={t(`${B}.extra`)} hint={t(`${B}.extraHint`)}>
          {t(`${B}.perMonth`, { price: money(p.extra) })}
        </PanelRow>
        <PanelRow label={t("account.trialReused.totalToday")}>
          <span data-total-today>{money(0)}</span>
        </PanelRow>
      </Panel>
    </div>
  );
}

/** `shell`: the app shell switch (default: the code switch; the route passes nothing). */
export async function renderBillingPage(locale: string, deps: VoxBillingDeps, shell: boolean = VOX_APP_SHELL_SERVED) {
  const l = await requireVox(locale);
  const t = voxT(l);
  const data = await loadVoxBilling(l, deps);
  // #562: a returning e-mail's account in its ended-trial state has NO trial part and
  // NO active offer: the offer it can take (ReusedOfferPanel), nothing billed, no usage.
  const inTrial = data.plan.kind === "trial" || data.plan.kind === "trial_over";
  // VP 17/12: a deferred trial (a boolean here; never « reused »): its line in the plan panel.
  const deferred = voxTrialDeferred(data) && inTrial;
  const reused = voxTrialReused(data) && inTrial && !deferred;
  return (
    <>
      <PageHead label={voxAccountHeadLabel(t, shell)} title={t("account.billing.h1")} lede={t(reused ? "account.trialReused.lede" : data.plan.kind === "trial" || data.plan.kind === "trial_over" ? "account.billing.ledeTrial" : "account.billing.lede")} />
      <AccountNav locale={l} current="billing" shell={shell} />
      <div className="vx-wrap vx-account__wrap">
        <div className="vx-billing" data-billing>
          <VoxGraceBanner grace={data.expiredGrace} timeZone={data.account.timeZone} ordersOn={data.ordersOn} supportUrl={data.supportUrl} onBilling locale={l} t={t} />
          <PlanPanel plan={data.plan} numberReleased={data.numberReleasedAtPause} locale={l} timeZone={data.account.timeZone} t={t} reused={reused} deferred={deferred} supportUrl={data.supportUrl} />
          {reused ? (
            <ReusedOfferPanel data={data} locale={l} t={t} />
          ) : (
            <>
              <IncludedPanel data={data} locale={l} t={t} />
              <UsagePanel data={data} locale={l} t={t} />
              <AgentPrices data={data} locale={l} t={t} />
            </>
          )}
          {/* Online payment is closed: only for an account that has a plan to activate
              (VP: trial or expired; an active one sees its dates). */}
          {/* VP 17/12: a deferred trial pushes no plan: no activation line. */}
          {voxShowsActivation(data.plan) && !deferred ? <ActivationLine t={t} email={data.supportEmail} waUrl={data.supportUrl} className="vx-billing__activate" /> : null}
          <Payments data={data} locale={l} t={t} />
        </div>
      </div>
    </>
  );
}

/**
 * The grace banner on vox (VP 18/12): an expired PAID subscription whose assistant still answers incoming
 * calls until graceEndsAt, in the account's zone. On the billing page AND on the « Mes agents » landing
 * (an owner may never open billing during the 3 days).
 *   checkout open → on the landing, a SAME-SITE link to the billing page; on billing itself, no link
 *                   (the page is where one pays);
 *   closed        → vox's support contact; neither → the sentence alone.
 */
export function VoxGraceBanner({
  grace,
  timeZone,
  ordersOn,
  supportUrl,
  onBilling,
  locale,
  t,
}: {
  grace: { inGrace: boolean; graceEndsAt: string | null };
  timeZone: string;
  ordersOn: boolean;
  supportUrl: string | null;
  onBilling: boolean;
  locale: VoxLocale;
  t: T;
}) {
  if (!grace.inGrace || !grace.graceEndsAt) return null;
  const action = graceAction(ordersOn, voxHref(locale, "billing"), supportUrl);
  return (
    <p className="vx-note vx-billing__grace" role="status" data-grace-banner>
      {t("account.billing.plan.graceText", { date: graceEndsLabel(grace.graceEndsAt, locale, timeZone) })}
      {action?.kind === "renew" && !onBilling ? (
        <>
          {" "}
          <a href={action.href} data-grace-action="renew">
            {t("account.billing.plan.graceRenew")}
          </a>
        </>
      ) : action?.kind === "contact" ? (
        <>
          {" "}
          <a href={action.href} target="_blank" rel="noopener noreferrer" data-grace-action="contact">
            {t("account.billing.plan.graceContact")}
          </a>
        </>
      ) : null}
    </p>
  );
}
