import { ForgeError } from "./run.ts";

export interface AzureRemote {
	provider: "azure-devops";
	remoteUrl: string;
	organization: string;
	project: string;
	repository: string;
}

export interface GitHubRemote {
	provider: "github";
	remoteUrl: string;
	host: string;
	owner: string;
	repository: string;
}

export type ParsedRemote = AzureRemote | GitHubRemote;

export function redactRemoteUrl(remoteUrl: string): string {
	try {
		const url = new URL(remoteUrl);
		url.username = "";
		url.password = "";
		return url.toString();
	} catch {
		return remoteUrl.replace(/\/\/[^/@]+@/, "//<credentials>@");
	}
}

function decode(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		throw new ForgeError(`Could not decode "${value}" in the Git remote`);
	}
}

const stripGit = (value: string) => value.replace(/\.git$/i, "");

function parseAzure(remoteUrl: string): AzureRemote | undefined {
	const scp = remoteUrl.match(/^[^@]+@ssh\.dev\.azure\.com:v3\/([^/]+)\/([^/]+)\/(.+)$/i);
	if (scp) {
		return {
			provider: "azure-devops",
			remoteUrl,
			organization: decode(scp[1]),
			project: decode(scp[2]),
			repository: stripGit(decode(scp[3])),
		};
	}

	let url: URL;
	try {
		url = new URL(remoteUrl);
	} catch {
		return undefined;
	}
	const host = url.hostname.toLowerCase();
	const parts = url.pathname.split("/").filter(Boolean).map(decode);
	const make = (organization: string, project: string, repository: string[]): AzureRemote => ({
		provider: "azure-devops",
		remoteUrl,
		organization,
		project,
		repository: stripGit(repository.join("/")),
	});
	if (host === "ssh.dev.azure.com" && parts[0] === "v3" && parts.length >= 4) {
		return make(parts[1], parts[2], parts.slice(3));
	}
	if (host === "dev.azure.com" && parts.length >= 4 && parts[2] === "_git") {
		return make(parts[0], parts[1], parts.slice(3));
	}
	const visualStudio = host.match(/^([^.]+)\.visualstudio\.com$/);
	if (visualStudio && parts.length >= 3 && parts[1] === "_git") {
		return make(visualStudio[1], parts[0], parts.slice(2));
	}
	return undefined;
}

function parseGitHub(remoteUrl: string): GitHubRemote | undefined {
	let host: string;
	let path: string;
	const scp = remoteUrl.match(/^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/);
	if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(remoteUrl)) {
		host = scp[1];
		path = scp[2];
	} else {
		try {
			const url = new URL(remoteUrl);
			host = url.hostname;
			path = url.pathname;
		} catch {
			return undefined;
		}
	}
	host = host.toLowerCase();
	if (host === "ssh.github.com") host = "github.com";
	if (host !== "github.com" && !host.endsWith(".ghe.com") && !host.includes("github")) return undefined;
	const parts = path.split("/").filter(Boolean).map(decode);
	if (parts.length !== 2) return undefined;
	return { provider: "github", remoteUrl, host, owner: parts[0], repository: stripGit(parts[1]) };
}

export function parseRemote(remoteUrl: string): ParsedRemote {
	const parsed = parseAzure(remoteUrl) ?? parseGitHub(remoteUrl);
	if (!parsed) {
		throw new ForgeError(`Remote is not a recognized GitHub or Azure DevOps URL: ${redactRemoteUrl(remoteUrl)}`);
	}
	return parsed;
}

export function providerName(provider: ParsedRemote["provider"]): string {
	return provider === "github" ? "GitHub" : "Azure DevOps";
}
