"use client";

// LiveTestPanelLK — version Phase 2 (visuel = ancien LiveTestPanel).
//
// Au lieu d'ouvrir un peer connection direct vers OpenAI Realtime,
// le panel rejoint une LiveKit room. Le worker (qui répond aussi aux
// appels Twilio) est auto-dispatché, applique Quail Voice Focus 2.1 L
// (ai-coustics) sur le track entrant, puis forwarde à OpenAI Realtime.
// Worker publie les transcripts sur le data channel reliable → bulles
// utilisateur/agent en temps réel à droite.

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

// Types only: the room SDK itself is loaded on demand in startSession.
import type { TestRoom } from "./live-test/connect-test-room";
import { useTestAccountAction } from "./live-test/test-account-action";
import { AccountRefusalText } from "./voice-module/account-refusal";
import { isAccountRefusal } from "./voice-module/test-messages";
import {
  LiveTestError,
  liveTestErrorMessage,
  toLiveTestError,
} from "./live-test/live-test-error";

type Status = "idle" | "connecting" | "connected" | "ending" | "error";

type TranscriptEntry = { role: "user" | "assistant"; text: string };

interface Props {
  /** True si le form a des modifs non sauvegardées — affiche un warning
   *  car le worker fetch la config depuis la DB (pas les valeurs UI). */
  dirty: boolean;
  /** Si fourni : admin teste en tant que ce tenant cible. L'endpoint
   *  /api/live-test/token vérifie le rôle admin et scope la room
   *  + metadata participant sur le bon userId. */
  asUserId?: string;
  /** Si fourni : teste un AGENT SORTANT précis (sa voix/persona/connaissance)
   *  au lieu de la config entrante. Passé à /api/live-test/token. */
  agentId?: string;
}

