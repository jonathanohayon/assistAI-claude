import type { Metadata } from "next";

import { TextLink } from "@/components/vox/Button";
import { VOX_APOLOGY_LINES, VOX_HOLD_LINES, VOX_HOLD_MS } from "@/components/vox/contract-facts";
import { voxT } from "@/components/vox/i18n";
import { voxHref } from "@/components/vox/routes";
import { PageHead, Section } from "@/components/vox/Section";
import { VOX_SAMPLE_AGENT_LIVE } from "@/components/vox/sample-agent";
import { StartAskUs } from "@/components/vox/SupportSentence";
import { connectorNumbersOpen } from "@/lib/connectors/numbers-switch";
import { voxMicTestEnabled } from "@/lib/live-test/voice-test";
import { supportWhatsappUrl } from "@/lib/support-contact";
import { voxSupportEmail } from "@/lib/vox-support-email";

import { requireVox } from "../../guard";
import { withVoxAlternates } from "../../indexed-metadata";
import { voxPublicPageMetadata } from "../../page-metadata";
import { formatSeconds } from "../help-contract";
import { StartGuide, startGuideLede, startGuideSections } from "./StartGuide";

// V10: the start page (/<locale>/aide/demarrer). VP 13/12: « Démarrer en cinq
// minutes », two paths (StartGuide: the sample agent, behind the code constant
// VOX_SAMPLE_AGENT_LIVE; your own agent + the two sample servers), « Le test
// échoue ? », then what the caller hears and who to ask. Every figure comes
// from the contract modules. The developer reference is /aide.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  // A PUBLIC page (Task G): SITE_INDEXABLE decides.
  return withVoxAlternates(voxPublicPageMetadata("start", t("start.meta.title"), t("start.meta.description")), "start", locale);
}

export default async function VoxStartPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  const hold = formatSeconds(locale, VOX_HOLD_MS);
  // The exact words callers hear, from the worker's mirror (never retyped in the copy).
  const holdLine = VOX_HOLD_LINES[locale];
  const apology = VOX_APOLOGY_LINES[locale];
  // The number step's own rule (the wizard's), for a signed-out visitor: not an admin.
  const numbersOpen = connectorNumbersOpen(false);
  const sampleAgent = VOX_SAMPLE_AGENT_LIVE;
  const after = 2 + startGuideSections(sampleAgent);
  return (
    <div data-vox-start>
      <PageHead label={t("start.rail")} title={t("start.guide.title")} lede={startGuideLede(locale, sampleAgent)} />
      <Section id="service" n={1} label={t("start.what.label")} title={t("start.what.title")}>
        <div className="vx-grid">
          <p className="vx-intro">{t("start.what.body")}</p>
          <p className="vx-intro">{t("start.what.kept")}</p>
        </div>
      </Section>
      <StartGuide locale={locale} numbersOpen={numbersOpen} sampleAgent={sampleAgent} firstN={2} micTest={voxMicTestEnabled()} />
      <Section id="appelants" n={after} label={t("start.caller.label")} title={t("start.caller.title")} flush>
        <div className="vx-grid">
          <p className="vx-intro">{t("start.caller.voice")}</p>
          <p className="vx-intro">{t("start.caller.hold", { hold, holdLine })}</p>
          <p className="vx-intro">{t.rich("start.caller.late", {
              apology,
              calls: (c) => (
                <TextLink href={voxHref(locale, "calls")}>{c}</TextLink>
              ),
            })}</p>
        </div>
      </Section>
      <Section id="contact" n={after + 1} label={t("start.ask.label")} title={t("start.ask.title")} flush>
        <div className="vx-grid">
          <div className="vx-intro">
            <p className="vx:m-0">{t("start.ask.dev")}</p>
            <p className="vx:m-0 vx:mt-4">
              <TextLink href={voxHref(locale, "help")} className="vx:inline-flex vx:items-center vx:min-h-10">
                {t("start.ask.devLink")}
              </TextLink>
            </p>
          </div>
          <StartAskUs t={t} email={voxSupportEmail()} waUrl={supportWhatsappUrl("vox", locale)} />
        </div>
      </Section>
    </div>
  );
}
