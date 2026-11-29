// Band: a full-width ground (C3's .tech / .end / .pct grounds). It sets
// data-ground, which vox.css uses for the colours, the headings and the
// focus ring of that ground (sheet 1.5: yellow outline + ink ring on
// ultramarine/ink, ink outline alone on signal).
import type { ReactNode } from "react";

export type Ground = "paper" | "white" | "ultramarine" | "ink" | "signal";

export function Band({
  ground,
  as = "section",
  className,
  id,
  children,
  ...aria
}: {
  ground: Ground;
  as?: "section" | "div" | "aside";
  className?: string;
  /** Anchor target (e.g. #contrat). */
  id?: string;
  children: ReactNode;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  const Tag = as;
  return (
    <Tag data-ground={ground} className={className} id={id} {...aria}>
      {children}
    </Tag>
  );
}
