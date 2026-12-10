// Suite 90's condition (c), "step 1 adds NO landing", as a pure verdict
// (unit test: scripts/tests/browser-landing-equal.test.ts). Since the
// tile-open fix (#631) a tile's landing is deterministic, so ONE load per
// CSS variant suffices and the landings must be EQUAL across the variants
// (within LANDING_TOLERANCE_PX), which is stricter than the old
// "step 1's landings ⊆ (without-padding ∪ main)" over 5 loads each.
// Data only: no import.

/** Landings closer than this (px) are the same landing (suite 91 uses 1 px for "the same place"). */
export const LANDING_TOLERANCE_PX = 1;

export type VariantLandings = { name: string; landings: Map<string, number | null> };

/** One line per tile whose landing is missing in a variant or differs across variants; empty = green. */
export function landingProblems(variants: VariantLandings[], tiles: readonly string[], tol = LANDING_TOLERANCE_PX): string[] {
  const problems: string[] = [];
  if (variants.length < 2) problems.push(`at least 2 variants are needed to compare landings (got ${variants.length})`);
  if (!tiles.length) problems.push("no tile to compare");
  for (const t of tiles) {
    const vals = variants.map((v) => ({ name: v.name, top: v.landings.has(t) ? v.landings.get(t)! : null }));
    const missing = vals.filter((v) => v.top === null || !Number.isFinite(v.top));
    if (missing.length) {
      problems.push(`${t}: no landing read with ${missing.map((m) => m.name).join(", ")}`);
      continue;
    }
    const tops = vals.map((v) => v.top as number);
    if (Math.max(...tops) - Math.min(...tops) > tol) {
      problems.push(`${t}: the landing differs across the variants (${vals.map((v) => `${v.name} ${v.top}`).join(", ")}; tolerance ${tol} px)`);
    }
  }
  return problems;
}
