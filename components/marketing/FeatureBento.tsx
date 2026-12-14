"use client";

import { motion, AnimatePresence } from "motion/react";
import { useReducedMotionAfterMount } from "@/lib/use-reduced-motion-after-mount";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { Reveal, EASE } from "./Reveal";
import type { FeatureMockLabels, MockSwitch } from "./feature-mock-settings";
import { DEFAULT_VOICE_ID } from "@/lib/voice/public";
import { voiceName } from "@/lib/voice/voice-label";

/* -------------------------------------------------------------------------- */
/*  Inline icons (SVG, stroke 1.5–2 — jamais d'emoji)                          */
/* -------------------------------------------------------------------------- */

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4.5 10.5l3.5 3.5 7.5-8" />
    </svg>
  );
}

function MicIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="3" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  );
}

function PlayIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M8 5.5v13a1 1 0 0 0 1.55.83l10-6.5a1 1 0 0 0 0-1.66l-10-6.5A1 1 0 0 0 8 5.5z" />
    </svg>
  );
}

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/*  Tuile A — bilingue : rotation des salutations FR / EN / HE                 */
/* -------------------------------------------------------------------------- */

function LanguageSwitcher({ reduce }: { reduce: boolean }) {
  const greetings = [
    { text: "Bonjour", code: "FR", dir: "ltr" as const },
    { text: "Hello", code: "EN", dir: "ltr" as const },
    { text: "שלום", code: "HE", dir: "rtl" as const },
  ];
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    if (reduce) return;
    const id = setInterval(() => setIdx((i) => (i + 1) % greetings.length), 2000);
    return () => clearInterval(id);
  }, [reduce, greetings.length]);

  const current = greetings[idx]!;

  return (
    <div className="relative flex h-full min-h-32 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br from-[#fdf2f8] to-[#fce7f3] ring-1 ring-[#be185d]/10">
      <AnimatePresence mode="wait">
        {/* data-reveal: same reduced-motion pin as the Reveal primitives
            (see globals.css); its SSR start state is blurred too. */}
        <motion.div
          key={idx}
          data-reveal=""
          initial={
            reduce
              ? { opacity: 0 }
              : { opacity: 0, y: 12, filter: "blur(8px)" }
          }
          animate={
            reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: "blur(0px)" }
          }
          exit={
            reduce
              ? { opacity: 0 }
              : { opacity: 0, y: -12, filter: "blur(8px)" }
          }
          transition={{ duration: reduce ? 0.2 : 0.5, ease: EASE }}
          dir={current.dir}
          className="flex items-center gap-3"
        >
          <span
            aria-hidden
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#be185d] to-[#db2777] text-[11px] font-bold uppercase tracking-wider text-white shadow-md shadow-[#be185d]/30"
          >
            {current.code}
          </span>
          <span className="font-display text-3xl tracking-tight text-[#be185d] sm:text-4xl">
            {current.text}
          </span>
        </motion.div>
      </AnimatePresence>
      {/* left-1/2 + -translate-x-1/2 : paire physique cohérente pour un
       *  centrage — start-1/2 + translate-x négatif décentre en RTL. */}
      <div
        aria-hidden
        className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5"
      >
        {greetings.map((_, i) => (
          <span
            key={i}
            className={`h-1 w-1 rounded-full transition-all ${
              i === idx ? "w-4 bg-[#be185d]" : "bg-[#be185d]/25"
            }`}
          />
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Tuile B — latence : compteur 100→300ms + barre (scaleX, RTL-safe)          */
/* -------------------------------------------------------------------------- */

function SpeedMeter({ reduce }: { reduce: boolean }) {
  // État initial STABLE pour le SSR (useReducedMotion → null côté serveur :
  // dériver l'init de `reduce` provoquait un hydration mismatch pour les
  // utilisateurs prefers-reduced-motion). 280 = valeur de repos affichée.
  const [ms, setMs] = useState(280);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t1 = setTimeout(() => setLoading(false), 600);
    return () => clearTimeout(t1);
  }, []);

  useEffect(() => {
    if (reduce) return;
    // Flag d'arrêt : la chaîne setTimeout→rAF ne peut pas être annulée par un
    // seul clearTimeout (un rAF déjà programmé survivait à l'unmount et la
    // boucle setState tournait pour toujours).
    let stopped = false;
    let timer = 0;
    let raf = 0;
    let dir = 1;
    let val = 100;
    const tick = () => {
      if (stopped) return;
      val += dir * 2.5;
      if (val >= 290) dir = -1;
      if (val <= 100) dir = 1;
      setMs(Math.round(val));
      timer = window.setTimeout(() => {
        raf = requestAnimationFrame(tick);
      }, 40);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [reduce]);

  const pct = Math.min(100, ((ms - 100) / 200) * 100);

  return (
    <div className="flex h-full flex-col justify-end">
      {loading ? (
        <div className="h-10 w-24 animate-pulse rounded-md bg-[#22d3ee]/15" />
      ) : (
        // No millisecond figure until latency is measured in production: the
        // bar alone conveys "live" without making a number claim.
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#22d3ee] shadow-[0_0_10px_rgba(34,211,238,0.8)]" />
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-[#0e7490]">
            Live
          </span>
        </div>
      )}
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#22d3ee]/15">
        <motion.div
          className="h-full w-full origin-left rounded-full bg-gradient-to-r from-[#22d3ee] to-[#0e7490] shadow-[0_0_12px_rgba(34,211,238,0.6)] rtl:origin-right"
          animate={{ scaleX: pct / 100 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
        />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Tuile C — CRM : fiche contact qui se remplit caractère par caractère       */
/* -------------------------------------------------------------------------- */

function ContactCard({ reduce }: { reduce: boolean }) {
  const name = "Sarah Cohen";
  const phone = "+972 50 000 0000";
  // Init à 0 (= SSR stable, useReducedMotion étant null côté serveur) ; le
  // mode reduced bascule vers le texte complet dans l'effect.
  const [nLen, setNLen] = useState(0);
  const [pLen, setPLen] = useState(0);

  useEffect(() => {
    if (reduce) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- bascule one-shot post-hydratation (évite le mismatch SSR), pattern voulu
      setNLen(name.length);
      setPLen(phone.length);
      return;
    }
    // UN seul ticker à machine d'états (frappe nom → frappe tel → pause →
    // reset → re-frappe). L'ancienne version à 3 intervals s'auto-clearait
    // après le 1er cycle : la carte restait vide pour toujours après 6 s.
    let n = 0;
    let p = 0;
    let pause = 0;
    const tick = setInterval(() => {
      if (n < name.length) {
        n += 1;
        setNLen(n);
        return;
      }
      if (p < phone.length) {
        p += 1;
        setPLen(p);
        return;
      }
      pause += 1;
      if (pause >= 30) {
        n = 0;
        p = 0;
        pause = 0;
        setNLen(0);
        setPLen(0);
      }
    }, 80);
    return () => clearInterval(tick);
  }, [reduce, name.length, phone.length]);

  return (
    <div className="flex items-center gap-3 rounded-xl bg-gradient-to-br from-[#fff1f2] to-[#fce7f3] p-3 ring-1 ring-[#f472b6]/15">
      <div
        aria-hidden
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#f472b6] to-[#be185d] font-bold text-white shadow-md"
      >
        SC
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-[#18181b]">
          {name.slice(0, nLen)}
          <span
            aria-hidden
            className="inline-block w-px animate-pulse bg-[#be185d]"
          >
            &nbsp;
          </span>
        </p>
        <p className="truncate text-[11px] tabular-nums text-[#475569]" dir="ltr">
          {phone.slice(0, pLen)}
        </p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Tuile D — Voice Studio compact (la vedette du bento)                       */
/* -------------------------------------------------------------------------- */

// One colour per slider row (pace, patience, noise).
const STUDIO_COLORS: ReadonlyArray<{ color: string; track: string }> = [
  { color: "#be185d", track: "#fbcfe8" },
  { color: "#fb7185", track: "#ffe4e6" },
  { color: "#0e7490", track: "#cffafe" },
];

// The checked chip is the page's own locale (an FR visitor sees FR).
const STUDIO_LANGUAGES = ["fr", "he", "en"] as const;

function VoiceStudioPanel({ reduce, mock }: { reduce: boolean; mock: FeatureMockLabels }) {
  const tv = useTranslations("VoiceStudio");
  const locale = useLocale();

  return (
    <motion.div
      // Reduced motion: a still target with no duration (not undefined), so
      // a float already running when the preference turns on stops too.
      animate={reduce ? { y: 0 } : { y: [0, -6, 0] }}
      transition={
        reduce
          ? { duration: 0 }
          : { duration: 4, repeat: Infinity, ease: "easeInOut" }
      }
      className="rounded-2xl border border-white/60 bg-white/90 p-3.5 shadow-xl shadow-[#be185d]/10 backdrop-blur-xl"
    >
      {/* Faux window chrome */}
      <div className="mb-3 flex items-center justify-between">
        <div aria-hidden className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#fb7185]" />
          <span className="h-2 w-2 rounded-full bg-amber-300" />
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
        </div>
        <span className="font-mono text-[9px] uppercase tracking-widest text-[#64748b]">
          {tv("panel.breadcrumb")}
        </span>
      </div>

      {/* Voice selector + play */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="group/voice flex flex-1 cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-gradient-to-br from-white to-slate-50 px-2.5 py-1.5 text-start transition-colors hover:border-[#22d3ee]/50"
        >
          <span className="flex items-center gap-1.5">
            <MicIcon className="h-3.5 w-3.5 text-[#0e7490]" />
            {/* The dashboard's own label (« Liat · féminine », Voices.display):
                the default voice's NAME from the one map (lib/voice/voice-label.ts),
                isolated left-to-right (Latin in Hebrew too), never a supplier's voice name. */}
            <span className="text-xs font-semibold text-[#18181b]">
              <bdi dir="ltr">{voiceName(DEFAULT_VOICE_ID)}</bdi>
            </span>
            <span aria-hidden className="text-[10px] text-[#64748b]">·</span>
            <span className="text-[10px] text-[#475569]">
              {tv("panel.voiceGenderF")}
            </span>
          </span>
          <ChevronDownIcon className="h-3.5 w-3.5 text-[#64748b] transition-colors group-hover/voice:text-[#0e7490]" />
        </button>
        <motion.button
          type="button"
          whileTap={reduce ? undefined : { scale: 0.92 }}
          whileHover={reduce ? undefined : { scale: 1.05 }}
          transition={{ type: "spring", stiffness: 280, damping: 22 }}
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-gradient-to-br from-[#22d3ee] to-[#0e7490] text-white shadow-lg shadow-[#22d3ee]/30"
          aria-label={tv("panel.previewVoiceAria")}
        >
          <PlayIcon className="ms-0.5 h-3.5 w-3.5" />
        </motion.button>
      </div>

      {/* The Voice tile's sliders at the product's defaults (labels and
          positions: feature-mock-settings.ts). Fill and thumb are placed with
          inset-inline-start, so in right-to-left the fill runs from the right
          up to the thumb, like the tile's native range. */}
      <div className="mt-3 space-y-2">
        {mock.sliders.map((slider, i) => {
          const c = STUDIO_COLORS[i % STUDIO_COLORS.length];
          return (
            <div key={slider.id}>
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <span className="text-[10px] font-medium text-[#475569]">{slider.label}</span>
                {slider.value && (
                  <span className="text-[9px] font-semibold" style={{ color: c.color }}>
                    {slider.value}
                  </span>
                )}
              </div>
              <div className="relative h-1.5 w-full rounded-full" style={{ backgroundColor: c.track }}>
                <span
                  aria-hidden
                  data-mock-fill
                  className="absolute inset-y-0 rounded-full"
                  style={{
                    backgroundColor: c.color,
                    insetInlineStart: `${slider.fill[0]}%`,
                    width: `${slider.fill[1]}%`,
                  }}
                />
                {slider.midLabel && (
                  // The tile's centre mark (pace is a deviation from Normal).
                  <span
                    aria-hidden
                    className="absolute top-1/2 h-2.5 w-0.5 -translate-y-1/2 rounded bg-[#94a3b8]"
                    style={{ insetInlineStart: "calc(50% - 1px)" }}
                  />
                )}
                <span
                  aria-hidden
                  data-mock-thumb
                  className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 bg-white shadow-md"
                  style={{ borderColor: c.color, insetInlineStart: `calc(${slider.at}% - 6px)` }}
                />
              </div>
              <div
                aria-hidden
                className={`mt-1 grid text-[9px] leading-tight text-[#64748b] ${slider.midLabel ? "grid-cols-3" : "grid-cols-2"}`}
              >
                <span className="text-start">{slider.minLabel}</span>
                {slider.midLabel && <span className="text-center">{slider.midLabel}</span>}
                <span className="text-end">{slider.maxLabel}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Language pills */}
      <div className="mt-3">
        <span className="text-[9px] font-semibold uppercase tracking-wider text-[#64748b]">
          {tv("panel.defaultLanguage")}
        </span>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {STUDIO_LANGUAGES.map((code) => ({ code: code.toUpperCase(), selected: code === locale })).map((lang) => (
            <span
              key={lang.code}
              className={
                lang.selected
                  ? "inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#be185d] to-[#db2777] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-md shadow-[#be185d]/30"
                  : "inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#475569] ring-1 ring-slate-200"
              }
            >
              {lang.selected && <CheckIcon className="h-2.5 w-2.5" />}
              {lang.code}
            </span>
          ))}
        </div>
      </div>
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Tuile E — calendrier : 7×3 slots qui se remplissent en stagger             */
/* -------------------------------------------------------------------------- */

const CALENDAR_CELL_COUNT = 21;

function CalendarMock({ reduce }: { reduce: boolean }) {
  // Uniquement pour les keys de rendu — la logique d'anim utilise la constante.
  const cells = Array.from({ length: CALENDAR_CELL_COUNT });
  // Init vide = SSR stable (useReducedMotion est null côté serveur — dériver
  // l'init de `reduce` créait un hydration mismatch pour les users
  // prefers-reduced-motion). Le mode reduced se remplit dans l'effect.
  const [filled, setFilled] = useState<number[]>([]);
  const [highlight, setHighlight] = useState(false);

  useEffect(() => {
    if (reduce) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- bascule one-shot post-hydratation (évite le mismatch SSR), pattern voulu
      setFilled([...Array(CALENDAR_CELL_COUNT).keys()]);
      setHighlight(true);
      return;
    }
     
    setFilled([]);
    setHighlight(false);
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let i = 0; i < CALENDAR_CELL_COUNT; i++) {
      timers.push(
        setTimeout(() => {
          setFilled((prev) => [...prev, i]);
        }, 120 + i * 80),
      );
    }
    timers.push(
      setTimeout(() => setHighlight(true), 120 + CALENDAR_CELL_COUNT * 80 + 300),
    );
    // Loop
    const loop = setInterval(() => {
      setFilled([]);
      setHighlight(false);
      for (let i = 0; i < CALENDAR_CELL_COUNT; i++) {
        timers.push(
          setTimeout(() => setFilled((prev) => [...prev, i]), 120 + i * 80),
        );
      }
      timers.push(
        setTimeout(() => setHighlight(true), 120 + CALENDAR_CELL_COUNT * 80 + 300),
      );
    }, CALENDAR_CELL_COUNT * 80 + 2200);
    return () => {
      clearInterval(loop);
      timers.forEach(clearTimeout);
    };
  }, [reduce]);

  const highlightIdx = 8; // arbitrary slot we badge "10:30"

  return (
    <div className="grid grid-cols-7 gap-1.5">
      {cells.map((_, i) => {
        const isFilled = filled.includes(i);
        const isHi = highlight && i === highlightIdx;
        return (
          <motion.div
            key={i}
            initial={false}
            animate={{
              scale: isFilled ? 1 : 0.7,
              opacity: isFilled ? 1 : 0.25,
            }}
            transition={{ duration: 0.35, ease: "easeOut" }}
            className={`relative aspect-square rounded-md ${
              isHi
                ? "bg-gradient-to-br from-[#be185d] to-[#db2777] shadow-[0_4px_14px_-2px_rgba(190,24,93,0.5)]"
                : isFilled
                  ? "bg-[#22d3ee]/30"
                  : "bg-[#22d3ee]/8"
            }`}
          >
            {isHi && (
              <motion.span
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                className="absolute inset-0 flex items-center justify-center text-[9px] font-bold text-white"
              >
                10:30
              </motion.span>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Tile F — live config: three real switches of the product, at their         */
/*  defaults (feature-mock-settings.ts); the first two flip on their own.      */
/* -------------------------------------------------------------------------- */

// Rows that flip in the animation; the AI disclosure stays on.
const FLIPPING_SWITCHES = 2;

function SwitchDemo({ reduce, switches }: { reduce: boolean; switches: MockSwitch[] }) {
  // Init = the product's defaults (SSR-stable); the flips start after mount.
  const [on, setOn] = useState<boolean[]>(() => switches.map((s) => s.on));

  useEffect(() => {
    if (reduce) return;
    let step = 0;
    const id = setInterval(() => {
      const row = step++ % FLIPPING_SWITCHES;
      setOn((prev) => prev.map((v, i) => (i === row ? !v : v)));
    }, 1600);
    return () => clearInterval(id);
  }, [reduce]);

  return (
    <div className="flex h-full flex-col justify-center gap-3">
      {switches.map((s, i) => {
        const checked = on[i] ?? s.on;
        return (
          <div key={s.id} className="flex items-center justify-between gap-3">
            <span className="text-[11px] font-semibold leading-snug text-[#0e7490]">{s.label}</span>
            <span
              aria-hidden
              data-mock-switch={checked ? "on" : "off"}
              className={`relative h-[18px] w-8 shrink-0 rounded-full transition-colors duration-300 ${
                checked
                  ? "bg-gradient-to-r from-[#22d3ee] to-[#0e7490] shadow-[0_0_10px_rgba(34,211,238,0.45)]"
                  : "bg-[#22d3ee]/20"
              }`}
            >
              <span
                className="absolute top-[3px] h-3 w-3 rounded-full bg-white shadow-md transition-[inset-inline-start] duration-300"
                style={{ insetInlineStart: checked ? "calc(100% - 15px)" : "3px" }}
              />
            </span>
          </div>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Tile shell — Reveal (primitive partagée) + hover spring + border cyan      */
/* -------------------------------------------------------------------------- */

type TileProps = {
  className?: string;
  delay?: number;
  title: string;
  desc: string;
  accent?: "magenta" | "cyan" | "coral" | "teal";
  children: ReactNode;
};

const ACCENT_STYLES: Record<
  NonNullable<TileProps["accent"]>,
  { title: string; glow: string }
> = {
  magenta: {
    title: "text-[#be185d]",
    glow: "hover:shadow-[0_24px_60px_-20px_rgba(190,24,93,0.30)]",
  },
  cyan: {
    title: "text-[#0e7490]",
    glow: "hover:shadow-[0_24px_60px_-20px_rgba(34,211,238,0.30)]",
  },
  coral: {
    title: "text-[#be185d]",
    glow: "hover:shadow-[0_24px_60px_-20px_rgba(244,114,182,0.30)]",
  },
  teal: {
    title: "text-[#0e7490]",
    glow: "hover:shadow-[0_24px_60px_-20px_rgba(14,116,144,0.30)]",
  },
};

function Tile({
  className = "",
  delay = 0,
  title,
  desc,
  accent = "magenta",
  children,
}: TileProps) {
  const reduce = useReducedMotionAfterMount() ?? false;
  const styles = ACCENT_STYLES[accent];

  return (
    <Reveal delay={delay} className={`h-full ${className}`}>
      <motion.div
        whileHover={reduce ? undefined : { scale: 1.02, y: -4 }}
        transition={{ type: "spring", stiffness: 260, damping: 24 }}
        className={`group relative flex h-full flex-col overflow-hidden rounded-[1.5rem] border border-white/40 bg-white/65 p-6 shadow-[0_8px_28px_-14px_rgba(190,24,93,0.15)] backdrop-blur-xl transition-[border-color,box-shadow] duration-300 hover:border-[#22d3ee]/60 ${styles.glow}`}
      >
        <div className="relative flex-1">{children}</div>
        <div className="relative mt-5">
          <h3
            className={`font-display text-lg font-bold tracking-tight ${styles.title}`}
          >
            {title}
          </h3>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[#475569]">
            {desc}
          </p>
        </div>
      </motion.div>
    </Reveal>
  );
}

/* -------------------------------------------------------------------------- */
/*  Section — bento fusionné Features × Voice Studio (6 tuiles)                */
/* -------------------------------------------------------------------------- */

export function FeatureBento({ mock }: { mock: FeatureMockLabels }) {
  const t = useTranslations("Features");
  const reduce = useReducedMotionAfterMount() ?? false;

  return (
    <section id="features" className="relative py-24 sm:py-32">
      {/* Decorative blobs */}
      <div
        aria-hidden
        className="pointer-events-none absolute start-[-8%] top-1/3 h-96 w-96 rounded-full bg-[#22d3ee]/10 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute end-[-6%] top-2/3 h-80 w-80 rounded-full bg-[#f472b6]/10 blur-3xl"
      />

      <div className="relative mx-auto w-full max-w-6xl px-6">
        <Reveal className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#0e7490]">
            {t("kicker")}
          </p>
          <h2 className="mt-3 font-display text-4xl tracking-tight text-[#be185d] sm:text-5xl lg:text-6xl">
            {t("title")}
          </h2>
        </Reveal>

        {/*
          Bento — 6 cols × 3 rows sur lg, placement auto sans trou :
          r1-2: A(c1-2) · r1: B(c3-4) C(c5-6) · r2-3: D(c3-4) E(c5-6) · r3: F(c1-2)
        */}
        <div className="mt-14 grid auto-rows-[minmax(200px,auto)] grid-cols-1 gap-4 sm:grid-cols-2 lg:auto-rows-[200px] lg:grid-cols-6">
          {/* A. Trilingue — 2×2 */}
          <Tile
            className="lg:col-span-2 lg:row-span-2"
            delay={0}
            accent="magenta"
            title={t("list.bilingual.title")}
            desc={t("list.bilingual.desc")}
          >
            <LanguageSwitcher reduce={reduce} />
          </Tile>

          {/* B. Latence — 2×1 */}
          <Tile
            className="lg:col-span-2 lg:row-span-1"
            delay={0.06}
            accent="cyan"
            title={t("list.latency.title")}
            desc={t("list.latency.desc")}
          >
            <SpeedMeter reduce={reduce} />
          </Tile>

          {/* C. CRM — 2×1 */}
          <Tile
            className="lg:col-span-2 lg:row-span-1"
            delay={0.12}
            accent="coral"
            title={t("list.crm.title")}
            desc={t("list.crm.desc")}
          >
            <ContactCard reduce={reduce} />
          </Tile>

          {/* D. Voice Studio — 2×2, la vedette */}
          <Tile
            className="lg:col-span-2 lg:row-span-2"
            delay={0.18}
            accent="teal"
            title={t("list.voice.title")}
            desc={t("list.voice.desc")}
          >
            <VoiceStudioPanel reduce={reduce} mock={mock} />
          </Tile>

          {/* E. Calendrier — 2×2 */}
          <Tile
            className="lg:col-span-2 lg:row-span-2"
            delay={0.24}
            accent="cyan"
            title={t("list.calendar.title")}
            desc={t("list.calendar.desc")}
          >
            <CalendarMock reduce={reduce} />
          </Tile>

          {/* F. Config live — 2×1 */}
          <Tile
            className="lg:col-span-2 lg:row-span-1"
            delay={0.3}
            accent="teal"
            title={t("list.config.title")}
            desc={t("list.config.desc")}
          >
            <SwitchDemo reduce={reduce} switches={mock.switches} />
          </Tile>
        </div>
      </div>
    </section>
  );
}
