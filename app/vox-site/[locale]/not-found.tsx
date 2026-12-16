import { VoxStatusFrame } from "@/components/vox/BodyChrome";
import { VoxNotFound } from "@/components/vox/StatusPage";

// Task G: every 404 of the vox tree, inside the vox shell (this segment's
// root layout): an unknown vox path ([...rest]), a notFound() from a page
// (an agent id that is not the account's, a foreign ?agent= in the wizard).
// The layout's own requireVox() runs above this boundary: a request that is
// not on the vox site never reaches it (nor should it see a vox page).
// Known Next 16.4.6 behaviour (measured 04/12, reproduced in a vanilla app,
// reception's 404 too): a notFound() during the server render aborts SSR, so
// the server HTML is Next's empty `<html id="__next_error__">` shell (no lang,
// dir or data-site, empty body); the browser then renders this page in the vox
// layout from the inlined payload. Status 404 + noindex are correct. Accepted
// (VP): Suspense would make it a 200, global-not-found covers unmatched URLs only.
// A /compte page's 404 renders in the shell (compte/not-found.tsx); one from the /compte layout
// lands here with no shell: VoxStatusFrame draws the public chrome around it.
export default function VoxNotFoundPage() {
  return (
    <VoxStatusFrame>
      <VoxNotFound />
    </VoxStatusFrame>
  );
}
