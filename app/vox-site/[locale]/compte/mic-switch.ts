// « Tester au micro » on the agent page: the server switch VOX_MIC_TEST,
// read HERE on the server and handed to the page as a boolean (never a
// NEXT_PUBLIC variable). The same reading as the mic route's own switch
// (#581, lib/live-test/voice-test.ts voxMicTestEnabled): "on" in any case
// turns it on; unset or anything else = off, and nothing is rendered.
export function voxMicTestOn(env: Record<string, string | undefined>): boolean {
  return (env.VOX_MIC_TEST ?? "").trim().toLowerCase() === "on";
}
