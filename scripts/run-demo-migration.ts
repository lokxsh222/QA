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
    const migrationPath = join(process.cwd(), 'migrations', '0005_demo_projects.sql');
    const sql = readFileSync(migrationPath, 'utf-8');
    
    console.log('[migration] Executing migration: 0005_demo_projects.sql');
    
    // Execute the migration
    await client.query(sql);
    
    console.log('[migration] ✅ Migration completed successfully!');
    console.log('[migration] Added:');
    console.log('  - demo_projects table');
    console.log('  - idx_demo_projects_active_order index');
    
  } catch (error) {
    console.error('[migration] ❌ Error executing migration:', error);
    process.exit(1);
  } finally {
    await client.end();
    console.log('[migration] Database connection closed');
  }
}

runMigration();
