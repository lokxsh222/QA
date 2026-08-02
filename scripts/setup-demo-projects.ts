/**
 * Copy specific projects to demo_projects table based on requirements
 * Hardcoded project IDs for each demo category
 */

import { db } from '../src/core/db';
import { projects, demoProjects } from '@shared/schema';
import { sql, eq, inArray } from 'drizzle-orm';

async function setupDemoProjects() {
  console.log('🔧 Setting up demo projects with hardcoded "Test project new plugins" projects...');

  try {
    if (!db) {
      throw new Error('Database not available');
    }

    // Hardcoded: The two "Test project new plugins" projects by Samayamanthula (2026-07-28)
    const hardcodedProjectIds = [
      '3f437c00-def4-4846-b3ea-f56ef78d7f58', // Test project new plugins (20:01:14)
      '6d56dae0-58e7-4e09-8279-1ed8bf928444', // Test project new plugins (18:12:00)
    ];

    console.log('📋 Hardcoded demo projects (from screenshot):');
    console.log('   1. Test project new plugins (3f437c00-def4-4846-b3ea-f56ef78d7f58)');
    console.log('   2. Test project new plugins (6d56dae0-58e7-4e09-8279-1ed8bf928444)');
    console.log('');

    // Fetch the hardcoded projects
    const selectedProjects = await db
      .select()
      .from(projects)
      .where(inArray(projects.projectId, hardcodedProjectIds));

    if (selectedProjects.length === 0) {
      throw new Error('❌ Could not find the hardcoded projects in database!');
    }

    console.log(`✓ Found ${selectedProjects.length} projects to setup`);

    // Clear existing demo projects
    await db.delete(demoProjects);
    console.log('✓ Cleared existing demo projects');

    // Copy projects to demo table
    for (let i = 0; i < selectedProjects.length; i++) {
      const project = selectedProjects[i];
      
      await db.insert(demoProjects).values({
        originalProjectId: project.projectId,
        demoProjectName: project.projectName,
        demoProjectDomain: project.projectDomain,
        demoProjectPlatform: project.projectPlatform,
        demoProjectDescription: project.projectDescription,
        demoProjectCreatedBy: project.projectCreatedBy,
        demoProjectCreatedAt: project.projectCreatedAt,
        demoProjectStatus: 'Completed',
        demoProjectPublished: project.projectPublished,
        demoPipelineStatus: project.pipelineStatus || 'jira_pushed',
        demoJiraProjectKey: project.jiraProjectKey,
        demoJiraSiteUrl: project.jiraSiteUrl,
        demoOrder: selectedProjects.length - i, // Higher order = shown first
        isActive: 1,
      });

      console.log(`  ✓ Added: ${project.projectName} [Test project new plugins]`);
    }

    // Verify
    const demoCount = await db.select({ count: sql<number>`count(*)` }).from(demoProjects);
    console.log(`✓ Total demo projects in database: ${demoCount[0].count}`);
    
    console.log('\n✅ Demo projects setup completed!');
    console.log('📋 These are the "Test project new plugins" projects by Samayamanthula');
    console.log('🔒 Note: Demo projects link to originals (view real data)');
    console.log('   Edit isolation coming in next update.');
    
  } catch (error) {
    console.error('❌ Error setting up demo projects:', error);
    process.exit(1);
  }
}

setupDemoProjects()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
