// V7: "Appels", the call log and one call's detail (C2 .logs / .log /
// .turns structure, C3 tokens). Server components: they draw the figures
// ./figures.ts decided, nothing is computed here. CUSTOMER SPACE ONLY.
//
// Kit first: EmptyState, FigureCaption, SpecTable, TextLink, the kit's pill
// look (.vx-pill, never colour alone: "délai dépassé" is the solid red pill
// WITH its words). New here (listed in the PR): the .vx-log table (C2 .log,
// reflowing into cards under 900 px), the figure block, the period links.
import Link from "next/link";
import type { ReactNode } from "react";

import { AgentAvatar } from "@/components/vox/AgentAvatar";
import { agentName, voxDate } from "@/components/vox/AgentList";
import type { VoxAgentsView } from "@/components/vox/agents";
import { TextLink } from "@/components/vox/Button";
import { EmptyState } from "@/components/vox/EmptyState";
import { FigureCaption } from "@/components/vox/FigureCaption";
import { voxT } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { voxCallHref, voxCallsHref, voxHref } from "@/components/vox/routes";
import { SpecTable } from "@/components/vox/SpecTable";
import { ZoneLine } from "@/components/vox/ZoneLine";
import type { CallDetailResponse, CallLine, CallListItem, CallListResponse } from "@/lib/calls/contract";
import { lineNotice, summarySlot } from "@/lib/calls/summary-slot";
import { formatPhone } from "@/lib/format-phone";

import type { VoxCallsT } from "./copy";
import { CALL_METHODS, detailFigures, formatDuration, listFigures, type CallNote, type FigurePair } from "./figures";
import { PERIOD_DAYS, type PeriodDays } from "./source";

/** E.164 → the agent's name and avatar. */
export type CallAgents = Map<string, { name: string; avatar?: string }>;

/** E.164 → the agent, from the account's agents (own number, or the main number for the derived card). */
export function agentNamesByNumber(view: VoxAgentsView, locale: VoxLocale): CallAgents {
  const t = voxT(locale);
  const out: CallAgents = new Map();
  for (const a of view.agents) {
    const n = a.number ?? a.mainNumber;
    if (n && !out.has(n)) out.set(n, { name: agentName(a, t), avatar: a.avatar });
  }
  return out;
}

function Mono({ children }: { children: ReactNode }) {
  return (
    <bdi className="vx-calls__mono" dir="ltr">
      {children}
    </bdi>
  );
}

/** A figure, or "non mesuré" (never 0, never a placeholder number). */
function Fig({ value, t }: { value: string | null; t: VoxCallsT }) {
  return value === null ? (
    <span className="vx-calls__none" data-figure="none">
      {t("figures.notMeasured")}
    </span>
  ) : (
    <b className="vx-calls__v" data-figure={value}>
      <Mono>{value}</Mono>
    </b>
  );
}

function Notes({ notes, t }: { notes: CallNote[]; t: VoxCallsT }) {
  if (notes.length === 0) return null;
  return (
    <ul className="vx-calls__notes">
      {notes.map((n) => (
        <li key={n.key} data-note={n.key} data-tone={n.tone}>
          {t(`notes.${n.key}`, { n: n.n })}
        </li>
      ))}
    </ul>
  );
}

function Method({ method, t }: { method: string; t: VoxCallsT }) {
  return (
    <small className="vx-calls__method">
      <span>{t("figures.method")}</span> <span>{method}</span>
    </small>
  );
}

/**
 * p50 / max + the measured count (+ notes). The p50 always carries its
 * count BESIDE it, in the same group ("Délai habituel 1,37 s (5 tours mesurés
 * sur 7)", 25/12: no trade word, no "5 / 7" that reads like a score);
 * at 0 measured turns, no p50 / max at all: "aucun tour mesuré ({total} tours)".
 * `ofKey`: the count's wording (reply / agent, or first sound).
 */
