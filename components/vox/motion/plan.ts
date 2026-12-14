// The vox motion layer (J2), PURE part: every timeline is built here from
// data (the page's hooks, the contract's limits, the motion tokens), never
// from wall time, so the tests can pin each one. The DOM side is engine.ts.
//
// Rules (test-enforced in scripts/tests/vox-motion.test.ts):
//   - keyframes animate transform / opacity / stroke-dashoffset ONLY
//     (no layout property, so no layout shift): vxAnimate refuses the rest;
//   - durations, easings and distances come from the --vx-motion-* tokens
//     (app/vox-site/vox.css :root); a missing token = no motion at all;
//   - the only figures the motion places are the three contract limits
//     (LimitRule's marks): nothing here invents a time.

/** The keyframe properties the vox motion may animate (plus WAAPI's own keys). */
export const MOTION_PROPS = ["transform", "opacity", "strokeDashoffset"] as const;
const WAAPI_KEYS = new Set(["offset", "easing", "composite"]);

export type Frame = Partial<Record<(typeof MOTION_PROPS)[number], string | number>> & { offset?: number; easing?: string };

/** The keyframe properties a list names that are not allowed (empty = fine). */
export function frameOffenders(frames: readonly Record<string, unknown>[]): string[] {
  const allowed = new Set<string>(MOTION_PROPS);
  const out = new Set<string>();
  for (const f of frames) for (const k of Object.keys(f)) if (!allowed.has(k) && !WAAPI_KEYS.has(k)) out.add(k);
  return [...out];
}

type Animatable = { animate(frames: Keyframe[], options?: KeyframeAnimationOptions): Animation };

/** The ONE way the vox motion calls element.animate: refuses any layout property. */
export function vxAnimate(el: Animatable, frames: readonly Frame[], options: KeyframeAnimationOptions): Animation {
  const bad = frameOffenders(frames as readonly Record<string, unknown>[]);
  if (bad.length) throw new Error(`vox motion: not a transform/opacity keyframe: ${bad.join(", ")}`);
  return el.animate(frames as Keyframe[], options);
}

// ── Tokens ──────────────────────────────────────────────────────────────────
export const MOTION_TOKENS = {
  reveal: "--vx-motion-reveal",
  stagger: "--vx-motion-stagger",
  draw: "--vx-motion-draw",
  step: "--vx-motion-step",
  rest: "--vx-motion-rest",
  sweep: "--vx-motion-sweep",
  turn: "--vx-motion-turn",
  bar: "--vx-motion-bar",
  type: "--vx-motion-type",
  pop: "--vx-motion-pop", // a small note opening (InfoTip), components/vox/info-tip-motion.ts
  ease: "--vx-motion-ease",
  easeInOut: "--vx-motion-ease-in-out",
  rise: "--vx-motion-rise",
  // Direction C home (14/12): the hero conversation's whole loop, a status
  // dot's pulse ring (one beat), and how far a card rises into place.
  convo: "--vx-motion-convo",
  pulse: "--vx-motion-pulse",
  riseCard: "--vx-motion-rise-card",
} as const;

export type MotionTokens = {
  reveal: number;
  stagger: number;
  draw: number;
  step: number;
  rest: number;
  sweep: number;
  turn: number;
  bar: number;
  type: number;
  pop: number;
  convo: number;
  pulse: number;
  ease: string;
  easeInOut: string;
  rise: string;
  riseCard: string;
};

const DURATIONS = ["reveal", "stagger", "draw", "step", "rest", "sweep", "turn", "bar", "type", "pop", "convo", "pulse"] as const;

/** "560ms" / "0.56s" → 560; anything else → null. */
export function parseMs(v: string): number | null {
  // The production CSS is minified: "560ms" is served as ".56s", "3200ms" as "3.2s" (seen in the browser, J2).
  const m = v.trim().match(/^(\d*\.?\d+)(ms|s)$/);
  if (!m) return null;
  return Math.round(m[2] === "s" ? Number(m[1]) * 1000 : Number(m[1]));
}

