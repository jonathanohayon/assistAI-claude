"use client";

// Pill: a connector's state (sheet 1.6 + v1 decisions 1, 2, 4).
// Four server states, plus ONE client fallback, "À vérifier", for any value
// this client does not know. Each state has its own words AND its own shape
// (filled, hollow dot, solid red, dashed, dotted): never colour alone.
import { useTranslations } from "next-intl";

import type { ConnectorState } from "@/lib/connectors/types";

export const PILL_STATES = ["online", "off", "unreachable", "setup_incomplete"] as const satisfies readonly ConnectorState[];
export type PillState = (typeof PILL_STATES)[number];
export type PillLook = PillState | "check";

/** A server value → the look the pill takes. Unknown → "check" (À vérifier). */
export function pillLook(state: unknown): PillLook {
  return typeof state === "string" && (PILL_STATES as readonly string[]).includes(state) ? (state as PillState) : "check";
}

const HAS_DOT: Record<PillLook, boolean> = {
  online: true,
  off: true,
  unreachable: true,
  setup_incomplete: false,
  check: false,
};

/** `label`: a page's own words for the look (e.g. « Essai terminé » on a paused trial's released card); omitted = the state's. */
export function Pill({ state, label }: { state: PillState | (string & {}) | null | undefined; label?: string }) {
  const t = useTranslations("Vox.kit.pill");
  const look = pillLook(state);
  return (
    <span className={`vx-pill vx-pill--${look}`} data-state={look}>
      {HAS_DOT[look] ? <span className="vx-pill__dot" aria-hidden="true" /> : null}
      {label ?? t(look)}
    </span>
  );
}
