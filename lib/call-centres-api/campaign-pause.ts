// Why a campaign of the app is paused. Pure.

import { windowOf } from "./campaign-window";
import type { Campaign as Row } from "@/lib/db/schema";

/** The most important first. null = its owner paused it. */
export function pausedBecauseOf(
  row: Pick<Row, "status" | "callWindow">,
  now: { anotherBraked: boolean; agent: "missing" | "outdated" | "ready" },
): string | null {
  if (row.status !== "paused") return null;
  const { pausedBecause: written = null, brake } = windowOf(row);
  if (written === "account_stopped") return written;
  if (brake) return "paused_by_tamara";
  if (now.anotherBraked) return "another_paused_by_tamara";
  // Read again each time: one that was written may no longer be true.
  if (now.agent !== "ready") return `agent_${now.agent}`;
  return written === "agent_missing" || written === "agent_outdated" ? null : written;
}