/** The motion tokens, read through `get` (a custom property's computed value); null when one is missing. */
export function readMotionTokens(get: (name: string) => string): MotionTokens | null {
  const out: Record<string, number | string> = {};
  for (const k of DURATIONS) {
    const ms = parseMs(get(MOTION_TOKENS[k]) ?? "");
    if (ms === null || !(ms > 0)) return null;
    out[k] = ms;
  }
  for (const k of ["ease", "easeInOut", "rise", "riseCard"] as const) {
    const v = (get(MOTION_TOKENS[k]) ?? "").trim();
    if (!v) return null;
    out[k] = v;
  }
  return out as MotionTokens;
}

// ── Direction C (13/12): hover lifts and the drawn check ────────────────────
/**
 * The lift tokens, read APART from MOTION_TOKENS: a missing one drops the
 * hover lifts only, never the J2 motion. Durations through parseMs (the
 * shipped CSS is minified), distances as written ("2px").
 */
export const LIFT_TOKENS = {
  hover: "--vx-motion-hover",
  sm: "--vx-lift-sm",
  card: "--vx-lift-card",
  ease: "--vx-motion-ease",
} as const;

export type LiftTokens = { hover: number; sm: string; card: string; ease: string };

export function readLiftTokens(get: (name: string) => string): LiftTokens | null {
  const hover = parseMs(get(LIFT_TOKENS.hover) ?? "");
  if (hover === null || !(hover > 0)) return null;
  const sm = (get(LIFT_TOKENS.sm) ?? "").trim();
  const card = (get(LIFT_TOKENS.card) ?? "").trim();
  const ease = (get(LIFT_TOKENS.ease) ?? "").trim();
  if (!sm || !card || !ease) return null;
  return { hover, sm, card, ease };
}

/**
 * What lifts on hover, and by which token. Attribute selectors over the
 * kit's classes (no markup hook to add): the first list wins, so a button
 * inside a lifting card lifts alone. The ghost button (a text link) and
 * panels (they hold forms) never lift.
 */
export const LIFT_TARGETS: readonly { sel: string; size: "sm" | "card" }[] = [
  {
    sel: '[class~="vx-btn--primary"],[class~="vx-btn--secondary"],[class~="vx-btn--signal"],[class~="vx-btn--danger"],[class~="vx-voices__row"]',
    size: "sm",
  },
  { sel: '[class~="vx-agent"]', size: "card" },
];

/** A hover lift by `d` (a length token's value), up or back down. */
export function liftFrames(d: string, way: "up" | "down"): Frame[] {
  const lifted = { transform: `translateY(calc(-1 * ${d}))` };
  const rest = { transform: "translateY(0)" };
  return way === "up" ? [rest, lifted] : [lifted, rest];
}

/** A check glyph drawing itself (its path has pathLength 1). */
export const CHECK_DRAW: Frame[] = [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }];

// ── Entry reveals (headings line by line, blocks, hairlines, code lines) ────
export type RevealStep = { index: number; delay: number; duration: number };

/** Items revealed in `order` (default: document order), one stagger apart. */
export function revealPlan(count: number, t: Pick<MotionTokens, "reveal" | "stagger">, order?: readonly number[]): RevealStep[] {
  const seq = order ?? Array.from({ length: count }, (_, i) => i);
  return seq.map((index, k) => ({ index, delay: k * t.stagger, duration: t.reveal }));
}

export function riseFrames(rise: string): Frame[] {
  return [
    { opacity: 0, transform: `translateY(${rise})` },
    { opacity: 1, transform: "translateY(0)" },
  ];
}

/** A hairline drawing itself from the inline start (transform-origin is the CSS's). */
export const DRAW_X: Frame[] = [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }];
export const DRAW_Y: Frame[] = [{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }];
export const FADE_IN: Frame[] = [{ opacity: 0 }, { opacity: 1 }];

