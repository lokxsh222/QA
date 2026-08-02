/**
 * Find projects matching specific criteria for demo section
 * 1. Only PRD document (no repos)
 * 2. PRD document + repos
 * 3. Code with repo only
 */

import { db } from '../src/core/db';
import { projects } from '@shared/schema';
import { eq, and, isNotNull, isNull, sql } from 'drizzle-orm';

async function findDemoProjects() {
  console.log('🔍 Searching for demo projects...\n');

  try {
    if (!db) {
      throw new Error('Database not available');
    }

    // Get all completed & published projects (not scope creep)
    const allProjects = await db
      .select()
      .from(projects)
      .where(
        and(
          isNotNull(projects.projectPublished),
          eq(projects.isScopeCreepSession, 0)
        )
      )
      .orderBy(sql`${projects.projectCreatedAt} DESC`);

    console.log(`Found ${allProjects.length} completed & published projects\n`);

    // Category 1: Only PRD document (no repos)
    const prdOnlyProjects = allProjects.filter(p => {
      const hasCodeWorkspace = p.codeWorkspace && 
        ((p.codeWorkspace as any).repos?.length > 0 || (p.codeWorkspace as any).repoUrl);
      return !hasCodeWorkspace;
    });

    console.log('📄 Category 1: Only PRD document (no repos)');
    console.log(`   Found ${prdOnlyProjects.length} projects`);
    if (prdOnlyProjects.length > 0) {
      prdOnlyProjects.slice(0, 3).forEach(p => {
        console.log(`   - ${p.projectName} (${p.projectId})`);
      });
    }
    console.log('');

    // Category 2: PRD document + repos
    const prdWithReposProjects = allProjects.filter(p => {
      const codeWorkspace = p.codeWorkspace as any;
      const hasRepos = codeWorkspace && 
        (codeWorkspace.repos?.length > 0 || codeWorkspace.repoUrl);
      const hasPrd = p.hldContent && Array.isArray(p.hldContent) && p.hldContent.length > 0;
      return hasRepos && hasPrd;
    });

    console.log('📄🗂️ Category 2: PRD document + repos');
    console.log(`   Found ${prdWithReposProjects.length} projects`);
    if (prdWithReposProjects.length > 0) {
      prdWithReposProjects.slice(0, 3).forEach(p => {
        console.log(`   - ${p.projectName} (${p.projectId})`);
      });
    }
    console.log('');

    // Category 3: Code with repo only (no PRD or minimal PRD)
    const codeOnlyProjects = allProjects.filter(p => {
      const codeWorkspace = p.codeWorkspace as any;
      const hasRepos = codeWorkspace && 
        (codeWorkspace.repos?.length > 0 || codeWorkspace.repoUrl);
      const hasPrd = p.hldContent && Array.isArray(p.hldContent) && p.hldContent.length > 0;
      return hasRepos && !hasPrd;
    });

    console.log('💻 Category 3: Code with repo only');
    console.log(`   Found ${codeOnlyProjects.length} projects`);
    if (codeOnlyProjects.length > 0) {
      codeOnlyProjects.slice(0, 3).forEach(p => {
        console.log(`   - ${p.projectName} (${p.projectId})`);
      });
    }
    console.log('');

    // Select one from each category
    const selectedProjects = [
      prdOnlyProjects[0],
      prdWithReposProjects[0],
      codeOnlyProjects[0]
    ].filter(Boolean);

    console.log('✨ Selected projects for demo section:');
    selectedProjects.forEach((p, i) => {
      const category = i === 0 ? 'PRD Only' : i === 1 ? 'PRD + Repos' : 'Code Only';
      console.log(`   ${i + 1}. [${category}] ${p?.projectName} (${p?.projectId})`);
    });
    console.log('');

    if (selectedProjects.length < 3) {
      console.log('⚠️  Warning: Could not find projects for all 3 categories');
      console.log('   Filling with any completed projects...');
      
      // Fill remaining with any completed projects
      while (selectedProjects.length < 3 && allProjects.length > selectedProjects.length) {
        const next = allProjects.find(p => !selectedProjects.includes(p));
        if (next) selectedProjects.push(next);
      }
    }

    console.log('\n✅ Demo project search completed!');
    console.log('\nTo hardcode these projects, copy the IDs above and update setup-demo-projects.ts');

  } catch (error) {
    console.error('❌ Error finding demo projects:', error);
    process.exit(1);
  }
}

findDemoProjects()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
