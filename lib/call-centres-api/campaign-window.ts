// What a campaign of the call-centres app keeps in campaigns.call_window. Pure.
//
//   app              the mark: a campaign without it is not the app's;
//   hours            the app's days and windows, in minutes;
//   pausedBecause    why it is paused, when a reason was written;
//   endedBecause     "owner" when its owner ended it before the last call;
//   brake            there while an admin holds it (./campaign-brake.ts):
//                    no answer repeats what it holds;
//   wrongTexts, slowChecks
//                    the dial check's (./dial-check.ts): kept by every change,
//                    in no answer;
//   the shared keys  (CallWindow, lib/campaigns/constants.ts) are the
//                    shared dialler's, and hold no hour at all: it never
//                    calls for such a campaign.

import { sql, type SQL } from "drizzle-orm";

import { DEFAULT_CALL_WINDOW } from "@/lib/campaigns/constants";
import { campaigns, type Campaign } from "@/lib/db/schema";
import { CALL_CENTRES_APP_MARK } from "@/lib/mission/store";

import { CALL_CENTRES_TIME_ZONE } from "./site";

export type CampaignHours = { days: number[]; windows: { startMinute: number; endMinute: number }[] };
export type Brake = { by: string; at: string };

const NO_SHARED_HOURS = { ...DEFAULT_CALL_WINDOW, timezone: CALL_CENTRES_TIME_ZONE, days: [] as number[], startHour: 0, endHour: 0 };

export type AppWindow = typeof NO_SHARED_HOURS & {
  app: typeof CALL_CENTRES_APP_MARK;
  hours: CampaignHours;
  pausedBecause?: string;
  endedBecause?: string;
  brake?: Brake;
};

export const newWindow = (hours: CampaignHours): AppWindow => ({ ...NO_SHARED_HOURS, app: CALL_CENTRES_APP_MARK, hours });

/** True for a campaign of the app, by its `call_window` as stored. */
export const isAppWindow = (stored: unknown): boolean =>
  typeof stored === "object" && stored !== null && (stored as { app?: unknown }).app === CALL_CENTRES_APP_MARK;

/** The same rule, as a condition on `campaigns`. */
export const isAppCampaignSql = (): SQL => sql`${campaigns.callWindow} ->> 'app' = ${CALL_CENTRES_APP_MARK}`;
export const isBrakedSql = (): SQL => sql`${campaigns.callWindow} -> 'brake' IS NOT NULL`;

const isWhole = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;

/** Throws on a value this code did not write: better no answer than wrong hours. */
export function windowOf(campaign: Pick<Campaign, "callWindow">): AppWindow {
  const w = campaign.callWindow as Partial<AppWindow>;
  const { days, windows } = w.hours ?? {};
  const readable =
    isAppWindow(w) &&
    Array.isArray(days) &&
    days.every((d) => isWhole(d, 6)) &&
    Array.isArray(windows) &&
    windows.every((one) => isWhole(one?.startMinute, 1440) && isWhole(one?.endMinute, 1440)) &&
    [w.pausedBecause, w.endedBecause].every((why) => why === undefined || typeof why === "string");
  if (!readable) throw new Error("unreadable campaign hours");
  return w as AppWindow;
}

/** The campaign's window with some of its keys replaced; undefined takes one away. */
export const withWindow = (campaign: Pick<Campaign, "callWindow">, over: Partial<Pick<AppWindow, "hours" | "pausedBecause" | "brake">>): AppWindow => ({
  ...windowOf(campaign),
  ...over,
});
