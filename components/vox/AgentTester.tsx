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
// account messages). The anonymous voice try is the voice row (#669, below).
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
// Task F (VP, BE #660): with the SAMPLE chosen, three preset question chips
// (hours / prices / booking, words from SAMPLE_QUESTIONS) each run the test
// with that `question`; the sample's answer shows as TWO BUBBLES in the
// hero's bubble style (the question, then the answer, both as text) with no
// time line (its ms is always 0); its own 429 has the VP's sentence with the
// sign-up link. A visitor's own address: the card exactly as before.
// VP 14/12 (one gesture): with the SAMPLE chosen, a chip click SENDS at once;
// there is no « Tester l'agent » button and the idle line says so
// (tryAgent.sampleStatus). The chips are real buttons (Enter / Space send);
// while a request is in flight they are aria-disabled and ignored (one send
// per click), never `disabled`: a disabled button drops focus, and focus must
// stay on the pressed chip through the answer.
// VP 14/12 (design approved): the sample's line (tryAgent.sampleStatus) is the
// chips' INSTRUCTION, above them in every sample state (the group keeps
// tryAgent.ask as its aria-label only; the instruction is not a live region,
// results are announced by the status line below). The pressed chip takes the
// kit's SELECTED state (the choice rows': yellow fill, ink text, ink edge, no
// lift). The sample's own 429: « créez un compte » in the sentence IS the
// sign-up link, the « Pour l'entendre » line hides (the same invitation twice),
// no chip shows pressed, and the chips stay aria-disabled until its
// Retry-After has passed (a timer, cleared on unmount; clicks ignored).
// #669 (VP 14/12; order 22/12): the VOICE ROW (./VoiceTry.tsx) FIRST, then
// « ou » and the written chips, only with the sample chosen and only when the page passes
// `voiceTry` (its server read PUBLIC_AGENT_TEST + the sample + VOICE_TRY all
// on). Absent, the card is exactly as before. One thing at a time: while a
// voice try holds the card the chips are aria-disabled, and while a chip is in
// flight the voice button is. With the voice try on, the « Pour l'entendre »
// line says « votre propre agent » (tryAgent.voice.hear): the card itself now
// lets you hear the sample.
// The demo an admin PUBLISHED (`demo`, read by the page's server): its name in the select and its own three
// questions as chips; absent = the coffee shop, exactly as before. Published or taken back while the page is
// open: a chip then brings today's questions and one sentence, and the name (not known here) becomes « Agent de démo ».
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import { Input, Select } from "./Field";
import type { VoxLocale } from "./locales";
import { voiceBarsLoop } from "./motion/engine";
import { signUpPath } from "@/lib/auth/sign-in-path";

import { runPublicAgentTest } from "./public-agent-test";
import { SAMPLE_AGENT_URL, tryChips, type TryDemo } from "./sample-agent";
import { chipOutcome, publicTesterMessage, sampleLimitOf, sampleOf, type PublicTesterState as TesterState } from "./test-result";
import { VoiceBars } from "./VoiceBars";
import { VoiceTry, VoiceTryView, type VoiceTryCardState, type VoiceTryProps } from "./VoiceTry";
import { voiceTrySignupLink, type VoiceTryFace } from "./voice-try";

/** The select's two choices: the sample agent, or the visitor's own address. */
export type TryChoice = "sample" | "own";

/** The bars of the status line. */
export const TRY_BARS = 7;

/** The address a test sends for a choice (the sample = SAMPLE_AGENT_URL; own = what was typed, trimmed). */
export function tryTarget(choice: TryChoice, typed: string, sampleAgent: boolean): string {
  return choice === "sample" && sampleAgent ? SAMPLE_AGENT_URL : typed.trim();
}

/**
 * A chip press (VP 15/12): the pressed chip takes focus FIRST, in every engine (Safari never focuses
 * a clicked button), so keyboard order continues from it; then it sends, unless the chips are off.
 * Focus never moves to the answer: the status line (role="status") announces it.
 */
export function pressTryChip(chip: { focus(): void }, off: boolean, send: () => void): void {
  chip.focus();
  if (!off) send();
}

/** The sample's 429 lock: lock(seconds) → onChange(true), then onChange(false) once the seconds have passed; dispose() clears a pending timer. */
export type RetryLock = { lock: (seconds: number) => void; dispose: () => void };

export function createRetryLock(onChange: (locked: boolean) => void): RetryLock {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const dispose = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    lock(seconds) {
      dispose();
      onChange(true);
      timer = setTimeout(() => {
        timer = null;
        onChange(false);
      }, seconds * 1000);
    },
    dispose,
  };
}

/** The way to the real voice: the sign-up page and the mic button's real label (the page reads both on the server). */
export type TryVoiceWay = { signupHref: string; micLabel: string };

