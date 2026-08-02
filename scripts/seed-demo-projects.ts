/**
 * Seed script to populate demo_projects table with 3 sample completed/published projects
 * Run with: npx tsx scripts/seed-demo-projects.ts
 */

import { db } from '../src/core/db';
import { demoProjects } from '@shared/schema';
import { sql } from 'drizzle-orm';

async function seedDemoProjects() {
  console.log('🌱 Seeding demo projects...');

  try {
    // Clear existing demo projects
    await db.delete(demoProjects);
    console.log('✓ Cleared existing demo projects');

    // Insert 3 demo projects
    const demoData = [
      {
        demoProjectName: 'E-Commerce Platform PRD',
        demoProjectDomain: 'E-Commerce',
        demoProjectPlatform: 'Web',
        demoProjectDescription: 'Complete PRD for a modern e-commerce platform with shopping cart, payment integration, and order management.',
        demoProjectCreatedBy: 'Demo User',
        demoProjectStatus: 'Completed',
        demoProjectPublished: sql`now()`,
        demoPipelineStatus: 'jira_synced',
        demoJiraProjectKey: 'ECOM',
        demoJiraSiteUrl: 'https://photontest.atlassian.net',
        demoOrder: 3,
        isActive: 1,
      },
      {
        demoProjectName: 'Mobile Banking App',
        demoProjectDomain: 'Finance',
        demoProjectPlatform: 'Mobile',
        demoProjectDescription: 'Comprehensive mobile banking application with account management, transfers, and real-time notifications.',
        demoProjectCreatedBy: 'Demo User',
        demoProjectStatus: 'Completed',
        demoProjectPublished: sql`now()`,
        demoPipelineStatus: 'jira_synced',
        demoJiraProjectKey: 'MBANK',
        demoJiraSiteUrl: 'https://photontest.atlassian.net',
        demoOrder: 2,
        isActive: 1,
      },
      {
        demoProjectName: 'Healthcare Patient Portal',
        demoProjectDomain: 'Healthcare',
        demoProjectPlatform: 'Web',
        demoProjectDescription: 'Patient portal system for appointment scheduling, medical records access, and telemedicine consultations.',
        demoProjectCreatedBy: 'Demo User',
        demoProjectStatus: 'Completed',
        demoProjectPublished: sql`now()`,
        demoPipelineStatus: 'jira_synced',
        demoJiraProjectKey: 'HEALTH',
        demoJiraSiteUrl: 'https://photontest.atlassian.net',
        demoOrder: 1,
        isActive: 1,
      },
    ];

    await db.insert(demoProjects).values(demoData);
    console.log('✓ Inserted 3 demo projects');

    // Verify
    const count = await db.select({ count: sql<number>`count(*)` }).from(demoProjects);
    console.log(`✓ Total demo projects in database: ${count[0].count}`);

    console.log('✅ Demo projects seeding completed successfully!');
  } catch (error) {
    console.error('❌ Error seeding demo projects:', error);
    process.exit(1);
  }
}

seedDemoProjects()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
