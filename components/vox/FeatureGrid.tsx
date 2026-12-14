// The landing's feature grid, direction C (board « Accueil C »): what it
// takes for an agent to pick up, as five cards on a 3 × 2 grid (from 900 px;
// one column under it), each with a small illustration:
//   numbers    ultramarine: three agents, each with its mock number
//   contract   white: the signed POST and the JSON back, as a code block
//   mic        yellow: large voice bars (the motion layer plays them); ONLY
//              when the account's mic test is on (`micTest`: the page reads
//              lib/live-test/voice-test.ts voxMicTestEnabled, the one reader
//              of the switch); absent otherwise (C7, VP 14/12)
//   meeting    the meeting photo, TWO columns wide, badged « Bientôt »
//   languages  white: the three call languages, each in its own name
// No customer logo, no figure: the numbers are the mock ones (mock.ts), the
// code's status is the contract's (contract-facts.ts), its two field names
// the contract's request and answer fields (pinned by the home test).
// The cards rise into place one stagger apart (data-vx-cards / data-vx-card,
// components/vox/motion). None is a link or holds an action: none lifts.
import { VOX_ANCHORS } from "./anchors";
import { VOX_CONTRACT } from "./contract-facts";
import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { MOCK_NUMBERS } from "./mock";
import { Photo } from "./Photo";
import { Section } from "./Section";
import { VoiceBars } from "./VoiceBars";

/** The cards, in reading order, and how many grid columns each spans. */
export const FEATURE_CARDS = [
  { key: "numbers", span: 1 },
  { key: "contract", span: 1 },
  { key: "mic", span: 1 },
  { key: "meeting", span: 2 },
  { key: "languages", span: 1 },
] as const;

const AGENTS = ["sales", "support", "finance"] as const;
/** The languages card's chips: the call-start languages (tamara-voice CALL_START_LANGUAGES, test-tied in vox-home-c). */
export const FEATURE_LANGUAGES = ["fr", "en", "he"] as const;

export function FeatureGrid({ locale, n, micTest = false }: { locale: VoxLocale; n: number; micTest?: boolean }) {
  const t = voxT(locale);
  const card = (key: (typeof FEATURE_CARDS)[number]["key"]) => (
    <>
      <h3 className="vx-feat__t">{t(`home.features.${key}.title`)}</h3>
      <p className="vx-feat__p">{t(`home.features.${key}.text`)}</p>
    </>
  );
  const f = (key: "label" | "target" | "question" | "answer") => t(`home.features.contract.${key}`);
  return (
    <Section id={VOX_ANCHORS.features} n={n} label={t("home.features.rail")} title={t("home.features.title")}>
      <div className="vx-grid">
        <p className="vx-intro">{t("home.features.intro")}</p>
      </div>
      <ul className="vx-feat" data-vx-cards="">
        <li className="vx-feat__card vx-feat__card--accent" data-vx-card="" data-vx-feat="numbers">
          <ul className="vx-feat__ill vx-feat__nums" aria-label={t("home.features.numbers.label")}>
            {AGENTS.map((a, i) => (
              <li key={a} className={i === 0 ? "vx-feat__num vx-feat__num--on" : "vx-feat__num"}>
                {t(`phone.agents.${a}`)} <span dir="ltr">{MOCK_NUMBERS[i]}</span>
              </li>
            ))}
          </ul>
          {card("numbers")}
        </li>
        <li className="vx-feat__card" data-vx-card="" data-vx-feat="contract">
          <pre className="vx-feat__ill vx-feat__code" dir="ltr" aria-label={f("label")}>
            <code>
              <b>POST</b> {f("target")}
              {`\n${JSON.stringify({ question: f("question") })}\n\n`}
              <b>{VOX_CONTRACT.okStatus}</b>
              {`\n${JSON.stringify({ answer: f("answer") })}`}
            </code>
          </pre>
          {card("contract")}
        </li>
        {micTest ? (
          <li className="vx-feat__card vx-feat__card--signal" data-vx-card="" data-vx-feat="mic">
            <div className="vx-feat__ill vx-feat__mic">
              <VoiceBars n={9} className="vx-feat__bars" />
            </div>
            {card("mic")}
          </li>
        ) : null}
        <li className="vx-feat__card vx-feat__card--photo" data-vx-card="" data-vx-feat="meeting">
          <Photo name="meeting" alt={t("photos.meeting")} sizes="(min-width: 56.25rem) 50rem, 100vw" />
          <div className="vx-feat__over">
            <span className="vx-feat__badge">{t("home.features.meeting.badge")}</span>
            {card("meeting")}
          </div>
        </li>
        <li className="vx-feat__card" data-vx-card="" data-vx-feat="languages">
          <ul className="vx-feat__ill vx-feat__langs" aria-label={t("home.features.languages.label")}>
            {FEATURE_LANGUAGES.map((l) => (
              <li key={l} lang={l} dir={l === "he" ? "rtl" : "ltr"} className="vx-feat__lang">
                {t(`home.features.languages.${l}`)}
              </li>
            ))}
          </ul>
          {card("languages")}
        </li>
      </ul>
    </Section>
  );
}
