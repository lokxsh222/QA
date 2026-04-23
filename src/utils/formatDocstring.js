/**
 * Format docstring content for display.
 * If content is valid JSON, pretty-print it; otherwise return as-is.
 * @param {string} docstring - Raw docstring content (e.g. from Gherkin step)
 * @returns {string|null} Formatted string for display, or null if empty
 */
function formatDocstringForDisplay(docstring) {
  if (!docstring || typeof docstring !== 'string') return null;
  const trimmed = docstring.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return trimmed;
  }
}

export default formatDocstringForDisplay;
