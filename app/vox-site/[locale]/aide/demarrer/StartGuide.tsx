// /aide/demarrer's two paths and « Le test échoue ? » (VP copy, 13/12).
//   Path 1 (« Je n'ai pas encore de serveur »): the sample agent; rendered ONLY
//     when `sampleAgent` is on (components/vox/sample-agent.ts, a code
//     constant Task C flips; no env).
//   Path 2 (« J'ai un agent… »): ships now, with the two sample servers
//     (Node, Python) under it. Its six steps are a real <ol> drawn with the
//     kit's numbered steps (vox.css .vx-steps / .vx-steps__k, the vox home's
//     « Trois étapes »: components/vox/Steps.tsx); step 4's first-launch remark
//     is a note under the step (.vx-note), not inline.
//   The lede (startGuideLede) and the eyebrows follow the same constant: one
//     path (« Le chemin ») while the sample agent is off; « Premier chemin » /
//     « Second chemin » once it is on.
//   « Le test échoue ? »: only each line's first words are the link (the
//     message's <t> tag), the rest is plain text.
//   Path 1's mic step (« {micLabel} » : parlez-lui) renders ONLY with the
//     account's mic test on (`micTest`: the page reads lib/live-test/
//     voice-test.ts voxMicTestEnabled, the switch's one reader); the <ol>
//     renumbers itself.
//   The number sentence (Path 1 step 4, Path 2 step 6): the wizard's own rule
//     (lib/connectors/numbers-switch.ts connectorNumbersOpen), read by the page
//     for a signed-out visitor.
// Every fact (ports, limits, response field, status class, header, the
// secret's variable) comes from ../help-contract.ts; every quoted UI label is
// read from the UI's own message key (never retyped). `facts` exists so the
// test proves it.
import type { ReactNode } from "react";

import { TextLink } from "@/components/vox/Button";
import { CodeBlock } from "@/components/vox/CodeBlock";
import { voxT } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { voxHref } from "@/components/vox/routes";
import { Section } from "@/components/vox/Section";

import {
  PYTHON_RUNTIME,
  SAMPLE_RUNTIME,
  SAMPLE_SECRET_ENV,
  formatSeconds,
  voxHelpFacts,
  voxServerPythonText,
  voxServerText,
  type VoxHelpFacts,
  type VoxServerWords,
} from "../help-contract";
import { HELP_CONTRACT_FILENAME, HELP_CONTRACT_SEGMENT } from "../openapi";
import { START_FAILURES, START_SAMPLES_ID, helpOutcomeAnchor } from "../start-anchors";

/** The UI labels the steps quote, from the UI's own keys (the wizard, the mic test, the test result). */
export function startUiLabels(locale: VoxLocale) {
  const t = voxT(locale);
  return {
    urlLabel: t("account.wizard.details.url"),
    sampleLabel: t("account.wizard.details.sampleAgentUse"),
    testLabel: t("account.wizard.test.run"),
    micLabel: t("account.voiceStyle.mic.idle"),
    // The test's pass sentence, without its final period (quoted inside a sentence).
    okLabel: t("testResult.ok").replace(/[.。]\s*$/, ""),
  };
}

/** The sample servers' words (the help's server comments + the first-launch line + the marker). */
export function startServerWords(locale: VoxLocale, f: VoxHelpFacts = voxHelpFacts): VoxServerWords {
  const t = voxT(locale);
  const s = (ms: number) => formatSeconds(locale, ms);
  return {
    answer: t("contract.example.answer"),
    secretComment: t("help.server.secretComment"),
    logicComment: t("help.server.logicComment", { voice: s(f.voiceBudgetMs), lead: s(f.leadBudgetMs) }),
    runComment: t("help.server.runComment"),
    provisionalComment: t("help.server.provisionalComment"),
    marker: t("help.server.marker"),
  };
}

const LIST = "vx-intro vx:m-0 vx:ps-6";
const ITEM = "vx:mt-3 vx:first:mt-0";

/** The page's lede: two paths when the sample agent is live, else the one path (the same constant). */
export function startGuideLede(locale: VoxLocale, sampleAgent: boolean): string {
  return voxT(locale)(sampleAgent ? "start.guide.lede" : "start.guide.ledeOne");
}

type StartStep = { text: ReactNode; note?: string; attrs?: Record<string, string> };

