// J3: the rules of the vox landing's three FLAGGED hero blocks. Import-free
// and pure: the server reader (app/vox-site/[locale]/hero-flags.ts) applies
// them to the environment; the tests apply them to fixtures.
//   tester  PUBLIC_AGENT_TEST (#525's switch, read by its own reader
//           publicAgentTestEnabled; nothing here)
//   listen  VOX_LISTEN_SAMPLE_URL: a SAME-ORIGIN path under /vox/ to an
//           audio file the app serves (lib/public-files.ts). The CSP has no
//           media-src, so audio falls back to default-src 'self': only a
//           same-origin file can play. Anything else = off.
//   demo    VOX_DEMO_NUMBER: an E.164 number (+ then 8 to 15 digits, no
//           spaces). Anything else = off.
// An invalid value is OFF, never a half-rendered block.

export const VOX_LISTEN_SAMPLE_ENV = "VOX_LISTEN_SAMPLE_URL";
export const VOX_DEMO_NUMBER_ENV = "VOX_DEMO_NUMBER";

/** /vox/<kebab-name>.<audio ext>: no host, no scheme, no query, no "..", no subfolder. */
export const VOX_LISTEN_SAMPLE_PATH = /^\/vox\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:mp3|m4a|ogg|opus|webm|wav)$/;

/** E.164: "+", a non-zero first digit, 8 to 15 digits in all. */
export const VOX_E164 = /^\+[1-9]\d{7,14}$/;

/** The sample's path when the value is a served same-origin /vox/ audio file; otherwise null. */
export function listenSamplePath(raw: string | undefined, isServedFile: (path: string) => boolean): string | null {
  const v = (raw ?? "").trim();
  if (!VOX_LISTEN_SAMPLE_PATH.test(v)) return null;
  return isServedFile(v) ? v : null;
}

/** The demo number when the value is E.164; otherwise null. */
export function demoNumber(raw: string | undefined): string | null {
  const v = (raw ?? "").trim();
  return VOX_E164.test(v) ? v : null;
}
