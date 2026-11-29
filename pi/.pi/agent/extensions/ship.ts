/**
 * /ship command and ship tool: commit, push, and open a GitHub or Azure DevOps pull request.
 * The agent picks the files, the commit message, the title, and the summary. This code runs the Git and API steps.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getCapabilities, hyperlink, Text } from "@earendil-works/pi-tui";
import { Type, type Static } from "typebox";
import {
	defaultBranch,
	ForgeError,
	git,
	openForge,
	parseRemote,
	providerName,
	remoteUrl,
	run,
} from "./lib/forge/index.ts";
import type { PullRequest } from "./lib/forge/index.ts";

const CONVENTIONAL = /^(?:build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(?:\([^)]+\))?!?:\s+\S/;
const MAX_LINES = 60;

const shipParameters = Type.Object({
	files: Type.Array(Type.String(), {
		description: "Changed paths (relative to the working directory) to commit. Use [] if the work is already committed.",
	}),
	commitMessage: Type.Optional(
		Type.String({ description: "Conventional Commits message for the files. Required when files is not empty." }),
	),
	title: Type.String({ description: "Conventional Commits PR title, for example: feat: add PR auto-complete" }),
	summary: Type.Array(Type.String(), {
		description: "1-5 bullets with the key changes and why they matter. No file-by-file narration. No leading '- '.",
		minItems: 1,
	}),
	draft: Type.Optional(Type.Boolean({ description: "Create a draft PR. Default: false." })),
	target: Type.Optional(Type.String({ description: "Target branch. Default: the remote's default branch." })),
	branch: Type.Optional(
		Type.String({ description: "New branch to create from HEAD. Required when HEAD is on the target branch." }),
	),
	remote: Type.Optional(Type.String({ description: "Git remote. Default: origin." })),
	autoComplete: Type.Optional(
		Type.Boolean({
			description: "Set auto-complete (Azure DevOps) or auto-merge (GitHub) with squash merge. Default: true. Ignored for drafts.",
		}),
	),
});

type ShipParameters = Static<typeof shipParameters>;

interface ShipDetails {
	pr?: { id: number; url: string; isDraft: boolean; existing: boolean };
	steps: string[];
	warnings: string[];
}

interface ShipArgs {
	draft: boolean;
	target?: string;
	branch?: string;
	remote: string;
	notes: string;
}

function parseArgs(input: string): ShipArgs {
	const tokens = input.trim().split(/\s+/).filter(Boolean);
	const args: ShipArgs = { draft: false, remote: "origin", notes: "" };
	const notes: string[] = [];
	for (let index = 0; index < tokens.length; index++) {
		const token = tokens[index];
		if (token === "--draft" || token === "-d") args.draft = true;
		else if (token === "--target" || token === "-t") args.target = tokens[++index];
		else if (token === "--branch" || token === "-b") args.branch = tokens[++index];
		else if (token === "--remote") args.remote = tokens[++index] ?? "origin";
		else notes.push(token);
	}
	args.notes = notes.join(" ");
	return args;
}

const clip = (text: string) => {
	const lines = text.split("\n");
	return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `... ${lines.length - MAX_LINES} more lines`].join("\n") : text;
};

/** Returns "<remote>/<target>" when it exists after a fetch, else the local target branch. */
async function baseRef(cwd: string, remote: string, target: string): Promise<string> {
	await run("git", ["fetch", "--quiet", remote, target], { cwd, env: { GIT_TERMINAL_PROMPT: "0" }, timeoutMs: 60_000 });
	const remoteRef = `${remote}/${target}`;
	const exists = await run("git", ["rev-parse", "--verify", "--quiet", `refs/remotes/${remoteRef}`], { cwd });
	return exists.code === 0 ? remoteRef : target;
}

function linkText(url: string, label: string): string {
	return getCapabilities().hyperlinks ? hyperlink(label, url) : `${label} ${url}`;
}

