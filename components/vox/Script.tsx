// Script (C3 .script): one illustrative turn, speaker by speaker. Speaker
// marks by SHAPE (v1 decision 8): caller = hollow circle, Tamara = yellow disc
// with an ink ring, the agent = ultramarine square (both directions of the
// wire use it). Wire lines are mono and LTR, the field name in 600.
// No timing anywhere: an example, not a trace.
import type { ReactNode } from "react";

export type ScriptSpeaker = "caller" | "toAgent" | "fromAgent" | "tamara";
export type ScriptLine = { who: ScriptSpeaker; label: string; field?: string; text: ReactNode };

const MARK: Record<ScriptSpeaker, string> = {
  caller: "vx-who vx-who--caller",
  toAgent: "vx-who vx-who--agent",
  fromAgent: "vx-who vx-who--agent",
  tamara: "vx-who vx-who--tamara",
};

export function Script({ lines }: { lines: readonly ScriptLine[] }) {
  return (
    <dl className="vx-script">
      {lines.map((l, i) => {
        const wire = l.who === "toAgent" || l.who === "fromAgent";
        return (
          <div key={i} className={wire ? "vx-script__io" : l.who === "tamara" ? "vx-script__t" : undefined}>
            <dt>
              <span className={MARK[l.who]} aria-hidden="true" />
              {l.label}
            </dt>
            <dd>
              {wire ? (
                <span dir="ltr">
                  {l.field ? <b>{l.field}</b> : null} {l.text}
                </span>
              ) : (
                l.text
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
