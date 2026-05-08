/**
 * Parse Behave-style Gherkin text into a lightweight AST (matches legacy App.jsx behavior).
 * @param {string} content
 * @returns {Array<{ name: string, scenarios: Array<{ name: string, steps: Array<{ text: string, table?: string[], docstring?: string }> }> }>}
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

const STEP_INDENT = '    ';
const SCENARIO_INDENT = '  ';
const TABLE_INDENT = '      ';
const DOC_OPEN_INDENT = '      ';
const DOC_BODY_INDENT = '        ';

/**
 * Serialize parsed features back to Gherkin text (single file may contain multiple Feature blocks).
 * @param {Array<{ name: string, scenarios: Array<{ name: string, steps: Array<{ text: string, table?: string[], docstring?: string }> }> }>} features
 * @returns {string}
 */
export function serializeGherkin(features) {
  if (!Array.isArray(features) || features.length === 0) return '';

  const blocks = [];
  for (const feature of features) {
    const lines = [];
    lines.push(`Feature: ${(feature && feature.name) || ''}`);
    const scenarios = (feature && feature.scenarios) || [];
    for (const sc of scenarios) {
      lines.push('');
      lines.push(`${SCENARIO_INDENT}Scenario: ${(sc && sc.name) || ''}`);
      const steps = (sc && sc.steps) || [];
      for (const step of steps) {
        lines.push(`${STEP_INDENT}${step.text || ''}`);
        if (step.table && step.table.length > 0) {
          for (const row of step.table) {
            lines.push(`${TABLE_INDENT}${row}`);
          }
        }
        if (step.docstring) {
          lines.push(`${DOC_OPEN_INDENT}"""`);
          const dslines = String(step.docstring).split('\n');
          for (const dl of dslines) {
            lines.push(`${DOC_BODY_INDENT}${dl}`);
          }
          lines.push(`${DOC_OPEN_INDENT}"""`);
        }
      }
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}
