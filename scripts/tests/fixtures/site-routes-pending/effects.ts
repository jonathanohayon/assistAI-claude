// The external effects the module doubles record.
export type Effect = { kind: string; detail: Record<string, unknown> };
const g = globalThis as { __sitePendingEffects?: Effect[] };
export function record(kind: string, detail: Record<string, unknown> = {}): void {
  (g.__sitePendingEffects ??= []).push({ kind, detail });
}
