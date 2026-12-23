// Which tones vox OPENS, and for which accounts. Env VOX_VOICE_TONES, read at
// REQUEST time (as VOX_ENGINE_CHOICE):
//   unset / anything else = OFF (the default): every view, save, microphone
//     test and call is byte-identical to before the tones;
//   "on" (any case) = every vox account;
//   a comma-separated list = those accounts only (to listen before customers
//     see it): account ids, and / or "admins" = the accounts whose own role is
//     admin. The ids live in the server's env, never here.
// Decided by the ACCOUNT that owns the agent, never by who is looking (an
// admin on a customer's agent sees none), so the page, the save, the
// microphone test and the call config give one answer. Closing it hides the
// choice and changes no stored voice.
// The role is read for "admins" only, and only for an account not listed by
// its id; a failed read = closed (a call then speaks its saved voice).
import type { VoiceTone } from "@/lib/voice/tones";

/** The tones vox opens, in the order shown (values and texts: tamara-voice). */
export const VOX_OPENED_TONES: readonly VoiceTone[] = ["default", "professional", "dynamic", "calm"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The role read; tests replace it. */
export const tonesSwitchDeps: { accountRole: (userId: string) => Promise<string | null> } = {
  accountRole: async (userId) => {
    const [{ eq }, { db }, { users }] = await Promise.all([import("drizzle-orm"), import("@/lib/db"), import("@/lib/db/schema")]);
    const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
    return u?.role ?? null;
  },
};

/** The tones opened to this account. `role`: the ACCOUNT's own role when the caller already holds it (else read, for "admins" only). */
export async function voxOpenedTones(userId: string, role?: string | null, env: Record<string, string | undefined> = process.env): Promise<readonly VoiceTone[]> {
  const v = (env.VOX_VOICE_TONES ?? "").trim().toLowerCase();
  if (v === "on") return VOX_OPENED_TONES;
  const id = userId.toLowerCase();
  const list = v.split(",").map((x) => x.trim());
  if (!UUID.test(id)) return [];
  if (list.includes(id)) return VOX_OPENED_TONES;
  if (!list.includes("admins")) return [];
  try {
    return (role ?? (await tonesSwitchDeps.accountRole(id))) === "admin" ? VOX_OPENED_TONES : [];
  } catch (e) {
    console.warn(`[tones] account role read failed (${e instanceof Error ? e.constructor?.name || "Error" : typeof e}): closed`);
    return [];
  }
}
