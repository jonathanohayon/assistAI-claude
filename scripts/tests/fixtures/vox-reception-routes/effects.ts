// The side effects the module doubles record (one list per kind).
export type Effect = { kind: "greeting" | "scan" | "whatsapp" | "dial" | "clientAgent"; detail: Record<string, unknown> };
const g = globalThis as { __voxRoutesEffects?: Effect[] };
export function record(kind: Effect["kind"], detail: Record<string, unknown>): void {
  (g.__voxRoutesEffects ??= []).push({ kind, detail });
}
