// Test double for @/lib/campaigns/import: the Google Sheet fetch is recorded and refused.
export * from "../../../../lib/campaigns/import";
import { record } from "./effects";
export async function fetchSheet(...args: unknown[]): Promise<never> {
  record("fetchSheet", { args: args.length });
  throw new Error("fetchSheet is not available in tests");
}
