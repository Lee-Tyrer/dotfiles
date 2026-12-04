// A git diff review with Vim keys. Comments go to the agent that had the focus when the
// review opened (props().agent), with `hc send`. The same prompt format as pi_diff.lua.
// Opened by sidebar/popups.js (ctrl+shift+d) as a dialog over the window.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { closeOverlay, exec, hc, props, readTextFile, settings, theme } from "herdr";

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const MAX_LINES = 20000;
const EXCERPT_LINES = 12;

const untab = text => text.replace(/[^\t]*\t/g, s => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));
const rowHeight = size => Math.ceil(size * 1.7);

const HELP = [
  ["j / k", "down / up (with a count: 5j)"],
  ["ctrl+d / ctrl+u", "half a page down / up"],
  ["ctrl+f / ctrl+b", "a page down / up"],
  ["gg / G", "first / last line"],
  ["]c / [c", "next / previous hunk"],
  ["]f / [f", "next / previous file"],
  ["zz", "put the cursor line in the middle"],
  ["V", "select lines (j / k extend, Esc cancels)"],
  ["c", "comment on the line or the selection (on a comment: edit it)"],
  ["dd / x", "delete the comment under the cursor"],
  ["/ then n / N", "search, next / previous match"],
  ["b", "uncommitted changes / branch vs base"],
  ["r", "reload the diff"],
  ["q", "send the comments to the agent and close"],
  ["Q", "close and discard the comments"],
  ["?", "show or hide this help"],
];

// Unified diff text -> rows. Each code row has the file path and the old and new line numbers.
function parseDiff(text, rows) {
  let path = null, old = 0, next = 0, file = null;
  for (const line of text.split("\n")) {
    if (rows.length > MAX_LINES) return;
    if (line.startsWith("diff --git ")) {
      const m = / b\/(.*)$/.exec(line);
      path = m ? m[1] : line.slice(11);
      file = { kind: "file", path, add: 0, del: 0 };
      rows.push(file);
    } else if (!file) continue;
    else if (line.startsWith("@@")) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
      if (m) { old = +m[1]; next = +m[2]; }
      rows.push({ kind: "@", path, text: line });
    } else if (line.startsWith("+++ ") || line.startsWith("--- ") || /^(index|new file|deleted file|old mode|new mode|similarity|rename|copy) /.test(line)) {
      if (line.startsWith("deleted file")) file.deleted = true;
      if (line.startsWith("new file")) file.added = true;
    } else if (line.startsWith("Binary files")) rows.push({ kind: "note", path, text: "Binary file changed" });
    else if (line.startsWith("+")) { file.add++; rows.push({ kind: "+", path, new: next++, text: untab(line.slice(1)) }); }
    else if (line.startsWith("-")) { file.del++; rows.push({ kind: "-", path, old: old++, text: untab(line.slice(1)) }); }
    else if (line.startsWith(" ")) rows.push({ kind: " ", path, old: old++, new: next++, text: untab(line.slice(1)) });
  }
}

