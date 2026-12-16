import { VoxAccountNotFound } from "@/components/vox/AccountStatusPage";

// Every 404 of the customer space (an agent or a call that is not the account's, a foreign
// ?agent= in the wizard): this segment's not-found renders INSIDE compte/layout.tsx, so inside
// the app shell (the rail, the account block, the drawer). Without it the 404 bubbled to the vox
// root boundary, below the /compte layout: no shell, and no public header either (BodyChrome
// draws none on a /compte route). A notFound() from the /compte layout itself still goes there.
export default function VoxAccountNotFoundPage() {
  return <VoxAccountNotFound />;
}
