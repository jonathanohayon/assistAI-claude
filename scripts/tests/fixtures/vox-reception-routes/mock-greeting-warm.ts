// Test double for @/lib/greeting-warm: records the render, never reaches OpenAI.
import { record } from "./effects";
export async function warmGreetingAudioForUser(userId: string): Promise<void> {
  record("greeting", { userId });
}
