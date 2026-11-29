// LimitNote (C3 .known): a limit the reader must know. 3 px red rule at the
// inline start, red mono 600 title (red on paper 4.75, on white 5.38), ink body.
// Paper or white grounds only (red is never text on yellow or ultramarine).
import type { ReactNode } from "react";

export function LimitNote({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="vx-limit-note">
      <p className="vx-limit-note__title">{title}</p>
      <p>{children}</p>
    </div>
  );
}
