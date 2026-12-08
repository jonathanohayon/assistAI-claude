import { legalMetadata } from "../indexed-metadata";
import { legalPage } from "../legal-page";

// V11: the vox legal page "terms" (footer). Text from content/vox-legal.ts; placeholder until supplied.
export const generateMetadata = legalMetadata("terms");
export default legalPage("terms");
