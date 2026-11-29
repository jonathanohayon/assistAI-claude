// V3: the vox public help, "how to connect your agent", for the developer who
// has an agent today. Built from the kit (CodeBlock, SpecTable, Panel,
// FigureCaption, CopyField) and the contract facts of ./help-contract.ts:
// every header name, field name and limit shown here comes from the code
// (the `facts` prop exists so the tests can prove it, see vox-help.test.ts).
// A server component; CopyField is its only client part (a plain string).
import type { ReactNode } from "react";

import { CodeBlock } from "@/components/vox/CodeBlock";
import { CopyField } from "@/components/vox/CopyField";
import { FigureCaption } from "@/components/vox/FigureCaption";
import { voxT, type VoxMessages } from "@/components/vox/i18n";
import type { VoxLocale } from "@/components/vox/locales";
import { Panel, PanelRow } from "@/components/vox/Panel";
import { SpecTable } from "@/components/vox/SpecTable";

import {
  EXAMPLE_SECRET,
  formatSeconds,
  voxHelpFacts,
  voxRequestText,
  voxResponseText,
  voxServerText,
  voxSignatureText,
  type VoxHelpFacts,
} from "./help-contract";
import { EXAMPLE_AGENT_URL } from "@/lib/tools/client-agent-help";

/** The page's sections, in order: the table of contents and the anchors. */
export const HELP_SECTIONS = ["address", "request", "response", "limits", "signature", "server", "errors", "test"] as const;
export type HelpSection = (typeof HELP_SECTIONS)[number];
/** A request field with copy (the test pins these keys to the real request's fields). */
type FieldKey = keyof VoxMessages["Vox"]["help"]["request"]["fields"];

// Inline code: mono, white chip, always LTR (one unit inside an RTL line).
const code = (c: ReactNode) => (
  <code dir="ltr" className="vx:inline-block vx:max-w-full vx:break-all vx:bg-white vx:px-1 vx:font-mono vx:text-data vx:text-ink">
    {c}
  </code>
);
const bold = (c: ReactNode) => <b className="vx:font-semibold vx:text-ultramarine">{c}</b>;

const P = "vx:m-0 vx:mt-4 vx:max-w-[40em]";
const H3 = "vx:text-h3 vx:mt-9 vx:mb-0";

