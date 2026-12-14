// V3: the vox public help, the DEVELOPER reference for connecting an agent:
// the address rules, what each role sends, the fields in detail, the answer,
// the limits, the signature with a worked example, a runnable server, the
// failures and the test. /fonctionnement explains the product and owns the
// full request/response sample and the timing table: this page links to them
// instead of repeating them (vox-pages.test.ts checks no block is on both).
// Built from the kit; every contract value comes from ./help-contract.ts
// (the `facts` prop exists so the tests can prove it).
import type { ReactNode } from "react";

import { TextLink } from "@/components/vox/Button";
import { CodeBlock } from "@/components/vox/CodeBlock";
import { CopyField } from "@/components/vox/CopyField";
import { FigureCaption } from "@/components/vox/FigureCaption";
import { voxT, type VoxMessages } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { Panel, PanelRow } from "@/components/vox/Panel";
import { voxHref } from "@/components/vox/routes";
import { VOX_ANCHORS } from "@/components/vox/sections";
import { SpecTable } from "@/components/vox/SpecTable";
import { voxSupportSentence } from "@/components/vox/SupportSentence";
import { EXAMPLE_TEST_MS, TEST_OUTCOMES, testOutcomeId, testResultMessage } from "@/components/vox/test-result";

import {
  EXAMPLE_SECRET,
  PYTHON_RUNTIME,
  SAMPLE_RUNTIME,
  formatSeconds,
  voxHelpFacts,
  voxSignatureText,
  voxVerifyNodeText,
  voxVerifyPythonText,
  type VoxHelpFacts,
} from "./help-contract";
import { HELP_CONTRACT_FILENAME, HELP_CONTRACT_SEGMENT } from "./openapi";
import { HELP_CONTRACT_ANCHOR, START_SAMPLES_ID, helpOutcomeAnchor } from "./start-anchors";

/** The page's sections, in order: the table of contents and the anchors. */
export const HELP_SECTIONS = ["address", "request", "response", "limits", "signature", "server", "errors", "test"] as const;
export type HelpSection = (typeof HELP_SECTIONS)[number];
/** A request field with copy (the test pins these keys to the real request's fields). */
type FieldKey = keyof VoxMessages["Vox"]["help"]["request"]["fields"];
/** A test outcome with "what to check" copy (the test pins these keys to TEST_OUTCOMES). */
type OutcomeKey = keyof VoxMessages["Vox"]["help"]["test"]["outcomes"];

// Inline code: mono, white chip, always LTR (one unit inside an RTL line).
const code = (c: ReactNode) => (
  <code dir="ltr" className="vx:inline-block vx:max-w-full vx:break-all vx:bg-surface-raised vx:px-1 vx:font-mono vx:text-data vx:text-on-surface">
    {c}
  </code>
);
const bold = (c: ReactNode) => <b className="vx:font-semibold vx:text-brand">{c}</b>;

const P = "vx:m-0 vx:mt-4 vx:max-w-[40em]";
const H3 = "vx:text-h3 vx:mt-9 vx:mb-0";

