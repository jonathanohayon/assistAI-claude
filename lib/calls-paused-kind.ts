// Why an account's incoming calls are refused, as the pages word it. Zero-import and client-safe; decided in ./calls-paused.ts.
export const CALLS_PAUSED_CAUSES = ["trial", "minutes", "expired"] as const;
export type CallsPausedCause = (typeof CALLS_PAUSED_CAUSES)[number];
