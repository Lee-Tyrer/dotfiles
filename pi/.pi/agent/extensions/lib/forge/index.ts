import { createAzureForge } from "./azure-devops.ts";
import { createGitHubForge } from "./github.ts";
import { parseRemote } from "./remote.ts";
import { git } from "./run.ts";
import type { Forge } from "./types.ts";

export { ForgeError, git, run, runOk } from "./run.ts";
export { parseRemote, providerName, redactRemoteUrl } from "./remote.ts";
export type { ParsedRemote } from "./remote.ts";
export type * from "./types.ts";

export async function remoteUrl(cwd: string, remote = "origin"): Promise<string> {
	return git(cwd, ["remote", "get-url", remote]);
}

/** Opens the GitHub or Azure DevOps repository behind a Git remote. */
export async function openForge(cwd: string, remote = "origin"): Promise<Forge> {
	const parsed = parseRemote(await remoteUrl(cwd, remote));
	return parsed.provider === "github" ? createGitHubForge(cwd, parsed) : createAzureForge(cwd, parsed);
}

/** The remote's default branch, from refs/remotes/<remote>/HEAD, or "main". */
export async function defaultBranch(cwd: string, remote = "origin"): Promise<string> {
	try {
		const ref = await git(cwd, ["symbolic-ref", "--short", `refs/remotes/${remote}/HEAD`]);
		return ref.replace(`${remote}/`, "");
	} catch {
		return "main";
	}
}
