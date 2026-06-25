/** True when step 1 Application type is Web App or Mobile App (not API). */
export function isWebAppApplicationType(applicationType: string): boolean {
  return (applicationType || '').trim().toLowerCase() !== 'api';
}
