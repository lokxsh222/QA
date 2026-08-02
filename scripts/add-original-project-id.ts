import { readFileSync } from 'fs';
import { join } from 'path';
import pg from 'pg';

const { Client } = pg;

async function addOriginalProjectIdColumn() {
  const DATABASE_URL = process.env.DATABASE_URL || 
    "postgresql://postgres_admin:Password123@phtnai-postgresdb-public-dev.postgres.database.azure.com:5432/sdlc-agent-db?sslmode=require";
  
  console.log('[migration] Connecting to database...');
  
  const client = new Client({
    connectionString: DATABASE_URL
  });

  try {
    await client.connect();
    console.log('[migration] Connected successfully');

    const sql = 'ALTER TABLE demo_projects ADD COLUMN IF NOT EXISTS original_project_id uuid;';
    
    console.log('[migration] Adding original_project_id column to demo_projects...');
    
    await client.query(sql);
    
    console.log('[migration] ✅ Column added successfully!');
    
  } catch (error) {
    console.error('[migration] ❌ Error:', error);
    process.exit(1);
  } finally {
    await client.end();
    console.log('[migration] Database connection closed');
  }
}

addOriginalProjectIdColumn();