export function AgentTester({ locale, sampleAgent = false, demo: opened = null, voiceWay, voiceTry }: { locale: VoxLocale; sampleAgent?: boolean; demo?: TryDemo | null; voiceWay?: TryVoiceWay; voiceTry?: VoiceTryProps }) {
  const [url, setUrl] = useState("");
  const [demo, setDemo] = useState<TryDemo | null>(opened);
  const [choice, setChoice] = useState<TryChoice>(sampleAgent ? "sample" : "own");
  const [state, setState] = useState<TesterState>(null);
  const [question, setQuestion] = useState<string | null>(null);
  // One request at a time: a ref, so a second click before the re-render is ignored too.
  const inFlight = useRef(false);
  // The sample's own 429 locks the chips until its Retry-After has passed (survives a choice change).
  const [locked, setLocked] = useState(false);
  const [retryLock] = useState(() => createRetryLock(setLocked));
  // A voice try holds the card (asking / connecting / live): the chips wait.
  // … and whether the voice row shows the sign-up link (ONE link per card: the « hear » line then hides).
  const [voiceState, setVoiceState] = useState<VoiceTryCardState>({ busy: false, link: false });
  const voiceBusy = voiceState.busy;
  // Unmount: the pending timer is cleared (no state update after the card is gone).
  useEffect(() => () => retryLock.dispose(), [retryLock]);
  // One test: the own-URL button sends no question; a chip sends its id (sample only).
  const run = async (q: string | null) => {
    if (inFlight.current || state === "running") return;
    if (q !== null && (locked || voiceBusy)) return;
    const target = tryTarget(choice, url, sampleAgent);
    if (!target) {
      setState("empty");
      return;
    }
    const isSample = target === SAMPLE_AGENT_URL;
    setQuestion(isSample ? q : null);
    setState("running");
    inFlight.current = true;
    try {
      const chip = isSample && q ? q : undefined;
      const outcome = chipOutcome(await runPublicAgentTest(target, locale, undefined, chip), chip !== undefined && demo !== null);
      if (outcome.kind === "changed") {
        setDemo(outcome.questions && { label: null, questions: outcome.questions });
        setQuestion(null);
      }
      const limit = isSample ? sampleLimitOf(outcome) : null;
      if (limit) retryLock.lock(limit.retryAfterS);
      setState(outcome);
    } finally {
      inFlight.current = false;
    }
  };
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await run(null);
  };
  const onChoice = (c: TryChoice) => {
    setChoice(c);
    setState(null);
    setQuestion(null);
  };
  return (
    <AgentTesterView
      locale={locale}
      url={url}
      state={state}
      onUrl={setUrl}
      onSubmit={onSubmit}
      sampleAgent={sampleAgent}
      demo={demo}
      choice={choice}
      onChoice={onChoice}
      voiceWay={voiceWay}
      question={question}
      onQuestion={(q) => run(q)}
      locked={locked}
      voiceTry={voiceTry}
      voiceBusy={voiceBusy}
      voiceLink={voiceState.link}
      onVoiceState={setVoiceState}
    />
  );
}

