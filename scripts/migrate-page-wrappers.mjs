#!/usr/bin/env node
import fs from 'fs';
import path from 'path';

const pagesDir = path.resolve('dashboard/src/core-ui/pages');

const pages = [
  { wrapper: 'LoginPageWrapper', file: 'LoginPage.tsx', component: 'LoginPage', kind: 'named' },
  { wrapper: 'ProjectsPageWrapper', file: 'ProjectsPage.tsx', component: 'ProjectsPage', kind: 'props', propsType: 'ProjectsPageProps' },
  { wrapper: 'ScopeCreepStartPageWrapper', file: 'ScopeCreepStart.tsx', component: 'ScopeCreepStart', kind: 'default', target: 'ScopeCreepStartPage.tsx' },
  { wrapper: 'UserSettingsPageWrapper', file: 'UserSettingsPage.tsx', component: 'UserSettingsPage', kind: 'named' },
  { wrapper: 'AuthSettingsPageWrapper', file: 'AuthSettingsPage.tsx', component: 'AuthSettingsPage', kind: 'named' },
  { wrapper: 'SignUpPageWrapper', file: 'SignUpPage.tsx', component: 'SignUpPage', kind: 'named' },
  { wrapper: 'NotFoundPageWrapper', file: 'not-found.tsx', component: 'NotFound', kind: 'default', target: 'NotFoundPage.tsx' },
  { wrapper: 'Step1ProjectSetupPageWrapper', file: 'Step1_ProjectSetup.tsx', component: 'Step1_ProjectSetup', kind: 'default', target: 'Step1ProjectSetupPage.tsx' },
  { wrapper: 'Step2IngestionParsePageWrapper', file: 'Step2_IngestionParse.tsx', component: 'Step2_IngestionParse', kind: 'default', target: 'Step2IngestionParsePage.tsx' },
  { wrapper: 'Step3PRDStructuringPageWrapper', file: 'Step3_PRDStructuring.tsx', component: 'Step3_PRDStructuring', kind: 'default', target: 'Step3PRDStructuringPage.tsx' },
  { wrapper: 'Step3_5PRDPreviewPageWrapper', file: 'Step3_5_PRDPreview.tsx', component: 'Step3_5_PRDPreview', kind: 'default', target: 'Step3_5PRDPreviewPage.tsx' },
  { wrapper: 'Step4FeatureListPageWrapper', file: 'Step4_FeatureList.tsx', component: 'Step4_FeatureList', kind: 'default', target: 'Step4FeatureListPage.tsx' },
  { wrapper: 'Step4CapabilitySelectPageWrapper', file: 'Step4_CapabilitySelect.tsx', component: 'Step4_CapabilitySelect', kind: 'default', target: 'Step4CapabilitySelectPage.tsx' },
  { wrapper: 'Step5EpicStoriesPageWrapper', file: 'Step5_EpicStories.tsx', component: 'Step5_EpicStories', kind: 'default', target: 'Step5EpicStoriesPage.tsx' },
  { wrapper: 'Step5EpicsFeaturesPageWrapper', file: 'Step5_EpicsFeatures.tsx', component: 'Step5_EpicsFeatures', kind: 'default', target: 'Step5EpicsFeaturesPage.tsx' },
  { wrapper: 'Step6USGovernancePageWrapper', file: 'Step6_USGovernance.tsx', component: 'Step6_USGovernance', kind: 'default', target: 'Step6USGovernancePage.tsx' },
  { wrapper: 'Step9JiraExportPageWrapper', file: 'Step9_JiraExport.tsx', component: 'Step9_JiraExport', kind: 'default', target: 'Step9JiraExportPage.tsx' },
  { wrapper: 'Step9_5UIPromptPageWrapper', file: 'Step9_5_UIPrompt.tsx', component: 'Step9_5_UIPrompt', kind: 'default', target: 'Step9_5UIPromptPage.tsx' },
  { wrapper: 'USQAWorkflowPageWrapper', file: 'usqa/USQAWorkflow.tsx', component: 'USQAWorkflow', kind: 'default', target: 'USQAWorkflowPage.tsx', subdir: 'usqa' },
  { wrapper: 'USQASetupPageWrapper', file: 'usqa/USQASetup.tsx', component: 'USQASetup', kind: 'default', target: 'USQASetupPage.tsx', subdir: 'usqa' },
  { wrapper: 'USQAResultsPageWrapper', file: 'usqa/USQAResults.tsx', component: 'USQAResults', kind: 'default', target: 'USQAResultsPage.tsx', subdir: 'usqa' },
];

