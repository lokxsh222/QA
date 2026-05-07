/**
 * Parse Behave Gherkin text into feature/scenario/step structures for UI preview.
 */

export function parseGherkin(content) {
  const lines = content.split('\n');
  const features = [];
  let currentFeature = null;
  let currentScenario = null;
  let lastStep = null;
  let insideTable = false;
  let currentTable = [];
  let insideDocstring = false;
  let docstringDelimiter = null;
  let docstringLines = [];

  lines.forEach((line) => {
    const trimmed = line.trim();
    if (insideDocstring) {
      if (trimmed === docstringDelimiter) {
        if (lastStep) {
          lastStep.docstring = docstringLines.join('\n').trim();
        }
        insideDocstring = false;
        docstringDelimiter = null;
        docstringLines = [];
      } else {
        docstringLines.push(line);
      }
      return;
    }
    if (lastStep && (trimmed === '"""' || trimmed === "'''")) {
      insideDocstring = true;
      docstringDelimiter = trimmed;
      docstringLines = [];
      return;
    }
    if (trimmed.startsWith('Feature:')) {
      currentFeature = {
        name: trimmed.replace('Feature:', '').trim(),
        scenarios: []
      };
      features.push(currentFeature);
      currentScenario = null;
      lastStep = null;
      insideTable = false;
      currentTable = [];
      return;
    }
    if (trimmed.startsWith('Scenario:') || trimmed.startsWith('Scenario Outline:')) {
      if (!currentFeature) return;
      currentScenario = {
        name: trimmed.replace('Scenario:', '').replace('Scenario Outline:', '').trim(),
        steps: []
      };
      currentFeature.scenarios.push(currentScenario);
      lastStep = null;
      insideTable = false;
      currentTable = [];
      return;
    }
    if (/^(Given|When|Then|And|But)\b/.test(trimmed)) {
      if (currentScenario) {
        const stepObj = { text: trimmed };
        currentScenario.steps.push(stepObj);
        lastStep = stepObj;
      }
      insideTable = false;
      currentTable = [];
    }
    if (/^\|.*\|$/.test(trimmed)) {
      insideTable = true;
      currentTable.push(trimmed);
      if (lastStep) {
        lastStep.table = currentTable.slice();
      }
      return;
    }
    if (insideTable && trimmed === '') {
      insideTable = false;
      currentTable = [];
    }
  });

  return features;
}
