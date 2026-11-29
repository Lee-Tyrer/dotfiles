import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// In WSL, open Windows Explorer. On a Linux desktop, open the default file manager.
const opener = existsSync("/proc/sys/fs/binfmt_misc/WSLInterop") ? "explorer.exe" : "xdg-open";

export default function openExtension(pi: ExtensionAPI): void {
	pi.registerCommand("open", {
		description: "Open the current directory in the file manager",
		handler: async (_args, ctx) => {
			await new Promise<void>((resolve, reject) => {
				const child = spawn(opener, ["."], {
					cwd: ctx.cwd,
					detached: true,
					stdio: "ignore",
				});

				child.once("spawn", () => {
					child.unref();
					resolve();
				});
				child.once("error", reject);
			});
		},
	});
}
