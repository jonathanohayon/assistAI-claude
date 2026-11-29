// V5: "Mes agents" (C2 .app .agents, C3 look). A server component: it only
// draws the view the server decided (components/vox/agents.ts); the only
// client pieces are the kit's Pill and the deleted-agent toast.
//   card   = the name (a link to the agent's settings), the Pill (four
//            states + "À vérifier", never colour alone), the one setup or
//            unreachable line, the number in mono (NEVER the admin's label),
//            the role, the last call;
//   add    = write open + canAdd.ok: "Connecter un agent" (the V6 wizard's
//            path, not built yet) and the next agent's price from the
//            server; refused: one plain line; write closed: no button, the
//            price line only and the neutral read-only line;
//   empty  = the kit's EmptyState, pointing to the add flow (write open)
//            and to /aide.
import Link from "next/link";

import { formatConnectorPrice } from "@/lib/connectors/list-view";
import { formatPhone } from "@/lib/format-phone";

import type { VoxAddView, VoxAgent, VoxAgentsView } from "./agents";
import { Button, TextLink } from "./Button";
import { EmptyState } from "./EmptyState";
import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { Pill } from "./Pill";
import { voxAgentHref, voxHref, voxResumeHref } from "./routes";

type T = ReturnType<typeof voxT>;

/** A date as the account pages write it (the server's locale and the site's zone). */
export function voxDate(iso: string, locale: VoxLocale): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Paris",
  }).format(new Date(iso));
}

/** A phone number, isolated left-to-right inside any text direction. */
export function VoxNumber({ e164, className }: { e164: string; className?: string }) {
  return (
    <span className={className ?? "vx-agent__num"} dir="ltr">
      {formatPhone(e164)}
    </span>
  );
}

export function agentName(a: Pick<VoxAgent, "name">, t: T): string {
  return a.name.trim() === "" ? t("account.agents.defaultName") : a.name;
}

function AgentCard({ agent, locale, t }: { agent: VoxAgent; locale: VoxLocale; t: T }) {
  const name = agentName(agent, t);
  return (
    <li className="vx-agent" data-agent={agent.id} data-pill={agent.pill}>
      <div className="vx-agent__head">
        <h3>
          <Link href={voxAgentHref(locale, agent.id)} className="vx-agent__link" aria-label={t("account.agents.openLabel", { name })}>
            {name}
          </Link>
        </h3>
        <Pill state={agent.state} />
      </div>
      {agent.unreachable ? <p className="vx-agent__warn">{t("account.agents.unreachable")}</p> : null}
      {agent.setupLine ? <p className="vx-agent__warn">{t(`account.agents.setup.${agent.setupLine}`)}</p> : null}
      {agent.numberLine === "own" && agent.number ? (
        <VoxNumber e164={agent.number} />
      ) : (
        <p className="vx-agent__sub">{agent.numberLine === "main" ? t("account.agents.mainNumber") : t("account.agents.noNumber")}</p>
      )}
      <p className="vx-agent__sub">{t(`roles.${agent.mode}`)}</p>
      <p className="vx-agent__sub">
        {agent.lastCallAt ? t("account.agents.lastCall", { when: voxDate(agent.lastCallAt, locale) }) : t("account.agents.noCall")}
      </p>
      <p className="vx-agent__open">
        {agent.resume ? (
          <span data-resume>
            <TextLink href={voxResumeHref(locale, agent.id)}>{t("account.agents.resume")}</TextLink>
          </span>
        ) : null}
        <TextLink href={voxAgentHref(locale, agent.id)}>{t("account.agents.open")}</TextLink>
      </p>
    </li>
  );
}

function priceLine(add: Extract<VoxAddView, { kind: "add" | "info" }>, locale: VoxLocale, t: T): string {
  return add.price ? t("account.agents.addPrice", { price: formatConnectorPrice(add.price, locale) }) : t("account.agents.addIncluded");
}

/** `button` false: the empty state already carries the add button. */
export function AddLine({ add, locale, t, button = true }: { add: VoxAddView; locale: VoxLocale; t: T; button?: boolean }) {
  switch (add.kind) {
    case "add":
      return (
        <div className="vx-account__add" data-add="add">
          {button ? (
            <Button href={voxHref(locale, "newAgent")} size="sm">
              {t("account.agents.add")}
            </Button>
          ) : null}
          <p className="vx-note">{priceLine(add, locale, t)}</p>
        </div>
      );
    case "info":
      return (
        <div className="vx-account__add" data-add="info">
          <p className="vx-note">{priceLine(add, locale, t)}</p>
        </div>
      );
    case "trial":
      return <p className="vx-note vx-account__add" data-add="trial">{t("account.agents.trial", { max: add.max })}</p>;
    case "max":
      return <p className="vx-note vx-account__add" data-add="max">{t("account.agents.max", { max: add.max })}</p>;
    case "soon":
      return <p className="vx-note vx-account__add" data-add="soon">{t("account.agents.soon")}</p>;
    default: {
      const never: never = add;
      return never;
    }
  }
}

export function AgentList({ view, locale }: { view: VoxAgentsView; locale: VoxLocale }) {
  const t = voxT(locale);
  return (
    <div className="vx-account" data-agents={view.kind} data-write={view.readOnly ? "off" : "on"}>
      <div className="vx-account__bar">
        <h2 className="vx-account__title">{t("account.agents.listLabel")}</h2>
        <span className="vx-account__count">{t("account.agents.count", { used: view.used, max: view.max })}</span>
      </div>
      {view.readOnly ? (
        <p className="vx-note vx-account__readonly" data-readonly>
          {t("account.agents.readOnly")}
        </p>
      ) : null}
      {view.kind === "empty" ? (
        <EmptyState
          title={t("account.agents.empty.title")}
          action={
            <div className="vx-acts">
              {view.add.kind === "add" ? (
                <Button href={voxHref(locale, "newAgent")} size="sm">
                  {t("account.agents.add")}
                </Button>
              ) : null}
              <TextLink href={voxHref(locale, "help")}>{t("account.agents.empty.help")}</TextLink>
            </div>
          }
        >
          {t("account.agents.empty.body")}
        </EmptyState>
      ) : (
        <ul className="vx-agents" aria-label={t("account.agents.listLabel")}>
          {view.agents.map((a) => (
            <AgentCard key={a.id} agent={a} locale={locale} t={t} />
          ))}
        </ul>
      )}
      <AddLine add={view.add} locale={locale} t={t} button={view.kind !== "empty"} />
    </div>
  );
}
