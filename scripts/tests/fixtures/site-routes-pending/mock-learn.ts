// Test double for @/lib/knowledge/learn: nothing crawled, nothing sent to OpenAI.
export * from "../../../../lib/knowledge/learn";
import type { LearnResult, ScanEvent } from "../../../../lib/knowledge/learn";
import { record } from "./effects";
export async function distillKnowledge(rawUrls: string[]): Promise<LearnResult> {
  record("learn", { urls: rawUrls });
  return { ok: false, error: "mock" } as unknown as LearnResult;
}
export async function extractSheetDraft(url: string, userId: string, send: (e: ScanEvent) => void): Promise<void> {
  record("scan", { url, userId });
  send({ type: "result", draft: {} });
}
