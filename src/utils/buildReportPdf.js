import { jsPDF } from 'jspdf';
import { getBehaveFeatureList } from './behaveReport';

function normalizeStatus(status) {
  if (!status || typeof status !== 'string') return 'unknown';
  const normalized = status.toLowerCase();
  if (['passed', 'failed', 'skipped'].includes(normalized)) return normalized;
  return 'unknown';
}

function buildScenarioStatusMap(reportData) {
  const map = {};
  if (!Array.isArray(reportData)) return map;
  reportData.forEach((feature) => {
    (feature.elements || []).forEach((scenario) => {
      if (!scenario || !scenario.name || map[scenario.name]) return;
      map[scenario.name] = {
        status: normalizeStatus(scenario.status),
        steps: Array.isArray(scenario.steps) ? scenario.steps : []
      };
    });
  });
  return map;
}

function countByStatus(items, getStatus) {
  const counts = { passed: 0, failed: 0, skipped: 0, unknown: 0 };
  items.forEach((item) => {
    const status = normalizeStatus(getStatus(item));
    counts[status] += 1;
  });
  return counts;
}

function ensureSpace(doc, y, needed, margin) {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (y + needed > pageHeight - margin) {
    doc.addPage();
    return margin;
  }
  return y;
}

function addWrappedText(doc, text, x, y, maxWidth, lineHeight) {
  const lines = doc.splitTextToSize(text, maxWidth);
  doc.text(lines, x, y);
  return y + lines.length * lineHeight;
}

