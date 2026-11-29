import { spawn } from "node:child_process";

export class ForgeError extends Error {}

export interface RunOptions {
	cwd: string;
	input?: string;
	env?: Record<string, string | undefined>;
	signal?: AbortSignal;
	timeoutMs?: number;
}

export interface RunResult {
	stdout: string;
	stderr: string;
	code: number;
}

/** Runs a command without a shell. Resolves with the exit code; rejects only if the command cannot start. */
export function run(command: string, args: string[], options: RunOptions): Promise<RunResult> {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, {
			cwd: options.cwd,
			env: { ...process.env, ...options.env },
			signal: options.signal,
			timeout: options.timeoutMs,
			stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
		child.once("error", (error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") reject(new ForgeError(`${command} is not installed or not on PATH`));
			else reject(error);
		});
		child.once("close", (code) => resolve({ stdout, stderr, code: code ?? 1 }));
		if (child.stdin) {
			// The command can exit before it reads its input. Ignore the broken pipe and use the exit code.
			child.stdin.on("error", () => {});
			child.stdin.end(options.input);
		}
	});
}

/** Runs a command and returns trimmed stdout. Throws a ForgeError with stderr on a non-zero exit. */
export async function runOk(command: string, args: string[], options: RunOptions): Promise<string> {
	const result = await run(command, args, options);
	if (result.code !== 0) {
		const details = (result.stderr.trim() || result.stdout.trim()).slice(0, 2000);
		throw new ForgeError(details || `${command} ${args.join(" ")} failed with exit code ${result.code}`);
	}
	return result.stdout.trim();
}

export function git(cwd: string, args: string[], options: Omit<RunOptions, "cwd"> = {}): Promise<string> {
	return runOk("git", args, { ...options, cwd });
}
