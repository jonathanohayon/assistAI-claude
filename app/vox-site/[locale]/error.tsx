"use client";

import { VoxStatusFrame } from "@/components/vox/BodyChrome";
import { VoxError } from "@/components/vox/StatusPage";

// Task G: an error thrown by a vox page, inside the vox shell (this
// segment's root layout stays). The error itself is never shown: no
// message, no digest; only a retry (Next 16's unstable_retry).
// A /compte PAGE error stays in the shell (compte/error.tsx); a failing /compte LAYOUT lands here
// with no shell around it: VoxStatusFrame then draws the public header, main and footer.
export default function VoxErrorPage({ unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  return (
    <VoxStatusFrame>
      <VoxError retry={unstable_retry} />
    </VoxStatusFrame>
  );
}
