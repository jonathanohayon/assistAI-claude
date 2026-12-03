// LimitRule (C3 fig. 5 .rule / .rule-l, made the hero figure in V2): the
// contract's limits on one time axis, from the POST (0) to the last limit.
// LAUNCH GATE 5: it only ever places LIMITS; it has no slot for a measured
// value. Positions are proportional to the limits themselves.
// The track is decorative (aria-hidden) and always left-to-right (v1
// decision 6: time axes stay LTR, like the numbers); the key below it is the
// accessible content, and each key entry repeats its mark's shape (solid,
// dotted, red), so colour is never the only carrier.
// J2: a LIVE timing diagram (components/vox/motion): a cursor sweeps the axis,
// the marks tick as it passes them, the hold zone lights, and the page's ONE
// canvas draws Tamara's holding-line waveform in the hold zone behind the
// cursor. The server render is the final frame: the cursor is invisible
// (opacity 0 in the CSS) and the canvas a transparent box laid OVER the track
// (no reserved space of its own); under reduced motion nothing moves.
import type { ReactNode } from "react";

export type LimitMarkKind = "start" | "hold" | "voice" | "lead";

export type LimitMark = {
  kind: LimitMarkKind;
  /** Seconds from the POST. */
  at: number;
  /** The formatted value, from the copy ("1,5 s"). */
  value: string;
  label: ReactNode;
};

/** Position of a mark on the track, in % of the axis (0 … max). */
export function limitPosition(at: number, max: number): number {
  if (!(max > 0)) return 0;
  return Math.min(100, Math.max(0, (at / max) * 100));
}

export function LimitRule({ marks }: { marks: readonly LimitMark[] }) {
  const max = Math.max(...marks.map((m) => m.at));
  const hold = marks.find((m) => m.kind === "hold");
  return (
    <div className="vx-rule" data-vx-limits="">
      <div className="vx-rule__track" dir="ltr" aria-hidden="true">
        {hold ? <span className="vx-rule__hold" style={{ insetInlineStart: `${limitPosition(hold.at, max)}%` }} data-vx-hold="" data-vx-at={hold.at} /> : null}
        {marks
          .filter((m) => m.kind !== "start")
          .map((m) => (
            <span
              key={m.kind}
              className={`vx-rule__mark vx-rule__mark--${m.kind}`}
              style={{ insetInlineStart: `${limitPosition(m.at, max)}%` }}
              data-vx-mark={m.kind}
              data-vx-at={m.at}
            />
          ))}
        <canvas className="vx-rule__wave" data-vx-wave="" />
        <span className="vx-rule__cur" data-vx-cursor="" />
      </div>
      <dl className="vx-rule__key">
        {marks.map((m) => (
          <div key={m.kind} className="vx-rule__item">
            <dt>
              <span className={`vx-rule__sw vx-rule__sw--${m.kind}`} aria-hidden="true" />
              <span dir="ltr">{m.value}</span>
            </dt>
            <dd>{m.label}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
