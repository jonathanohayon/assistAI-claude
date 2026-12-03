import type { Metadata } from "next";

import { TextLink } from "@/components/vox/Button";
import { VOX_APOLOGY_LINES, VOX_HOLD_LINES, VOX_HOLD_MS } from "@/components/vox/contract-facts";
import { voxT } from "@/components/vox/i18n";
import { voxHref } from "@/components/vox/routes";
import { PageHead, Section } from "@/components/vox/Section";
import { Steps } from "@/components/vox/Steps";
import { voxSupportHref } from "@/components/vox/support";

import { requireVox } from "../../guard";
import { voxPublicPageMetadata } from "../../page-metadata";
import { formatSeconds } from "../help-contract";

// V10: the NON-developer start page (/<locale>/aide/demarrer). Plain words:
// what Vox Tamara does, what you need, the three steps (the wizard's: address,
// test, number), what the caller hears, who to ask. No code; the one figure is
// the contract's holding delay, from its owner. The developer reference is /aide.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  // A PUBLIC page (Task G): SITE_INDEXABLE decides.
  return voxPublicPageMetadata(t("start.meta.title"), t("start.meta.description"));
}

export default async function VoxStartPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  const hold = formatSeconds(locale, VOX_HOLD_MS);
  // The exact words callers hear, from the worker's mirror (never retyped in the copy).
  const holdLine = VOX_HOLD_LINES[locale];
  const apology = VOX_APOLOGY_LINES[locale];
  // No support address yet (a launch gate): the sentence without a link.
  const mail = voxSupportHref(t("start.ask.subject"));
  return (
    <div data-vox-start>
      <PageHead label={t("start.rail")} title={t("start.h1")} lede={t("start.lede")} />
      <Section id="service" n={1} label={t("start.what.label")} title={t("start.what.title")}>
        <div className="vx-grid">
          <p className="vx-intro">{t("start.what.body")}</p>
          <p className="vx-intro">{t("start.what.kept")}</p>
        </div>
      </Section>
      <Section id="besoin" n={2} label={t("start.need.label")} title={t("start.need.title")} flush>
        <div className="vx-grid">
          <p className="vx-intro">{t("start.need.agent")}</p>
          <p className="vx-intro">{t("start.need.account")}</p>
        </div>
      </Section>
      <Section id="etapes" n={3} label={t("start.steps.label")} title={t("start.steps.title")} flush>
        <div className="vx-grid vx-how">
          <div className="vx-how__steps">
            <Steps
              items={(["address", "test", "number"] as const).map((k) => ({ title: t(`start.steps.${k}.title`), text: t(`start.steps.${k}.text`) }))}
            />
          </div>
        </div>
      </Section>
      <Section id="appelants" n={4} label={t("start.caller.label")} title={t("start.caller.title")} flush>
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
      <Section id="contact" n={5} label={t("start.ask.label")} title={t("start.ask.title")} flush>
        <div className="vx-grid">
          <div className="vx-intro">
            <p className="vx:m-0">{t("start.ask.dev")}</p>
            <p className="vx:m-0 vx:mt-4">
              <TextLink href={voxHref(locale, "help")} className="vx:inline-flex vx:items-center vx:min-h-10">
                {t("start.ask.devLink")}
              </TextLink>
            </p>
          </div>
          <div className="vx-intro">
            <p className="vx:m-0">{t("start.ask.us")}</p>
            {mail ? (
              <p className="vx:m-0 vx:mt-4">
                <a href={mail} className="vx-lnk vx:inline-flex vx:items-center vx:min-h-10" data-support>
                  {t("start.ask.email")}
                </a>
              </p>
            ) : null}
          </div>
        </div>
      </Section>
    </div>
  );
}
