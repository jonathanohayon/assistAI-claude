// SignalPath (C3 fig. 3, redrawn in HTML for the 12 px floor and RTL): the
// stages a turn goes through, numbered in order, each with a mono subtitle
// and a sentence (C3's legend, merged into the stages). On an ultramarine
// band: numbers in signal, names in white, text in lilac.
import type { ReactNode } from "react";

export type SignalStage = { name: string; sub: string; text: ReactNode };

export function SignalPath({ stages, label }: { stages: readonly SignalStage[]; label: string }) {
  return (
    <ol className="vx-path" aria-label={label}>
      {stages.map((s, i) => (
        <li key={s.name} className="vx-path__stage">
          <span className="vx-path__n" aria-hidden="true">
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
