// Seed script: create the first user + their initial agent_config.
// Run with: npm run db:seed
//
// Reads ADMIN_EMAIL + ADMIN_PASSWORD from env. If either is missing, fail loud.

import { config } from "dotenv";
config({ path: ".env.local" });
config({ path: ".env" });

import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";

import { siteEmailMatch } from "../auth/account-lookup";
import { db } from "./index";
import { agentConfigs, users } from "./schema";
import { INITIAL_GREETING, INITIAL_INSTRUCTIONS } from "./seed-texts";

async function main() {
  const email = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? "";

  if (!email || !password) {
    throw new Error(
      "Set ADMIN_EMAIL and ADMIN_PASSWORD in .env.local before running seed.",
    );
  }

  // SITE2: the dev admin lives on the reception site.
  const existing = await db
    .select()
    .from(users)
    .where(siteEmailMatch("reception", email))
    .limit(1);

  let userId: string;
  if (existing.length > 0) {
    userId = existing[0]!.id;
    console.log(`User ${email} exists (${userId}). Updating password.`);
    await db
      .update(users)
      .set({ passwordHash: await bcrypt.hash(password, 12) })
      .where(eq(users.id, userId));
  } else {
    const [created] = await db
      .insert(users)
      .values({
        email,
        passwordHash: await bcrypt.hash(password, 12),
        site: "reception",
      })
      .returning();
    userId = created!.id;
    console.log(`Created user ${email} (${userId}).`);
  }

  const config = await db
    .select()
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, userId))
    .limit(1);

  if (config.length > 0) {
    console.log("Agent config already exists, leaving it untouched.");
  } else {
    await db.insert(agentConfigs).values({
      userId,
      instructions: INITIAL_INSTRUCTIONS,
      greetingInstructions: INITIAL_GREETING,
      model: "gpt-realtime-mini",
      voice: "marin",
      temperature: 0.8,
      speed: 1.0,
      maxResponseTokens: 220,
      personality: {},
    });
    console.log("Created initial agent config.");
  }

  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
