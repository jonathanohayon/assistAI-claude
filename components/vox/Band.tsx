// Band: a full-width ground (C3's .tech / .end / .pct grounds). It sets
// data-ground, which vox.css maps to a ROLE pair of tokens (--vx-ground under
// --vx-on-ground) for the colours, the headings and the focus ring of that
// ground: a theme re-skins every ground by redefining the role tokens only.
// v1: surface = paper, raised = white, accent = ultramarine, inverse = ink,
// signal = yellow (sheet 1.5: on accent/inverse the focus pair swaps, on
// signal the outline alone).
import type { ReactNode } from "react";

export type Ground = "surface" | "raised" | "accent" | "inverse" | "signal";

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
