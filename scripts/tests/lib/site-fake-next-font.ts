// Fake "next/font/google" for site-render-harness.ts: each font returns the
// CSS variable it was given, so the rendered className is deterministic.
type FontOptions = { variable?: string };
const font = (name: string) => (o: FontOptions) => ({
  className: `font-${name}`,
  variable: o.variable ?? name,
  style: { fontFamily: name },
});

export const Inter = font("Inter");
export const Calistoga = font("Calistoga");
export const Heebo = font("Heebo");
