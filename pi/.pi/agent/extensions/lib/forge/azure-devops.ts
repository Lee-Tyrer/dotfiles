import { ForgeError, run } from "./run.ts";
import type { AzureRemote } from "./remote.ts";
import type {
	CreatePrInput,
	Forge,
	MergeStatus,
	PrState,
	PullRequest,
	SquashCommit,
	Thread,
	User,
} from "./types.ts";

const API = "api-version=7.1";

const encodeRepositoryPath = (repository: string) => repository.split("/").map(encodeURIComponent).join("/");
const stripRef = (ref: string | undefined) => ref?.replace(/^refs\/heads\//, "") ?? "";
const sameName = (a: string | undefined, b: string | undefined) => a?.toLowerCase() === b?.toLowerCase();

function credentialUrl(remote: AzureRemote): string {
	const { organization, project, repository } = remote;
	let url: URL | undefined;
	try {
		url = new URL(remote.remoteUrl);
	} catch {
		url = undefined;
	}
	if (url && (url.protocol === "http:" || url.protocol === "https:")) {
		const parts = /\.visualstudio\.com$/i.test(url.hostname)
			? [encodeURIComponent(project), "_git", encodeRepositoryPath(repository)]
			: [encodeURIComponent(organization), encodeURIComponent(project), "_git", encodeRepositoryPath(repository)];
		return `${url.protocol}//${url.host}/${parts.join("/")}`;
	}
	return `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/_git/${encodeRepositoryPath(repository)}`;
}

/** Git credential helper first, then AZURE_DEVOPS_PAT / AZURE_DEVOPS_EXT_PAT. The PAT never leaves this process. */
async function resolvePat(cwd: string, remote: AzureRemote): Promise<string> {
	const url = credentialUrl(remote);
	try {
		const result = await run("git", ["credential", "fill"], {
			cwd,
			input: `url=${url}\n\n`,
			env: { GIT_TERMINAL_PROMPT: "0" },
			timeoutMs: 30_000,
		});
		if (result.code === 0) {
			const password = result.stdout.match(/^password=(.*)$/m)?.[1];
			if (password?.trim()) return password;
		}
	} catch {
		// Fall back to the environment.
	}
	const pat = (process.env.AZURE_DEVOPS_PAT || process.env.AZURE_DEVOPS_EXT_PAT)?.trim();
	if (pat) return pat;
	throw new ForgeError(
		`No Azure DevOps credential found for ${url}. Configure a Git credential helper or set AZURE_DEVOPS_PAT.`,
	);
}

function mergeStatus(value: string | undefined): MergeStatus {
	if (value === "conflicts") return "conflicts";
	if (value === "succeeded") return "clean";
	return "unknown";
}

function prState(value: string | undefined): PrState {
	if (value === "completed") return "merged";
	if (value === "abandoned") return "closed";
	return "open";
}

export function createAzureForge(cwd: string, remote: AzureRemote): Forge {
	const base = `https://dev.azure.com/${encodeURIComponent(remote.organization)}`;
	const projectBase = `${base}/${encodeURIComponent(remote.project)}`;
	const repoApi = `${projectBase}/_apis/git/repositories/${encodeURIComponent(remote.repository)}`;
	let patPromise: Promise<string> | undefined;
	let userPromise: Promise<User> | undefined;

	async function api<T = any>(method: string, url: string, body?: unknown): Promise<T | undefined> {
		patPromise ??= resolvePat(cwd, remote);
		const pat = await patPromise;
		let response: Response;
		try {
			response = await fetch(url, {
				method,
				headers: {
					accept: "application/json",
					authorization: `Basic ${Buffer.from(`:${pat}`).toString("base64")}`,
					...(body === undefined ? {} : { "content-type": "application/json" }),
				},
				body: body === undefined ? undefined : JSON.stringify(body),
				signal: AbortSignal.timeout(30_000),
			});
		} catch (error) {
			throw new ForgeError(`Azure DevOps request failed: ${(error as Error).message}`);
		}
		if (method === "GET" && response.status === 404) return undefined;
		const text = await response.text();
		let json: any = {};
		try {
			json = text ? JSON.parse(text) : {};
		} catch {
			json = {};
		}
		if (!response.ok) {
			const message = json?.message || json?.error?.message || text.slice(0, 500) || response.statusText;
			throw new ForgeError(`Azure DevOps returned HTTP ${response.status} for ${url.split("?")[0]}: ${message}`);
		}
		return json as T;
	}

	const prUrl = (pr: any) =>
		`${projectBase}/_git/${encodeRepositoryPath(pr.repository?.name ?? remote.repository)}/pullrequest/${pr.pullRequestId}`;

	function toPr(pr: any): PullRequest {
		return {
			id: pr.pullRequestId,
			title: pr.title ?? "",
			url: prUrl(pr),
			author: pr.createdBy?.displayName,
			authorId: pr.createdBy?.id,
			sourceBranch: stripRef(pr.sourceRefName),
			targetBranch: stripRef(pr.targetRefName),
			isDraft: Boolean(pr.isDraft),
			state: prState(pr.status),
			mergeStatus: mergeStatus(pr.mergeStatus),
			description: pr.description ?? "",
			repository: pr.repository?.name ?? remote.repository,
		};
	}

	async function listActive(criteria: Record<string, string>): Promise<PullRequest[]> {
		const query = new URLSearchParams({ "searchCriteria.status": "active", $top: "500", ...criteria });
		const result = await api<{ value: any[] }>("GET", `${repoApi}/pullrequests?${query}&${API}`);
		if (!result) throw new ForgeError(`Repository not found: ${remote.project}/${remote.repository}`);
		return result.value.map(toPr);
	}

	const forge: Forge = {
		provider: "azure-devops",
		label: `${remote.organization}/${remote.project}/${remote.repository}`,
		repository: remote.repository,

		currentUser() {
			userPromise ??= (async () => {
				const connection = await api("GET", `${base}/_apis/connectionData?api-version=7.1-preview`);
				const user = connection?.authenticatedUser;
				if (!user?.id) throw new ForgeError("Could not determine the authenticated Azure DevOps user");
				return { id: user.id as string, name: (user.providerDisplayName ?? user.customDisplayName ?? user.id) as string };
			})();
			return userPromise;
		},

		async findOpenPr(source) {
			const [pr] = await listActive({ "searchCriteria.sourceRefName": `refs/heads/${source}` });
			return pr;
		},

		async createPr(input: CreatePrInput) {
			const result = await api("POST", `${repoApi}/pullrequests?${API}`, {
				sourceRefName: `refs/heads/${input.source}`,
				targetRefName: `refs/heads/${input.target}`,
				title: input.title,
				description: input.description,
				isDraft: input.draft,
			});
			return toPr(result);
		},

		async enableAutoMerge(pr: PullRequest, commit: SquashCommit) {
			if (!pr.authorId) throw new ForgeError(`PR ${pr.id} has no creator ID, so auto-complete cannot be set`);
			await api("PATCH", `${repoApi}/pullrequests/${pr.id}?${API}`, {
				autoCompleteSetBy: { id: pr.authorId },
				completionOptions: {
					mergeStrategy: "squash",
					deleteSourceBranch: true,
					mergeCommitMessage: [commit.subject, commit.body].filter(Boolean).join("\n\n"),
				},
			});
			return [];
		},

		async listMyOpenPrs() {
			const user = await forge.currentUser();
			return listActive({ "searchCriteria.creatorId": user.id });
		},

		async getPr(reference: string) {
			let id: number;
			if (/^!?\d+$/.test(reference)) id = Number(reference.replace("!", ""));
			else {
				const match = reference.match(/\/_git\/([^/?#]+)\/pullrequest\/(\d+)/i);
				if (!match) throw new ForgeError(`Not a PR number or Azure DevOps PR URL: ${reference}`);
				if (!sameName(decodeURIComponent(match[1]), remote.repository)) {
					throw new ForgeError(`PR ${match[2]} is in repository ${match[1]}, but this checkout is ${remote.repository}`);
				}
				id = Number(match[2]);
			}
			const pr = await api("GET", `${projectBase}/_apis/git/pullrequests/${id}?${API}`);
			if (!pr) throw new ForgeError(`PR ${id} not found in project ${remote.project}`);
			if (!sameName(pr.repository?.name, remote.repository)) {
				throw new ForgeError(`PR ${id} is in repository ${pr.repository?.name}, but this checkout is ${remote.repository}`);
			}
			return toPr(pr);
		},

		async resolveMergeStatus(pr) {
			return pr.mergeStatus;
		},

		async getUnresolvedThreads(pr) {
			const result = await api<{ value: any[] }>("GET", `${repoApi}/pullRequests/${pr.id}/threads?${API}`);
			return (result?.value ?? [])
				.filter((thread) => !thread.isDeleted && (thread.status === "active" || thread.status === "pending"))
				.map((thread): Thread => ({
					id: thread.id,
					status: thread.status,
					url: `${pr.url}?discussionId=${thread.id}`,
					location: location(thread.threadContext),
					comments: (thread.comments ?? [])
						.filter((comment: any) => !comment.isDeleted && comment.commentType !== "system")
						.map((comment: any) => ({
							id: comment.id,
							parentId: comment.parentCommentId || undefined,
							author: comment.author?.displayName,
							date: comment.publishedDate,
							content: comment.content ?? "",
						})),
				}))
				.filter((thread) => thread.comments.length > 0);
		},
	};
	return forge;
}

function location(context: any): Thread["location"] {
	if (!context?.filePath) return undefined;
	const right = Boolean(context.rightFileStart);
	return {
		filePath: context.filePath.replace(/^\//, ""),
		side: right ? "new" : "old",
		startLine: (right ? context.rightFileStart : context.leftFileStart)?.line,
		endLine: (right ? context.rightFileEnd : context.leftFileEnd)?.line,
	};
}
