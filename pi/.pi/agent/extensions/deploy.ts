/**
 * /deploy command and deploy tool. Targets come from
 * ~/.pi/agent/local/deploy/deploy.json. Git ignores ~/.pi/agent/local/, so the
 * config and scripts stay out of the dotfiles repository.
 *
 * deploy.json:
 * {
 *   "targets": {
 *     "myapp": {
 *       "description": "Pull and deploy myapp on the host",
 *       "script": "~/.pi/agent/local/deploy/myapp.sh",
 *       "projects": ["~/dev/myapp"],
 *       "timeoutSeconds": 1800
 *     }
 *   }
 * }
 *
 * "projects" limits a target to sessions whose cwd is inside one of the paths.
 * Without "projects", the target shows in every session.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const CONFIG_PATH = join(homedir(), ".pi", "agent", "local", "deploy", "deploy.json");
const WIDGET = "deploy";
const TAIL_LINES = 12;
const RESULT_CHARS = 8000;

interface Target {
	description?: string;
	script: string;
	args?: string[];
	projects?: string[];
	timeoutSeconds?: number;
}

interface RunResult {
	code: number;
	output: string;
	seconds: number;
}

function expand(path: string): string {
	return resolve(path.startsWith("~") ? join(homedir(), path.slice(1)) : path);
}

function loadTargets(cwd: string): Record<string, Target> {
	if (!existsSync(CONFIG_PATH)) return {};
	const config = JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as { targets?: Record<string, Target> };
	const here = resolve(cwd);
	return Object.fromEntries(Object.entries(config.targets ?? {}).filter(([, target]) =>
		!target.projects?.length || target.projects.some((project) => {
			const root = expand(project);
			return here === root || here.startsWith(root + sep);
		})));
}

function tail(text: string, chars: number): string {
	return text.length <= chars ? text : `…\n${text.slice(-chars)}`;
}

export default function deployExtension(pi: ExtensionAPI): void {
	let running: string | undefined;

	function run(name: string, target: Target, ctx: ExtensionContext, signal?: AbortSignal): Promise<RunResult> {
		const script = expand(target.script);
		if (!existsSync(script)) throw new Error(`Deploy script not found: ${script}`);
		running = name;
		const started = Date.now();
		let output = "";
		const show = () => {
			if (!ctx.hasUI) return;
			const lines = output.split("\n").filter(Boolean).slice(-TAIL_LINES);
			const elapsed = Math.round((Date.now() - started) / 1000);
			ctx.ui.setWidget(WIDGET, [ctx.ui.theme.fg("accent", `Deploying ${name} (${elapsed}s)`), ...lines.map((line) => ctx.ui.theme.fg("dim", line))]);
		};
		show();
		return new Promise((done, fail) => {
			const child = spawn(script, target.args ?? [], { cwd: ctx.cwd, stdio: ["ignore", "pipe", "pipe"], detached: true });
			const kill = () => { if (child.pid) try { process.kill(-child.pid, "SIGTERM"); } catch { /* exited */ } };
			const timer = setTimeout(kill, (target.timeoutSeconds ?? 1800) * 1000);
			signal?.addEventListener("abort", kill, { once: true });
			const append = (chunk: Buffer) => { output += chunk.toString(); show(); };
			child.stdout.on("data", append);
			child.stderr.on("data", append);
			const finish = () => {
				clearTimeout(timer);
				signal?.removeEventListener("abort", kill);
				running = undefined;
				if (ctx.hasUI) ctx.ui.setWidget(WIDGET, undefined);
			};
			child.on("error", (error) => { finish(); fail(error); });
			child.on("close", (code, sig) => {
				finish();
				done({ code: code ?? (sig ? 128 : 1), output, seconds: Math.round((Date.now() - started) / 1000) });
			});
		});
	}

	function summary(name: string, result: RunResult): string {
		const status = result.code === 0 ? "succeeded" : `failed (exit ${result.code})`;
		return `Deploy ${name} ${status} in ${result.seconds}s.\n\n\`\`\`\n${tail(result.output.trim(), RESULT_CHARS)}\n\`\`\``;
	}

	async function choose(args: string, ctx: ExtensionContext): Promise<[string, Target] | undefined> {
		const targets = loadTargets(ctx.cwd);
		const names = Object.keys(targets);
		if (!names.length) {
			ctx.ui.notify(`No deploy targets for this project. Add them to ${CONFIG_PATH}.`, "warning");
			return;
		}
		const wanted = args.trim();
		if (wanted) {
			if (!targets[wanted]) {
				ctx.ui.notify(`Unknown deploy target "${wanted}". Targets: ${names.join(", ")}`, "error");
				return;
			}
			return [wanted, targets[wanted]];
		}
		if (names.length === 1) return [names[0], targets[names[0]]];
		const labels = names.map((name) => targets[name].description ? `${name} — ${targets[name].description}` : name);
		const picked = await ctx.ui.select("Deploy target", labels);
		const index = picked === undefined ? -1 : labels.indexOf(picked);
		return index < 0 ? undefined : [names[index], targets[names[index]]];
	}

	pi.registerCommand("deploy", {
		description: "Run a configured deploy script",
		getArgumentCompletions: (prefix: string) => {
			const names = Object.keys(loadTargets(process.cwd())).filter((name) => name.startsWith(prefix));
			return names.length ? names.map((name) => ({ value: name, label: name })) : null;
		},
		handler: async (args, ctx) => {
			if (running) return ctx.ui.notify(`Deploy ${running} is already running.`, "warning");
			const picked = await choose(args, ctx);
			if (!picked) return;
			const [name, target] = picked;
			if (!await ctx.ui.confirm(`Deploy ${name}?`, `${target.description ?? ""}\n${expand(target.script)}`.trim())) return;
			try {
				const result = await run(name, target, ctx);
				ctx.ui.notify(result.code === 0 ? `Deploy ${name} succeeded.` : `Deploy ${name} failed (exit ${result.code}).`, result.code === 0 ? "info" : "error");
				pi.sendMessage({ customType: "deploy", content: summary(name, result), display: true, details: { name, code: result.code } });
			} catch (error) {
				ctx.ui.notify(`Deploy ${name} failed: ${(error as Error).message}`, "error");
			}
		},
	});

	pi.registerTool({
		name: "deploy",
		label: "Deploy",
		description: "Run a deploy target configured by the user. Each run asks the user to confirm. Call with action \"list\" to see the targets for this project.",
		promptSnippet: "List or run the user's configured deploy targets",
		promptGuidelines: ["Use the deploy tool only when the user asks for a deploy."],
		parameters: Type.Object({
			action: Type.Union([Type.Literal("list"), Type.Literal("run")]),
			target: Type.Optional(Type.String({ description: "Target name, required for run" })),
		}),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const targets = loadTargets(ctx.cwd);
			if (params.action === "list") {
				const lines = Object.entries(targets).map(([name, target]) => `- ${name}${target.description ? `: ${target.description}` : ""}`);
				return { content: [{ type: "text", text: lines.length ? lines.join("\n") : "No deploy targets for this project." }], details: undefined };
			}
			const name = params.target ?? "";
			const target = targets[name];
			if (!target) return { content: [{ type: "text", text: `Unknown deploy target "${name}". Targets: ${Object.keys(targets).join(", ") || "none"}` }], details: undefined, isError: true };
			if (running) return { content: [{ type: "text", text: `Deploy ${running} is already running.` }], details: undefined, isError: true };
			if (!ctx.hasUI) return { content: [{ type: "text", text: "Deploy needs a user confirmation, and this session has no UI." }], details: undefined, isError: true };
			if (!await ctx.ui.confirm(`Agent wants to deploy ${name}`, `${target.description ?? ""}\n${expand(target.script)}`.trim())) {
				return { content: [{ type: "text", text: "The user declined the deploy." }], details: undefined, isError: true };
			}
			const result = await run(name, target, ctx, signal);
			return { content: [{ type: "text", text: summary(name, result) }], details: undefined, isError: result.code !== 0 };
		},
	});
}
