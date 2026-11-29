// CodeBlock (C3 .code-h + .code): a mono header (label, meta at the inline
// end) over an ultramarine block. Code never wraps: it scrolls inside its own
// box (focusable, so the keyboard can scroll it too) and is always LTR.
// CodeToken colours a span: comment = lilac, string = signal (both pass on
// ultramarine: 7.62 and 7.37).
import type { ReactNode } from "react";

export function CodeBlock({ label, meta, children }: { label: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="vx-code-h">
        <span>{label}</span>
        {meta ? <span>{meta}</span> : null}
      </div>
      <pre className="vx-code" dir="ltr" tabIndex={0} role="region" aria-label={label}>
        <code>{children}</code>
      </pre>
    </div>
  );
}

export function CodeToken({ kind, children }: { kind: "comment" | "string"; children: ReactNode }) {
  return <span className={kind === "comment" ? "vx-code__c" : "vx-code__s"}>{children}</span>;
}
