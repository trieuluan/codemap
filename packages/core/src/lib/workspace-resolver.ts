import path from "node:path";
import { readWorkspaceProjectConfig } from "./workspace-project.ts";
import {
  tryGetCurrentWorkspaceInfo,
  type CurrentWorkspaceInfo,
} from "./workspace-git.ts";
import { findMonorepoRoot } from "./monorepo-root.ts";

type ProjectLike = {
  localWorkspacePath?: string | null;
};

export interface ResolvedWorkspace {
  cwd: string;
  workspace: CurrentWorkspaceInfo | null;
  workspaceRootPath: string;
  resolution: "git" | "linked_config" | "project_local_path" | "monorepo" | "cwd_fallback";
}

export async function resolveWorkspace(input?: {
  cwd?: string;
  project?: ProjectLike | null;
}): Promise<ResolvedWorkspace> {
  const cwd = input?.cwd ?? process.cwd();
  // Plan uses the host-selected root, never a linked project or parent checkout.
  if (process.env.CODEMAP_PLAN_MODE === "1") {
    return { cwd, workspace: null, workspaceRootPath: process.cwd(), resolution: "cwd_fallback" };
  }
  const envWorkspaceRoot = process.env.WORKSPACE_ROOT?.trim() || null;
  const candidates: Array<{
    path: string;
    resolution: ResolvedWorkspace["resolution"];
  }> = [];

  if (envWorkspaceRoot) {
    candidates.push({ path: envWorkspaceRoot, resolution: "linked_config" });
  }

  candidates.push({ path: cwd, resolution: "git" });

  const config = await readWorkspaceProjectConfig(cwd);
  if (config.workspaceRootPath) {
    candidates.push({
      path: config.workspaceRootPath,
      resolution: "linked_config",
    });
  }

  if (input?.project?.localWorkspacePath) {
    candidates.push({
      path: input.project.localWorkspacePath,
      resolution: "project_local_path",
    });
  }

  // Try monorepo root detection (pnpm/yarn/npm/bun workspaces)
  try {
    const monorepoRoot = await findMonorepoRoot(cwd);
    if (monorepoRoot !== cwd) {
      candidates.push({ path: monorepoRoot, resolution: "monorepo" });
    }
  } catch {
    // findMonorepoRoot already has git fallback internally; ignore errors
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    const candidatePath = path.resolve(candidate.path);
    if (seen.has(candidatePath)) continue;
    seen.add(candidatePath);

    const workspace = await tryGetCurrentWorkspaceInfo(candidatePath);
    if (workspace) {
      return {
        cwd,
        workspace,
        workspaceRootPath: workspace.repoRootPath,
        resolution: candidate.resolution,
      };
    }
  }

  return {
    cwd,
    workspace: null,
    workspaceRootPath: config.workspaceRootPath ?? cwd,
    resolution: "cwd_fallback",
  };
}
