// The dashboard « wow » preview's site adapter for the ONE voice module (app/[locale]/dashboard-preview/wow/
// client.tsx, an admin-only mock page). Same data as reception (a local ClientVoice, no API, no save), so it reuses
// ./reception.ts and only states what VoiceBrick got there: `<VoiceBrick value onChange isAdmin={false} />`:
//   - isAdmin false (no presets, no admin fields), whoever looks at the page;
//   - no showPace → no pace; no liveTestLink → no mic test card (the page has no live test);
//   - no asUserId: the viewer's own developer mode (useDeveloperMode()), as VoiceBrick read it.
import { receptionCapabilities, type ReceptionSurface } from "./reception";

export const WOW_PREVIEW_SURFACE: ReceptionSurface = { showPace: false, micTest: false };

/** VoiceBrick's isAdmin on the preview: always false. */
export const WOW_PREVIEW_IS_ADMIN = false;

export function wowPreviewCapabilities(input: { developerMode: boolean }) {
  return receptionCapabilities({ isAdmin: WOW_PREVIEW_IS_ADMIN, developerMode: input.developerMode, showPace: WOW_PREVIEW_SURFACE.showPace, micTest: WOW_PREVIEW_SURFACE.micTest });
}
