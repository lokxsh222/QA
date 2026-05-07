/**
 * Port of QA-Agent-Backend/app/gherkin_feature_sanity.py — validate_feature_content.
 * Keep patterns in sync with _STEP_PATTERNS and validation rules there.
 */

const STEP_PATTERNS = [
  /^Given the request method is "(GET|POST|PUT|PATCH|DELETE)"$/,
  /^And the request method is "(GET|POST|PUT|PATCH|DELETE)"$/,
  /^And the request endpoint is "[^"]+"$/,
  /^Given the request endpoint is "[^"]+"$/,
  /^And the endpoint template variables are:$/,
  /^Given the endpoint template variables are:$/,
  /^And the request query parameters are:$/,
  /^Given the request query parameters are:$/,
  /^And the request JSON body is:$/,
  /^Given the request JSON body is:$/,
  /^And the request body is empty$/,
  /^Given the request body is empty$/,
  /^When the request is sent$/,
  /^Then the response status code should be \d{3}$/,
  /^And the response status code should be \d{3}$/,
  /^Then the response should be valid JSON$/,
  /^And the response should be valid JSON$/,
  /^Then the response JSON at "[^"]+" should exist$/,
  /^And the response JSON at "[^"]+" should exist$/,
  /^Then the response JSON at "[^"]+" should equal:$/,
  /^And the response JSON at "[^"]+" should equal:$/,
];

const DOCSTRING_OPENERS_SKIP = new Set([
  'Given the endpoint template variables are:',
  'And the endpoint template variables are:',
  'Given the request query parameters are:',
  'And the request query parameters are:',
  'Given the request JSON body is:',
  'And the request JSON body is:',
  'Then the response JSON at "<PATH>" should equal:',
  'And the response JSON at "<PATH>" should equal:',
]);

function isStepLine(text) {
  return (
    text.startsWith('Given ') ||
    text.startsWith('When ') ||
    text.startsWith('Then ') ||
    text.startsWith('And ')
  );
}

function matchStepLine(text) {
  return STEP_PATTERNS.some((re) => re.test(text));
}

function leadingSpaceCount(line) {
  if (!line) return 0;
  let n = 0;
  for (const ch of line) {
    if (ch === ' ' || ch === '\t') n += 1;
    else break;
  }
  return n;
}

function stepOpensDocstringBlock(st) {
  if (!/^(Given|And|When|Then) /.test(st)) return false;
  return st.endsWith(' are:') || st.endsWith('equal:') || (st.endsWith('is:') && st.includes('JSON body'));
}

function validateDocstringBlockIndents(lines) {
  const errors = [];
  const n = lines.length;
  let i = 0;
  while (i < n - 1) {
    const st = lines[i].trim();
    if (stepOpensDocstringBlock(st) && i + 1 < n && lines[i + 1].trim() === '"""') {
      const openLead = leadingSpaceCount(lines[i + 1]);
      const minInner = openLead + 2;
      let j = i + 2;
      while (j < n && lines[j].trim() !== '"""') {
        if (lines[j].trim() && leadingSpaceCount(lines[j]) < minInner) {
          errors.push(
            `Line ${j + 1}: docstring line must be indented with at least ${minInner} leading spaces`
          );
        }
        j += 1;
      }
    }
    i += 1;
  }
  return errors;
}

/**
 * @param {string} content
 * @returns {string[]} error messages (empty if valid)
 */
export function validateFeatureFrameworkSteps(content) {
  const errors = [];
  const lines = content.split('\n');
  const n = lines.length;
  for (let i = 0; i < n; i += 1) {
    const idx = i + 1;
    const text = lines[i].trim();
    if (isStepLine(text) && !matchStepLine(text)) {
      errors.push(`Line ${idx}: invalid step line: ${text}`);
    }
    if (DOCSTRING_OPENERS_SKIP.has(text)) {
      continue;
    }
    if (stepOpensDocstringBlock(text) && idx < n) {
      if (lines[i + 1].trim() !== '"""') {
        errors.push(
          `Line ${idx}: docstring block must start with triple-quoted string opener on the next line`
        );
      }
    }
  }
  errors.push(...validateDocstringBlockIndents(lines));
  return errors;
}

const USER_GUIDE = `Only the framework’s built-in steps are allowed, for example:
  Given the request method is "GET"
  Given the request endpoint is "/api/…"
  When the request is sent
  Then the response status code should be 200
Use "And" to continue a Given/When/Then block. Do not use free text or alternate wording (e.g. "HTTP method" instead of "the request method").`;

/**
 * @returns {{ ok: true } | { ok: false, errors: string[], userMessage: string }}
 */
export function validateGherkinForWorkspace(content) {
  const errors = validateFeatureFrameworkSteps(content);
  if (errors.length === 0) {
    return { ok: true };
  }
  const top =
    'This file was not saved. The test runner only accepts predefined step phrases (see project Behave steps).\n\n';
  const body = errors.slice(0, 15).join('\n');
  const more = errors.length > 15 ? `\n… and ${errors.length - 15} more issue(s).` : '';
  return {
    ok: false,
    errors,
    userMessage: `${top}${body}${more}\n\n${USER_GUIDE}`,
  };
}
