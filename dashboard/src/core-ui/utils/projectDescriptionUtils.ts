/** Section headers appended to `project.description` on create (see Step1 handleStart). */
const ATTACHMENT_METADATA_HEADERS = [
  'Uploaded Documents:',
  'Screenshots:',
  'Reference Links:',
] as const;

function sliceUserDescription(description: string): string {
  let cutAt = description.length;
  for (const header of ATTACHMENT_METADATA_HEADERS) {
    const idx = description.indexOf(header);
    if (idx >= 0 && idx < cutAt) {
      cutAt = idx;
    }
  }
  return description.slice(0, cutAt);
}

/**
 * Returns only the user-authored description for validation / submit.
 * Strips auto-appended attachment lists that are stored in DB for agent context.
 */
export function stripAttachmentMetadataFromDescription(description: string | null | undefined): string {
  if (!description?.trim()) return '';
  return sliceUserDescription(description).trim();
}

/** Preserves spaces and line breaks while typing in the description field. */
export function userDescriptionInputValue(description: string | null | undefined): string {
  if (!description) return '';
  return sliceUserDescription(description);
}
