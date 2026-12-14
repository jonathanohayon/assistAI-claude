// CodeBlock (C3 .code-h + .code): a mono header (label, meta at the inline
// end, drawn as a pill) over a rounded ultramarine block (direction C). Code never wraps: it scrolls inside its own
// box (focusable, so the keyboard can scroll it too) and is always LTR.
// CodeToken colours a span: comment = lilac, string = signal (both pass on
// ultramarine: 7.62 and 7.37).
import type { ReactNode } from "react";

/**
 * `typed` (J2): the block "types itself" (components/vox/motion): a string
 * child is rendered one span per line (same text, same newlines), and the
 * line starting with the `typed` header (the signature) comes last. The
 * server render shows every line: it is the final frame.
 */
export function CodeBlock({ label, meta, typed, children }: { label: string; meta?: ReactNode; typed?: string; children: ReactNode }) {
  const lines = typed !== undefined && typeof children === "string" ? children.split("\n") : null;
  return (
    <div>
      <div className="vx-code-h">
        <span>{label}</span>
        {meta ? <span>{meta}</span> : null}
      </div>
      <pre className="vx-code" dir="ltr" tabIndex={0} role="region" aria-label={label} data-vx-code={lines ? typed : undefined}>
        <code>
          {lines
            ? lines.map((l, i) => (
                <span key={i} data-vx-code-line="">
                  {i < lines.length - 1 ? `${l}\n` : l}
                </span>
              ))
            : children}
        </code>
      </pre>
    </div>
  );
}

export function CodeToken({ kind, children }: { kind: "comment" | "string"; children: ReactNode }) {
  return <span className={kind === "comment" ? "vx-code__c" : "vx-code__s"}>{children}</span>;
}
