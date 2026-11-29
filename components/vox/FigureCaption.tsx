// FigureCaption (C3 .cap): mono caption, the "fig. 1" / "tabl. 1" label in
// ultramarine 600, then the text. A <figcaption> inside a <figure>, else a <p>.
import type { ReactNode } from "react";

export function FigureCaption({
  label,
  children,
  as = "figcaption",
}: {
  label: string;
  children: ReactNode;
  as?: "figcaption" | "p";
}) {
  const Tag = as;
  return (
    <Tag className="vx-cap">
      <b>{label}</b>
      {children}
    </Tag>
  );
}
