function escapeForQuotedHeaderValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Leading whitespace plus optional markdown list marker (-, *, +, or 1.) */
const DOC_HEADER_LINE_PREFIX = String.raw`^(\s*(?:[-*+]\s+|\d+\.\s+)?)`;

/**
 * Fills empty Author / Date / Version cells or colon lines in Document Header (s1) for display only.
 * Matches Step 3 structuring view behavior so preview/lock step shows the same header as structuring.
 */
export function applyDocumentHeaderUiDefaults(content: string, authorDisplay: string, projectDate?: string | Date | null): string {
  if (!content?.trim()) return content;
  const dateObj = projectDate ? new Date(projectDate) : new Date();
  const today = dateObj.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const quotedAuthor = `"${escapeForQuotedHeaderValue(authorDisplay)}"`;
  const quotedDate = `"${escapeForQuotedHeaderValue(today)}"`;
  const quotedVersion = `"v1"`;

  return content
    .split('\n')
    .map((line) => {
      const pipeRe =
        /^(\s*\|\s*)((?:\*\*)?)(Author|Date|Version)((?:\*\*)?)(\s*\|\s*)([^|]*?)(\s*\|\s*)$/i;
      const mPipe = line.match(pipeRe);
      if (mPipe) {
        const [, lead, oStar, field, cStar, mid, , tail] = mPipe;
        if (/^author$/i.test(field)) {
          return `${lead}${oStar}${field}${cStar}${mid}${quotedAuthor}${tail}`;
        }
        if (/^date$/i.test(field)) {
          return `${lead}${oStar}${field}${cStar}${mid}${quotedDate}${tail}`;
        }
        if (/^version$/i.test(field)) {
          return `${lead}${oStar}${field}${cStar}${mid}${quotedVersion}${tail}`;
        }
      }

      const authorRe = new RegExp(
        `${DOC_HEADER_LINE_PREFIX}(\\*\\*)?Author(\\*\\*)?\\s*:\\s*(.*)$`,
        'i'
      );
      const mAuthor = line.match(authorRe);
      if (mAuthor) {
        const indent = mAuthor[1];
        const open = mAuthor[2] ?? '';
        const close = mAuthor[3] ?? '';
        return `${indent}${open}Author${close}: ${quotedAuthor}`;
      }

      const dateRe = new RegExp(
        `${DOC_HEADER_LINE_PREFIX}(\\*\\*)?Date(\\*\\*)?\\s*:\\s*(.*)$`,
        'i'
      );
      const mDate = line.match(dateRe);
      if (mDate) {
        const indent = mDate[1];
        const open = mDate[2] ?? '';
        const close = mDate[3] ?? '';
        return `${indent}${open}Date${close}: ${quotedDate}`;
      }

      const versionRe = new RegExp(
        `${DOC_HEADER_LINE_PREFIX}(\\*\\*)?Version(\\*\\*)?\\s*:\\s*(.*)$`,
        'i'
      );
      const mVer = line.match(versionRe);
      if (mVer) {
        const indent = mVer[1];
        const open = mVer[2] ?? '';
        const close = mVer[3] ?? '';
        return `${indent}${open}Version${close}: ${quotedVersion}`;
      }

      return line;
    })
    .join('\n');
}