export default function shipExtension(pi: ExtensionAPI): void {
	pi.registerMessageRenderer("ship", (message, options, theme) => {
		const details = message.details as { headline?: string } | undefined;
		let text = theme.fg("accent", theme.bold("/ship ")) + theme.fg("muted", details?.headline ?? "");
		if (options.expanded) text += `\n${theme.fg("dim", String(message.content))}`;
		return new Text(text, options.outputPad, 0);
	});

	pi.registerCommand("ship", {
		description: "Commit, push, and open a PR (GitHub or Azure DevOps). Flags: --draft, --target <branch>, --branch <name>",
		handler: async (input, ctx) => {
			const args = parseArgs(input);
			const cwd = ctx.cwd;
			try {
				await git(cwd, ["rev-parse", "--show-toplevel"]);
				const branch = await git(cwd, ["branch", "--show-current"]);
				if (!branch) throw new ForgeError("HEAD is detached. Check out a branch first.");
				const parsed = parseRemote(await remoteUrl(cwd, args.remote));
				const target = args.target ?? (await defaultBranch(cwd, args.remote));
				const base = await baseRef(cwd, args.remote, target);
				const [status, commits] = await Promise.all([
					git(cwd, ["status", "--short", "--untracked-files=all"]),
					git(cwd, ["log", "--oneline", `${base}..HEAD`]),
				]);
				if (!status && !commits) {
					ctx.ui.notify(`Nothing to ship: no changes and no commits ahead of ${base}.`, "warning");
					return;
				}

				const repo = parsed.provider === "github"
					? `${parsed.owner}/${parsed.repository}`
					: `${parsed.organization}/${parsed.project}/${parsed.repository}`;
				const onTarget = branch === target && !args.branch;
				const branchLine = args.branch
					? `Branch: new branch ${args.branch} from ${branch} -> ${target}`
					: onTarget
						? `Branch: HEAD is on ${target}. Pass a new branch name in \`branch\`.`
						: `Branch: ${branch} -> ${target}`;
				const fileCount = status ? status.split("\n").length : 0;
				const headline = `${args.branch ?? branch} → ${target} · ${providerName(parsed.provider)} ${repo} · ${fileCount} changed file${fileCount === 1 ? "" : "s"}${args.draft ? " · draft" : ""}`;

				const content = [
					"Ship the current work as a pull request. Call the `ship` tool one time.",
					"",
					`Repository: ${providerName(parsed.provider)} ${repo} (remote ${args.remote})`,
					branchLine,
					`Draft: ${args.draft ? "yes" : "no"}`,
					"",
					"Working tree (git status --short):",
					status ? clip(status) : "(clean)",
					"",
					`Commits not in ${base}:`,
					commits ? clip(commits) : "(none)",
					...(args.notes ? ["", `User notes: ${args.notes}`] : []),
					"",
					"Tool arguments:",
					"- files: the changed paths that belong to this work. Do not include unrelated changes. Use [] if all the work is already committed.",
					"- commitMessage: a Conventional Commits message for these files.",
					"- title: a Conventional Commits PR title.",
					"- summary: 1-5 bullets. Give the key changes and why they matter.",
					`- draft: ${args.draft}. target: ${target}.${args.branch ? ` branch: ${args.branch}.` : ""}`,
					"If you do not know the purpose of a change, read its diff before the call.",
				].join("\n");

				pi.sendMessage(
					{ customType: "ship", content, display: true, details: { headline } },
					{ triggerTurn: true, deliverAs: "followUp" },
				);
			} catch (error) {
				ctx.ui.notify(`/ship: ${(error as Error).message}`, "error");
			}
		},
	});

	pi.registerTool({
		name: "ship",
		label: "Ship",
		description:
			"Commit the given files, push the branch, and open a GitHub or Azure DevOps pull request with squash auto-merge. "
			+ "The provider comes from the Git remote. If an open PR already exists for the branch, the push updates it.",
		promptSnippet: "Commit, push, and open a GitHub or Azure DevOps pull request",
		promptGuidelines: [
			"Use ship when the user asks to create a PR or ship work. Do not run git commit, git push, gh pr create, or PR API calls yourself for this.",
		],
		parameters: shipParameters,

		renderCall(args, theme, context) {
			const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
			const params = args as Partial<ShipParameters>;
			text.setText(
				theme.fg("toolTitle", theme.bold("ship "))
				+ theme.fg("muted", params.title ?? "")
				+ (params.draft ? theme.fg("dim", " (draft)") : ""),
			);
			return text;
		},

		renderResult(result, { isPartial, expanded }, theme, context) {
			const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
			const details = result.details as ShipDetails | undefined;
			if (isPartial || context.isError || !details?.pr) {
				const message = result.content.map((item) => (item.type === "text" ? item.text : "")).join("\n");
				text.setText(theme.fg(context.isError ? "error" : "dim", message));
				return text;
			}
			const { pr } = details;
			let output = theme.fg("success", pr.existing ? "Updated " : "Opened ")
				+ theme.fg("accent", linkText(pr.url, `PR ${pr.id}`))
				+ (pr.isDraft ? theme.fg("dim", " (draft)") : "");
			for (const warning of details.warnings) output += `\n${theme.fg("warning", `! ${warning}`)}`;
			if (expanded) for (const step of details.steps) output += `\n${theme.fg("dim", `· ${step}`)}`;
			text.setText(output);
			return text;
		},

		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const cwd = ctx.cwd;
			const remote = params.remote ?? "origin";
			const draft = params.draft ?? false;
			const details: ShipDetails = { steps: [], warnings: [] };
			const step = (message: string) => {
				details.steps.push(message);
				onUpdate?.({ content: [{ type: "text", text: `${message}...` }], details });
			};

			const title = params.title.trim();
			if (!CONVENTIONAL.test(title)) throw new Error(`title must use Conventional Commits format: ${title}`);
			const files = params.files.filter((file) => file.trim());
			const commitMessage = params.commitMessage?.trim();
			if (files.length > 0 && !commitMessage) throw new Error("commitMessage is required when files is not empty");
			if (commitMessage && !CONVENTIONAL.test(commitMessage)) {
				throw new Error(`commitMessage must use Conventional Commits format: ${commitMessage.split("\n")[0]}`);
			}
			const bullets = params.summary.map((line) => `- ${line.trim().replace(/^[-*]\s+/, "")}`).join("\n");

			try {
				const forge = await openForge(cwd, remote);
				const target = params.target ?? (await defaultBranch(cwd, remote));

				let branch = await git(cwd, ["branch", "--show-current"]);
				if (!branch) throw new ForgeError("HEAD is detached. Check out a branch first.");
				if (params.branch && params.branch !== branch) {
					step(`Create branch ${params.branch}`);
					await git(cwd, ["switch", "-c", params.branch], { signal });
					branch = params.branch;
				}
				if (branch === target) throw new ForgeError(`HEAD is on the target branch ${target}. Pass a new branch name in branch.`);

				if (files.length > 0) {
					step(`Commit ${files.length} file${files.length === 1 ? "" : "s"}`);
					await git(cwd, ["add", "-A", "--", ...files], { signal });
					const staged = await run("git", ["diff", "--cached", "--quiet", "--", ...files], { cwd });
					if (staged.code === 1) await git(cwd, ["commit", "-F", "-", "--", ...files], { input: `${commitMessage}\n`, signal });
					else details.steps.push("No staged changes in the files. Skipped the commit.");
				}

				const base = await baseRef(cwd, remote, target);
				const ahead = Number(await git(cwd, ["rev-list", "--count", `${base}..HEAD`]));
				if (!ahead) throw new ForgeError(`No commits ahead of ${base}. Nothing to ship.`);

				step(`Push ${branch} to ${remote}`);
				await git(cwd, ["push", "--set-upstream", remote, `HEAD:refs/heads/${branch}`], {
					signal,
					env: { GIT_TERMINAL_PROMPT: "0" },
				});

				let pr: PullRequest | undefined = await forge.findOpenPr(branch);
				const existing = Boolean(pr);
				if (pr) {
					details.steps.push(`Found open PR ${pr.id}. The push updated it.`);
				} else {
					step(`Create ${draft ? "draft " : ""}PR ${branch} -> ${target} on ${forge.label}`);
					pr = await forge.createPr({
						source: branch,
						target,
						title,
						description: `## Summary\n\n${bullets}`,
						draft,
					});
					if (draft) details.steps.push("Auto-complete not set because the PR is a draft.");
					else if (params.autoComplete ?? true) {
						step("Set squash auto-complete");
						try {
							details.warnings.push(...(await forge.enableAutoMerge(pr, { subject: title, body: bullets })));
							details.steps.push("Squash auto-complete set with the source branch deletion.");
						} catch (error) {
							details.warnings.push(`Auto-complete not set: ${(error as Error).message}`);
						}
					}
				}

				details.pr = { id: pr.id, url: pr.url, isDraft: pr.isDraft, existing };
				const lines = [
					`${existing ? "Updated" : "Opened"} PR [${pr.id}](${pr.url})${pr.isDraft ? " (draft)" : ""}.`,
					...details.steps.map((line) => `- ${line}`),
					...details.warnings.map((line) => `- Warning: ${line}`),
				];
				return { content: [{ type: "text", text: lines.join("\n") }], details, terminate: true };
			} catch (error) {
				if (error instanceof ForgeError) {
					const done = details.steps.length ? `\nCompleted steps: ${details.steps.join("; ")}` : "";
					throw new Error(`${error.message}${done}`);
				}
				throw error;
			}
		},
	});
}
