import { VoxNotFound } from "@/components/vox/StatusPage";

// Task G: every 404 of the vox tree, inside the vox shell (this segment's
// root layout): an unknown vox path ([...rest]), a notFound() from a page
// (an agent id that is not the account's, a foreign ?agent= in the wizard).
// The layout's own requireVox() runs above this boundary: a request that is
// not on the vox site never reaches it (nor should it see a vox page).
export default function VoxNotFoundPage() {
  return <VoxNotFound />;
}