function addSectionTitle(doc, title, y, margin, width) {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  const nextY = addWrappedText(doc, title, margin, y, width, 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  return nextY + 2;
}

function summarizeReport(reportData) {
  const features = getBehaveFeatureList(reportData);
  const featureStatuses = features.map((feature) => {
    if (feature && feature.status) return normalizeStatus(feature.status);
    const scenarios = Array.isArray(feature?.elements) ? feature.elements : [];
    if (scenarios.some((scenario) => normalizeStatus(scenario.status) === 'failed')) return 'failed';
    if (scenarios.some((scenario) => normalizeStatus(scenario.status) === 'skipped')) return 'skipped';
    if (scenarios.length > 0 && scenarios.every((scenario) => normalizeStatus(scenario.status) === 'passed')) return 'passed';
    return 'unknown';
  });

  const scenarios = features.flatMap((feature) => (Array.isArray(feature?.elements) ? feature.elements : []));
  const steps = scenarios.flatMap((scenario) => (Array.isArray(scenario?.steps) ? scenario.steps : []));

  return {
    totalFeatures: features.length,
    totalScenarios: scenarios.length,
    totalSteps: steps.length,
    featureCounts: countByStatus(featureStatuses, (status) => status),
    scenarioCounts: countByStatus(scenarios, (scenario) => scenario?.status),
    stepCounts: countByStatus(steps, (step) => step?.result?.status)
  };
}

export default function buildReportPdf({
  jiraIssueKey,
  jiraSummary,
  jiraDescription,
  jiraBaseUrl,
  reportData,
  features,
  uploadStatus
}) {
  const doc = new jsPDF();
  const margin = 16;
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - margin * 2;
  let y = margin;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  y = addWrappedText(doc, 'QA Test Run Report', margin, y, contentWidth, 9);
  y += 4;

  y = addSectionTitle(doc, 'Jira Ticket Information', y, margin, contentWidth);
  const jiraTitle = jiraSummary || '(No summary provided)';
  const jiraDesc = jiraDescription || '(No description provided)';
  y = ensureSpace(doc, y, 24, margin);
  y = addWrappedText(doc, `Ticket Key: ${jiraIssueKey || '(Not provided)'}`, margin, y, contentWidth, 6);
  y = addWrappedText(doc, `Title: ${jiraTitle}`, margin, y, contentWidth, 6);
  y = addWrappedText(doc, 'Summary:', margin, y + 2, contentWidth, 6);
  y = addWrappedText(doc, jiraTitle, margin + 6, y, contentWidth - 6, 6);
  y = addWrappedText(doc, 'Description:', margin, y + 2, contentWidth, 6);
  y = addWrappedText(doc, jiraDesc, margin + 6, y, contentWidth - 6, 6);
  y += 4;

  y = ensureSpace(doc, y, 20, margin);
  y = addSectionTitle(doc, 'Test Run Summary', y, margin, contentWidth);

  const summary = summarizeReport(reportData);
  const totalFeatures = typeof features?.length === 'number' ? features.length : summary.totalFeatures;
  y = addWrappedText(doc, `Features created: ${totalFeatures}`, margin, y, contentWidth, 6);
  y = addWrappedText(
    doc,
    `Features status - Passed: ${summary.featureCounts.passed}, Failed: ${summary.featureCounts.failed}, Skipped: ${summary.featureCounts.skipped}, Unknown: ${summary.featureCounts.unknown}`,
    margin,
    y,
    contentWidth,
    6
  );
  y = addWrappedText(
    doc,
    `Scenarios status - Passed: ${summary.scenarioCounts.passed}, Failed: ${summary.scenarioCounts.failed}, Skipped: ${summary.scenarioCounts.skipped}, Unknown: ${summary.scenarioCounts.unknown}`,
    margin,
    y,
    contentWidth,
    6
  );
  y = addWrappedText(
    doc,
    `Steps status - Passed: ${summary.stepCounts.passed}, Failed: ${summary.stepCounts.failed}, Skipped: ${summary.stepCounts.skipped}, Unknown: ${summary.stepCounts.unknown}`,
    margin,
    y,
    contentWidth,
    6
  );
  y += 4;

  y = ensureSpace(doc, y, 20, margin);
  y = addSectionTitle(doc, 'Jira Publication', y, margin, contentWidth);
  if (uploadStatus?.type === 'success' && uploadStatus?.details) {
    const testKey = uploadStatus.details.test_execution_key || '(Not provided)';
    const baseUrl = jiraBaseUrl ? jiraBaseUrl.replace(/\/$/, '') : '';
    const testLink = baseUrl && testKey !== '(Not provided)'
      ? `${baseUrl}/browse/${testKey}`
      : '(Jira base URL not available)';
    y = addWrappedText(doc, `Test execution key: ${testKey}`, margin, y, contentWidth, 6);
    y = addWrappedText(doc, `Link: ${testLink}`, margin, y, contentWidth, 6);
  } else {
    y = addWrappedText(doc, 'Tests have not been published to Jira yet.', margin, y, contentWidth, 6);
  }
  y += 4;

  y = ensureSpace(doc, y, 20, margin);
  y = addSectionTitle(doc, 'Scenario Details', y, margin, contentWidth);

  const scenarioStatusMap = buildScenarioStatusMap(reportData);
  (features || []).forEach((feature) => {
    const featureName = feature?.name || 'Unnamed Feature';
    y = ensureSpace(doc, y, 16, margin);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    y = addWrappedText(doc, featureName, margin, y, contentWidth, 6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);

    (feature?.scenarios || []).forEach((scenario) => {
      const report = scenarioStatusMap[scenario?.name] || { status: 'unknown', steps: [] };
      y = ensureSpace(doc, y, 14, margin);
      y = addWrappedText(
        doc,
        `Scenario: ${scenario?.name || 'Unnamed Scenario'} (${report.status})`,
        margin + 4,
        y,
        contentWidth - 4,
        6
      );

      (scenario?.steps || []).forEach((step, index) => {
        const stepResult = report.steps[index];
        const stepStatus = normalizeStatus(stepResult?.result?.status);
        y = ensureSpace(doc, y, 12, margin);
        y = addWrappedText(
          doc,
          `- ${step?.text || 'Step'} [${stepStatus}]`,
          margin + 8,
          y,
          contentWidth - 8,
          6
        );
      });
      y += 2;
    });
    y += 2;
  });

  doc.save('qa-test-report.pdf');
}