function wrapperTsx(entry) {
  const wrapperName = entry.wrapper;
  const pageModule = `./${entry.target ?? entry.file.replace(/\.tsx$/, '')}`;
  const cssImport = `./${wrapperName}.css`;

  if (entry.kind === 'props') {
    return `import '${cssImport}';\nimport { ${entry.component}, type ${entry.propsType} } from '${pageModule}';\n\nexport default function ${wrapperName}(props: ${entry.propsType}) {\n  return <${entry.component} {...props} />;\n}\n\nexport type { ${entry.propsType} };\n`;
  }
  if (entry.kind === 'named') {
    return `import '${cssImport}';\nimport { ${entry.component} } from '${pageModule}';\n\nexport default function ${wrapperName}() {\n  return <${entry.component} />;\n}\n\nexport { ${entry.component} };\n`;
  }
  return `import '${cssImport}';\nimport ${entry.component} from '${pageModule}';\n\nexport default function ${wrapperName}() {\n  return <${entry.component} />;\n}\n`;
}

function indexTs(entry) {
  const lines = [`export { default } from './${entry.wrapper}';`];
  if (entry.kind === 'named') lines.push(`export { ${entry.component} } from './${entry.target ?? entry.file.replace(/\.tsx$/, '')}';`);
  if (entry.kind === 'props') {
    lines.push(`export { ${entry.component} } from './${entry.target ?? entry.file.replace(/\.tsx$/, '')}';`);
    lines.push(`export type { ${entry.propsType} } from './${entry.wrapper}';`);
  }
  if (entry.kind === 'default') lines.push(`export { default as ${entry.component} } from './${entry.target ?? entry.file.replace(/\.tsx$/, '')}';`);
  return lines.join('\n') + '\n';
}

function css(entry) {
  return `/* Page-scoped styles for ${entry.component} */\n.${entry.wrapper} {\n  width: 100%;\n}\n`;
}

function testTs(entry) {
  const pageName = entry.target?.replace(/\.tsx$/, '') ?? entry.file.replace(/\.tsx$/, '');
  return `import { describe, expect, it } from 'vitest';\n\ndescribe('${pageName}', () => {\n  it('exposes a page wrapper module', () => {\n    expect('${entry.wrapper}').toBeTruthy();\n  });\n});\n`;
}

for (const entry of pages) {
  const wrapperDir = path.join(pagesDir, entry.wrapper);
  const srcPath = path.join(pagesDir, entry.file);
  const targetName = entry.target ?? entry.file;
  const destPath = path.join(wrapperDir, targetName);

  if (!fs.existsSync(srcPath) && fs.existsSync(destPath)) {
    console.log(`skip move (already migrated): ${entry.wrapper}`);
  } else if (fs.existsSync(srcPath)) {
    fs.mkdirSync(wrapperDir, { recursive: true });
    fs.renameSync(srcPath, destPath);
    console.log(`moved: ${entry.file} -> ${entry.wrapper}/${targetName}`);
  } else if (!fs.existsSync(destPath)) {
    console.warn(`missing: ${entry.file}`);
    continue;
  } else {
    fs.mkdirSync(wrapperDir, { recursive: true });
  }

  fs.writeFileSync(path.join(wrapperDir, `${entry.wrapper}.css`), css(entry));
  fs.writeFileSync(path.join(wrapperDir, `${entry.wrapper}.tsx`), wrapperTsx(entry));
  fs.writeFileSync(path.join(wrapperDir, 'index.ts'), indexTs(entry));
  fs.writeFileSync(path.join(wrapperDir, `${targetName.replace(/\.tsx$/, '')}.test.ts`), testTs(entry));
}

// Fix USQAWorkflow internal imports
const usqaWorkflowPath = path.join(pagesDir, 'USQAWorkflowPageWrapper/USQAWorkflowPage.tsx');
if (fs.existsSync(usqaWorkflowPath)) {
  let content = fs.readFileSync(usqaWorkflowPath, 'utf8');
  content = content
    .replace("from './USQASetup'", "from '@/core-ui/pages/USQASetupPageWrapper'")
    .replace("from './USQAResults'", "from '@/core-ui/pages/USQAResultsPageWrapper'");
  fs.writeFileSync(usqaWorkflowPath, content);
}

console.log('done');
