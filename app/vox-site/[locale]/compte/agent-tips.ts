// The InfoTip notes of the agent forms (wizard step 1, the agent editor):
// the address, Tamara's role, the signing secret. Built on the SERVER from the
// contract facts (../aide/help-contract.ts voxHelpFacts, which reads the code
// that sends the request; components/vox/contract-facts.ts): every number and
// name below is a fact passed into the copy, never typed in it. The `facts`
// parameter exists so the test proves it (change a fact → the text changes).
// SERVER-ONLY by import (help-contract → client-agent-test uses node:crypto):
// the client components receive the finished strings.
import { VOX_CONTRACT } from "@/components/vox/contract-facts";
import { voxT } from "@/components/vox/i18n";
import type { VoxWizardContract } from "@/components/vox/AgentWizard";
import type { InfoTipContent, VoxAgentTips } from "@/components/vox/InfoTip";
import type { VoxLocale } from "@/components/vox/locales";
import { voxHref } from "@/components/vox/routes";

import { HELP_CONTRACT_ANCHOR } from "../aide/start-anchors";
import { formatSeconds, REQUEST_METHOD, voxHelpFacts } from "../aide/help-contract";

export type AgentTipFacts = {
  method: string;
  header: string;
  responseField: string;
  ports: readonly number[];
  voiceBudgetMs: number;
  leadBudgetMs: number;
  exampleUrl: string;
  /** The status of the response sample (VOX_CONTRACT.okStatus). */
  okStatus: number;
  modes: readonly ("lead" | "voice")[];
};

export const agentTipFacts: AgentTipFacts = {
  method: REQUEST_METHOD,
  header: voxHelpFacts.header,
  responseField: voxHelpFacts.responseField,
  ports: voxHelpFacts.ports,
  voiceBudgetMs: voxHelpFacts.voiceBudgetMs,
  leadBudgetMs: voxHelpFacts.leadBudgetMs,
  exampleUrl: voxHelpFacts.exampleUrl,
  okStatus: VOX_CONTRACT.okStatus,
  modes: voxHelpFacts.modes,
};

/** The /aide anchors the notes link to (HelpContent.tsx: the sections' ids + the roles' sub-heading). */
export const AGENT_TIP_ANCHORS = { address: "address", modes: "modes", signature: "signature" } as const;

export type AgentTipOptions = {
  /**
   * Task C (the default sample agent): adds the sample-agent line to the
   * address note. OFF until that route lands (no sentence shown before).
   */
  sampleAgent?: boolean;
};

type SampleWords = { question: string; answer: string };

/** The request half of the sample: method + address, then the question (the body's other fields elided). */
function sampleRequest(f: AgentTipFacts, words: SampleWords): string {
  return [`${f.method} ${f.exampleUrl}`, `${JSON.stringify({ question: words.question }).slice(0, -1)}, …}`].join("\n");
}

/** The response half: the status, then the answer field. */
function sampleResponse(f: AgentTipFacts, words: SampleWords): string {
  return `${f.okStatus} ${JSON.stringify({ [f.responseField]: words.answer })}`;
}

/** The 3-line request / response sample: method + address, the question, the answer. */
export function agentTipSample(f: AgentTipFacts, words: SampleWords): string {
  return [sampleRequest(f, words), sampleResponse(f, words)].join("\n");
}

/**
 * The wizard's step-1 cards beside the form: what Tamara sends, what the
 * agent answers. The same two halves as the address note's sample (one
 * builder, the same facts and words), each under its own title.
 */
export function voxWizardContract(locale: VoxLocale, f: AgentTipFacts = agentTipFacts): VoxWizardContract {
  const t = voxT(locale);
  const words = { question: t("contract.example.question"), answer: t("contract.example.answer") };
  return {
    sends: { title: t("account.wizard.details.sendsTitle"), code: sampleRequest(f, words) },
    replies: { title: t("account.wizard.details.repliesTitle"), code: sampleResponse(f, words) },
  };
}

export function voxAgentTips(locale: VoxLocale, opts: AgentTipOptions = {}, f: AgentTipFacts = agentTipFacts): VoxAgentTips {
  const t = voxT(locale);
  const s = (ms: number) => formatSeconds(locale, ms);
  const ports = new Intl.ListFormat(locale === "en" ? "en-US" : "fr-FR", { type: "disjunction" }).format(f.ports.map(String));
  const help = (anchor: string) => `${voxHref(locale, "help")}#${anchor}`;
  const note = (title: string, rest: Omit<InfoTipContent, "title" | "buttonLabel" | "closeLabel">): InfoTipContent => ({
    title,
    buttonLabel: t("agentTips.open", { topic: title }),
    closeLabel: t("kit.close"),
    ...rest,
  });
  const address = note(t("account.wizard.details.url"), {
    lines: [
      t("agentTips.address.body", { method: f.method, shape: `{"${f.responseField}": …}` }),
      t("agentTips.address.ports", { ports }),
      t("agentTips.address.time", { voice: s(f.voiceBudgetMs), lead: s(f.leadBudgetMs) }),
      ...(opts.sampleAgent ? [t("agentTips.address.sampleAgent")] : []),
    ],
    sample: agentTipSample(f, { question: t("contract.example.question"), answer: t("contract.example.answer") }),
    links: [
      { href: voxHref(locale, "start"), text: t("agentTips.address.start") },
      { href: help(AGENT_TIP_ANCHORS.address), text: t("agentTips.address.contract") },
    ],
  });
  const role = note(t("account.wizard.details.role"), {
    lines: f.modes.map((m) => t(`agentTips.role.${m}`, { seconds: s(m === "lead" ? f.leadBudgetMs : f.voiceBudgetMs) })),
    links: [{ href: help(AGENT_TIP_ANCHORS.modes), text: t("agentTips.role.link") }],
  });
  const secret = note(t("account.wizard.details.secret"), {
    lines: [t("agentTips.secret.body", { header: f.header }), t("agentTips.secret.once")],
    links: [{ href: help(AGENT_TIP_ANCHORS.signature), text: t("agentTips.secret.link") }],
  });
  return { address, role, secret };
}

/** One link of the agent page's documentation card. */
export type AgentDocLink = { href: string; text: string };

/**
 * The agent page's documentation card (VP 14/12): the THREE existing pages,
 * with their existing words: the five-minute start, the full contract (the
 * contract's own anchor on /aide), the signature section.
 */
export function voxAgentDocLinks(locale: VoxLocale): AgentDocLink[] {
  const t = voxT(locale);
  const help = (anchor: string) => `${voxHref(locale, "help")}#${anchor}`;
  return [
    { href: voxHref(locale, "start"), text: t("agentTips.address.start") },
    { href: help(HELP_CONTRACT_ANCHOR), text: t("agentTips.address.contract") },
    { href: help(AGENT_TIP_ANCHORS.signature), text: t("help.toc.signature") },
  ];
}
