// SignalPath (C3 fig. 3, redrawn in HTML for the 12 px floor and RTL): the
// stages a turn goes through, numbered in order, each with a mono subtitle
// and a sentence (C3's legend, merged into the stages). On an ultramarine
// band: numbers in signal, names in white, text in lilac.
// J2: an animated sequence (components/vox/motion): a pulse travels along each
// stage's top rule in turn and the stage's number ticks as it arrives. The
// wire and its pulse are decorative (aria-hidden) and laid over the rule the
// stage already has (absolute, no space of their own); the pulse is invisible
// in the server render (opacity 0 in the CSS), which is the final frame.
import type { ReactNode } from "react";

export type SignalStage = { name: string; sub: string; text: ReactNode };

export function SignalPath({ stages, label }: { stages: readonly SignalStage[]; label: string }) {
  return (
    <ol className="vx-path" aria-label={label} data-vx-path="">
      {stages.map((s, i) => (
        <li key={s.name} className="vx-path__stage" data-vx-stage="">
          <i className="vx-path__wire" aria-hidden="true">
            <i className="vx-path__pulse" data-vx-pulse="" />
          </i>
          <span className="vx-path__n" aria-hidden="true" data-vx-n="">
            {i + 1}
          </span>
          <div>
            <p className="vx-path__name">{s.name}</p>
            <p className="vx-path__sub">{s.sub}</p>
            <p className="vx-path__text">{s.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
