// Production wiring of the demo agent. SERVER-ONLY. Tests inject fakes, or import this with the model faked.
import { answerDemo, AnswerCache } from "@/lib/demo-agent/answer";
import type { DemoAdminDeps } from "@/lib/demo-agent/admin-handler";
import { DEMO_PUBLISH_OPEN } from "@/lib/demo-agent/contract";
import { meteredCall, openaiDemoModel } from "@/lib/demo-agent/model";
import { publishedDemo } from "@/lib/demo-agent/published";
import { dailyCapUsd, dbSpendGate, todaySpendUsd } from "@/lib/demo-agent/spend";
import { goBack, goOriginal, publish, readDraft, readState, saveDraft, savePending } from "@/lib/demo-agent/store";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import type { SampleAgentDeps } from "@/lib/sample-agent-handler";

const call = meteredCall({ model: openaiDemoModel(), spend: dbSpendGate });
const cache = new AnswerCache();

/** The public sample agent's side (app/api/public/sample-agent/route.ts). */
export const sampleAgentDemo: NonNullable<SampleAgentDeps["demo"]> = {
  published: () => publishedDemo.get(),
  answer: async (p, question, language, startedAt) => (await answerDemo(p, question, language, startedAt, { call, cache, now: Date.now })).answer,
};

/** The admin routes' side (app/api/admin/demo-agent/**). */
export const demoAdminDeps = (): DemoAdminDeps => ({
  call,
  store: { readState, readDraft, saveDraft, savePending, publish, goBack, goOriginal },
  spend: async () => ({ todayUsd: await todaySpendUsd(), capUsd: dailyCapUsd() }),
  consume: (args) => consumeRateLimit(args),
  publishOpen: DEMO_PUBLISH_OPEN,
  onPublished: async (adminId) => {
    publishedDemo.invalidate();
    // The setting's name only, never the text.
    await logEvent({ source: "web", event: "admin_settings_updated", message: `Admin ${adminId} edited demo_agent`, userId: adminId, metadata: { keys: ["demo_agent"] } });
  },
});
