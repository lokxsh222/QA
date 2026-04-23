/**
 * Extracts unique (method, path) endpoint pairs from parsed Gherkin feature files.
 * Matches steps like "the request method is \"POST\"" and "the request endpoint is \"/api/convert\""
 * @param {Array} featureFiles - Array of { parsedFeatures, content }
 * @returns {Array<{method: string, path: string}>} Sorted list of unique endpoints
 */
function extractEndpointsFromFeatures(featureFiles) {
  const seen = new Set();
  const endpoints = [];

  const featureList = Array.isArray(featureFiles) ? featureFiles : [];
  for (const featureFile of featureList) {
    const parsedFeatures = featureFile?.parsedFeatures || featureFile?.parsed || [];
    for (const feature of parsedFeatures) {
      const scenarios = feature?.scenarios || [];
      for (const scenario of scenarios) {
        let method = null;
        for (const step of scenario?.steps || []) {
          const text = step?.text || '';
          const methodMatch = text.match(/the request method is\s+"([^"]+)"/i);
          const endpointMatch = text.match(/the request endpoint is\s+"([^"]+)"/i);
          if (methodMatch) method = methodMatch[1].toUpperCase();
          if (endpointMatch) {
            const path = endpointMatch[1];
            const m = method || 'GET'; // fallback if endpoint appears before method
            const key = `${m} ${path}`;
            if (!seen.has(key)) {
              seen.add(key);
              endpoints.push({ method: m, path });
            }
          }
        }
      }
    }
  }

  return endpoints.sort((a, b) => {
    const cmp = (a.path || '').localeCompare(b.path || '');
    return cmp !== 0 ? cmp : (a.method || '').localeCompare(b.method || '');
  });
}

export default extractEndpointsFromFeatures;
