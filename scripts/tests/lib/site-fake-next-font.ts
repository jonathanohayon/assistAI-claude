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
export const Archivo = font("Archivo");
export const IBM_Plex_Mono = font("IBM_Plex_Mono");
