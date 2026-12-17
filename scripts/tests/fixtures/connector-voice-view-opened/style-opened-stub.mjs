// A module double of lib/voice/style-opened.ts for
// scripts/tests/connector-voice-view-opened-default.test.ts ONLY: the injected
// switch read. getStyleOpened() returns what the test set on
// globalThis.__viewOpenedStub.value and counts each call (no database).
export async function getStyleOpened() {
  const s = globalThis.__viewOpenedStub;
  if (!s) throw new Error("style-opened stub not set up");
  s.calls += 1;
  return s.value;
}