export function LiveTestPanelLK({ dirty, asUserId, agentId }: Props) {
  const tl = useTranslations("LiveTest");
  const locale = useLocale();
  const accountAction = useTestAccountAction();
  const [status, setStatus] = useState<Status>("idle");
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  // A code only: the line shown is ours (LiveTest.errors.*), never the
  // server's text or the SDK's message.
  const [error, setError] = useState<LiveTestError | null>(null);
  const [isMuted, setIsMuted] = useState(false);

  const roomRef = useRef<TestRoom | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const transcriptRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll bottom on new turn; nothing on mount (an empty transcript): the panel remounts when the voice
  // tile closes, and a tile open must make exactly one page scroll write, the reveal (suite 91).
  useEffect(() => {
    const el = transcriptRef.current;
    if (el && transcript.length > 0) el.scrollTop = el.scrollHeight;
  }, [transcript]);

  const teardown = useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    roomRef.current = null;
    try {
      await room.disconnect();
    } catch {
      // best-effort
    }
    if (audioElRef.current) audioElRef.current.srcObject = null;
  }, []);

  const startSession = useCallback(async () => {
    setError(null);
    setTranscript([]);
    setStatus("connecting");
    // Said when the room ends before the agent spoke. Only once in the room (before that, connecting itself
    // fails and says so), and only while the room is still ours: Stop, a failed start and leaving the page let go
    // of it first (teardown).
    let room: TestRoom | null = null;
    let joined = false;
    let agentSpoke = false;
    let micFailed = false;
    let ended = false;
    let endedEarly = false;
    try {
      const { connectTestRoom } = await import("./live-test/connect-test-room");
      await connectTestRoom({
        asUserId,
        agentId,
        audioEl: () => audioElRef.current,
        onTranscript: (line) => {
          if (line.role === "assistant") agentSpoke = true;
          setTranscript((prev) => [...prev, line]);
        },
        onActiveSpeaker: (who) => {
          if (who === "agent") agentSpoke = true;
        },
        onMicPrompt: () => {
          joined = true;
        },
        onMicFailure: () => {
          micFailed = true;
        },
        onDisconnected: () => {
          ended = true;
          if (!joined || agentSpoke || roomRef.current !== room) return setStatus("idle");
          endedEarly = true;
          setError(new LiveTestError("unavailable"));
          setStatus("error");
        },
        onCreated: (r) => {
          room = r;
          roomRef.current = r;
        },
      });
      if (!ended) setStatus("connected");
    } catch (e) {
      // The room ended while the microphone was being opened: that is already said. A refused microphone has its own line.
      if (endedEarly && !micFailed) return void teardown();
      setError(toLiveTestError(e));
      setStatus("error");
      void teardown();
    }
  }, [teardown, asUserId, agentId]);

  const stopSession = useCallback(async () => {
    setStatus("ending");
    await teardown();
    setStatus("idle");
  }, [teardown]);

  const toggleMute = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const next = !isMuted;
    void room.setMicrophoneEnabled(!next);
    setIsMuted(next);
  }, [isMuted]);

  // Cleanup on unmount
  useEffect(() => () => void teardown(), [teardown]);

  // The account's own state (the trial over…): the voice module's sentence and link, one source.
  const errorLine = error
    ? isAccountRefusal(error.code)
      ? <AccountRefusalText locale={locale === "en" || locale === "he" ? locale : "fr"} reason={error.code} action={accountAction} />
      : (() => {
        const m = liveTestErrorMessage(error);
        return tl(m.key, m.values);
      })()
    : null;

  const isLive = status === "connected";
  const isConnecting = status === "connecting";
  const statusLabel: Record<Status, string> = {
    idle: tl("status.idle"),
    connecting: tl("status.connecting"),
    connected: tl("status.connected"),
    ending: tl("status.ending"),
    error: tl("status.error"),
  };
  const statusDotClass: Record<Status, string> = {
    idle: "bg-[#22d3ee]",
    connecting: "bg-[#f59e0b] motion-safe:animate-pulse",
    connected: "bg-[#22d3ee] motion-safe:animate-pulse",
    ending: "bg-[#94a3b8]",
    error: "bg-[#dc2626]",
  };
  const pillTone: Record<Status, { bg: string; text: string; ring: string }> = {
    idle: { bg: "bg-[#ecfeff]", text: "text-[#0e7490]", ring: "ring-[#22d3ee]/40" },
    connecting: { bg: "bg-[#fef3c7]", text: "text-[#92400e]", ring: "ring-[#f59e0b]/40" },
    connected: { bg: "bg-[#ecfeff]", text: "text-[#0e7490]", ring: "ring-[#22d3ee]/40" },
    ending: { bg: "bg-[#f1f5f9]", text: "text-[#475569]", ring: "ring-[#94a3b8]/40" },
    error: { bg: "bg-[#fee2e2]", text: "text-[#991b1b]", ring: "ring-[#dc2626]/40" },
  };

  return (
    <section
      className="relative overflow-hidden rounded-[2rem] border border-white/50 p-5 shadow-[0_8px_40px_-12px_rgba(14,116,144,0.25)] backdrop-blur-xl sm:p-6"
      style={{
        backgroundColor: "#ffffff",
        backgroundImage: `
          radial-gradient(at 12% 100%, rgba(34, 211, 238, 0.18) 0px, transparent 50%),
          radial-gradient(at 90% 10%, rgba(236, 72, 153, 0.15) 0px, transparent 55%),
          radial-gradient(at 50% 50%, rgba(255, 255, 255, 0.6) 0px, transparent 60%)
        `,
      }}
    >
      <style>{`
        @keyframes ltp-ripple-ring {
          0%   { transform: scale(0.85); opacity: 0.55; }
          70%  { opacity: 0; }
          100% { transform: scale(1.6); opacity: 0; }
        }
        .ltp-ripple-ring {
          position: absolute;
          inset: 0;
          border-radius: 9999px;
          border: 2px solid #22d3ee;
          pointer-events: none;
          animation: ltp-ripple-ring 2.4s cubic-bezier(0.16, 1, 0.3, 1) infinite;
        }
        .ltp-ripple-ring--2 { animation-delay: 0.8s; }
        .ltp-ripple-ring--3 { animation-delay: 1.6s; }
        @media (prefers-reduced-motion: reduce) {
          .ltp-ripple-ring { animation: none; }
        }
      `}</style>

      {/* Header */}
      <header className="mb-5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-xl tracking-tight text-[#18181b]">
            {tl("title")}
          </h3>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-2 rounded-full px-2.5 py-1 text-[10px] font-semibold ring-1 ring-inset ${pillTone[status].bg} ${pillTone[status].text} ${pillTone[status].ring}`}
        >
          <span className={`h-2 w-2 rounded-full ${statusDotClass[status]}`} />
          {statusLabel[status]}
        </span>
      </header>

      {dirty && (
        <div className="mb-4 rounded-2xl border border-[#fde68a] bg-[#fef3c7]/60 px-3 py-2 text-[11px] leading-snug text-[#92400e]">
          {tl("saveFirst")}
        </div>
      )}

      {/* Layout vertical (mic au-dessus, transcript en dessous) — fonctionne
       *  aussi bien en pleine largeur que dans une sidebar étroite (cf.
       *  config-form.tsx qui passe le panel en fixed-right sur xl+). */}
      <div className="relative flex flex-col gap-5">
        {/* ─── BLOC MIC ───────────────────────────────────────────────── */}
        <div className="flex flex-col items-center gap-3">
          <div className="relative flex h-32 w-32 items-center justify-center">
            {/* Ripple rings cyan */}
            <span aria-hidden className="ltp-ripple-ring" />
            <span aria-hidden className="ltp-ripple-ring ltp-ripple-ring--2" />
            <span aria-hidden className="ltp-ripple-ring ltp-ripple-ring--3" />

            <button
              type="button"
              onClick={isLive ? stopSession : startSession}
              disabled={isConnecting || status === "ending"}
              aria-label={
                isLive ? tl("stopAria") : tl("startAria")
              }
              className={`group relative inline-flex h-24 w-24 items-center justify-center rounded-full text-white shadow-[0_12px_48px_-8px_rgba(14,116,144,0.65)] transition-transform duration-300 focus-visible:focus-ring disabled:cursor-not-allowed disabled:opacity-80 ${
                isConnecting || status === "ending"
                  ? "bg-gradient-to-br from-[#f59e0b] to-[#b45309]"
                  : isLive
                    ? "bg-gradient-to-br from-[#dc2626] to-[#991b1b] hover:scale-[1.06] active:scale-95"
                    : "bg-gradient-to-br from-[#06b6d4] to-[#0e7490] hover:scale-[1.06] active:scale-95"
              }`}
            >
              {/* Halo cyan voice-tech */}
              <span
                aria-hidden
                className={`pointer-events-none absolute inset-0 -z-10 rounded-full blur-2xl motion-safe:animate-pulse ${
                  isLive
                    ? "bg-[#dc2626] opacity-40"
                    : "bg-[#22d3ee] opacity-45"
                }`}
              />
              {/* Halo rose décalé */}
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-[#ec4899] opacity-25 blur-3xl motion-safe:animate-pulse"
                style={{ animationDelay: "700ms" }}
              />
              {/* Inner glow hover */}
              <span
                aria-hidden
                className="absolute inset-2 rounded-full bg-gradient-to-br from-white/20 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100"
              />

              {isConnecting || status === "ending" ? (
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-9 w-9 motion-safe:animate-spin"
                >
                  <circle
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="3"
                    opacity="0.25"
                  />
                  <path
                    d="M22 12a10 10 0 0 1-10 10"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                </svg>
              ) : isLive ? (
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  className="h-9 w-9"
                >
                  <rect x="6" y="6" width="12" height="12" rx="2" />
                </svg>
              ) : (
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-10 w-10"
                >
                  <rect
                    x="9"
                    y="3"
                    width="6"
                    height="12"
                    rx="3"
                    fill="currentColor"
                  />
                  <path
                    d="M5 11a7 7 0 0 0 14 0M12 18v3"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              )}
            </button>
          </div>

          <p className="max-w-[200px] text-center text-xs font-medium leading-relaxed text-[#475569]">
            {isLive
              ? tl("hintLive")
              : tl("hintIdle")}
          </p>

          {isLive && (
            <button
              type="button"
              onClick={toggleMute}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                isMuted
                  ? "bg-[#18181b] text-white"
                  : "bg-white/80 text-[#475569] ring-1 ring-inset ring-[#e2e8f0] hover:bg-white"
              }`}
            >
              {isMuted ? tl("muted") : tl("mute")}
            </button>
          )}
        </div>

        {/* ─── BLOC TRANSCRIPT ───────────────────────────────────────── */}
        <div>
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[#0e7490]">
            {tl("conversation")}
          </p>
          <div
            ref={transcriptRef}
            role="log"
            aria-live="polite"
            aria-label="Transcript"
            className="flex max-h-[280px] min-h-[180px] flex-col gap-2 overflow-y-auto rounded-2xl border border-[#e2e8f0] bg-white/80 p-3 backdrop-blur"
          >
            {errorLine && (
              <p
                role="alert"
                className="rounded-lg border border-[#dc2626]/30 bg-[#fee2e2] px-3 py-2 text-start text-xs text-[#991b1b]"
              >
                {errorLine}
              </p>
            )}

            {transcript.length === 0 && !error ? (
              <p className="m-auto text-center text-xs leading-snug text-[#94a3b8]">
                {isLive
                  ? tl("emptyLive")
                  : tl("emptyIdle")}
              </p>
            ) : (
              transcript.map((t, i) => {
                // Detect RTL script (Hebrew ֐-׿ + presentation
                // forms יִ-ﭏ, Arabic ؀-ۿ) → set dir
                // sur la bulle pour que ponctuation, chiffres et alignement
                // soient corrects. `unicode-bidi: plaintext` laisse le
                // navigateur décider par paragraph based on first strong
                // character (couvre les mixes FR/HE dans un même message).
                const hasRTL = /[֐-׿؀-ۿיִ-ﭏ]/.test(
                  t.text,
                );
                return (
                  <div
                    key={i}
                    className={`flex ${
                      t.role === "user" ? "justify-end" : "justify-start"
                    }`}
                  >
                    <span
                      dir={hasRTL ? "rtl" : "ltr"}
                      lang={hasRTL ? "he" : undefined}
                      style={{ unicodeBidi: "plaintext" }}
                      className={`max-w-[80%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-[13px] leading-snug ${
                        t.role === "user"
                          ? "bg-gradient-to-br from-[#22d3ee] to-[#0e7490] text-white"
                          : "border border-[#e2e8f0] bg-white text-[#18181b]"
                      }`}
                    >
                      {t.text}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Hidden audio sink for the agent's voice */}
      <audio
        ref={audioElRef}
        autoPlay
        playsInline
        className="hidden"
        aria-hidden
      />
    </section>
  );
}
