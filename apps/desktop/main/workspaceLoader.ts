import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildWorkspace, type Workspace } from "../../../packages/shared/src/workspace";
import { interviewProfiles } from "../../../packages/rubrics/src/profiles";

function workspacePath(userDataDirectory: string): string {
  return join(userDataDirectory, "workspace.json");
}

function bundledWorkspace(): Workspace {
  return buildWorkspace(interviewProfiles, undefined);
}

function withProblem(workspace: Workspace, problem: string): Workspace {
  return { ...workspace, problems: [...workspace.problems, problem] };
}

/**
 * The company workspace is one JSON file in the app's data directory. A missing
 * or broken file is not fatal: the app falls back to the bundled profiles and
 * reports the problem so the user can see why their overrides did not apply.
 */
export async function loadWorkspace(
  userDataDirectory: string,
): Promise<Workspace> {
  let raw: string;
  try {
    raw = await readFile(workspacePath(userDataDirectory), "utf8");
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? (error as { code?: string }).code
        : undefined;
    if (code === "ENOENT") {
      return bundledWorkspace();
    }
    return withProblem(
      bundledWorkspace(),
      `workspace.json could not be read: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return withProblem(
      bundledWorkspace(),
      `workspace.json is not valid JSON: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }

  return buildWorkspace(interviewProfiles, parsed, process.platform);
}