/**
 * The contract request "typing itself": its lines appear top to bottom, the
 * signature header LAST, once the body is written (it is computed over the
 * raw body), after one more beat. No value is invented: the line shows what
 * the server rendered.
 */
export function typingPlan(lines: readonly string[], header: string, t: Pick<MotionTokens, "type" | "reveal" | "step">): RevealStep[] {
  const sig = lines.findIndex((l) => l.toLowerCase().startsWith(`${header.toLowerCase()}:`));
  const order = lines.map((_, i) => i).filter((i) => i !== sig);
  const steps = order.map((index, k) => ({ index, delay: k * t.type, duration: t.reveal }));
  if (sig >= 0) steps.push({ index: sig, delay: order.length * t.type + t.step, duration: t.reveal });
  return steps;
}

// ── Looping figures: one shared cycle, windows as keyframe offsets ──────────
/** One stage's window inside the cycle, as offsets (0…1). */
export type Window = { start: number; end: number };

/**
 * The signal path as a sequence: stage i's pulse travels during its window,
 * one `step` each, then the whole path rests. All stages share ONE cycle (one
 * duration, infinite iterations), so they stay in step when paused/resumed.
 */
export function pathPlan(n: number, t: Pick<MotionTokens, "step" | "rest">): { cycle: number; windows: Window[] } {
  const cycle = n * t.step + t.rest;
  return { cycle, windows: Array.from({ length: n }, (_, i) => ({ start: (i * t.step) / cycle, end: ((i + 1) * t.step) / cycle })) };
}

/**
 * The OTHER CSS tokens the engine reads (besides MOTION_TOKENS), each with the
 * parser it goes through. scripts/tests/vox-built-css.test.ts checks every one
 * against the SHIPPED (minified) CSS: the source form is not what the browser gets.
 */
export const PULSE_W = "--vx-pulse-w";
export const ENGINE_CSS_TOKENS = {
  pulseW: PULSE_W, // pulseShare
  barW: "--vx-bar-w", // wavePitch
  hairW: "--vx-border-hair-w", // wavePitch
  ink: "--vx-on-signal", // the canvas fillStyle (a colour)
} as const;

/** The pulse's width as a share of its wire, from the --vx-pulse-w token ("40%" → 0.4); null if unusable. */
export function pulseShare(token: string): number | null {
  const m = token.trim().match(/^(\d*\.?\d+)%$/);
  const share = m ? Number(m[1]) / 100 : NaN;
  return share > 0 && share <= 1 ? share : null;
}

/**
 * Pulse travelling along a wire during its window: a segment `share` of the
 * wire wide (CSS --vx-pulse-w). It enters fully outside the wire's start
 * (-100% of itself) and leaves fully past its end (1/share × 100%).
 */
export function pulseFrames(w: Window, dir: 1 | -1, share = 0.25): Frame[] {
  const x = (pct: number) => `translateX(${Math.round(dir * pct * 1000) / 1000}%)`;
  const out = 100 / share;
  const frames: Frame[] = [];
  if (w.start > 0) frames.push({ offset: 0, opacity: 0, transform: x(-100) });
  frames.push({ offset: w.start, opacity: 1, transform: x(-100) });
  frames.push({ offset: w.end, opacity: 1, transform: x(out) });
  frames.push({ offset: Math.min(1, w.end + 1e-6), opacity: 0, transform: x(out) });
  if (frames[frames.length - 1].offset! < 1) frames.push({ offset: 1, opacity: 0, transform: x(out) });
  return frames;
}

/** A stage number ticks when its pulse arrives (end of its window). */
export function tickFrames(at: number, span: number, fn: "scale" | "scaleY" = "scale"): Frame[] {
  const a = Math.max(0, at - span);
  const b = Math.min(1, at + span);
  const s = (k: number) => `${fn}(${k})`;
  const frames: Frame[] = [];
  if (a > 0) frames.push({ offset: 0, transform: s(1) });
  frames.push({ offset: a, transform: s(1) });
  frames.push({ offset: at, transform: s(1.3) });
  frames.push({ offset: b, transform: s(1) });
  if (b < 1) frames.push({ offset: 1, transform: s(1) });
  return frames;
}

