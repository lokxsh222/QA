/**
 * Agent Launcher — Automatically starts Python agent processes
 * when the UI server boots. Kills them on exit.
 *
 * Set SKIP_AGENT_LAUNCH=true in .env to skip (for containerised deployment).
 */
import { spawn, type ChildProcess } from "child_process";
import path from "path";
import { log } from "./index";

const AGENTS = [
  { name: "Structuring",      dir: "agent_structuring",     port: 5001 },
  { name: "PRD Quality",      dir: "agent_prd_quality",     port: 5002 },
  { name: "PRD Export",       dir: "agent_prd_export",      port: 5003 },
  { name: "Decomposition",   dir: "agent_decomposition",   port: 5004 },
  { name: "Story Generator",  dir: "agent_story_generator", port: 5005 },
  { name: "Jira Sync",        dir: "agent_jira_sync",       port: 5009 },
] as const;

const children: ChildProcess[] = [];

/**
 * Detect the correct Python executable (python or python3).
 */
function getPythonCmd(): string {
  return process.platform === "win32" ? "python" : "python3";
}

/**
 * Start agent processes. Each runs `python main.py` from its directory.
 * Set SKIP_AGENT_LAUNCH=true to skip auto-launching (when running agents separately).
 */
export function launchAllAgents(): void {
  if (process.env.SKIP_AGENT_LAUNCH === "true") {
    log("SKIP_AGENT_LAUNCH=true — skipping auto-launch. Agents must be started separately.", "launcher");
    return;
  }

  const agentsDir = path.resolve(process.cwd(), "agents");
  const pythonCmd = getPythonCmd();

  for (const agent of AGENTS) {
    const cwd = path.join(agentsDir, agent.dir);
    const mainPy = path.join(cwd, "main.py");

    log(`Starting ${agent.name} agent on port ${agent.port}...`, "launcher");

    const child = spawn(pythonCmd, [mainPy], {
      cwd,
      env: { ...process.env, PORT: String(agent.port), PYTHONUNBUFFERED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    child.stdout?.on("data", (data: Buffer) => {
      const lines = data.toString().trim().split("\n");
      for (const line of lines) {
        if (line.trim()) log(line.trim(), agent.name);
      }
    });

    child.stderr?.on("data", (data: Buffer) => {
      const lines = data.toString().trim().split("\n");
      for (const line of lines) {
        if (line.trim()) log(line.trim(), agent.name);
      }
    });

    child.on("exit", (code, signal) => {
      if (code !== null && code !== 0) {
        log(`${agent.name} exited with code ${code}`, "launcher");
      } else if (signal) {
        log(`${agent.name} killed by signal ${signal}`, "launcher");
      }
    });

    child.on("error", (err) => {
      log(`Failed to start ${agent.name}: ${err.message}`, "launcher");
    });

    children.push(child);
  }

  log(`All ${AGENTS.length} agents launched.`, "launcher");
}

/**
 * Kill all spawned agent processes.
 */
export function killAllAgents(): void {
  log("Shutting down all agents...", "launcher");
  for (const child of children) {
    if (!child.killed) {
      child.kill("SIGTERM");
      // On Windows SIGTERM may not work, force kill after 2s
      setTimeout(() => {
        if (!child.killed) {
          try { child.kill("SIGKILL"); } catch { /* already dead */ }
        }
      }, 2000);
    }
  }
  children.length = 0;
}

// Auto-cleanup on process exit
process.on("exit", killAllAgents);
process.on("SIGINT", () => { killAllAgents(); process.exit(0); });
process.on("SIGTERM", () => { killAllAgents(); process.exit(0); });