function Pair({
  pair,
  t,
  ofKey = "over",
  notes = [],
  method = true,
  extra,
}: {
  pair: FigurePair;
  t: VoxCallsT;
  ofKey?: "over" | "firstSoundOver";
  notes?: CallNote[];
  method?: boolean;
  extra?: ReactNode;
}) {
  return (
    <div className="vx-calls__pair">
      {pair.measured > 0 ? (
        <p className="vx-calls__figs">
          <span className="vx-calls__fig vx-calls__fig--p50" data-p50>
            <span className="vx-calls__k">{t("figures.p50")}</span> <Fig value={pair.p50} t={t} />{" "}
            <span className="vx-calls__count" data-count={ofKey}>
              {ofKey === "over" ? t("figures.over", { measured: pair.measured, total: pair.total ?? 0 }) : t("figures.firstSoundOver", { measured: pair.measured })}
            </span>
          </span>
          <span className="vx-calls__fig">
            <span className="vx-calls__k">{t("figures.max")}</span> <Fig value={pair.max} t={t} />
          </span>
        </p>
      ) : (
        <p className="vx-calls__figs">
          <span className="vx-calls__none" data-figure="none" data-count="none">
            {t("figures.noneMeasured", { total: pair.total ?? 0 })}
          </span>
        </p>
      )}
      <Notes notes={notes} t={t} />
      {extra}
      {method ? <Method method={pair.method} t={t} /> : null}
    </div>
  );
}

function callerOf(line: CallLine, t: VoxCallsT): ReactNode {
  if (!line.fromNumber) return t("list.hiddenCaller");
  return (
    <>
      <Mono>{formatPhone(line.fromNumber)}</Mono>
      {line.contactName ? <span className="vx-calls__sub">{line.contactName}</span> : null}
    </>
  );
}

function agentOf(line: CallLine, names: CallAgents, t: VoxCallsT): ReactNode {
  const agent = line.toNumber ? names.get(line.toNumber) : undefined;
  if (agent) return agent.name;
  return line.toNumber ? <Mono>{formatPhone(line.toNumber)}</Mono> : t("list.unknownAgent");
}

/** The list's cell: the avatar beside the name, only where the row names the agent. */
function AgentCell({ line, locale, names, t }: { line: CallLine; locale: VoxLocale; names: CallAgents; t: VoxCallsT }) {
  const agent = line.toNumber ? names.get(line.toNumber) : undefined;
  if (!agent) return agentOf(line, names, t);
  return (
    <span className="vx-calls__agent">
      <AgentAvatar avatar={agent.avatar} name={agent.name} alt={(n) => voxT(locale)("account.agent.avatar.alt", { n })} size="row" />
      <span>{agent.name}</span>
    </span>
  );
}

function durationOf(line: CallLine, t: VoxCallsT): ReactNode {
  const d = formatDuration(line.durationSeconds);
  return d ? <Mono>{d}</Mono> : t("detail.durationUnknown");
}

function Row({ item, locale, names, timeZone, t }: { item: CallListItem; locale: VoxLocale; names: CallAgents; timeZone: string; t: VoxCallsT }) {
  const f = listFigures(item.responseSummary, locale);
  const notice = lineNotice(item);
  return (
    <tr data-call={item.id} data-measured={f ? "yes" : "no"}>
      <th scope="row" data-label={t("list.when")}>
        <Link href={voxCallHref(locale, item.id)} className="vx-lnk vx-calls__open">
          {voxDate(item.createdAt, locale, timeZone)}
        </Link>
      </th>
      <td data-label={t("list.caller")}>{callerOf(item, t)}</td>
      <td data-label={t("list.agent")}>
        <AgentCell line={item} locale={locale} names={names} t={t} />
      </td>
      <td data-label={t("list.duration")}>{durationOf(item, t)}</td>
      <td data-label={t("list.reply")} className="vx-log__reply">
        {notice ? (
          // Why there is no figure, in words (calm: information, not an alert).
          <span className="vx-calls__none" data-notice={notice}>
            {notice === "unavailable" ? t("notice.listUnavailable") : t("notice.listNoConversation")}
          </span>
        ) : f ? (
          <Pair pair={f.reply} t={t} notes={f.notes} method={false} />
        ) : (
          <Fig value={null} t={t} />
        )}
      </td>
    </tr>
  );
}

function periodHref(locale: VoxLocale, days: PeriodDays) {
  return `${voxCallsHref(locale)}?jours=${days}`;
}