export type LimitPoint = { kind: string; at: number };

/**
 * LimitRule's live timing diagram: a cursor sweeps the axis from the POST (0)
 * to the last limit, then rests. The marks tick as it passes them; their
 * offsets are the marks' OWN positions (the contract's limits), scaled into
 * the sweep. The sweep's duration is a neutral token, not a latency.
 */
export function limitPlan(marks: readonly LimitPoint[], t: Pick<MotionTokens, "sweep" | "rest">): { cycle: number; sweepEnd: number; hits: { kind: string; offset: number }[] } {
  const max = Math.max(0, ...marks.map((m) => m.at));
  const cycle = t.sweep + t.rest;
  const sweepEnd = t.sweep / cycle;
  // One hit per mark, in the marks' order (a mark at the POST is hit at 0).
  const hits = marks.map((m) => ({ kind: m.kind, offset: max > 0 ? (Math.min(Math.max(0, m.at), max) / max) * sweepEnd : 0 }));
  return { cycle, sweepEnd, hits };
}

/** The cursor: appears at the POST, sweeps to the last limit, fades during the rest. */
export function cursorFrames(sweepEnd: number): Frame[] {
  return [
    { offset: 0, opacity: 1, transform: "translateX(0%)" },
    { offset: sweepEnd, opacity: 1, transform: "translateX(100%)" },
    { offset: Math.min(1, sweepEnd + (1 - sweepEnd) / 2), opacity: 0, transform: "translateX(100%)" },
    { offset: 1, opacity: 0, transform: "translateX(0%)" },
  ];
}

/** The hold zone lights when the cursor reaches the hold limit, until the cycle ends. */
export function holdFrames(at: number, dim: number): Frame[] {
  return [
    { offset: 0, opacity: dim },
    { offset: at, opacity: dim },
    { offset: Math.min(1, at + 0.02), opacity: 1 },
    { offset: 1, opacity: 1 },
  ];
}

/** Cursor position (0…1 of the axis) at a time inside the cycle (ms). */
export function cursorAt(time: number, cycle: number, sweepEnd: number): number {
  const u = (((time % cycle) + cycle) % cycle) / cycle;
  return u >= sweepEnd ? 1 : u / sweepEnd;
}

// ── The meeting: turn taking ────────────────────────────────────────────────
/** The speakers' order from the one currently on: the next one first, round the table. */
export function turnOrder<T>(speakers: readonly T[], on: T): T[] {
  const i = Math.max(0, speakers.indexOf(on));
  return Array.from({ length: speakers.length }, (_, k) => speakers[(i + 1 + k) % speakers.length]);
}

