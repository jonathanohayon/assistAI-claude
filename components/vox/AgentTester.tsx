"use client";

// J3, the landing's tester; direction C (14/12): the hero's TRY CARD. A
// white kit card (radius, soft shadow, no border) with « Essayez tout de
// suite, sans compte »: a select (the sample agent / your agent), the
// address field when it is your agent, « Tester l'agent », and a status
// line that says what happens (a written question; the card reads whether
// the agent answered and how fast). VP 14/12: the card is HONEST about being
// written: no word « appel » / "call" on it, and the voice bars exist ONLY
// while the request is in flight (never as if audio played). Under the
// answer, one line toward the real voice: create an account (the sign-up
// page), then the mic button (its REAL label, passed by the page from the
// account messages). The anonymous voice try is not built.
// The click runs the existing PUBLIC agent test (one POST /api/public/
// agent-test, public-agent-test.ts): the sample option sends SAMPLE_AGENT_URL
// (imported, never typed), which the route already knows.
// The page renders it ONLY when the server read PUBLIC_AGENT_TEST=on
// (hero-flags.ts); the sample option shows ONLY when the page passes
// `sampleAgent` (the code constant VOX_SAMPLE_AGENT_LIVE, read by the page).
// This file reads no environment. No microphone and no room SDK here: the
// test is a request. The result line exists only after the visitor's own
// test: the server HTML holds no time. The sentences come from the shared
// mapping (test-result.ts); a 404 (the test is off) hides the whole block.
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import { Input, Select } from "./Field";
import type { VoxLocale } from "./locales";
import { voiceBarsLoop } from "./motion/engine";
import { runPublicAgentTest } from "./public-agent-test";
import { SAMPLE_AGENT_URL } from "./sample-agent";
import { publicTesterMessage, type PublicTesterState as TesterState } from "./test-result";
import { VoiceBars } from "./VoiceBars";

/** The select's two choices: the sample agent, or the visitor's own address. */
export type TryChoice = "sample" | "own";

/** The bars of the status line. */
export const TRY_BARS = 7;

/** The address a test sends for a choice (the sample = SAMPLE_AGENT_URL; own = what was typed, trimmed). */
export function tryTarget(choice: TryChoice, typed: string, sampleAgent: boolean): string {
  return choice === "sample" && sampleAgent ? SAMPLE_AGENT_URL : typed.trim();
}

/** The way to the real voice: the sign-up page and the mic button's real label (the page reads both on the server). */
export type TryVoiceWay = { signupHref: string; micLabel: string };

export function AgentTester({ locale, sampleAgent = false, voiceWay }: { locale: VoxLocale; sampleAgent?: boolean; voiceWay?: TryVoiceWay }) {
  const [url, setUrl] = useState("");
  const [choice, setChoice] = useState<TryChoice>(sampleAgent ? "sample" : "own");
  const [state, setState] = useState<TesterState>(null);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (state === "running") return;
    const target = tryTarget(choice, url, sampleAgent);
    if (!target) {
      setState("empty");
      return;
    }
    setState("running");
    setState(await runPublicAgentTest(target, locale));
  };
  const onChoice = (c: TryChoice) => {
    setChoice(c);
    setState(null);
  };
  return <AgentTesterView locale={locale} url={url} state={state} onUrl={setUrl} onSubmit={onSubmit} sampleAgent={sampleAgent} choice={choice} onChoice={onChoice} voiceWay={voiceWay} />;
}

export function AgentTesterView({
  locale,
  url,
  state,
  onUrl,
  onSubmit,
  sampleAgent = false,
  choice = "own",
  onChoice = () => undefined,
  voiceWay,
}: {
  locale: VoxLocale;
  url: string;
  state: TesterState;
  onUrl: (v: string) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  sampleAgent?: boolean;
  choice?: TryChoice;
  onChoice?: (c: TryChoice) => void;
  voiceWay?: TryVoiceWay;
}) {
  const t = useTranslations("Vox");
  const id = useId();
  const bars = useRef<HTMLSpanElement>(null);
  const running = state === "running";
  // The bars exist and play ONLY while the test runs (the engine's loop: reduced motion → still).
  useEffect(() => {
    const el = bars.current;
    return running && el ? voiceBarsLoop(window, el) : undefined;
  }, [running]);
  // 404: the public test is off → the block disappears (no empty container).
  if (state !== null && typeof state === "object" && state.kind === "off") return null;
  const sample = sampleAgent && choice === "sample";
  const line = publicTesterMessage(state, locale, sample);
  const settled = state !== null && typeof state === "object";
  return (
    <form className="vx-try" onSubmit={onSubmit} noValidate data-vx-try="">
      {sampleAgent ? (
        <>
          <label className="vx-try__title" htmlFor={`${id}-choice`}>
            {t("tryAgent.title")}
          </label>
          <Select
            id={`${id}-choice`}
            className="vx-try__choice"
            value={choice}
            onChange={(e) => onChoice(e.target.value === "sample" ? "sample" : "own")}
            options={[
              { value: "sample", label: t("tryAgent.sample") },
              { value: "own", label: t("tryAgent.own") },
            ]}
          />
        </>
      ) : (
        <p className="vx-try__title">{t("tryAgent.title")}</p>
      )}
      {sample ? null : (
        <>
          <label className="vx-try__label" htmlFor={id}>
            {t("tryAgent.label")}
          </label>
          <Input
            mono
            id={id}
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder={t("tryAgent.placeholder")}
            value={url}
            onChange={(e) => onUrl(e.target.value)}
            aria-describedby={`${id}-note ${id}-res`}
          />
        </>
      )}
      <div className="vx-try__row">
        <Button type="submit" aria-busy={running || undefined}>
          {t("tryAgent.start")}
        </Button>
        <p className="vx-try__note" id={`${id}-note`}>
          {sample ? t("tryAgent.noteSample") : t("tryAgent.note")}
        </p>
      </div>
      <div className="vx-try__status" data-vx-state={running ? "live" : "idle"}>
        {running ? <VoiceBars ref={bars} n={TRY_BARS} className="vx-try__bars" driven /> : null}
        <p className={settled && state.kind === "ok" ? "vx-try__res vx-try__res--ok" : "vx-try__res"} id={`${id}-res`} role="status">
          {line ? t(line.key, line.values) : null}
        </p>
      </div>
      {state === null ? <p className="vx-try__hint">{t("tryAgent.status")}</p> : null}
      {voiceWay ? (
        <p className="vx-try__hear" data-vx-try-hear="">
          {t.rich("tryAgent.hear", { micLabel: voiceWay.micLabel, link: (chunks) => <a href={voiceWay.signupHref}>{chunks}</a> })}
        </p>
      ) : null}
    </form>
  );
}
