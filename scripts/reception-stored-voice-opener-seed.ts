// Declared provoked state for scripts/reception-stored-voice-db.sh: the
// greeting_audio cache rows the snapshots' opener cases HIT (so no snapshot
// ever renders), written on every fresh snapshot database from the BRANCH
// tree (the hashing of the neutral key is main's openerHash, unchanged):
//   - a NEUTRAL row for both candidate voices (marin, cedar) of every account
//     with a number (bytes "neutral:<account>:<voice>");
//   - a STYLED row for every account whose stored style is not warm, at the
//     key its switch-on opener asks for (bytes "styled:<account>:<voice>").
//   DATABASE_URL=<throwaway db> npx tsx scripts/reception-stored-voice-opener-seed.ts
export {};

async function main() {
  const host = new URL(process.env.DATABASE_URL!).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
  const { eq } = await import("drizzle-orm");
  const { db } = await import("../lib/db");
  const { agentConfigs, phoneNumbers, users } = await import("../lib/db/schema");
  const { effectiveGreeting } = await import("../lib/ai-disclosure");
  const { companyName } = await import("../lib/business");
  const { buildOpenerText, openerHash } = await import("../lib/opener");
  const { putGreetingAudio } = await import("../lib/greeting-audio-storage");
  const { openerCacheHash } = await import("../lib/greeting-opener");
  const { receptionistOpenerVoice } = await import("../lib/voice/reception-stored-voice");
  const rows = await db
    .select({ config: agentConfigs, user: users })
    .from(phoneNumbers)
    .innerJoin(agentConfigs, eq(agentConfigs.userId, phoneNumbers.userId))
    .innerJoin(users, eq(users.id, phoneNumbers.userId));
  let neutral = 0;
  let styled = 0;
  for (const { config, user } of rows) {
    const language = config.primaryLanguage ?? "fr";
    const text = buildOpenerText(effectiveGreeting(config, companyName(config.business)), language);
    if (!text) continue;
    for (const voice of ["marin", "cedar"]) {
      await putGreetingAudio({ userId: user.id, textHash: openerHash(text), voice, language }, Buffer.from(`neutral:${user.email}:${voice}`), 24000);
      neutral++;
    }
    const on = receptionistOpenerVoice(config, { RECEPTION_STORED_VOICE: "on" });
    if (on.style) {
      await putGreetingAudio({ userId: user.id, textHash: openerCacheHash(text, on.style), voice: on.voice, language }, Buffer.from(`styled:${user.email}:${on.voice}`), 24000);
      styled++;
    }
  }
  console.log(`opener seed: ${neutral} neutral rows, ${styled} styled rows`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
