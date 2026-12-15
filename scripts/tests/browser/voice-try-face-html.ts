// #669 captures (suite 93, --captures only): the server render of the try
// card's voice row in ONE face (components/vox/VoiceTry.tsx VoiceTryView, the
// same component the page mounts), for the faces a browser cannot reach
// without a real room: live (its timer, the last seconds), ended (+ « il
// vous reste un essai ») and the two connection errors. The capture swaps the
// page's row for this markup (the page's own CSS draws it); nothing is
// clicked afterwards. Mock values only (scripts/tests/fixtures/voice-try-faces.ts).
// The messages: the public scope WITH the gated voice copy (#692), as the page nests it when the gate is on.
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { voxClientMessages } from "../../../components/vox/client-messages";
import { VoiceTryView } from "../../../components/vox/VoiceTry";
import { VoxIntlProvider } from "../../../components/vox/VoxIntlProvider";
import { VOICE_TRY_FACES } from "../fixtures/voice-try-faces";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;

export type VoiceTryFaceName = keyof typeof VOICE_TRY_FACES;

export function voiceTryFaceHtml(locale: "fr" | "en", name: VoiceTryFaceName, signupHref: string): string {
  const f = VOICE_TRY_FACES[name];
  return renderToStaticMarkup(
    h(
      VoxIntlProvider,
      { locale, timeZone: "UTC", messages: voxClientMessages(locale, "public", { voiceTry: true }) },
      h(VoiceTryView, { face: f.face, remaining: f.remaining ?? null, signupHref, onStart() {}, onStop() {} }),
    ),
  );
}
