import { ForgeError, runOk } from "./run.ts";
import type { GitHubRemote } from "./remote.ts";
import type { Forge, MergeStatus, PrState, PullRequest, Thread, User } from "./types.ts";

const PR_FIELDS = "id,number,title,url,author,headRefName,baseRefName,isDraft,state,mergeable,body";

const THREADS_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100) {
        nodes {
          id isResolved isOutdated path line startLine originalLine originalStartLine diffSide
          comments(first: 100) {
            nodes { databaseId url body createdAt author { login } replyTo { databaseId } }
          }
        }
      }
    }
  }
}`;

const REPO_SETTINGS_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { autoMergeAllowed deleteBranchOnMerge }
}`;

const AUTO_MERGE_MUTATION = `mutation($id: ID!, $headline: String!, $body: String!) {
  enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: SQUASH, commitHeadline: $headline, commitBody: $body }) {
    clientMutationId
  }
}`;

function mergeStatus(value: string | undefined): MergeStatus {
	if (value === "CONFLICTING") return "conflicts";
	if (value === "MERGEABLE") return "clean";
	return "unknown";
}

function prState(value: string | undefined): PrState {
	if (value === "MERGED") return "merged";
	if (value === "CLOSED") return "closed";
	return "open";
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createGitHubForge(cwd: string, remote: GitHubRemote): Forge {
	const repoArg = remote.host === "github.com"
		? `${remote.owner}/${remote.repository}`
		: `${remote.host}/${remote.owner}/${remote.repository}`;
	const nodeIds = new Map<number, string>();
	let userPromise: Promise<User> | undefined;

	function gh(args: string[], input?: string): Promise<string> {
		return runOk("gh", args, { cwd, input, env: { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" } }).catch(
			(error: Error) => {
				if (/gh auth login|not logged in/i.test(error.message)) {
					throw new ForgeError(`GitHub CLI is not authenticated for ${remote.host}. Run: gh auth login --hostname ${remote.host}`);
				}
				throw error;
			},
		);
	}

	async function graphql(query: string, variables: Record<string, string | number>): Promise<any> {
		const args = ["api", "graphql", "--hostname", remote.host, "-f", `query=${query}`];
		for (const [key, value] of Object.entries(variables)) {
			args.push(typeof value === "number" ? "-F" : "-f", `${key}=${value}`);
		}
		const result = JSON.parse(await gh(args));
		if (result.errors?.length) throw new ForgeError(result.errors.map((error: any) => error.message).join("; "));
		return result.data;
	}

	function toPr(pr: any): PullRequest {
		if (pr.id) nodeIds.set(pr.number, pr.id);
		return {
			id: pr.number,
			title: pr.title ?? "",
			url: pr.url,
			author: pr.author?.login,
			authorId: pr.author?.login,
			sourceBranch: pr.headRefName ?? "",
			targetBranch: pr.baseRefName ?? "",
			isDraft: Boolean(pr.isDraft),
			state: prState(pr.state),
			mergeStatus: mergeStatus(pr.mergeable),
			description: pr.body ?? "",
			repository: remote.repository,
		};
	}

	async function view(id: number): Promise<PullRequest> {
		return toPr(JSON.parse(await gh(["pr", "view", String(id), "-R", repoArg, "--json", PR_FIELDS])));
	}

	async function list(extra: string[]): Promise<PullRequest[]> {
		const output = await gh(["pr", "list", "-R", repoArg, "--state", "open", "--limit", "200", "--json", PR_FIELDS, ...extra]);
		return (JSON.parse(output) as any[]).map(toPr);
	}

	const forge: Forge = {
		provider: "github",
		label: `${remote.owner}/${remote.repository}`,
		repository: remote.repository,

		currentUser() {
			userPromise ??= gh(["api", "user", "--hostname", remote.host]).then((output) => {
				const user = JSON.parse(output);
				return { id: user.login as string, name: (user.name || user.login) as string };
			});
			return userPromise;
		},

		async findOpenPr(source) {
			const [pr] = await list(["--head", source]);
			return pr;
		},

		async createPr(input) {
			const args = ["pr", "create", "-R", repoArg, "--base", input.target, "--head", input.source, "--title", input.title, "--body-file", "-"];
			if (input.draft) args.push("--draft");
			const output = await gh(args, input.description);
			const number = output.match(/\/pull\/(\d+)/)?.[1];
			if (!number) throw new ForgeError(`gh pr create did not return a PR URL: ${output}`);
			return view(Number(number));
		},

		async enableAutoMerge(pr, commit) {
			const warnings: string[] = [];
			const settings = (await graphql(REPO_SETTINGS_QUERY, { owner: remote.owner, name: remote.repository })).repository;
			if (!settings.autoMergeAllowed) {
				return ["Auto-merge is disabled for this repository. Enable it in the repository settings, or merge manually."];
			}
			if (!settings.deleteBranchOnMerge) {
				warnings.push("The repository does not delete head branches on merge. Delete the source branch after the merge.");
			}
			const id = nodeIds.get(pr.id) ?? (await view(pr.id), nodeIds.get(pr.id));
			if (!id) throw new ForgeError(`Could not read the node ID of PR ${pr.id}`);
			try {
				await graphql(AUTO_MERGE_MUTATION, { id, headline: `${commit.subject} (#${pr.id})`, body: commit.body });
			} catch (error) {
				const message = (error as Error).message;
				// GitHub refuses auto-merge when nothing is pending. Do not merge immediately in that case.
				if (/clean status|unstable status/i.test(message)) {
					warnings.push("Auto-merge was not set because the PR has no pending requirements. Merge it manually when ready.");
				} else throw error;
			}
			return warnings;
		},

		listMyOpenPrs() {
			return list(["--author", "@me"]);
		},

		async getPr(reference) {
			let id: number;
			if (/^#?\d+$/.test(reference)) id = Number(reference.replace("#", ""));
			else {
				const match = reference.match(/^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)/i);
				if (!match) throw new ForgeError(`Not a PR number or GitHub PR URL: ${reference}`);
				const [, host, owner, name, number] = match;
				const same = host.toLowerCase() === remote.host
					&& owner.toLowerCase() === remote.owner.toLowerCase()
					&& name.toLowerCase() === remote.repository.toLowerCase();
				if (!same) throw new ForgeError(`PR ${number} is in ${owner}/${name}, but this checkout is ${forge.label}`);
				id = Number(number);
			}
			return view(id);
		},

		async resolveMergeStatus(pr) {
			let status = pr.mergeStatus;
			for (let attempt = 0; status === "unknown" && attempt < 5; attempt++) {
				await sleep(2000);
				status = (await view(pr.id)).mergeStatus;
			}
			return status;
		},

		async getUnresolvedThreads(pr) {
			const data = await graphql(THREADS_QUERY, { owner: remote.owner, name: remote.repository, number: pr.id });
			const nodes: any[] = data.repository?.pullRequest?.reviewThreads?.nodes ?? [];
			return nodes
				.filter((thread) => !thread.isResolved)
				.map((thread): Thread => {
					const comments: any[] = thread.comments?.nodes ?? [];
					return {
						id: thread.id,
						status: thread.isOutdated ? "outdated" : "active",
						url: comments[0]?.url,
						location: thread.path
							? {
									filePath: thread.path,
									side: thread.diffSide === "LEFT" ? "old" : "new",
									startLine: thread.startLine ?? thread.line ?? thread.originalStartLine ?? thread.originalLine ?? undefined,
									endLine: thread.line ?? thread.originalLine ?? undefined,
								}
							: undefined,
						comments: comments.map((comment) => ({
							id: comment.databaseId,
							parentId: comment.replyTo?.databaseId ?? undefined,
							author: comment.author?.login,
							date: comment.createdAt,
							content: comment.body ?? "",
						})),
					};
				})
				.filter((thread) => thread.comments.length > 0);
		},
	};
	return forge;
}
