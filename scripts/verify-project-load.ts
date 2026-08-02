/**
 * Quick check that getProject works after hld_content migration.
 * Usage: npx tsx scripts/verify-project-load.ts [projectId]
 */
import "../src/loadEnv";
import { DatabaseStorage } from "../src/core/databaseStorage";

const projectId = process.argv[2] ?? "25a0a13d-8b54-4d60-b6ad-adaadeb10fd1";

async function main() {
  const storage = new DatabaseStorage();
  const project = await storage.getProject(projectId);
  if (!project) {
    console.error("Project not found:", projectId);
    process.exit(1);
  }
  console.log("✅ Loaded project:", project.name);
  console.log("   currentStep:", project.currentStep);
  console.log("   pipelineStatus:", project.pipelineStatus);
  console.log("   prdSections:", project.prdSections?.length ?? 0);
  console.log("   hldSections:", project.hldSections?.length ?? 0);
  console.log("   epics:", project.epics?.length ?? 0);
  console.log("   stories:", project.stories?.length ?? 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
