// The focus signs 90-focus-visible measures below 3:1 today (step 1 of the
// focus-style migration, VP decision 09/12), per element key (focus-measure.ts
// targetOf: tag, role, type, first classes, href without locale; the label is
// not in the key, so fr and he share it). `count` = the most elements with
// that key failing on the measured pages, in one locale.
// area: the area PR that fixes it (toggles / fields / gradient-headers / other).
// This list can only SHRINK (condition 5): an entry above its step-1 count
// (STEP1_BASELINE_90 below, frozen from run 10) needs `reason`, AND the PR body must say why
// (the suite can only check that the field is there).
// Data (+ its baseline parser) only: no import.

export type FocusArea = "toggles" | "fields" | "gradient-headers" | "other";
export type KnownFocusSign = { key: string; area: FocusArea; count: number; reason?: string };

export const KNOWN_FOCUS_SIGNS: KnownFocusSign[] = [
  {
    key: "public: button[type=button].cursor-pointer.flex.gap-4.items-start.justify-between.w-full",
    area: "other",
    count: 8,
    reason:
      "the 8 FAQ accordion buttons of the landing (components/marketing/FAQ.tsx): their card (div.group.relative.overflow-hidden.rounded-2xl) leaves 1 px around the button, so overflow-hidden clips the ring + band; measured by the all-surfaces sweep (runs 3 + 4, fr + he × 1280 + 390), below 3:1 before the move too (not lost); for the area PR",
  },
];

/**
 * The list at step 1, FROZEN from run 10's measurement (b9f5cff9, fr + he:
 * 8 failing signs under 1 key, the FAQ accordion buttons). "<key> = <count>"
 * per line. Never add a line or raise a count: an entry above it needs a
 * `reason` (and the PR body must say why); lower or remove a line when
 * fixed. Probed in scripts/tests/focus-ring-guard.test.ts.
 */
export const STEP1_BASELINE_90 = `
public: button[type=button].cursor-pointer.flex.gap-4.items-start.justify-between.w-full = 8
`;

/** "<key> = <count>" lines → a map (the key may contain " = "-free text only up to the last " = "). */
export function parseSignBaseline(text: string): Map<string, number> {
  return new Map(
    text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => [l.slice(0, l.lastIndexOf(" = ")), Number(l.slice(l.lastIndexOf(" = ") + 3))] as [string, number]),
  );
}

/**
 * Measured below 3:1 at 390 px only, by the all-surfaces sweep (runs 3 + 4),
 * where suite 90 (1280) does not walk: listed BY NAME for the area PRs, not
 * enforced here.
 */
export const KNOWN_FOCUS_SIGNS_390_ONLY: { what: string; where: string; why: string }[] = [
  {
    what: "the voice tile's speed range input (input[type=range].appearance-none … h-11 w-full)",
    where: "/dashboard/my-agent?tile=voice, fr + he × 390",
    why: "2 px of room on its end edge inside the tile panel's overflow-hidden (config-form.tsx): the ring + band are clipped",
  },
  {
    what: "the landing hero CTAs « Démarrer gratuitement » / « להתחיל בחינם » and « Tester la voix » / « לנסות את הקול »",
    where: "/ (public), fr + he × 390",
    why: "below 3:1 before the move too (not lost); not clipped (41 px+ of room): the sign itself is weak on the hero surface",
  },
];
