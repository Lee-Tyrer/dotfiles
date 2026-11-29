export type Provider = "azure-devops" | "github";

export type MergeStatus = "conflicts" | "clean" | "unknown";

export type PrState = "open" | "closed" | "merged";

export interface PullRequest {
	id: number;
	title: string;
	url: string;
	author?: string;
	/** Azure DevOps identity ID or GitHub login. Compare with User.id. */
	authorId?: string;
	sourceBranch: string;
	targetBranch: string;
	isDraft: boolean;
	state: PrState;
	mergeStatus: MergeStatus;
	description: string;
	repository: string;
}

export interface User {
	id: string;
	name: string;
}

export interface ThreadComment {
	id: number | string;
	parentId?: number | string;
	author?: string;
	date?: string;
	content: string;
}

export interface Thread {
	id: number | string;
	/** "active" or "pending" on Azure DevOps. "active" or "outdated" on GitHub. */
	status: string;
	url?: string;
	location?: {
		filePath: string;
		side: "new" | "old";
		startLine?: number;
		endLine?: number;
	};
	comments: ThreadComment[];
}

export interface CreatePrInput {
	source: string;
	target: string;
	title: string;
	description: string;
	draft: boolean;
}

export interface SquashCommit {
	subject: string;
	body: string;
}

export interface Forge {
	provider: Provider;
	/** Display name, for example "org/project/repo" or "owner/repo". */
	label: string;
	/** Repository name only. */
	repository: string;
	currentUser(): Promise<User>;
	findOpenPr(source: string): Promise<PullRequest | undefined>;
	createPr(input: CreatePrInput): Promise<PullRequest>;
	/** Sets auto-complete (Azure DevOps) or auto-merge (GitHub) with a squash merge. Returns warnings. */
	enableAutoMerge(pr: PullRequest, commit: SquashCommit): Promise<string[]>;
	listMyOpenPrs(): Promise<PullRequest[]>;
	/** Accepts a PR number or a PR URL. Throws if the PR is in another repository. */
	getPr(reference: string): Promise<PullRequest>;
	/** Returns a final merge status. GitHub calculates mergeability lazily, so this can wait. */
	resolveMergeStatus(pr: PullRequest): Promise<MergeStatus>;
	getUnresolvedThreads(pr: PullRequest): Promise<Thread[]>;
}
