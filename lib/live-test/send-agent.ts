// Sends our agent to a browser test's room. SERVER-ONLY.
import { AgentDispatchClient } from "livekit-server-sdk";

import { WORKER_AGENT_NAME } from "@/lib/live-test/mint";
import { VOICE_TRY_SEND_TIMEOUT_SEC } from "@/lib/voice-try/policy";

export async function sendAgent(creds: { url: string; apiKey: string; apiSecret: string }, roomName: string): Promise<unknown> {
  const client = new AgentDispatchClient(creds.url.replace(/^ws/, "http"), creds.apiKey, creds.apiSecret, { requestTimeout: VOICE_TRY_SEND_TIMEOUT_SEC });
  return client.createDispatch(roomName, WORKER_AGENT_NAME);
}
