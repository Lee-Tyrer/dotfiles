/**
 * Replaces Pi's passive update notice with an interactive update prompt and `/check-update` command.
 */
import {
  VERSION,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";

const LATEST_VERSION_URL = "https://pi.dev/api/latest-version";
const CHANGELOG_URL = "https://pi.dev/changelog";
const CHECK_TIMEOUT_MS = 10_000;
const UPDATE_TIMEOUT_MS = 10 * 60_000;

type Release = {
  version: string;
  note?: string;
};

function comparePrerelease(
  left: string | undefined,
  right: string | undefined,
): number {
  if (left === right) return 0;
  if (left === undefined) return 1;
  if (right === undefined) return -1;

  const leftParts = left.split(".");
  const rightParts = right.split(".");
  for (
    let index = 0;
    index < Math.max(leftParts.length, rightParts.length);
    index++
  ) {
    const a = leftParts[index];
    const b = rightParts[index];
    if (a === b) continue;
    if (a === undefined) return -1;
    if (b === undefined) return 1;

    const aNumber = /^\d+$/.test(a) ? Number(a) : undefined;
    const bNumber = /^\d+$/.test(b) ? Number(b) : undefined;
    if (aNumber !== undefined && bNumber !== undefined)
      return Math.sign(aNumber - bNumber);
    if (aNumber !== undefined) return -1;
    if (bNumber !== undefined) return 1;
    return a.localeCompare(b);
  }
  return 0;
}

function compareVersions(left: string, right: string): number | undefined {
  const pattern =
    /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
  const a = left.trim().match(pattern);
  const b = right.trim().match(pattern);
  if (!a || !b) return undefined;

  for (let index = 1; index <= 3; index++) {
    const difference = Number(a[index]) - Number(b[index]);
    if (difference !== 0) return Math.sign(difference);
  }
  return comparePrerelease(a[4], b[4]);
}

async function getLatestRelease(): Promise<Release | undefined> {
  const response = await fetch(LATEST_VERSION_URL, {
    headers: {
      accept: "application/json",
      "User-Agent": `pi/${VERSION}`,
    },
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  });
  if (!response.ok) return undefined;

  const data = (await response.json()) as { version?: unknown; note?: unknown };
  if (typeof data.version !== "string" || !data.version.trim())
    return undefined;
  return {
    version: data.version.trim(),
    ...(typeof data.note === "string" && data.note.trim()
      ? { note: data.note.trim() }
      : {}),
  };
}

function conciseError(output: string): string {
  const clean = output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").trim();
  if (!clean) return "The updater exited without an error message.";
  return clean.length > 800 ? `…${clean.slice(-800)}` : clean;
}

export default function updateConfirmExtension(pi: ExtensionAPI): void {
  // The extension replaces Pi's built-in passive update notice with a prompt.
  // Preserve an explicit user opt-out instead of overriding it.
  const checksDisabled = Boolean(
    process.env.PI_SKIP_VERSION_CHECK || process.env.PI_OFFLINE,
  );
  if (!checksDisabled) process.env.PI_SKIP_VERSION_CHECK = "1";

  let checkInProgress = false;

  const checkAndPrompt = async (
    ctx: ExtensionContext,
    reportWhenCurrent: boolean,
  ): Promise<void> => {
    if (checksDisabled || ctx.mode !== "tui" || checkInProgress) return;
    checkInProgress = true;

    try {
      const release = await getLatestRelease();
      if (!release) {
        if (reportWhenCurrent)
          ctx.ui.notify(
            "Could not determine the latest Pi version.",
            "warning",
          );
        return;
      }

      const comparison = compareVersions(release.version, VERSION);
      if (
        comparison !== undefined ? comparison <= 0 : release.version === VERSION
      ) {
        if (reportWhenCurrent)
          ctx.ui.notify(`Pi ${VERSION} is up to date.`, "info");
        return;
      }

      const note = release.note ? `\n\n${release.note}` : "";
      const confirmed = await ctx.ui.confirm(
        `Update Pi to ${release.version}?`,
        `Installed: ${VERSION}\nAvailable: ${release.version}${note}\n\nChangelog: ${CHANGELOG_URL}\n\nPi will exit after updating. Restart it to use the new version.`,
      );
      if (!confirmed) return;

      ctx.ui.setStatus(
        "pi-update-confirm",
        `Updating Pi to ${release.version}…`,
      );
      const result = await pi.exec("pi", ["update", "--self", "--no-approve"], {
        timeout: UPDATE_TIMEOUT_MS,
      });

      if (result.code !== 0) {
        const details = conciseError(result.stderr || result.stdout);
        ctx.ui.notify(`Pi update failed: ${details}`, "error");
        return;
      }

      ctx.ui.notify(
        `Pi ${release.version} installed. Restarting is required.`,
        "info",
      );
      ctx.shutdown();
    } catch (error) {
      if (reportWhenCurrent)
        ctx.ui.notify(`Pi update check failed: ${String(error)}`, "warning");
    } finally {
      ctx.ui.setStatus("pi-update-confirm", undefined);
      checkInProgress = false;
    }
  };

  // Version checks are manual via /check-update to avoid network work during startup.
  pi.registerCommand("check-update", {
    description: "Check for a Pi update and offer to install it",
    handler: async (_args, ctx) => checkAndPrompt(ctx, true),
  });
}
