// Popups that the WSL herdr TUI had on prefix keys: a program runs in a dialog over the
// window, in the focused terminal's folder, and the dialog closes when the program exits.
//   "sidebar.nvimdiff" pi diff review (Neovim). On q, comments go to the focused agent.
//   "sidebar.lazygit"  lazygit
// "sidebar.diff" opens the native diff review (mods/diff-tool) instead.
import { focused, hc, openOverlay, run, terminals } from "herdr";

const PROGRAMS = {
  // pi_diff.lua sends the comments with `hc send $HERDR_APP_AGENT` when this is set.
  nvimdiff: agent => `${agent ? `HERDR_APP_AGENT=${agent} ` : ""}exec nvim -n -i NONE -c "lua require('pi_diff').popup()"`,
  lazygit: () => "exec lazygit",
};

export const isPopup = command => command === "diff" || Object.hasOwn(PROGRAMS, command);

export async function openPopup(command, cx) {
  const now = focused();
  if (command === "diff") {
    openOverlay({ mod: "diff-tool", kind: "dialog", modal: true, width: 0.95, height: 0.95,
      props: { cwd: now?.cwd ?? null, agent: now?.terminal ?? null } });
    return;
  }
  const args = ["run", "--json", "--bg", "--no-parent", "--rm"];
  if (now?.cwd) args.push("--cwd", now.cwd);
  // bash -i loads the PATH from ~/.bashrc (mise, /opt/nvim).
  args.push("--", "bash", "-ic", PROGRAMS[command](now?.terminal ?? null));
  const result = await hc(args);
  const terminal = JSON.parse(result.stdout).address;
  if (!terminal) return;
  // The app learns of the new terminal a moment later. It cannot show it before that.
  for (let i = 0; i < 50 && !terminals().some(t => t.address === terminal); i++) await cx.sleep(100);
  // Modal: a click beside the dialog does not hide a running program.
  openOverlay({ kind: "dialog", modal: true, width: 0.95, height: 0.95,
    layout: { type: "column", children: [{ type: "block", content: { terminal } }] } });
  // The dialog's terminal block exists only after the next frame. Before that, pane.focus
  // fails with a toast.
  for (let i = 0; i < 20; i++) {
    await cx.sleep(50);
    if (focused()?.terminal === terminal) return;
    if (i % 4 === 3) run("pane.focus", { terminal });
  }
}
