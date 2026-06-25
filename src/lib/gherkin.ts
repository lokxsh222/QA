/**
 * Parse Behave-style Gherkin text into a lightweight AST (ported from QA-Agent-Frontend).
 */

export interface GherkinStep {
  text: string;
  table?: string[];
  docstring?: string;
}

export interface GherkinScenario {
  name: string;
  /** Behave/Gherkin tags for this scenario (each entry includes `@`, e.g. `@smoke`). */
  tags?: string[];
  steps: GherkinStep[];
}

export interface GherkinFeature {
  name: string;
  scenarios: GherkinScenario[];
}

export function parseGherkin(content: string): GherkinFeature[] {
  const lines = content.split('\n');
  const features: GherkinFeature[] = [];
  let currentFeature: GherkinFeature | null = null;
  let currentScenario: GherkinScenario | null = null;
  let lastStep: GherkinStep | null = null;
  let insideTable = false;
  let currentTable: string[] = [];
  let insideDocstring = false;
  let docstringDelimiter: string | null = null;
  let docstringLines: string[] = [];
  /** Tags collected from consecutive `@…` lines immediately before the next Scenario. */
  let pendingScenarioTags: string[] = [];

  /** True when the whole line is only whitespace-separated Gherkin tags. */
  const isTagOnlyLine = (t: string): boolean => {
    if (!t || t.startsWith('#')) return false;
    const parts = t.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return false;
    return parts.every((p) => /^@[^\s]+$/.test(p));
  };

  const parseTagsOnLine = (t: string): string[] =>
    t
      .split(/\s+/)
      .map((x) => x.trim())
      .filter((x) => /^@[^\s]+$/.test(x));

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
      pendingScenarioTags = [];
      currentFeature = {
        name: trimmed.replace('Feature:', '').trim(),
        scenarios: [],
      };
      features.push(currentFeature);
      currentScenario = null;
      lastStep = null;
      insideTable = false;
      currentTable = [];
      return;
    }
    if (isTagOnlyLine(trimmed)) {
      pendingScenarioTags.push(...parseTagsOnLine(trimmed));
      return;
    }
    if (trimmed.startsWith('Scenario:') || trimmed.startsWith('Scenario Outline:')) {
      if (!currentFeature) return;
      const tagSnapshot = [...new Set(pendingScenarioTags)];
      pendingScenarioTags = [];
      currentScenario = {
        name: trimmed.replace('Scenario:', '').replace('Scenario Outline:', '').trim(),
        steps: [],
        ...(tagSnapshot.length ? { tags: tagSnapshot } : {}),
      };
      currentFeature.scenarios.push(currentScenario);
      lastStep = null;
      insideTable = false;
      currentTable = [];
      return;
    }
    if (/^(Given|When|Then|And|But)\b/.test(trimmed)) {
      if (currentScenario) {
        const stepObj: GherkinStep = { text: trimmed };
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

/** Serialize scenario steps (with docstrings/tables) for API payloads (e.g. AI Edit). */
export function serializeStepsToGherkin(steps: GherkinStep[]): string {
  if (!Array.isArray(steps) || steps.length === 0) return '';
  const lines: string[] = [];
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
  return lines.join('\n');
}

export function serializeGherkin(features: GherkinFeature[]): string {
  if (!Array.isArray(features) || features.length === 0) return '';

  const blocks: string[] = [];
  for (const feature of features) {
    const lines: string[] = [];
    lines.push(`Feature: ${(feature && feature.name) || ''}`);
    const scenarios = (feature && feature.scenarios) || [];
    for (const sc of scenarios) {
      lines.push('');
      const tgs = ((sc && sc.tags) || []).filter((x) => typeof x === 'string' && /^@[^\s]+$/.test(x.trim()));
      if (tgs.length) {
        lines.push(`${SCENARIO_INDENT}${tgs.join(' ')}`);
      }
      lines.push(`${SCENARIO_INDENT}Scenario: ${(sc && sc.name) || ''}`);
      const stepBody = serializeStepsToGherkin((sc && sc.steps) || []);
      if (stepBody) {
        for (const line of stepBody.split('\n')) {
          lines.push(line);
        }
      }
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

/** Display-only: one scenario plus indented steps (no Feature wrapper). */
export function formatScenarioFragmentDisplay(scenario: GherkinScenario): string {
  const lines: string[] = [];
  const tgs = ((scenario && scenario.tags) || []).filter((x) => typeof x === 'string' && /^@[^\s]+$/.test(x.trim()));
  if (tgs.length) {
    lines.push(tgs.join(' '));
  }
  lines.push(`Scenario: ${((scenario && scenario.name) || '').trim()}`);
  for (const step of (scenario && scenario.steps) || []) {
    lines.push(`${STEP_INDENT}${(step.text || '').trimEnd()}`);
    if (step.table && step.table.length > 0) {
      for (const row of step.table) {
        lines.push(`${TABLE_INDENT}${row}`);
      }
    }
    if (step.docstring) {
      lines.push(`${DOC_OPEN_INDENT}"""`);
      for (const dl of String(step.docstring).split('\n')) {
        lines.push(`${DOC_BODY_INDENT}${dl}`);
      }
      lines.push(`${DOC_OPEN_INDENT}"""`);
    }
  }
  return lines.join('\n');
}

/** Improve readability when steps are concatenated without newlines (e.g. `...objectGiven`). */
export function loosenGluedGherkinDisplay(text: string): string {
  let t = text.trim();
  if (!t) return t;
  t = t.replace(/(?<=\S)(Given|When|Then|And|But)(\s)/gi, '\n$1$2');
  t = t.replace(/(?<!\n)\bScenario:\s*/gi, '\nScenario: ');
  return t.replace(/^\n+/, '').trimEnd();
}

/**
 * Parse an edited fragment into a scenario. Wrapper adds `Feature:` when absent.
 */
export function parseScenarioFragment(
  text: string
): { ok: true; scenario: GherkinScenario } | { ok: false; message: string } {
  const raw = text.trim();
  if (!raw) return { ok: false, message: 'Scenario text is empty.' };
  const hasFeature = /^Feature:/im.test(raw);
  const hasScenario = /^Scenario:/im.test(raw) || /^Scenario Outline:/im.test(raw);
  const wrapped = hasFeature
    ? raw
    : hasScenario
      ? `Feature: ScenarioDraft\n\n${raw}`
      : `Feature: ScenarioDraft\n\nScenario: Edited scenario\n${raw}`;
  const feats = parseGherkin(wrapped);
  const f0 = feats[0];
  const sc0 = f0?.scenarios?.[0];
  if (!f0 || !sc0) {
    return { ok: false, message: 'Could not parse a Scenario with at least one step. Use Gherkin lines (Scenario:, Given/When/Then).' };
  }
  return { ok: true, scenario: sc0 };
}