// ── Deterministic patterns (no Math.random: tests and captures are stable) ──
/** A seeded hash in [0, 1). */
export function hash01(seed: number, i: number): number {
  const x = Math.sin((i + 1) * 127.1 + seed * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** A voice bar's two levels (scaleY) and its phase (fraction of a period). */
export function barMotion(seed: number, i: number): { low: number; high: number; phase: number } {
  const low = 0.15 + 0.3 * hash01(seed, i * 3);
  const high = 0.6 + 0.4 * hash01(seed, i * 3 + 1);
  return { low: round(low), high: round(high), phase: round(hash01(seed, i * 3 + 2)) };
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/**
 * The canvas waveform: bar k's amplitude (0…1) at frame f, for a voice
 * (syllables, a word envelope, a seeded grain). Same inputs, same picture.
 */
export function waveAmp(seed: number, k: number, f: number): number {
  const syl = Math.abs(Math.sin((k + f) * 0.55 + seed));
  const word = 0.6 + 0.4 * Math.sin((k + f) * 0.13 + seed * 2);
  return round(Math.max(0.08, Math.pow(syl, 0.65) * word * (0.55 + 0.45 * hash01(seed, k + f))));
}

/** Bar geometry of the canvas for a width (CSS px) and a pitch: x of each bar start. */
export function waveColumns(fromX: number, toX: number, pitch: number): number[] {
  const out: number[] = [];
  for (let x = fromX; x + pitch <= toX + 1e-9; x += pitch) out.push(round(x));
  return out;
}

/** The waveform's frame index at a clock time (it changes every `cadence` ms). */
export function waveFrame(time: number, cadence: number): number {
  return cadence > 0 ? Math.floor(time / cadence) : 0;
}

/** Bar width and pitch from the size tokens ("3px" bar, "1px" gap). */
export function wavePitch(barW: string, gapW: string): { bar: number; pitch: number } {
  const bar = parseFloat(barW);
  const gap = parseFloat(gapW);
  return bar > 0 && gap >= 0 ? { bar, pitch: bar + gap } : { bar: 0, pitch: 0 };
}

// ── Direction C home (14/12): the hero conversation, the status dot ───────
/**
 * The hero conversation as ONE loop of `convo` ms: bubble i rises into place
 * one `turn` after the previous one, all of them hold together, then fade
 * out and the loop starts again. Offsets of one shared cycle (so they stay
 * in step when paused / resumed). The static render (server, reduced
 * motion) shows every bubble: it is the held frame.
 */
export const CONVO_HOLD_END = 0.82;
export const CONVO_FADE_END = 0.9;

export function convoPlan(n: number, t: Pick<MotionTokens, "convo" | "turn" | "reveal">): { cycle: number; starts: number[]; inShare: number; holdFrom: number } {
  const cycle = t.convo;
  const inShare = round(Math.min(t.reveal / cycle, 0.1));
  // The last bubble must be in place before the hold ends: the turns shrink to fit.
  const room = Math.max(0, CONVO_HOLD_END - inShare - 0.05);
  const gap = n > 1 ? Math.min(t.turn / cycle, room / (n - 1)) : 0;
  const starts = Array.from({ length: n }, (_, i) => round(0.02 + i * gap));
  // The hold: from the last bubble in place to the fade (the loop's starting point).
  const holdFrom = round(Math.min(CONVO_HOLD_END, (starts[n - 1] ?? 0) + inShare));
  return { cycle, starts, inShare, holdFrom };
}

/** One bubble's frames: hidden (risen) → in place at its start → held → faded. Transform / opacity only. */
export function bubbleFrames(start: number, inShare: number, rise: string): Frame[] {
  const hidden = { opacity: 0, transform: `translateY(${rise})` };
  const shown = { opacity: 1, transform: "translateY(0)" };
  return [
    { offset: 0, ...hidden },
    { offset: start, ...hidden },
    { offset: round(start + inShare), ...shown },
    { offset: CONVO_HOLD_END, ...shown },
    { offset: CONVO_FADE_END, opacity: 0, transform: "translateY(0)" },
    { offset: 1, opacity: 0, transform: "translateY(0)" },
  ];
}

/** A status dot's slow pulse ring (its ::after): grows and fades, one beat per `pulse`. */
export const PULSE_RING: Frame[] = [
  { opacity: 0.6, transform: "scale(1)" },
  { opacity: 0, transform: "scale(2.6)" },
];

// ── Scroll-linked rules ─────────────────────────────────────────────────────
/** The page's scroll progress (0…1). */
export function scrollProgress(scrollY: number, scrollHeight: number, viewport: number): number {
  const h = scrollHeight - viewport;
  return h > 0 ? clamp01(scrollY / h) : 0;
}

/** The steps' drawn line: how far the reading line (2/3 down the viewport) has gone through the list. */
export function railProgress(start: number, size: number, viewport: number): number {
  return size > 0 ? clamp01((viewport * (2 / 3) - start) / size) : 1;
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