export function HelpContent({
  locale,
  facts = voxHelpFacts,
  supportEmail,
  supportUrl,
}: {
  locale: VoxLocale;
  facts?: VoxHelpFacts;
  /** The support address (the page reads VOX_SUPPORT_EMAIL: lib/vox-support-email.ts); null = none yet. */
  supportEmail: string | null;
  /** The support WhatsApp link (built by the page: lib/support-contact.ts); null = none. */
  supportUrl: string | null;
}) {
  const t = voxT(locale);
  // VP 05/12: « si cela se répète, écrivez-nous » only WITH a contact (else absent).
  const genericRepeat = voxSupportSentence(t, "help.test.genericRepeat", {
    email: supportEmail,
    waUrl: supportUrl,
    subject: t("start.ask.subject"),
  });
  const s = (ms: number) => formatSeconds(locale, ms);
  const num = (n: number) => new Intl.NumberFormat(locale === "en" ? "en-US" : "fr-FR").format(n);
  const or = locale === "en" ? " or " : " ou ";
  const list = (name: string, xs: readonly string[]) => (
    <span data-list={name}>
      {xs.map((x, i) => (
        <span key={x}>
          {i > 0 ? (i === xs.length - 1 ? or : ", ") : null}
          {code(x)}
        </span>
      ))}
    </span>
  );
  // The example conversation is V2's (one mock call for the whole site).
  const words = {
    question: t("contract.example.question"),
    callerSaid: t("contract.example.callerSaid"),
    prevUser: t("contract.example.prevUser"),
    prevAgent: t("contract.example.prevAgent"),
    answer: t("contract.example.answer"),
  };
  const verifyWords = {
    runComment: t("help.signature.verify.runComment"),
    fnComment: t("help.signature.verify.fnComment"),
    headerComment: t("help.signature.verify.headerComment"),
    workedComment: t("help.signature.verify.workedComment"),
  };
  const kb = num(facts.maxKb);
  const ok = facts.okStatus;
  const greeting = String(facts.greetingTurn);
  const n = (k: HelpSection) => t("help.section", { n: HELP_SECTIONS.indexOf(k) + 1 });
  const how = (anchor: string) => `${voxHref(locale, "how")}#${anchor}`;
  // The button's own sentence for an outcome (the ONE mapping); a pass shows
  // the EXAMPLE time, and the copy around it says it is an example.
  const message = (o: (typeof TEST_OUTCOMES)[number]) => {
    const m = testResultMessage(o, locale);
    return t(m.key, m.values);
  };
  const exampleLine = message({ kind: "ok", ms: EXAMPLE_TEST_MS });

  return (
    <div className="vx-wrap vx:pt-9 vx:pb-13 vx:wide:pt-11" data-vox-help>
      <header className="vx:max-w-[48em]">
        <p className="vx:m-0 vx:font-mono vx:text-meta vx:text-on-surface-muted">{t("help.eyebrow")}</p>
        <h1 className="vx:text-h2 vx:mt-3 vx:mb-0">{t("help.title")}</h1>
        <p className="vx:text-lede vx:mt-6 vx:mb-0 vx:max-w-[36em]">{t("help.lede")}</p>
        <More href={voxHref(locale, "start")}>{t("help.startLink")}</More>
        {/* The contract as OpenAPI 3.1, generated from the same facts (./contrat/route.ts). A plain <a download>: a file, not a page. */}
        <p className="vx:m-0 vx:mt-4">
          <a href={`${voxHref(locale, "help")}/${HELP_CONTRACT_SEGMENT}`} download={HELP_CONTRACT_FILENAME} className="vx-lnk vx:inline-flex vx:items-center vx:min-h-10" data-contract-download>
            {t("help.contractDownload")}
          </a>
        </p>
      </header>

      {/* The contract's own anchor (its contents + every section): the agent page's « Contrat complet » lands here. */}
      <div id={HELP_CONTRACT_ANCHOR} className="vx-grid vx:mt-11 vx:gap-y-9 vx:items-start vx:scroll-mt-6">
        <nav aria-labelledby="vx-help-toc" className="vx:wide:col-start-1 vx:wide:col-end-4 vx:wide:sticky vx:wide:top-6">
          <p id="vx-help-toc" className="vx:m-0 vx:font-mono vx:text-meta vx:text-on-surface-muted vx:pb-2 vx:border-b-(length:--vx-border-heavy-w) vx:border-line-strong vx:border-solid">
            {t("help.tocLabel")}
          </p>
          <ol className="vx:list-none vx:m-0 vx:p-0">
            {HELP_SECTIONS.map((k, i) => (
              <li key={k} className="vx:border-b vx:border-line vx:border-solid">
                <a href={`#${k}`} className="vx:flex vx:items-center vx:gap-3 vx:min-h-10 vx:no-underline vx:hover:underline vx:text-body-sm">
                  <span className="vx:font-mono vx:text-meta vx:text-on-surface-muted" aria-hidden="true">
                    {i + 1}
                  </span>
                  {t(`help.toc.${k}`)}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="vx:wide:col-start-4 vx:wide:col-end-13 vx:min-w-0">
          {/* § 1 the address; what each role sends (the roles themselves: /fonctionnement) */}
          <Section id="address" n={n("address")} title={t("help.toc.address")}>
            <p className={P}>{t.rich("help.address.body", { c: code, ports: () => list("ports", facts.ports.map(String)) })}</p>
            {/* id "modes": the agent forms' role note links here (compte/agent-tips.ts AGENT_TIP_ANCHORS). */}
            <h3 id="modes" className={`${H3} vx:scroll-mt-6`}>{t("help.address.rolesTitle")}</h3>
            <p className={P}>{t("help.address.rolesBody")}</p>
            <ul className="vx:list-none vx:m-0 vx:mt-6 vx:p-0 vx:grid vx:gap-6 vx:wide:grid-cols-2">
              {facts.modes.map((m) => (
                <li key={m} data-mode={m} className="vx:border-t-(length:--vx-border-heavy-w) vx:border-line-strong vx:border-solid vx:pt-3">
                  <p className="vx:m-0 vx:font-bold vx:text-brand">{t(`help.address.modes.${m}.title`)}</p>
                  <p className="vx:m-0 vx:mt-2 vx:text-body-sm">{t.rich(`help.address.modes.${m}.body`, { c: code, greeting })}</p>
                </li>
              ))}
            </ul>
            <More href={how(VOX_ANCHORS.modes)}>{t("help.address.rolesLink")}</More>
          </Section>

          {/* § 2 the request: headers and the fields in detail (the full sample: /fonctionnement) */}
          <Section id="request" n={n("request")} title={t("help.toc.request")}>
            <h3 className={H3}>{t("help.request.headersTitle")}</h3>
            <p className={P} data-fact="headers">
              {t.rich("help.request.headers", { c: code, ua: facts.userAgent, header: facts.header })}
            </p>
            <h3 className={H3}>{t("help.request.fieldsTitle")}</h3>
            <div className="vx:mt-4">
              <SpecTable
                label={t("help.request.fieldsLabel")}
                head={{ key: t("help.request.fieldsHead.key"), value: t("help.request.fieldsHead.value"), meta: t("help.request.fieldsHead.meta") }}
                rows={(facts.fields as readonly FieldKey[]).map((f) => ({
                  key: (
                    <span dir="ltr" className="vx:font-mono" data-field={f}>
                      {f}
                    </span>
                  ),
                  value: (
                    <em>
                      {t.rich(`help.request.fields.${f}.desc`, {
                        c: code,
                        n: String(facts.callIdLength),
                        turns: String(facts.historyTurns),
                        greeting,
                        languages: () => list("languages", facts.languages),
                        hebrew: () => code(facts.hebrewLanguage),
                      })}
                    </em>
                  ),
                  meta: t(`help.request.fields.${f}.type`),
                }))}
              />
            </div>
            <p className={P}>{t("help.request.speech")}</p>
            <p className={P} data-fact="idempotent">
              {t.rich("help.request.idempotent", { c: code })}
            </p>
            <More href={how(VOX_ANCHORS.contract)}>{t("help.request.exampleLink")}</More>
          </Section>

          {/* § 3 the response */}
          <Section id="response" n={n("response")} title={t("help.toc.response")}>
            <p className={P} data-fact="response-body">
              {t.rich("help.response.body", { c: code, field: facts.responseField, ok })}
            </p>
            <p className={P}>{t("help.response.size", { kb })}</p>
            <p className={P} data-fact="legacy-field">
              {t.rich("help.response.legacy", { c: code, legacy: facts.legacyResponseField, field: facts.responseField })}
            </p>
          </Section>

          {/* § 4 the limits (contract values, never measurements; the timing table: /fonctionnement) */}
          <Section id="limits" n={n("limits")} title={t("help.toc.limits")}>
            <p className={P} data-fact="limits">
              {t("help.limits.body", { hold: s(facts.holdMs), voice: s(facts.voiceBudgetMs), lead: s(facts.leadBudgetMs) })}
            </p>
            <p className={P}>{t("help.limits.note")}</p>
            <h3 className={H3}>{t("help.limits.holdTitle")}</h3>
            <p className={P}>{t("help.limits.holdBody", { hold: s(facts.holdMs) })}</p>
            <div className="vx:mt-4" data-fact="hold-lines">
              <SpecTable
                label={t("help.limits.holdLabel")}
                head={{ key: t("help.limits.holdHead.language"), value: t("help.limits.holdHead.line") }}
                rows={facts.languages.map((l) => ({
                  key: (
                    <span dir="ltr" className="vx:font-mono" data-hold-language={l}>
                      {l}
                    </span>
                  ),
                  value: (
                    <bdi lang={l} data-hold-line={l}>
                      {facts.holdLines[l]}
                    </bdi>
                  ),
                }))}
              />
            </div>
            <More href={how(VOX_ANCHORS.timing)}>{t("help.limits.link")}</More>
          </Section>

          {/* § 5 the signature; the secret is write-only (shown once) */}
          <Section id="signature" n={n("signature")} title={t("help.toc.signature")}>
            <p className={P} data-fact="signature">
              {t.rich("help.signature.body", { c: code, header: facts.header })}
            </p>
            <p className={P} data-fact="signature-only">
              {t("help.signature.only")}
            </p>
            <div className="vx:mt-6">
              <CopyField label={t("help.signature.headerLabel")} value={facts.header} help={t("help.signature.headerHelp")} />
            </div>
            <h3 className={H3}>{t("help.signature.secretTitle")}</h3>
            <p className={P}>{t("help.signature.secret")}</p>
            <figure className="vx:m-0 vx:mt-9">
              <CodeBlock label={t("help.signature.workedLabel")} meta={t("help.signature.workedMeta")}>
                {voxSignatureText(locale, words, facts)}
              </CodeBlock>
              <FigureCaption label={t("labels.fig", { n: 1 })}>{t("help.signature.workedCaption")}</FigureCaption>
            </figure>
            <h3 className={H3}>{t("help.signature.verifyTitle")}</h3>
            <p className={P}>{t("help.signature.verifyBody")}</p>
            <div className="vx:mt-6" data-verify="node">
              <CodeBlock label="verify.mjs" meta={SAMPLE_RUNTIME}>
                {voxVerifyNodeText(locale, words, verifyWords, facts)}
              </CodeBlock>
            </div>
            <div className="vx:mt-6" data-verify="python">
              <CodeBlock label="verify.py" meta={PYTHON_RUNTIME}>
                {voxVerifyPythonText(locale, words, verifyWords, facts)}
              </CodeBlock>
            </div>
          </Section>

          {/* § 6 a complete server: the two samples (Node, Python) live on /aide/demarrer, with the steps
              to put them online (one block per page: vox-pages.test.ts); this section points there. */}
          <Section id="server" n={n("server")} title={t("help.toc.server")}>
            <p className={P}>{t("help.server.moved")}</p>
            <More href={`${voxHref(locale, "start")}#${START_SAMPLES_ID}`}>{t("help.server.movedLink")}</More>
          </Section>

          {/* § 7 failures */}
          <Section id="errors" n={n("errors")} title={t("help.toc.errors")}>
            <p className={P}>{t.rich("help.errors.body", { c: code, kb, field: facts.responseField, ok })}</p>
            <p className={P}>{t.rich("help.errors.lead", { b: bold })}</p>
            <p className={P}>{t.rich("help.errors.voice", { b: bold })}</p>
          </Section>

          {/* § 8 the test */}
          <Section id="test" n={n("test")} title={t("help.toc.test")}>
            <p className={P}>
              {t.rich("help.test.body", {
                c: code,
                greeting,
                question: facts.testQuestions[locale],
                q: (c) => <bdi>{c}</bdi>,
              })}
            </p>
            <p className={P} data-fact="test-pass">
              {t.rich("help.test.pass", { c: code, voice: s(facts.voiceBudgetMs), lead: s(facts.leadBudgetMs), field: facts.responseField, kb, ok, example: exampleLine })}
            </p>
            <p className={P}>{t("help.test.rate", { count: facts.testRate.count, minutes: facts.testRate.minutes })}</p>
            <h3 className={H3}>{t("help.test.outcomesTitle")}</h3>
            <p className={P}>{t("help.test.outcomesBody")}</p>
            <div className="vx:mt-4" data-fact="outcomes">
              <SpecTable
                label={t("help.test.outcomesLabel")}
                metaProse
                head={{ key: t("help.test.outcomesHead.key"), value: t("help.test.outcomesHead.value"), meta: t("help.test.outcomesHead.meta") }}
                rows={TEST_OUTCOMES.map((o) => {
                  const id = testOutcomeId(o) as OutcomeKey;
                  return {
                    // The row's anchor: /aide/demarrer's « Le test échoue ? » links here (helpOutcomeAnchor).
                    id: helpOutcomeAnchor(id),
                    key: (
                      <span dir="ltr" className="vx:font-mono" data-outcome={id}>
                        {id === "generic" ? t("help.test.genericKey") : id}
                      </span>
                    ),
                    value: <span data-outcome-message={id}>{message(o)}</span>,
                    meta: (
                      <>
                        {t.rich(`help.test.outcomes.${id}`, {
                          c: code,
                          field: facts.responseField,
                          ok,
                          kb,
                          voice: s(facts.voiceBudgetMs),
                          lead: s(facts.leadBudgetMs),
                          count: facts.testRate.count,
                          minutes: facts.testRate.minutes,
                        })}
                        {id === "generic" && genericRepeat ? <> {genericRepeat}</> : null}
                      </>
                    ),
                  };
                })}
              />
            </div>
            {/* An excerpt of the agent's page: the secret reads "Set", never a value (VP: secrets are write-only). */}
            <figure className="vx:m-0 vx:mt-9 vx:max-w-[40rem]">
              <Panel title={t("help.test.panelTitle")} meta={t("help.test.panelMeta")}>
                <PanelRow label={t("help.test.rows.url")}>
                  <span dir="ltr" className="vx:font-mono vx:text-data vx:break-all">
                    {facts.exampleUrl}
                  </span>
                </PanelRow>
                <PanelRow label={t("help.test.rows.secret")}>
                  <span className="vx:font-mono vx:text-data">
                    {t("help.test.rows.secretValue")} · <span className="vx:text-brand vx:font-semibold">{t("help.test.rows.secretAction")}</span>
                  </span>
                </PanelRow>
                <PanelRow label={t("help.test.rows.role")}>{t("help.test.rows.roleValue")}</PanelRow>
                <PanelRow label={t("help.test.rows.test")}>
                  <span className="vx:font-mono vx:text-data vx:text-brand vx:font-semibold">{t("help.test.rows.testValue")}</span>
                </PanelRow>
              </Panel>
              <FigureCaption label={t("labels.fig", { n: 2 })}>{t("help.test.panelCaption")}</FigureCaption>
            </figure>
          </Section>
        </div>
      </div>
    </div>
  );
}

/** The mock secret the worked example uses (re-exported for the tests). */
export { EXAMPLE_SECRET };

/** A link to the page that owns a topic (/fonctionnement), on its own 44 px line. */
function More({ href, children }: { href: string; children: ReactNode }) {
  return (
    <p className="vx:m-0 vx:mt-4">
      <TextLink href={href} className="vx:inline-flex vx:items-center vx:min-h-10">
        {children}
      </TextLink>
    </p>
  );
}

function Section({ id, n, title, children }: { id: HelpSection; n: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="vx:scroll-mt-6 vx:pt-11 vx:first:pt-0">
      <p className="vx:m-0 vx:font-mono vx:text-meta vx:text-on-surface-muted" aria-hidden="true">
        {n}
      </p>
      <h2 id={`${id}-title`} className="vx:text-h2-compact vx:mt-2 vx:mb-0">
        {title}
      </h2>
      {children}
    </section>
  );
}