export function CallLog({
  data,
  locale,
  days,
  paged,
  names,
  timeZone,
  t,
}: {
  data: CallListResponse;
  locale: VoxLocale;
  days: PeriodDays;
  /** This page came from a cursor (not the newest page). */
  paged: boolean;
  names: CallAgents;
  /** F4: the account's display zone (the server's). */
  timeZone: string;
  t: VoxCallsT;
}) {
  const empty = data.items.length === 0;
  return (
    <div className="vx-account vx-calls" data-calls={empty ? "empty" : "list"}>
      <div className="vx-account__bar">
        <h2 className="vx-account__title">{t("list.label")}</h2>
        <span className="vx-account__count">{t("list.count", { n: data.figures.callsReceived })}</span>
      </div>
      <nav className="vx-calls__period" aria-label={t("period.label")}>
        <ul>
          {PERIOD_DAYS.map((d) => (
            <li key={d}>
              <Link href={periodHref(locale, d)} aria-current={!paged && d === days ? "page" : undefined}>
                {t("period.days", { n: d })}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {empty ? (
        <EmptyState
          title={t("empty.title")}
          action={
            <div className="vx-acts">
              <TextLink href={voxHref(locale, "agents")}>{t("empty.action")}</TextLink>
            </div>
          }
        >
          {t("empty.body")}
        </EmptyState>
      ) : (
        <figure className="vx-acct-fig vx-calls__figure">
          <table className="vx-log" aria-label={t("list.label")}>
            <thead>
              <tr>
                <th scope="col">{t("list.when")}</th>
                <th scope="col">{t("list.caller")}</th>
                <th scope="col">{t("list.agent")}</th>
                <th scope="col">{t("list.duration")}</th>
                <th scope="col">{t("list.reply")}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Row key={item.id} item={item} locale={locale} names={names} timeZone={timeZone} t={t} />
              ))}
            </tbody>
          </table>
          <FigureCaption label={t("figures.method")}>
            <span>{CALL_METHODS[locale].reply}</span>
          </FigureCaption>
        </figure>
      )}
      {/* F4: the list's times, their zone named once. */}
      {empty ? null : <ZoneLine zone={timeZone} t={voxT(locale)} />}
      {data.nextCursor || paged ? (
        <div className="vx-acts vx-calls__pager">
          {data.nextCursor ? (
            <TextLink href={`${voxCallsHref(locale)}?cursor=${encodeURIComponent(data.nextCursor)}`}>{t("list.older")}</TextLink>
          ) : null}
          {paged ? <TextLink href={periodHref(locale, days)}>{t("list.newest")}</TextLink> : null}
        </div>
      ) : null}
    </div>
  );
}

function TurnRow({ turn, t }: { turn: NonNullable<ReturnType<typeof detailFigures>>["turns"][number]; t: VoxCallsT }) {
  return (
    <tr data-turn={turn.n}>
      <th scope="row" data-label={t("detail.turn")}>
        {t("detail.turnN", { n: turn.n })}
      </th>
      <td data-label={t("detail.turnReply")}>
        <Fig value={turn.reply} t={t} />
      </td>
      <td data-label={t("detail.turnAgent")}>
        <Fig value={turn.agent} t={t} />
      </td>
      <td data-label={t("detail.turnNotes")} className="vx-log__notes">
        {turn.timedOut ? (
          <span className="vx-pill vx-pill--unreachable" data-flag="timedOut">
            {t("detail.timedOut")}
          </span>
        ) : null}
        {turn.retried ? (
          <span className="vx-pill" data-flag="retried">
            {t("detail.retried")}
          </span>
        ) : null}
        {turn.firstSound ? (
          <span className="vx-calls__sub" data-flag="firstSound">
            {t("detail.firstSoundLine", { x: turn.firstSound })}
          </span>
        ) : null}
      </td>
    </tr>
  );
}

const SLOT_KEY = {
  unavailable: "notice.unavailable",
  no_conversation: "notice.noConversation",
  missing: "notice.missing",
  pending: "notice.pending",
} as const;

