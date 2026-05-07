const MAX_CHARS = 2 * 1024 * 1024;

/**
 * Client-side checks before PUT — mirrors backend basics (Feature line, size).
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function validateGherkinDraft(content) {
  if (content == null || typeof content !== 'string') {
    return { ok: false, message: 'Content is missing.' };
  }
  if (content.length > MAX_CHARS) {
    return { ok: false, message: `Content exceeds maximum length (${MAX_CHARS} characters).` };
  }
  if (/\x00/.test(content)) {
    return { ok: false, message: 'Content contains invalid null bytes.' };
  }
  const lines = content.split('\n');
  const hasFeature = lines.some((line) => line.trim().startsWith('Feature:'));
  if (!hasFeature) {
    return { ok: false, message: 'Gherkin must include a line starting with "Feature:".' };
  }
  return { ok: true };
}
