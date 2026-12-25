// The ONE order of a site's voices on its pages: feminine, masculine, feminine… so two per row put the feminine
// voices on the left and the masculine ones on the right. Each kind keeps the order it came in; when one runs out,
// the other goes on. Used by the voice cards here and by vox's set-up (components/vox/voices.ts). Pure.
export function pairVoices<V>(voices: readonly V[], isFemale: (v: V) => boolean): V[] {
  const f = voices.filter((v) => isFemale(v));
  const m = voices.filter((v) => !isFemale(v));
  const out: V[] = [];
  for (let i = 0; i < Math.max(f.length, m.length); i++) {
    if (i < f.length) out.push(f[i]);
    if (i < m.length) out.push(m[i]);
  }
  return out;
}