export function AgentTesterView({
  locale,
  url,
  state,
  onUrl,
  onSubmit,
  sampleAgent = false,
  demo = null,
  choice = "own",
  onChoice = () => undefined,
  voiceWay,
  question = null,
  onQuestion = () => undefined,
  locked = false,
  voiceTry,
  voiceBusy = false,
  voiceLink = false,
  onVoiceState,
  voiceFace,
}: {
  locale: VoxLocale;
  url: string;
  state: TesterState;
  onUrl: (v: string) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  sampleAgent?: boolean;
  /** The published demo; null = the coffee shop. */
  demo?: TryDemo | null;
  choice?: TryChoice;
  onChoice?: (c: TryChoice) => void;
  voiceWay?: TryVoiceWay;
  /** The chip of the last sample test (aria-pressed); null = the plain button or none yet. */
  question?: string | null;
  onQuestion?: (q: string) => void;
  /** The sample's 429 lock (until its Retry-After): the chips are aria-disabled and ignore clicks. */
  locked?: boolean;
  /** #669: the voice row, only when the page's server read every switch on. */
  voiceTry?: VoiceTryProps;
  /** A voice try holds the card: the chips are aria-disabled. */
  voiceBusy?: boolean;
  /** The voice row shows the sign-up link: the « hear » line hides (ONE link per card, VP 15/12). */
  voiceLink?: boolean;
  onVoiceState?: (s: VoiceTryCardState) => void;
  /** Tests only: the voice row drawn in one face (no session). */
  voiceFace?: { face: VoiceTryFace; remaining?: number | null };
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
  // The sample's exchange, only with the sample chosen (a visitor's own address never shows bubbles).
  const exchange = sample ? sampleOf(state) : null;
  // The sample's own limit: its sentence carries the sign-up link, so the « Pour l'entendre » line hides; no chip pressed.
  const limited = sample && sampleLimitOf(state) !== null;
  const chipsOff = running || locked || voiceBusy;
  const voice = sample && voiceTry ? voiceTry : null;
  // VP 15/12: at most ONE « créez un compte » link on the card: the voice row's (capped / ended / last try) hides the « hear » line.
  const rowLink = voice ? (voiceFace ? voiceTrySignupLink(voiceFace.face, voiceFace.remaining ?? null) : voiceLink) : false;
  const signupHref = voiceWay?.signupHref ?? signUpPath("vox", locale);
  const agentName = t("tryAgent.convo.agent");
  return (
    <form className="vx-try" onSubmit={onSubmit} noValidate data-vx-try="">
      {/* 22/12, the full-width band: voice first, writing second (two columns from 900 px, this order under it) */}
      <div className="vx-try__main">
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
                { value: "sample", label: !demo ? t("tryAgent.sample") : demo.label ? t("tryAgent.sampleNamed", { name: demo.label }) : t("tryAgent.convo.agent") },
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
              aria-describedby={`${id}-res`}
            />
          </>
        )}
        {voice ? (
          voiceFace ? (
            <VoiceTryView face={voiceFace.face} remaining={voiceFace.remaining} writtenRunning={running} linkTaken={limited} signupHref={voice.signupHref} onStart={() => undefined} onStop={() => undefined} />
          ) : (
            <VoiceTry locale={locale} signupHref={voice.signupHref} writtenRunning={running} linkTaken={limited} onState={onVoiceState} />
          )
        ) : null}
        {sample ? null : (
          <div className="vx-try__row">
            <Button type="submit" aria-busy={running || undefined}>
              {t("tryAgent.start")}
            </Button>
          </div>
        )}
      </div>
      <div className="vx-try__written">
        {voice ? (
          <p className="vx-try-voice__or">
            <span>{t("tryAgent.voice.or")}</span>
          </p>
        ) : null}
        {sample ? (
          <div className="vx-try__ask" role="group" aria-label={t("tryAgent.ask")} aria-describedby={`${id}-ask`} data-vx-try-ask="">
            {/* the chips' instruction, in every sample state (never a live region: results are announced below) */}
            <p className="vx-try__ask-hint" id={`${id}-ask`} data-vx-try-instruction="">
              {t("tryAgent.sampleStatus")}
            </p>
            <div className="vx-try__chips" data-vx-try-published={demo ? "" : undefined}>
              {tryChips(demo, locale).map(({ id: q, text }) => (
                <Button
                  key={q}
                  variant="secondary"
                  size="sm"
                  aria-pressed={!limited && question === q}
                  aria-disabled={chipsOff || undefined}
                  onClick={(e) => pressTryChip(e.currentTarget, !!chipsOff, () => onQuestion(q))}
                  data-vx-try-question={q}
                >
                  {text}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="vx-try__status" data-vx-state={running ? "live" : "idle"}>
          {running ? <VoiceBars ref={bars} n={TRY_BARS} className="vx-try__bars" driven /> : null}
          <p className={exchange ? "vx-try__res vx-try__res--sample" : settled && state.kind === "ok" ? "vx-try__res vx-try__res--ok" : "vx-try__res"} id={`${id}-res`} role="status">
            {exchange ? (
              // the live region announces the answer; the bubbles below show it (no time line for the sample)
              <span className="vx-sr">
                {t("tryAgent.convo.speaker", { who: agentName })}
                {exchange.answer}
              </span>
            ) : line?.signupLink ? (
              // #669 (VP 15/12): with the voice try on offer, the sample's limit never says « pour l'entendre »
              t.rich(voice && line.key === "tryAgent.sampleLimited" ? "tryAgent.voice.sampleLimited" : line.key, { link: (chunks) => <a href={signupHref}>{chunks}</a> })
            ) : line ? (
              t(line.key, line.values)
            ) : null}
          </p>
        </div>
        {exchange ? (
          // the hero's bubbles (.vx-bubble), static: no motion here; question and answer are TEXT nodes
          <ol className="vx-try__convo" aria-label={t("tryAgent.convo.label")} data-vx-try-convo="">
            <li className="vx-bubble vx-bubble--you" data-vx-try-bubble="you">
              <span className="vx-sr">{t("tryAgent.convo.speaker", { who: t("tryAgent.convo.you") })}</span>
              {exchange.question}
            </li>
            <li className="vx-bubble vx-bubble--agent" data-vx-try-bubble="agent">
              <span className="vx-sr">{t("tryAgent.convo.speaker", { who: agentName })}</span>
              {exchange.answer}
            </li>
          </ol>
        ) : null}
        {state === null && !sample ? <p className="vx-try__hint">{t("tryAgent.status")}</p> : null}
        {voiceWay && !limited && !rowLink ? (
          <p className="vx-try__hear" data-vx-try-hear="">
            {t.rich(voice ? "tryAgent.voice.hear" : "tryAgent.hear", { micLabel: voiceWay.micLabel, link: (chunks) => <a href={voiceWay.signupHref}>{chunks}</a> })}
          </p>
        ) : null}
      </div>
    </form>
  );
}
