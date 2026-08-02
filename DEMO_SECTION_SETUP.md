# Demo Section Feature - Setup Instructions

## Overview
This feature adds a "Demo Section" card to the Projects page that displays 3 hardcoded demo projects (completed and published) stored in a separate database table. These demo projects are independent from the main projects table and can be edited without affecting real projects.

## Changes Made

### 1. Database Schema
- **New Table**: `demo_projects` - stores hardcoded demo/sample projects
- **Migration File**: `migrations/0005_demo_projects.sql`
- **Schema Definition**: Updated `shared/schema.ts` with `demoProjects` table

### 2. API Endpoint
- **New Endpoint**: `GET /api/demo-projects`
- Returns up to 3 active demo projects, ordered by `demo_order` descending
- Transforms demo project data to be compatible with existing Project interface

### 3. UI Component
- **Updated**: `dashboard/src/core-ui/pages/ProjectsPageWrapper/ProjectsPage.tsx`
- Card renamed from "Top 3 Recent Projects" to "Demo Section"
- Now fetches from `/api/demo-projects` endpoint instead of computing from regular projects
- Displays completed and published sample projects
- Clicking any demo project opens the execution workflow (same behavior as regular projects)

### 4. Seed Script
- **New File**: `scripts/seed-demo-projects.ts`
- Seeds the database with 3 sample demo projects:
  1. E-Commerce Platform PRD
  2. Mobile Banking App
  3. Healthcare Patient Portal

## Setup Instructions

### Step 1: Run Database Migration

```bash
cd UI/phtncom-sdlc-frontend

# Push the migration to create the demo_projects table
npm run db:push
```

### Step 2: Seed Demo Projects

```bash
# Run the seed script to insert 3 demo projects
npx tsx scripts/seed-demo-projects.ts
```

### Step 3: Restart the Development Server

```bash
# Stop the current server (Ctrl+C)
# Start it again
npm run dev
```

### Step 4: Verify

1. Navigate to the Projects page
2. You should see a new "Demo Section" card below "Start a new project"
3. The card should display 3 sample projects
4. Clicking any project should open the execution workflow

## Database Table Structure

```sql
CREATE TABLE "demo_projects" (
  "demo_project_id" uuid PRIMARY KEY,
  "demo_project_name" text NOT NULL,
  "demo_project_domain" text NOT NULL,
  "demo_project_platform" text NOT NULL,
  "demo_project_description" text NOT NULL,
  "demo_project_created_by" text,
  "demo_project_created_at" timestamp DEFAULT now(),
  "demo_project_status" text DEFAULT 'Completed',
  "demo_project_published" timestamp DEFAULT now(),
  "demo_pipeline_status" text DEFAULT 'jira_synced',
  "demo_jira_project_key" text,
  "demo_jira_site_url" text,
  "demo_order" integer DEFAULT 0,
  "is_active" integer DEFAULT 1 NOT NULL
);
```

## Key Features

1. ✅ **Separate Storage**: Demo projects stored in dedicated table
2. ✅ **No Impact on Real Projects**: Won't affect or modify the main projects table
3. ✅ **Editable**: Demo projects can be updated independently
4. ✅ **Completed & Published**: All demo projects show as completed and published
5. ✅ **Proper Styling**: Matches the visual style of other cards on the page
6. ✅ **Click to Open**: Opens execution workflow when clicked (same as regular projects)

## Managing Demo Projects

### To Add More Demo Projects
Edit `scripts/seed-demo-projects.ts` and add more entries to the `demoData` array, then run:
```bash
npx tsx scripts/seed-demo-projects.ts
```

### To Edit Demo Projects
Update the database directly or create a new seed script with updated data.

### To Deactivate Demo Projects
Set `is_active = 0` for specific projects in the database.

## Troubleshooting

### Demo Section Not Showing
- Check if demo projects exist: Query `SELECT * FROM demo_projects;`
- Verify `is_active = 1` for the projects
- Check browser console for API errors

### Migration Issues
- Ensure `DATABASE_URL` is set in `.env`
- Check database connection
- Review migration logs

## No Breaking Changes
- ✅ All existing functionality preserved
- ✅ Regular projects table unchanged
- ✅ Executions table unchanged
- ✅ All existing features work as before
