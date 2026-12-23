// The two e-mails about a customer's OWN agent (lib/connectors/agent-alert.ts):
// « it stopped answering » and « it works again ». Words: messages/*.json
// Email.agentAlert. PURE: the strings are passed in. They carry the agent's
// name (its owner's own text: escaped), a time, a cause and a link to the
// agent's page: never its address, a secret, a caller's number or words.
import type { AgentStopCause } from "./connectors/agent-alert";
import { clientAgentBudgetMs, type ClientAgentBudgetMode } from "./tools/client-agent-budgets";

export type AgentAlertLocale = "fr" | "he" | "en";
export type AgentAlertKey =
  | "subjectStopped"
  | "subjectRecovered"
  | "hello"
  | "stopped"
  | `cause_${AgentStopCause}`
  | `todo_${AgentStopCause}`
  | `meanwhile_${ClientAgentBudgetMode}`
  | "open"
  | "frequency"
  | "recovered";
export type AgentAlertStrings = (key: AgentAlertKey, vars?: Record<string, string>) => string;

export type AgentAlertEmailInput = {
  locale: AgentAlertLocale;
  name: string;
  at: Date;
  /** The account's zone (an IANA name). */
  timeZone: string;
  /** The agent's page on the vox site. */
  link: string;
} & ({ kind: "stopped"; cause: AgentStopCause; mode: ClientAgentBudgetMode } | { kind: "recovered" });

const TAGS = { fr: "fr-FR", en: "en-GB", he: "he-IL" } as const;

const escapeHtml = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

/** One line, bounded: it goes in a subject. */
const oneLine = (name: string): string => name.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, 80);

export function renderAgentAlertEmail(i: AgentAlertEmailInput, t: AgentAlertStrings): { subject: string; text: string; html: string } {
  const tag = TAGS[i.locale];
  const vars = {
    name: oneLine(i.name),
    when: new Intl.DateTimeFormat(tag, { timeZone: i.timeZone, dateStyle: "long", timeStyle: "short" }).format(i.at),
  };
  const stopped = i.kind === "stopped";
  const subject = t(stopped ? "subjectStopped" : "subjectRecovered", vars);
  const before = stopped
    ? [
        t("hello"),
        t("stopped", vars),
        `${t(`cause_${i.cause}`)} ${t(`todo_${i.cause}`, { seconds: new Intl.NumberFormat(tag).format(clientAgentBudgetMs(i.mode) / 1000) })}`,
        t(`meanwhile_${i.mode}`),
      ]
    : [t("hello"), t("recovered", vars)];
  const after = stopped ? [t("frequency")] : [];
  const text = [...before, `${t("open")}${i.locale === "fr" ? " :" : ":"} ${i.link}`, ...after].join("\n\n");
  const p = (inner: string) => `  <p style="font-size:14px;line-height:1.6;margin:0 0 16px;color:#374151;">${inner}</p>`;
  const link = `<a href="${escapeHtml(i.link)}" style="color:#be185d;">${escapeHtml(t("open"))}</a>`;
  const dir = i.locale === "he" ? "rtl" : "ltr";
  const html = `<div dir="${dir}" lang="${i.locale}" style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;color:#1a1a1a;text-align:${dir === "rtl" ? "right" : "left"};">
${[...before.map((s) => p(escapeHtml(s))), p(link), ...after.map((s) => p(escapeHtml(s)))].join("\n")}
</div>`;
  return { subject, text, html };
}