export function HelpContent({ locale, facts = voxHelpFacts }: { locale: VoxLocale; facts?: VoxHelpFacts }) {
  const t = voxT(locale);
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
  const words = {
    question: t("help.example.question"),
    callerSaid: t("help.example.callerSaid"),
    prevUser: t("help.example.prevUser"),
    prevAgent: t("help.example.prevAgent"),
    answer: t("help.example.answer"),
  };
  const serverWords = {
    ...words,
    secretComment: t("help.server.secretComment"),
    logicComment: t("help.server.logicComment"),
    runComment: t("help.server.runComment"),
  };
  const kb = num(facts.maxKb);
  const n = (k: HelpSection) => t("help.section", { n: HELP_SECTIONS.indexOf(k) + 1 });

  return (
    <div className="vx-wrap vx:pt-9 vx:pb-13 vx:wide:pt-11" data-vox-help>
      <header className="vx:max-w-[48em]">
        <p className="vx:m-0 vx:font-mono vx:text-meta vx:text-ink-2">{t("help.eyebrow")}</p>
        <h1 className="vx:text-h2 vx:mt-3 vx:mb-0">{t("help.title")}</h1>
        <p className="vx:text-lede vx:mt-6 vx:mb-0 vx:max-w-[36em]">{t("help.lede")}</p>
      </header>

      <div className="vx-grid vx:mt-11 vx:gap-y-9 vx:items-start">
        <nav aria-labelledby="vx-help-toc" className="vx:wide:col-start-1 vx:wide:col-end-4 vx:wide:sticky vx:wide:top-6">
          <p id="vx-help-toc" className="vx:m-0 vx:font-mono vx:text-meta vx:text-ink-2 vx:pb-2 vx:border-b-[3px] vx:border-ultramarine vx:border-solid">
            {t("help.tocLabel")}
          </p>
          <ol className="vx:list-none vx:m-0 vx:p-0">
            {HELP_SECTIONS.map((k, i) => (
              <li key={k} className="vx:border-b vx:border-rule vx:border-solid">
                <a href={`#${k}`} className="vx:flex vx:items-center vx:gap-3 vx:min-h-10 vx:no-underline vx:hover:underline vx:text-body-sm">
                  <span className="vx:font-mono vx:text-meta vx:text-ink-2" aria-hidden="true">
                    {i + 1}
                  </span>
                  {t(`help.toc.${k}`)}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="vx:wide:col-start-4 vx:wide:col-end-13 vx:min-w-0">
          {/* § 1 the address and the two roles */}
          <Section id="address" n={n("address")} title={t("help.toc.address")}>
            <p className={P}>{t.rich("help.address.body", { c: code, ports: () => list("ports", facts.ports.map(String)) })}</p>
            <h3 className={H3}>{t("help.address.rolesTitle")}</h3>
            <p className={P}>{t("help.address.rolesBody")}</p>
            <ul className="vx:list-none vx:m-0 vx:mt-6 vx:p-0 vx:grid vx:gap-6 vx:wide:grid-cols-2">
              {facts.modes.map((m) => (
                <li key={m} data-mode={m} className="vx:border-t-[3px] vx:border-ultramarine vx:border-solid vx:pt-3">
                  <p className="vx:m-0 vx:font-bold vx:text-ultramarine">{t(`help.address.modes.${m}.title`)}</p>
                  <p className="vx:m-0 vx:mt-2 vx:text-body-sm">{t.rich(`help.address.modes.${m}.body`, { c: code })}</p>
                </li>
              ))}
            </ul>
          </Section>

          {/* § 2 the request */}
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
                        languages: () => list("languages", facts.languages),
                      })}
                    </em>
                  ),
                  meta: t(`help.request.fields.${f}.type`),
                }))}
              />
            </div>
            <p className={P}>{t("help.request.speech")}</p>
            <figure className="vx:m-0 vx:mt-9">
              <CodeBlock label={t("help.request.exampleLabel")} meta={t("help.request.exampleMeta")}>
                {voxRequestText(locale, words, facts)}
              </CodeBlock>
              <FigureCaption label={t("help.request.exampleCaptionLabel")}>{t("help.request.exampleCaption")}</FigureCaption>
            </figure>
          </Section>

          {/* § 3 the response */}
          <Section id="response" n={n("response")} title={t("help.toc.response")}>
            <p className={P}>{t.rich("help.response.body", { c: code, field: facts.responseField })}</p>
            <p className={P}>{t("help.response.size", { kb })}</p>
            <div className="vx:mt-9">
              <CodeBlock label={t("help.response.exampleLabel")} meta={t("help.response.exampleMeta")}>
                {voxResponseText(words, facts)}
              </CodeBlock>
            </div>
          </Section>

          {/* § 4 the limits (contract values, never measurements: launch gate 5) */}
          <Section id="limits" n={n("limits")} title={t("help.toc.limits")}>
            <p className={P}>{t("help.limits.body")}</p>
            <figure className="vx:m-0 vx:mt-6">
              <SpecTable
                label={t("help.limits.tableLabel")}
                head={{ key: t("help.limits.head.key"), value: t("help.limits.head.value"), meta: t("help.limits.head.meta") }}
                rows={[
                  { key: t("help.limits.hold.key"), value: <em>{t("help.limits.hold.value")}</em>, meta: <Limit v={s(facts.holdMs)} /> },
                  { key: t("help.limits.voice.key"), value: <em>{t("help.limits.voice.value")}</em>, meta: <Limit v={s(facts.voiceBudgetMs)} />, fixed: true },
                  { key: t("help.limits.lead.key"), value: <em>{t("help.limits.lead.value")}</em>, meta: <Limit v={s(facts.leadBudgetMs)} />, fixed: true },
                ]}
              />
              <FigureCaption label={t("help.limits.captionLabel")}>{t("help.limits.caption")}</FigureCaption>
            </figure>
          </Section>

          {/* § 5 the signature; the secret is write-only (shown once) */}
          <Section id="signature" n={n("signature")} title={t("help.toc.signature")}>
            <p className={P} data-fact="signature">
              {t.rich("help.signature.body", { c: code, header: facts.header })}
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
              <FigureCaption label={t("help.signature.workedCaptionLabel")}>{t("help.signature.workedCaption")}</FigureCaption>
            </figure>
          </Section>

          {/* § 6 a complete server */}
          <Section id="server" n={n("server")} title={t("help.toc.server")}>
            <p className={P}>{t("help.server.body")}</p>
            <div className="vx:mt-6">
              <CodeBlock label={t("help.server.label")} meta={t("help.server.meta")}>
                {voxServerText(serverWords, locale, facts)}
              </CodeBlock>
            </div>
          </Section>

          {/* § 7 failures */}
          <Section id="errors" n={n("errors")} title={t("help.toc.errors")}>
            <p className={P}>{t.rich("help.errors.body", { c: code, kb, field: facts.responseField })}</p>
            <p className={P}>{t.rich("help.errors.lead", { b: bold })}</p>
            <p className={P}>{t.rich("help.errors.voice", { b: bold })}</p>
          </Section>

          {/* § 8 the test */}
          <Section id="test" n={n("test")} title={t("help.toc.test")}>
            <p className={P}>
              {t.rich("help.test.body", {
                c: code,
                question: facts.testQuestions[locale],
                q: (c) => <bdi>{c}</bdi>,
              })}
            </p>
            <p className={P}>{t.rich("help.test.pass", { c: code, limit: s(facts.leadBudgetMs), field: facts.responseField, kb })}</p>
            <p className={P}>{t("help.test.rate", { count: facts.testRate.count, minutes: facts.testRate.minutes })}</p>
            {/* An excerpt of the agent's page: the secret reads "Set", never a value (VP: secrets are write-only). */}
            <figure className="vx:m-0 vx:mt-9 vx:max-w-[40rem]">
              <Panel title={t("help.test.panelTitle")} meta={t("help.test.panelMeta")}>
                <PanelRow label={t("help.test.rows.url")}>
                  <span dir="ltr" className="vx:font-mono vx:text-data vx:break-all">
                    {EXAMPLE_AGENT_URL}
                  </span>
                </PanelRow>
                <PanelRow label={t("help.test.rows.secret")}>
                  <span className="vx:font-mono vx:text-data">
                    {t("help.test.rows.secretValue")} · <span className="vx:text-ultramarine vx:font-semibold">{t("help.test.rows.secretAction")}</span>
                  </span>
                </PanelRow>
                <PanelRow label={t("help.test.rows.role")}>{t("help.test.rows.roleValue")}</PanelRow>
                <PanelRow label={t("help.test.rows.test")}>
                  <span className="vx:font-mono vx:text-data vx:text-ultramarine vx:font-semibold">{t("help.test.rows.testValue")}</span>
                </PanelRow>
              </Panel>
              <FigureCaption label={t("help.test.panelCaptionLabel")}>{t("help.test.panelCaption")}</FigureCaption>
            </figure>
          </Section>
        </div>
      </div>
    </div>
  );
}

/** The mock secret the worked example uses (re-exported for the tests). */
export { EXAMPLE_SECRET };

function Section({ id, n, title, children }: { id: HelpSection; n: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="vx:scroll-mt-6 vx:pt-11 vx:first:pt-0">
      <p className="vx:m-0 vx:font-mono vx:text-meta vx:text-ink-2" aria-hidden="true">
        {n}
      </p>
      <h2 id={`${id}-title`} className="vx:text-[1.75rem] vx:leading-[1.05] vx:mt-2 vx:mb-0">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Limit({ v }: { v: string }) {
  return (
    <span dir="ltr" className="vx:whitespace-nowrap">
      {v}
    </span>
  );
}