/** Numbered steps in the kit's style (vox.css .vx-steps, as the home's « Trois étapes »). */
function NumberedSteps({ items }: { items: readonly StartStep[] }) {
  return (
    <ol className="vx-steps" data-start-steps>
      {items.map((x, i) => (
        <li key={i} {...x.attrs}>
          <span className="vx-steps__k" aria-hidden="true" data-step-k>
            {i + 1}
          </span>
          <div>
            <span data-step-text>{x.text}</span>
            {x.note ? (
              <p className="vx-note" data-step-note>
                {x.note}
              </p>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function StartGuide({
  locale,
  numbersOpen,
  sampleAgent,
  firstN,
  facts = voxHelpFacts,
  micTest = false,
}: {
  locale: VoxLocale;
  numbersOpen: boolean;
  sampleAgent: boolean;
  /** The account's mic test is on (VOX_MIC_TEST, read by the page): Path 1's mic step and Path 2 step 6's mic clause show. */
  micTest?: boolean;
  /** The § number of the first section drawn here. */
  firstN: number;
  facts?: VoxHelpFacts;
}) {
  const t = voxT(locale);
  const s = (ms: number) => formatSeconds(locale, ms);
  const ports = new Intl.ListFormat(locale === "en" ? "en-US" : "fr-FR", { type: "disjunction" }).format(facts.ports.map(String));
  const ui = startUiLabels(locale);
  const numbers = t(numbersOpen ? "start.guide.numbers.open" : "start.guide.numbers.closed");
  const words = startServerWords(locale, facts);
  const help = voxHref(locale, "help");
  let n = firstN;
  return (
    <>
      {sampleAgent ? (
        <Section id="sans-serveur" n={n++} label={t("start.guide.path1.label")} title={t("start.guide.path1.title")} flush>
          <div className="vx-grid" data-start-path="1">
            <ol className={LIST}>
              <li className={ITEM}>{t("start.guide.path1.s1", { urlLabel: ui.urlLabel, sampleLabel: ui.sampleLabel })}</li>
              <li className={ITEM}>{t("start.guide.path1.s2", { testLabel: ui.testLabel })}</li>
              {micTest ? <li className={ITEM}>{t("start.guide.path1.s3", { micLabel: ui.micLabel })}</li> : null}
              <li className={ITEM} data-numbers={numbersOpen ? "open" : "closed"}>
                {numbers}
              </li>
            </ol>
            <p className="vx-intro">{t("start.guide.path1.note")}</p>
          </div>
        </Section>
      ) : null}
      <Section id="votre-agent" n={n++} label={t(sampleAgent ? "start.guide.path2.label" : "start.guide.path2.labelOne")} title={t("start.guide.path2.title")} flush>
        <div className="vx-grid" data-start-path="2">
          <NumberedSteps
            items={[
              { text: t("start.guide.path2.s1", { field: facts.responseField }) },
              { text: t("start.guide.path2.s2", { ports }), attrs: { "data-fact": "ports" } },
              { text: t("start.guide.path2.s3") },
              { text: t("start.guide.path2.s4", { secretEnv: SAMPLE_SECRET_ENV }), note: t("start.guide.path2.s4Note") },
              { text: t("start.guide.path2.s5", { testLabel: ui.testLabel, okLabel: ui.okLabel }) },
              { text: `${t(micTest ? "start.guide.path2.s6Mic" : "start.guide.path2.s6")} ${numbers}`, attrs: { "data-numbers": numbersOpen ? "open" : "closed" } },
            ]}
          />
          <div id={START_SAMPLES_ID} className="vx:scroll-mt-6" aria-label={t("start.guide.path2.samplesLabel")} role="group">
            <div data-sample="node">
              <CodeBlock label="server.mjs" meta={SAMPLE_RUNTIME}>
                {voxServerText(words, locale, facts)}
              </CodeBlock>
            </div>
            <div className="vx:mt-6" data-sample="python">
              <CodeBlock label="server.py" meta={PYTHON_RUNTIME}>
                {voxServerPythonText(words, facts)}
              </CodeBlock>
            </div>
          </div>
        </div>
      </Section>
      <Section id="echec" n={n++} label={t("start.guide.fail.label")} title={t("start.guide.fail.title")} flush>
        <div className="vx-grid" data-start-fail>
          <ul className={LIST}>
            {START_FAILURES.map((x) => (
              <li key={x.key} className={ITEM} data-failure={x.outcome}>
                {t.rich(`start.guide.fail.${x.key}`, {
                  voice: s(facts.voiceBudgetMs),
                  lead: s(facts.leadBudgetMs),
                  ok: facts.okStatus,
                  field: facts.responseField,
                  ports,
                  // Only the first words are the link (VP 13/12).
                  t: (c) => <TextLink href={`${help}#${helpOutcomeAnchor(x.outcome)}`}>{c}</TextLink>,
                })}
              </li>
            ))}
          </ul>
          <p className="vx-intro" data-start-contract>
            <TextLink href={help}>{t("start.guide.contract")}</TextLink>
            {" · "}
            <a href={`${help}/${HELP_CONTRACT_SEGMENT}`} download={HELP_CONTRACT_FILENAME} className="vx-lnk" data-contract-download>
              {t("help.contractDownload")}
            </a>
          </p>
        </div>
      </Section>
    </>
  );
}

/** How many sections StartGuide draws (the page numbers what follows). */
export function startGuideSections(sampleAgent: boolean): number {
  return sampleAgent ? 3 : 2;
}
