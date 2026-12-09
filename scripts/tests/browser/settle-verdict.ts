// The normal-motion settle verdict of suite 91 (pure: unit-tested by
// scripts/tests/browser-settle-verdict.test.ts).
//
// The bound (VP): the page's last frame BEFORE the landing came at
// <= 300 ms, and the landing is the NEXT frame. A loose sanity ceiling:
// the landing frame no later than 300 + 100 ms (a frame that never comes
// cannot pass as "the next frame").

export const SMOOTH_MS = 300;
export const LANDING_CEILING_MS = SMOOTH_MS + 100;
export const BAND_PX = 24;

export type SettleFrame = { t: number; top: number; y: number };

export type SettleVerdict = {
  problem: string | null;
  /** The landing frame: the first frame after which scrollY never changes. */
  landing: number;
  /** The frame just before the landing (-1 when the trace starts landed). */
  preLanding: number;
  distinct: number;
  final: number;
  line: string;
};

/**
 * `frames`: the trace from the click (ms since it, the heading's top, scrollY);
 * `header`: the sticky header's bottom. The heading is judged at the trace's
 * end (after the panel's fade-up).
 */
export function settleVerdict(frames: SettleFrame[], header: number): SettleVerdict {
  const fmt = (n: number) => (Number.isFinite(n) ? String(Math.round(n)) : "–");
  const final = frames[frames.length - 1]?.top ?? Number.NaN;
  const finalY = frames[frames.length - 1]?.y;
  let k = frames.findIndex((_, i) => frames.slice(i).every((f) => f.y === finalY));
  if (k < 0) k = frames.length - 1;
  const landing = frames[k]?.t ?? Number.POSITIVE_INFINITY;
  const preLanding = k > 0 ? frames[k - 1].t : -1;
  const distinct = new Set(frames.slice(0, k).map((f) => f.y)).size;
  const line = frames.map((f) => `${f.t}:${fmt(f.top)}/${f.y}`).join(" ");
  let problem: string | null = null;
  if (!(final >= header - 0.5 && final <= header + BAND_PX)) problem = `the heading ends at ${final}px vs header ${header}px (${line})`;
  else if (preLanding > SMOOTH_MS) problem = `the frame before the landing came at ${preLanding} ms > ${SMOOTH_MS} ms (landing at ${landing} ms) (${line})`;
  else if (landing > LANDING_CEILING_MS) problem = `the landing frame came at ${landing} ms > the ${LANDING_CEILING_MS} ms ceiling (${line})`;
  else if (distinct < 2) problem = `not animated (${distinct} positions before settling: ${line})`;
  return { problem, landing, preLanding, distinct, final, line };
}