export function CallDetail({
  call,
  locale,
  names,
  timeZone,
  t,
  now = new Date(),
}: {
  call: CallDetailResponse;
  locale: VoxLocale;
  names: CallAgents;
  /** F4: the account's display zone (the server's). */
  timeZone: string;
  t: VoxCallsT;
  /** The reference "now" (is an empty summary still on its way?); tests pass a fixed one. */
  now?: Date;
}) {
  const f = detailFigures(call.responseTimes, locale);
  const slot = summarySlot(call, now);
  return (
    <div className="vx-account vx-calls" data-call={call.id} data-measured={f ? "yes" : "no"}>
      <SpecTable
        label={t("detail.factsLabel")}
        head={{ key: t("detail.factsHead"), value: t("detail.factsValue") }}
        rows={[
          { key: t("detail.when"), value: voxDate(call.createdAt, locale, timeZone) },
          { key: t("list.caller"), value: callerOf(call, t) },
          { key: t("list.agent"), value: agentOf(call, names, t) },
          { key: t("list.duration"), value: durationOf(call, t) },
        ]}
      />
      {/* F4: the call's time (and the page title's), its zone named once. */}
      <ZoneLine zone={timeZone} t={voxT(locale)} />

      {/* What was said comes first, the measures after. Always a summary block: the summary, or in words why there is none (never a near-empty page). */}
      <section className="vx-calls__block" aria-labelledby="vx-calls-summary">
        <h2 id="vx-calls-summary" className="vx-account__title">
          {t("detail.summary")}
        </h2>
        {slot === "summary" ? (
          <p className="vx-calls__text" dir={call.direction}>
            {call.summary}
          </p>
        ) : (
          <p className="vx-note" data-summary-slot={slot}>
            {t(SLOT_KEY[slot])}
          </p>
        )}
      </section>

      {call.transcript.length > 0 ? (
        <section className="vx-calls__block" aria-labelledby="vx-calls-transcript">
          <h2 id="vx-calls-transcript" className="vx-account__title">
            {t("detail.transcript")}
          </h2>
          <ol className="vx-calls__transcript" dir={call.direction}>
            {call.transcript.map((turn, i) => (
              <li key={i} data-role={turn.role}>
                <span className="vx-calls__who">
                  <i aria-hidden="true" />
                  {turn.role === "caller" ? t("detail.roleCaller") : t("detail.roleAgent")}
                </span>
                <p>{turn.text}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <section className="vx-calls__block" aria-labelledby="vx-calls-times">
        <h2 id="vx-calls-times" className="vx-account__title">
          {t("detail.timesTitle")}
        </h2>
        {f ? (
          <SpecTable
            label={t("detail.timesLabel")}
            head={{ key: t("detail.timesHead"), value: t("detail.timesValue") }}
            rows={[
              { key: t("detail.reply"), value: <Pair pair={f.reply} t={t} notes={f.notes} /> },
              {
                key: t("detail.agent"),
                value: (
                  <Pair
                    pair={f.agent}
                    t={t}
                    extra={f.agent.timedOut ? <Notes notes={[f.agent.timedOut]} t={t} /> : null}
                  />
                ),
              },
              ...(f.firstSound ? [{ key: t("detail.firstSound"), value: <Pair pair={f.firstSound} t={t} ofKey="firstSoundOver" /> }] : []),
            ]}
          />
        ) : (
          <div className="vx-calls__nodata" data-figure="none">
            <p className="vx-note">{t("detail.none")}</p>
            <p className="vx-calls__figs">
              <Fig value={null} t={t} />
            </p>
          </div>
        )}
      </section>

      {f && f.turns.length > 0 ? (
        <section className="vx-calls__block" aria-labelledby="vx-calls-turns">
          <h2 id="vx-calls-turns" className="vx-account__title">
            {t("detail.turnsTitle")}
          </h2>
          {f.truncated ? (
            <p className="vx-note" data-truncated>
              {t("detail.truncated", { shown: f.truncated.shown, total: f.truncated.total })}
            </p>
          ) : null}
          <figure className="vx-acct-fig vx-calls__figure">
            <table className="vx-log vx-log--turns" aria-label={t("detail.turnsLabel")}>
              <thead>
                <tr>
                  <th scope="col">{t("detail.turn")}</th>
                  <th scope="col">{t("detail.turnReply")}</th>
                  <th scope="col">{t("detail.turnAgent")}</th>
                  <th scope="col">{t("detail.turnNotes")}</th>
                </tr>
              </thead>
              <tbody>
                {f.turns.map((turn) => (
                  <TurnRow key={turn.n} turn={turn} t={t} />
                ))}
              </tbody>
            </table>
            <figcaption className="vx-cap vx-calls__methods">
              <b>{t("figures.method")}</b>
              <span className="vx-calls__mline">
                <span className="vx-calls__mk">{t("detail.turnReply")}</span> <span>{CALL_METHODS[locale].reply}</span>
              </span>
              <span className="vx-calls__mline">
                <span className="vx-calls__mk">{t("detail.turnAgent")}</span> <span>{CALL_METHODS[locale].agent}</span>
              </span>
              {f.turns.some((x) => x.firstSound) ? (
                <span className="vx-calls__mline">
                  <span className="vx-calls__mk">{t("detail.firstSound")}</span> <span>{CALL_METHODS[locale].firstSound}</span>
                </span>
              ) : null}
            </figcaption>
          </figure>
        </section>
      ) : null}
    </div>
  );
}
