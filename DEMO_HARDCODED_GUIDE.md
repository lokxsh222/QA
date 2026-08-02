# Demo Section - Hardcoded Projects Guide

## 📋 Current Configuration

The demo section now displays **3 hardcoded projects** selected by specific IDs.

### Hardcoded Project IDs:

```typescript
const hardcodedProjectIds = [
  'e5c1d9a8-2ef1-4bb7-9c6c-c20698015ed1', // Category 1: PRD document only
  'dfc63dcf-2ad3-4fc6-8f29-f512094144de', // Category 2: PRD document only  
  'd96bb3f0-414e-4a24-a531-ab03caf581d2', // Category 3: PRD document only
];
```

## 🎯 Desired Categories (For Future)

When you have projects with repos, update the IDs to show:

1. **PRD Document Only** - Project with just PRD content, no code repos
2. **PRD + Repos** - Project with both PRD document and connected repositories
3. **Code with Repo Only** - Project with just code/repos, minimal or no PRD

## 🔍 How to Find Projects for Each Category

### Finding PRD-Only Projects:
```bash
cd UI/phtncom-sdlc-frontend
npx tsx scripts/find-demo-projects.ts
```

Look in the output for:
- **📄 Category 1: Only PRD document (no repos)**

### Finding PRD + Repos Projects:
Look for:
- **📄🗂️ Category 2: PRD document + repos**

### Finding Code-Only Projects:
Look for:
- **💻 Category 3: Code with repo only**

## 🔧 How to Update Hardcoded Projects

### Step 1: Run the finder script
```bash
cd UI/phtncom-sdlc-frontend
npx tsx scripts/find-demo-projects.ts
```

### Step 2: Copy the project IDs from the output

Example output:
```
✨ Selected projects for demo section:
   1. [PRD Only] My PRD Project (abc-123-def)
   2. [PRD + Repos] Full Stack App (ghi-456-jkl)
   3. [Code Only] API Service (mno-789-pqr)
```

### Step 3: Update `scripts/setup-demo-projects.ts`

Replace the `hardcodedProjectIds` array:

```typescript
const hardcodedProjectIds = [
  'abc-123-def', // Category 1: PRD document only
  'ghi-456-jkl', // Category 2: PRD document + repos
  'mno-789-pqr', // Category 3: Code with repo only
];

const categoryLabels = [
  'PRD Document Only',
  'PRD Document + Repos',
  'Code with Repo Only',
];
```

### Step 4: Run the setup script
```bash
npx tsx scripts/setup-demo-projects.ts
```

### Step 5: Restart the dev server
The demo section will now show your new hardcoded projects!

## 🚫 Important Rules

### ✅ DO Include:
- Completed and published projects
- Projects with good quality data
- Projects that showcase different features

### ❌ DON'T Include:
- Scope creep sessions (`isScopeCreepSession = 1`)
- Incomplete or draft projects
- Projects with sensitive data

## 📊 Current Status

**All projects are currently PRD-only** (no repos in database yet).

The demo section shows 3 different PRD-only projects. When you create projects with repos, run the finder script and update the hardcoded IDs.

## 🔄 How Demo Section Works

1. **Hardcoded IDs** → `setup-demo-projects.ts` fetches these specific projects
2. **Metadata copied** → Project info stored in `demo_projects` table
3. **Links to original** → `original_project_id` points to real project data
4. **Demo badge shown** → UI displays "DEMO" badge for identification
5. **Click opens project** → Loads the original project with all data

## 🎨 Visual Indicators (Coming Soon)

In the future, the UI can show different icons/colors for:
- 📄 PRD Only
- 📄🗂️ PRD + Repos
- 💻 Code Only

This helps users understand what type of demo project they're viewing.
