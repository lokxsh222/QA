/**
 * Find the "13456 - PHTN.ai" project from the screenshot
 */

import { db } from '../src/core/db';
import { projects } from '@shared/schema';
import { like } from 'drizzle-orm';

async function findPhtnProject() {
  console.log('🔍 Searching for "13456 - PHTN.ai" project...\n');

  try {
    if (!db) {
      throw new Error('Database not available');
    }

    // Search for projects with "13456" or "PHTN.ai" in name
    const matchingProjects = await db
      .select()
      .from(projects)
      .where(like(projects.projectName, '%13456%'));

    console.log(`Found ${matchingProjects.length} projects matching "13456"`);
    
    matchingProjects.forEach(p => {
      console.log(`\n📋 Project: ${p.projectName}`);
      console.log(`   ID: ${p.projectId}`);
      console.log(`   Created By: ${p.projectCreatedBy}`);
      console.log(`   Status: ${p.pipelineStatus}`);
      console.log(`   Published: ${p.projectPublished ? 'Yes' : 'No'}`);
      console.log(`   Created At: ${p.projectCreatedAt}`);
    });

    if (matchingProjects.length === 0) {
      console.log('\n⚠️  No projects found with "13456" in name');
      console.log('   Searching for any PHTN projects...');
      
      const phtnProjects = await db
        .select()
        .from(projects)
        .where(like(projects.projectName, '%PHTN%'));
      
      console.log(`\nFound ${phtnProjects.length} projects with "PHTN" in name:`);
      phtnProjects.slice(0, 5).forEach(p => {
        console.log(`   - ${p.projectName} (${p.projectId})`);
      });
    }

  } catch (error) {
    console.error('❌ Error finding project:', error);
    process.exit(1);
  }
}

findPhtnProject()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
