import { legalMetadata } from "../indexed-metadata";
import { legalPage } from "../legal-page";

// V11: the vox legal page "legal" (footer). Text from content/vox-legal.ts; placeholder until supplied.
export const generateMetadata = legalMetadata("legal");
export default legalPage("legal");