export default class Diff extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.cwd = p.cwd ?? null;
    this.agent = p.agent ?? null;
    this.overlay = p.overlay;
    this.mode = "head";
    this.base = [];      // rows from git
    this.rows = [];      // base rows with the comment rows between them
    this.comments = [];
    this.cursor = 0;
    this.anchor = null;  // visual line selection start (an index into base rows)
    this.pending = "";   // g, ], [, d, z wait for the next key
    this.count = "";
    this.search = null;
    this.input = null;   // "comment" | "search"
    this.editing = null; // the comment being edited
    this.help = false;
    this.handle = cx.focus_handle();
    this.scroll = VirtualListScrollHandle.new();
    this.text = InputState.new({ placeholder: "" });
    this.text.on("submit", (_e, cx) => this.submitInput(cx));
    this.handle.focus();
    this.load(cx);
  }

  git(args) { return exec("git", [...READ, ...args], { cwd: this.root ?? this.cwd, timeout: 60000 }); }

  load(cx) {
    this.loading = true;
    this.error = null;
    cx.spawn(async cx => {
      try {
        if (!this.cwd) throw new Error("The focused pane has no folder.");
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: this.cwd });
        if (top.code !== 0) throw new Error("The focused pane is not in a Git repository.");
        this.root = top.stdout.trim();
        let against = "HEAD";
        this.title = "Uncommitted changes · working tree vs HEAD";
        if (this.mode === "branch") {
          const base = await this.branchBase();
          against = base.commit;
          this.title = `Branch · ${base.branch} vs ${base.ref} (working tree)`;
        } else if ((await this.git(["rev-parse", "--verify", "--quiet", "HEAD"])).code !== 0) {
          against = (await this.git(["hash-object", "-t", "tree", "/dev/null"])).stdout.trim();
        }
        const diff = await this.git(["diff", against, "--no-color", "--no-ext-diff", "--no-textconv", "-U3"]);
        if (diff.code !== 0) throw new Error(diff.stderr.trim() || "git diff failed");
        const rows = [];
        parseDiff(diff.stdout, rows);
        // git diff leaves out untracked files: show each as an added file.
        const fresh = await this.git(["ls-files", "--others", "--exclude-standard", "-z"]);
        for (const path of fresh.stdout.split("\0").filter(Boolean).slice(0, 200)) {
          const file = { kind: "file", path, add: 0, del: 0, added: true };
          rows.push(file);
          const text = await readTextFile(`${this.root}/${path}`).catch(() => null);
          if (text === null || text.includes("\0")) { rows.push({ kind: "note", path, text: "Binary or unreadable file" }); continue; }
          const lines = text.replace(/\n$/, "").split("\n").slice(0, 3000);
          rows.push({ kind: "@", path, text: `@@ -0,0 +1,${lines.length} @@ new file` });
          lines.forEach((line, i) => { file.add++; rows.push({ kind: "+", path, new: i + 1, text: untab(line) }); });
        }
        this.base = rows;
        this.anchor = null;
        this.rebuild();
        this.cursor = Math.min(this.cursor, Math.max(0, this.rows.length - 1));
        if (this.rows[this.cursor]?.kind === "file" && this.rows.length > 1) this.cursor = Math.min(2, this.rows.length - 1);
      } catch (e) {
        this.base = [];
        this.rebuild();
        this.error = e?.message ?? String(e);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  async branchBase() {
    const out = async args => { const r = await this.git(args); return r.code === 0 ? r.stdout.trim() : null; };
    const branch = await out(["symbolic-ref", "--quiet", "--short", "HEAD"]) ?? await out(["rev-parse", "--short", "HEAD"]);
    const origin = (await out(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]))?.replace(/^refs\/remotes\//, "");
    for (const ref of [origin, "origin/main", "origin/master", "main", "master"]) {
      if (!ref || ref === branch || !(await out(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]))) continue;
      const commit = await out(["merge-base", "HEAD", ref]);
      if (!commit) throw new Error(`No merge base between HEAD and ${ref}.`);
      return { branch, ref, commit };
    }
    throw new Error("Could not find the base branch (origin/HEAD, main or master).");
  }

  // Comment rows go right after the last line they refer to.
  rebuild() {
    const after = new Map();
    for (const c of this.comments) {
      const at = this.base.indexOf(c.lastRow);
      if (at >= 0) (after.get(at) ?? after.set(at, []).get(at)).push(c);
    }
    this.rows = [];
    this.base.forEach((row, i) => {
      row.bi = i;
      this.rows.push(row);
      for (const c of after.get(i) ?? []) this.rows.push({ kind: "comment", comment: c });
    });
  }

  // --- Movement -------------------------------------------------------------------------

  page() {
    const height = this.scroll.viewport_size().height || 600;
    return Math.max(1, Math.floor(height / rowHeight(settings().font_size ?? 14)));
  }

  moveTo(index, center = false) {
    if (!this.rows.length) return;
    this.cursor = Math.max(0, Math.min(this.rows.length - 1, index));
    this.scroll.scroll_to_item(this.cursor, center ? "center" : undefined);
  }

  jump(direction, test) {
    for (let i = this.cursor + direction; i >= 0 && i < this.rows.length; i += direction) {
      if (test(this.rows[i], i)) return this.moveTo(i, true);
    }
  }

  // Hunk starts: a changed row after a row that is not changed.
  isChange(row) { return row?.kind === "+" || row?.kind === "-"; }

  findMatch(direction) {
    if (!this.search) return;
    const query = this.search.toLowerCase();
    const n = this.rows.length;
    for (let step = 1; step <= n; step++) {
      const i = ((this.cursor + direction * step) % n + n) % n;
      const row = this.rows[i];
      const text = row.kind === "file" ? row.path : row.kind === "comment" ? row.comment.text : row.text;
      if (text?.toLowerCase().includes(query)) return this.moveTo(i, true);
    }
    this.note = `Not found: ${this.search}`;
  }

  // --- Comments -------------------------------------------------------------------------

  selection() {
    const at = this.rows[this.cursor];
    const cursor = (at?.kind === "comment" ? at.comment.lastRow : at)?.bi ?? 0;
    const anchor = this.anchor ?? cursor;
    return [Math.min(anchor, cursor), Math.max(anchor, cursor)];
  }

  startComment(cx) {
    const at = this.rows[this.cursor];
    if (at?.kind === "comment") { this.editing = at.comment; this.text.set_value(at.comment.text); }
    else {
      const [first, last] = this.selection();
      const code = this.base.slice(first, last + 1).filter(r => r.kind === "+" || r.kind === "-" || r.kind === " ");
      if (!code.length) { this.note = "Put the cursor on a code line to comment."; return; }
      if (new Set(code.map(r => r.path)).size > 1) { this.note = "A comment covers lines of one file only."; return; }
      this.editing = { rows: code, lastRow: this.base[last], text: "" };
      this.text.set_value("");
    }
    this.openInput("comment", cx);
  }

  deleteComment() {
    const at = this.rows[this.cursor];
    if (at?.kind !== "comment") { this.note = "Put the cursor on a comment to delete it."; return; }
    this.comments = this.comments.filter(c => c !== at.comment);
    this.rebuild();
    this.moveTo(this.cursor);
  }

  openInput(kind, cx) {
    this.input = kind;
    this.text.focus();
    cx.notify();
  }

  closeInput(cx) {
    this.input = null;
    this.editing = null;
    this.text.blur();
    this.handle.focus();
    cx.notify();
  }

  submitInput(cx) {
    const value = this.text.value().trim();
    if (this.input === "search") {
      this.search = value || null;
      this.closeInput(cx);
      this.findMatch(1);
      return;
    }
    const c = this.editing;
    if (c && value) {
      c.text = value;
      if (!this.comments.includes(c)) this.comments.push(c);
      this.anchor = null;
      this.rebuild();
      const at = this.rows.findIndex(r => r.kind === "comment" && r.comment === c);
      if (at >= 0) this.moveTo(at);
    }
    this.closeInput(cx);
  }

  prompt() {
    const sections = this.comments.map(c => {
      const added = c.rows.filter(r => r.new !== undefined);
      const before = added.length === 0;
      const numbers = (before ? c.rows.map(r => r.old) : added.map(r => r.new));
      const first = Math.min(...numbers), last = Math.max(...numbers);
      const lines = last > first ? `${first}-${last}` : String(first);
      const side = before ? ` (original code${this.mode === "branch" ? ", before the branch" : ""})` : "";
      const ext = c.rows[0].path.includes(".") ? c.rows[0].path.split(".").pop() : "";
      const excerpt = c.rows.slice(0, EXCERPT_LINES).map(r => r.text).join("\n").replace(/\s+$/, "");
      return `${c.rows[0].path}:${lines}${side}${excerpt.trim() ? `\n\`\`\`${ext}\n${excerpt}\n\`\`\`` : ""}\n${c.text.trim()}`;
    });
    return `Please review and address these comments:\n\n${sections.join("\n\n")}`;
  }

  finish(cx) {
    if (!this.comments.length) return closeOverlay(this.overlay);
    if (!this.agent) { this.note = "No agent to send to: open the review from an agent's pane. Q discards."; cx.notify(); return; }
    this.note = `Sending ${this.comments.length} comments to ${this.agent}…`;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const r = await hc(["send", this.agent, this.prompt()]);
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        closeOverlay(this.overlay);
      } catch (e) {
        this.note = `Could not send the comments: ${e?.message ?? e}. Press q again, or Q to discard.`;
        cx.notify();
      }
    });
  }

  // --- Keys -----------------------------------------------------------------------------

  key(e, cx) {
    if (this.input) {
      if (e.key === "escape") { this.closeInput(cx); cx.stop_propagation(); }
      return;
    }
    const ch = e.modifiers.control ? e.key : (e.key_char ?? e.key);
    const ctrl = e.modifiers.control;
    this.note = null;
    const count = Math.max(1, Number(this.count) || 1);
    const counted = this.count !== "";
    const pending = this.pending;
    this.pending = "";

    if (!ctrl && /^[0-9]$/.test(ch) && (this.count || ch !== "0") && !pending) { this.count += ch; return this.done(cx); }
    this.count = "";

    if (pending === "g") { if (ch === "g") this.moveTo(0); return this.done(cx); }
    if (pending === "z") { if (ch === "z") this.moveTo(this.cursor, true); return this.done(cx); }
    if (pending === "d") { if (ch === "d") this.deleteComment(); return this.done(cx); }
    if (pending === "]" || pending === "[") {
      const dir = pending === "]" ? 1 : -1;
      for (let i = 0; i < count; i++) {
        if (ch === "c") this.jump(dir, (row, i) => this.isChange(row) && !this.isChange(this.rows[i - 1]));
        else if (ch === "f") this.jump(dir, row => row.kind === "file");
      }
      return this.done(cx);
    }

    if (ctrl) {
      if (ch === "d") this.moveTo(this.cursor + Math.floor(this.page() / 2), true);
      else if (ch === "u") this.moveTo(this.cursor - Math.floor(this.page() / 2), true);
      else if (ch === "f") this.moveTo(this.cursor + this.page(), true);
      else if (ch === "b") this.moveTo(this.cursor - this.page(), true);
      else return;
      return this.done(cx);
    }

    switch (ch) {
      case "j": case "down": this.moveTo(this.cursor + count); break;
      case "k": case "up": this.moveTo(this.cursor - count); break;
      case "G": this.moveTo(counted ? count - 1 : this.rows.length - 1); break;
      case "pagedown": this.moveTo(this.cursor + this.page(), true); break;
      case "pageup": this.moveTo(this.cursor - this.page(), true); break;
      case "g": case "z": case "d": case "]": case "[": this.pending = ch; break;
      case "V": case "v": this.anchor = this.anchor === null ? this.selection()[0] : null; break;
      case "escape": this.anchor = null; this.search = null; break;
      case "c": this.startComment(cx); break;
      case "x": this.deleteComment(); break;
      case "/": this.text.set_value(""); this.openInput("search", cx); break;
      case "n": this.findMatch(1); break;
      case "N": this.findMatch(-1); break;
      case "b": this.mode = this.mode === "head" ? "branch" : "head"; this.comments = []; this.cursor = 0; this.load(cx); break;
      case "r": this.load(cx); break;
      case "?": this.help = !this.help; break;
      case "q": this.finish(cx); break;
      case "Q": closeOverlay(this.overlay); break;
      default: return;
    }
    this.done(cx);
  }

  done(cx) { cx.stop_propagation(); cx.notify(); }

  // --- Drawing --------------------------------------------------------------------------

  row(row, i, t, size, gutter) {
    const height = rowHeight(size);
    const [first, last] = this.anchor === null ? [-1, -1] : this.selection();
    const baseIndex = row.kind === "comment" ? -1 : row.bi;
    const selected = baseIndex >= first && baseIndex <= last && first >= 0;
    const current = i === this.cursor;
    const base = h_flex().id(`row-${i}`).w_full().h(height).flex_none().items_center()
      .when(selected, el => el.bg(t.selection)).when(current, el => el.bg(t.selected))
      .on_click((_e, cx) => { this.cursor = i; cx.notify(); });
    const number = n => div().w(gutter).flex_none().text_right().pr(6).text_color(t.dim).child(n === undefined ? "" : String(n));
    if (row.kind === "file") return base.px(10).gap(10).when(!current && !selected, el => el.bg(t.chrome)).font_semibold()
      .child(div().flex_1().min_w(0).truncate().child(`${row.path}${row.added ? "  (new)" : row.deleted ? "  (deleted)" : ""}`))
      .child(div().text_color(t.ansi2).child(`+${row.add}`)).child(div().text_color(t.ansi1).child(`−${row.del}`));
    if (row.kind === "@" || row.kind === "note") return base.px(10).when(!current && !selected, el => el.bg(t.raised))
      .text_color(t.dim).child(div().truncate().child(row.text));
    if (row.kind === "comment") return base.pl(gutter * 2 + 10).pr(10).gap(8).when(!current, el => el.bg(t.raised))
      .child(div().w(3).h_full().flex_none().bg(t.accent))
      .child(div().text_color(t.accent).flex_none().child("comment"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(row.comment.text));
    const tone = row.kind === "+" ? t.ansi2 : row.kind === "-" ? t.ansi1 : null;
    return base.when(Boolean(tone) && !current && !selected, el => el.bg(tone + "1c"))
      .child(number(row.old)).child(number(row.new))
      .child(div().w(16).flex_none().text_color(tone ?? t.dim).child(row.kind === " " ? "" : row.kind))
      .child(div().flex_1().min_w(0).truncate().child(row.text || " "));
  }

  render() {
    const t = theme(), size = settings().font_size ?? 14;
    const files = this.base.filter(r => r.kind === "file");
    const add = files.reduce((n, f) => n + f.add, 0), del = files.reduce((n, f) => n + f.del, 0);
    const width = Math.max(3, ...this.base.map(r => String(r.new ?? r.old ?? "").length));
    const gutter = Math.ceil(width * size * 0.62) + 12;
    const hint = this.input === "comment" ? "Enter saves the comment · Esc cancels"
      : this.input === "search" ? "Enter searches · Esc cancels"
      : this.anchor !== null ? "-- VISUAL LINE --  j/k extend · c comment · Esc cancel"
      : "j/k move · ]c hunk · ]f file · V select · c comment · / search · q send · Q discard · ? help";
    return v_flex().id("diff-tool").track_focus(this.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .on_key_down((e, cx) => this.key(e, cx))
      .child(h_flex().h(36).flex_none().px(12).gap(12).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12.5)
        .child(div().font_semibold().child("Diff"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(this.title ?? ""))
        .child(div().text_color(t.dim).child(`${files.length} files`))
        .child(div().text_color(t.ansi2).child(`+${add}`)).child(div().text_color(t.ansi1).child(`−${del}`))
        .child(div().text_color(this.comments.length ? t.accent : t.dim).child(`${this.comments.length} comments`))
        .child(div().text_color(t.dim).child(this.agent ? `→ ${this.agent}` : "no agent")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        .when(Boolean(this.error) || this.loading || (!this.rows.length), el => el.child(div().p(16).text_color(this.error ? t.blocked : t.dim)
          .child(this.error ?? (this.loading ? "Loading the diff…" : "No changes."))))
        .when(this.rows.length > 0, el => el
          .child(div().id("diff-tool-body").size_full().child(v_virtual_list("diff-tool-rows", this.rows.length, rowHeight(size), i => String(i),
            range => this.rows.slice(range.start, range.end).map((row, k) => this.row(row, range.start + k, t, size, gutter)))
            .track_scroll(this.scroll).size_full()))
          .child(Scrollbar.vertical("diff-tool-rows").viewport_from_layout().absolute().inset_0()))
        .when(this.help, el => el.child(v_flex().absolute().top(16).right(16).w(460).p(12).gap(2).rounded(8)
          .bg(t.popover).border_1().border_color(t.border).text_size(12.5)
          .child(div().pb(6).font_semibold().child("Diff keys"))
          .children(HELP.map(([k, what]) => h_flex().gap(12).child(div().w(130).flex_none().text_color(t.accent).child(k)).child(div().text_color(t.muted).child(what)))))))
      .when(Boolean(this.input), el => el.child(h_flex().h(40).flex_none().px(12).gap(10).items_center().border_t(1).border_color(t.border)
        .child(div().text_color(t.accent).text_size(12.5).child(this.input === "search" ? "/" : "Comment"))
        .child(div().flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(6).border_1().border_color(t.accent)
          .child(Input.new(this.text).h_full().text_size(12.5).text_color(t.foreground)))))
      .child(h_flex().h(26).flex_none().px(12).gap(12).items_center().border_t(1).border_color(t.border).text_size(11.5)
        .child(div().flex_1().min_w(0).truncate().text_color(this.note ? t.working : t.dim).child(this.note ?? hint))
        .child(div().text_color(t.dim).child(this.pending || this.count ? `${this.count}${this.pending}` : ""))
        .child(div().text_color(t.dim).child(this.rows.length ? `${this.cursor + 1}/${this.rows.length}` : "")));
  }
}
