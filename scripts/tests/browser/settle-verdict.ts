// The normal-motion settle verdict of suite 91 (pure: unit-tested by
// scripts/tests/browser-settle-verdict.test.ts).
//
// The bound (VP decision 10/12, cadence-independent): AT MOST ONE page
// scroll write happens AFTER the 300 ms mark, and that write IS the landing:
// the scrollY it writes equals the page's final scrollY within 0.5 px, and
// nothing writes after it. Every earlier write is <= 300 ms by construction.
// A landing BEFORE 300 ms (0 writes after) also passes. A loose sanity
// ceiling stays: the landing write no later than 300 + 100 ms (a frame that
// never comes cannot pass). Reduced motion is judged elsewhere ("ONE write,
// at once"). The old frame rule ("the frame before the landing by 300 ms")
// depended on the frame cadence: a slow frame under load turned it red.

export const SMOOTH_MS = 300;
export const LANDING_CEILING_MS = SMOOTH_MS + 100;
export const BAND_PX = 24;
/** The landing write must put scrollY on the page's final scrollY within this. */
export const ON_TARGET_PX = 0.5;

export type SettleFrame = { t: number; top: number; y: number };
/**
 * One page scroll write (window.scrollTo / scroll / scrollBy, or an
 * Element.scrollIntoView), `t` ms since the click; `to` = the scrollY it
 * writes (NaN when it cannot be known, e.g. scrollIntoView).
 */
export type SettleWrite = { t: number; kind: string; to: number };

export type SettleVerdict = {
  problem: string | null;
  /** The landing: the LAST write's time (ms since the click), -1 without writes. */
  landing: number;
  /** The write just before the landing (-1 when there is none). */
  preLanding: number;
  /** The writes after the 300 ms mark. */
  after: number;
  distinct: number;
  final: number;
  line: string;
};

const fmt = (n: number) => (Number.isFinite(n) ? String(Math.round(n)) : "–");

/**
 * `frames`: the trace from the click (ms since it, the heading's top,
 * scrollY), long enough to end settled (the heading is judged at its end,
 * after the panel's fade-up); `writes`: the page's scroll writes since the
 * click; `header`: the sticky header's bottom.
 */
export function settleVerdict(frames: SettleFrame[], header: number, writes: SettleWrite[]): SettleVerdict {
  const final = frames[frames.length - 1]?.top ?? Number.NaN;
  const finalY = frames[frames.length - 1]?.y ?? Number.NaN;
  const ws = [...writes].sort((a, b) => a.t - b.t);
  const last = ws[ws.length - 1];
  const landing = last ? last.t : -1;
  const preLanding = ws.length > 1 ? ws[ws.length - 2].t : -1;
  const after = ws.filter((w) => w.t > SMOOTH_MS);
  const distinct = new Set(frames.map((f) => f.y)).size;
  const line = `writes [${ws.map((w) => `${fmt(w.t)}ms ${w.kind}→${fmt(w.to)}`).join(", ")}]; frames ${frames.map((f) => `${f.t}:${fmt(f.top)}/${f.y}`).join(" ")}`;
  let problem: string | null = null;
  if (!(final >= header - 0.5 && final <= header + BAND_PX)) problem = `the heading ends at ${final}px vs header ${header}px (${line})`;
  else if (!ws.length) problem = `no page scroll write after the click (${line})`;
  else if (after.length > 1) problem = `${after.length} scroll writes after ${SMOOTH_MS} ms (at most one, the landing): ${after.map((w) => `${fmt(w.t)} ms`).join(", ")} (${line})`;
  else if (after.length === 1 && !(Math.abs(after[0].to - finalY) <= ON_TARGET_PX)) problem = `the write after ${SMOOTH_MS} ms (at ${fmt(after[0].t)} ms, to ${fmt(after[0].to)}) is not the landing: the page ends at scrollY ${finalY} (${line})`;
  else if (landing > LANDING_CEILING_MS) problem = `the landing write came at ${fmt(landing)} ms > the ${LANDING_CEILING_MS} ms ceiling (${line})`;
  else if (distinct < 3) problem = `not animated (${distinct} scroll positions over the trace: ${line})`;
  return { problem, landing, preLanding, after: after.length, distinct, final, line };
}
