// The REAL warm, with its background work recorded: a route starts it after
// its answer and nobody awaits it, and a failed render then writes an event
// (openerDeps.renderFailed, not awaited either). The test awaits both before
// it compares tables.
import { openerDeps } from "../../../../lib/greeting-opener";
import { warmGreetingAudioForUser as realWarm } from "../../../../lib/greeting-warm";

const g = globalThis as { __sitePendingBackground?: Promise<unknown>[] };
const track = <T>(p: Promise<T>): Promise<T> => {
  (g.__sitePendingBackground ??= []).push(p);
  return p;
};

const realRenderFailed = openerDeps.renderFailed;
openerDeps.renderFailed = (...args) => track(realRenderFailed(...args));

export const warmGreetingAudioForUser = (userId: string): Promise<void> => track(realWarm(userId));
