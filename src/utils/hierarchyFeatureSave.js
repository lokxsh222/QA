import { parseGherkin } from './parseGherkin';

/**
 * Update one feature file's content (and parsed tree) inside bulkHierarchy for a story.
 */
export function applyFeatureSaveToHierarchy(hierarchy, storyKey, resolvedFileName, content, parse = parseGherkin) {
  const parsed = parse(content);
  return (hierarchy || []).map((epic) => ({
    ...epic,
    stories: (epic.stories || []).map((s) => {
      const sk = s.storyId || s.key;
      if (String(sk) !== String(storyKey)) return s;
      const nextFeatures = (s.features || []).map((f) => {
        const fn = (f.fileName || f.file_name || '').trim();
        if (fn !== String(resolvedFileName).trim()) return f;
        return { ...f, fileName: resolvedFileName, content, parsedFeatures: parsed };
      });
      return { ...s, features: nextFeatures };
    }),
  }));
}

/**
 * Rebuild the flat features list used by FeaturesHierarchy (matches App orchestrate mapping).
 */
export function flattenFeaturesFromHierarchy(bulkHierarchy) {
  const out = [];
  for (const epic of bulkHierarchy || []) {
    for (const story of epic.stories || []) {
      for (const fe of story.features || []) {
        const fileName = fe.fileName || fe.file_name || '';
        const parsed = fe.parsedFeatures || [];
        for (const pf of parsed) {
          out.push({ ...pf, fileName });
        }
      }
    }
  }
  return out;
}
