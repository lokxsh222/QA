import React, { useMemo } from 'react';

/** Lines like "2. Goal" or "**3. Problem**" */
const SECTION_HEADER =
  /^\s*(?:\*\*)?(\d+)\.\s+(.+?)(?:\*\*)?\s*$/;

export type ParsedEpicSection = { headingLine: string; body: string };

/**
 * Split epic_definition into numbered sections when the decomposition template is used.
 * Returns null for legacy single-paragraph definitions.
 */
export function parseNumberedEpicSections(raw: string): ParsedEpicSection[] | null {
  const text = raw.replace(/\r\n/g, '\n').trim();
  if (!text) return null;

  const lines = text.split('\n');
  const sections: ParsedEpicSection[] = [];
  let currentHeader: string | null = null;
  let bodyBuf: string[] = [];

  const flush = () => {
    if (currentHeader !== null) {
      sections.push({ headingLine: currentHeader, body: bodyBuf.join('\n').trim() });
    }
    bodyBuf = [];
  };

  for (const line of lines) {
    const m = line.match(SECTION_HEADER);
    if (m) {
      flush();
      const title = m[2].replace(/\*\*/g, '').trim();
      currentHeader = `${m[1]}. ${title}`;
    } else if (currentHeader !== null) {
      bodyBuf.push(line);
    }
  }
  flush();

  if (sections.length === 0) return null;
  return sections;
}

export function EpicDefinitionDisplay({
  definition,
}: {
  definition: string;
}) {
  const parsed = useMemo(() => parseNumberedEpicSections(definition), [definition]);

  if (!definition?.trim()) return null;

  if (!parsed) {
    return (
      <div className="px-3 py-2 rounded-md bg-primary/5 border border-primary/10">
        <p className="text-xs font-semibold text-primary mb-1.5">Epic description</p>
        <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap">{definition}</p>
      </div>
    );
  }

  return (
    <div className="px-3 py-2 rounded-md bg-primary/5 border border-primary/10 space-y-3">
      {parsed.map((sec, i) => (
        <div key={`${sec.headingLine}-${i}`} className="border-b border-border/30 pb-3 last:border-0 last:pb-0">
          <div className="text-xs font-semibold text-primary tracking-tight">{sec.headingLine}</div>
          <div className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap mt-1.5">
            {sec.body || '—'}
          </div>
        </div>
      ))}
    </div>
  );
}
