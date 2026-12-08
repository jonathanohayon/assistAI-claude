// The server switch of M3 (the developer picks the ENGINE of an agent, vox
// only). Env VOX_ENGINE_CHOICE:
//   unset / anything but "on" = OFF (the default): every « Voix et style »
//     view, save and call payload is byte-identical to before M3 (no
//     engineChoice / byOption / served in a view, a body carrying
//     engineOption → 400 invalid_body, the « one engine per account » copy);
//   "on" (any case, trimmed): the vox view carries the engine choice, the
//     save accepts engineOption, the per-agent engine copy is shown.
// ONE reader, read at REQUEST time (never captured at module load), the way
// VOX_MIC_TEST is read (lib/live-test/voice-test.ts voxMicTestEnabled). Every
// server path and the FE mount import THIS function, never a copy. Zero
// imports (safe from any server component).
export function voxEngineChoiceEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.VOX_ENGINE_CHOICE ?? "").trim().toLowerCase() === "on";
}
