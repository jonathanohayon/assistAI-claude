// EmptyState: C2's draft card idiom (1.5 px dashed ultramarine, no fill):
// a heading, one sentence, an optional action.
import type { ReactNode } from "react";

export function EmptyState({
  title,
  children,
  action,
  level = 3,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  level?: 2 | 3;
}) {
  const H = level === 2 ? "h2" : "h3";
  return (
    <div className="vx-empty">
      <H>{title}</H>
      <p>{children}</p>
      {action ? <div className="vx-empty__action">{action}</div> : null}
    </div>
  );
}
