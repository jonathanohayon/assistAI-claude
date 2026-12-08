// Test double for @/lib/knowledge/learn: the website scan is recorded and
// answers one empty result; nothing is crawled, nothing is sent to OpenAI.
export * from "../../../../lib/knowledge/learn";
import type { ScanEvent } from "../../../../lib/knowledge/learn";
import { record } from "./effects";
export async function extractSheetDraft(url: string, userId: string, send: (e: ScanEvent) => void): Promise<void> {
  record("scan", { url, userId });
  send({ type: "result", draft: {} });
}
