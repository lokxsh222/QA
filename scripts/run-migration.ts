import { readFileSync } from 'fs';
import { join } from 'path';
import pg from 'pg';

const { Client } = pg;

async function runMigration() {
  const DATABASE_URL = process.env.DATABASE_URL || 
    "postgresql://postgres_admin:Password123@phtnai-postgresdb-public-dev.postgres.database.azure.com:5432/sdlc-agent-db?sslmode=require";
  
  console.log('[migration] Connecting to database...');
  
  const client = new Client({
    connectionString: DATABASE_URL
  });

  try {
    await client.connect();
    console.log('[migration] Connected successfully');

    // Read the migration file
    const migrationPath = join(process.cwd(), 'migrations', '0003_scope_creep_tables.sql');
    const sql = readFileSync(migrationPath, 'utf-8');
    
    console.log('[migration] Executing migration: 0003_scope_creep_tables.sql');
    
    // Execute the migration
    await client.query(sql);
    
    console.log('[migration] ✅ Migration completed successfully!');
    console.log('[migration] Added:');
    console.log('  - scope_creep_sessions table');
    console.log('  - jira_sync_history table');
    console.log('  - incremental_prd_sections table');
    console.log('  - projects.is_scope_creep_session column');
    console.log('  - projects.parent_project_id column');
    console.log('  - user_story_table.is_incremental column');
    console.log('  - user_story_table.scope_creep_session_id column');
    
  } catch (error) {
    console.error('[migration] ❌ Error executing migration:', error);
    process.exit(1);
  } finally {
    await client.end();
    console.log('[migration] Database connection closed');
  }
}

runMigration();
