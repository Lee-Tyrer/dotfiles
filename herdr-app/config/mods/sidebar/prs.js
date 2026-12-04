// Azure DevOps pull requests that wait for my review: a row under Agents, and a popup list.
// The data comes from ~/.local/bin/ado-assigned-prs. It runs in WSL, because
// the Azure CLI login is in WSL. The row refreshes the data every 3 minutes and keeps it in
// shared state, so the popup shows it at once.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { checking, closeOverlay, exec, hc, nextCommand, openOverlay, props, run, setShared, shared, terminals, window } from "herdr";
import { icon } from "./menus.js";
import { isPopup, openPopup } from "./popups.js";

const DATA = "sidebar.prs";
const SCOPE = "sidebar.prs.scope";
// The popup asks for the reviewer with this key. The sidebar row opens it: the popup's
// view ends when it closes, so it cannot open a terminal after an await.
const REVIEW = "sidebar.prs.review";
const REFRESH_MS = 180000;
const SCRIPT = "/home/lee/.local/bin/ado-assigned-prs";
const FETCH = ["wsl.exe", ["-d", "Ubuntu-24.04", "-e", "/usr/bin/python3", SCRIPT]];

let fetching = false;

async function refresh() {
  if (fetching || checking()) return;
  fetching = true;
  try {
    const result = await exec(FETCH[0], FETCH[1], { timeout: 120000 });
    setShared(DATA, { ...JSON.parse(result.stdout.trim()), at: Date.now() });
  } catch {
    setShared(DATA, { ...(shared(DATA) ?? {}), available: false, error: "PR script failed", at: Date.now() });
  } finally {
    fetching = false;
  }
}

function openUrl(url) {
  exec("rundll32.exe", ["url.dll,FileProtocolHandler", url]).catch(() => {});
}

// Starts the Neovim PR reviewer (~/.local/bin/ado-review) in WSL, in a new tab. With a PR,
// it opens that PR's review. The tab closes when Neovim quits.
export async function openReview(pr, cx) {
  const command = pr ? `cd ~ && ado-review '${pr.url.replace(/'/g, "")}'` : "cd ~ && ado-review";
  const start = name => hc(["run", "--json", "--bg", "--no-parent", "--rm",
    ...(name ? ["--name", name] : []), "--", "bash", "-ic", command]);
  // The name shows on the tab. Names are unique, so start without one if it is in use.
  let result = await start(pr ? `pr-${pr.id}` : "ado-review");
  if (result.code !== 0) result = await start(null);
  const terminal = JSON.parse(result.stdout).address;
  if (!terminal) return;
  // The app learns of the new terminal a moment later. It cannot keep it before that.
  for (let i = 0; i < 50 && !terminals().some(t => t.address === terminal); i++) await cx.sleep(100);
  run("terminal.keep", { terminal, place: "tab" });
}

export function prIcon(size) {
  return svg("mods/sidebar/git-pull-request.svg").size(size).flex_none();
}

// The orgs (without repeats) and the PRs of the selected scope (without repeats).
function scoped() {
  const data = shared(DATA);
  const orgs = [...new Map((data?.orgs ?? []).map(o => [o.key, o])).values()];
  const defaults = orgs.filter(o => o.default);
  const saved = shared(SCOPE);
  const scope = saved && saved !== "defaults" && orgs.some(o => o.key === saved) ? saved
    : defaults.length ? "defaults" : (orgs[0]?.key ?? "defaults");
  const keys = new Set((scope === "defaults" ? defaults : orgs.filter(o => o.key === scope)).map(o => o.key));
  const prs = data?.available
    ? [...new Map(data.prs.filter(pr => keys.has(pr.org)).map(pr => [pr.url, pr])).values()]
    : [];
  const page = [...keys][0]?.split("/")[0];
  return { data, orgs, scope, prs, todo: prs.filter(pr => pr.vote === 0).length,
    pageUrl: page ? `https://dev.azure.com/${page}/_pulls` : "https://dev.azure.com/" };
}

function vote(t, value) {
  if (value >= 10) return { mark: "✓", text: "Approved", color: t.done };
  if (value > 0) return { mark: "✓", text: "Approved with suggestions", color: t.done };
  if (value === -5) return { mark: "…", text: "Waiting for author", color: t.working };
  if (value < 0) return { mark: "✗", text: "Rejected", color: t.blocked };
  return { mark: "•", text: "No vote", color: t.accent };
}

function age(created) {
  const days = Math.floor((Date.now() - new Date(created)) / 86400000);
  if (days < 1) return "today";
  if (days < 7) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 30)}mo`;
}

// From the sidebar row, the list opens at the pointer. From a key, it opens in the middle.
const openMenu = (kind = "popup") => openOverlay({ mod: "sidebar", kind, width: 380, height: 360,
  props: { menu: "prs" } });

// The sidebar block: "Reviews 4  To do 3", like the Agents heading.
export class PrRow {
  constructor(cx, persist) {
    this.handled = shared(REVIEW)?.at ?? null;
    if (!persist) return;
    refresh();
    cx.timer.every(REFRESH_MS, () => { if (window()?.visible) refresh(); });
    // keys.json: "sidebar.prs" opens the PR list, "sidebar.review" the reviewer
    // home screen, and "sidebar.diff" / "sidebar.lazygit" the popups (popups.js).
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "prs") { refresh(); openMenu("dialog"); }
        else if (command === "review") await openReview(null, cx).catch(() => {});
        else if (isPopup(command)) await openPopup(command, cx).catch(() => {});
      }
    });
    // Requests from the popup.
    cx.spawn(async cx => {
      for (;;) {
        await cx.sleep(250);
        const request = shared(REVIEW);
        if ((request?.at ?? null) === this.handled) continue;
        this.handled = request?.at ?? null;
        if (request) await openReview(request.pr, cx).catch(() => {});
      }
    });
  }

  render(t, narrow) {
    const { data, prs, todo } = scoped();
    const failed = data && !data.available;
    const tip = failed ? (data.error ?? "PRs unavailable") : `${todo} to review, ${prs.length} assigned`;
    const tone = failed ? t.blocked : todo > 0 ? t.accent : t.dim;
    const count = (label, n) => h_flex().gap(6).child(label).child(div().opacity(0.8).child(String(n)));
    const row = h_flex().id("sheet-prs").h(30).px(8).gap(10).flex_none().items_center().rounded(7)
      .text_size(11.5).font_medium().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer().tooltip(tip).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => { refresh(); openMenu(); });
    if (narrow) return h_flex().size_full().items_center().justify_center()
      .child(row.px(0).w(26).justify_center().child(prIcon(15).text_color(tone)));
    return v_flex().size_full().justify_center().px(8)
      .child(row
        .child(prIcon(14).text_color(tone))
        .child(count("Reviews", prs.length))
        .child(h_flex().gap(6).text_color(todo > 0 ? t.accent : t.dim).child("To do").child(div().opacity(0.8).child(String(todo))))
        .when(failed, el => el.child(div().text_color(t.blocked).truncate().child("unavailable"))));
  }
}

// The popup: each PR opens its review in Neovim, in a new tab. The scope rows choose the orgs.
export class PrMenu {
  constructor(cx) {
    this.at = 0;
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.focus.focus();
  }

  items(t) {
    const close = () => closeOverlay(props().overlay);
    const { data, orgs, scope, prs, pageUrl } = scoped();
    const review = pr => { close(); setShared(REVIEW, { at: Date.now(), pr: pr && { id: pr.id, url: pr.url } }); };
    const items = prs.map(pr => ({ pr, action: () => review(pr) }));
    items.push({ label: "Reviewer home screen", glyph: "square-pen", separated: items.length > 0,
      action: () => review(null) });
    items.push({ label: "Open pull requests in Azure DevOps", glyph: "git-compare",
      action: () => { close(); openUrl(pageUrl); } });
    const scopes = [{ key: "defaults", label: "Default orgs" }, ...orgs.map(o => ({ key: o.key, label: o.key }))];
    for (const s of scopes) items.push({ label: s.label, glyph: "layers", checked: s.key === scope,
      separated: s.key === "defaults", action: () => setShared(SCOPE, s.key) });
    return { items, data };
  }

  row(t, item, i) {
    const base = h_flex().id(`pr-item-${i}`).px(8).gap(9).rounded(7).items_center().flex_none()
      .text_color(t.foreground).when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click((_e, cx) => { this.at = i; item.action(); cx.notify(); });
    if (!item.pr) return base.h(31)
      .child(icon(item.glyph, 14).text_color(t.muted))
      .child(div().flex_1().truncate().child(item.label))
      .when(Boolean(item.checked), el => el.child(icon("check", 14)));
    const pr = item.pr;
    const v = vote(t, pr.vote);
    return base.h(44).tooltip(`${v.text} · open the review in Neovim`)
      .child(div().w(14).flex_none().text_color(v.color).child(v.mark))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().child(`${pr.draft ? "Draft: " : ""}${pr.title}`))
        .child(div().truncate().text_size(11.5).text_color(t.dim)
          .child(`${pr.repo} · ${pr.author.split(" (")[0]}${pr.viaGroup ? " · group" : ""}`)))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child(age(pr.created)));
  }

  render(t) {
    const { items, data } = this.items(t);
    const prCount = items.filter(item => item.pr).length;
    const note = !data ? "Loading pull requests…"
      : !data.available ? (data.error ?? "PRs unavailable")
      : prCount === 0 ? "No pull requests to review." : null;
    return v_flex().id("sheet-prs-menu").track_focus(this.focus).size_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "escape" || e.key === "q") closeOverlay(props().overlay);
        else if (["up", "down", "j", "k"].includes(e.key)) {
          const down = e.key === "down" || e.key === "j";
          this.at = (this.at + (down ? 1 : items.length - 1)) % items.length;
          this.scroll.scroll_to_item(this.at);
        } else if (e.key === "g") {
          // g: first item, G (shift+g): last item.
          this.at = e.modifiers.shift ? items.length - 1 : 0;
          this.scroll.scroll_to_item(this.at);
        } else if (e.key === "enter" || e.key === "l") items[this.at]?.action();
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().h(28).px(8).gap(8).flex_none().items_center().text_size(11.5).font_medium().text_color(t.dim)
        .child(prIcon(14)).child("Pull requests to review"))
      .when(Boolean(note), el => el.child(div().px(8).py(6).text_size(12).text_color(data && !data.available ? t.blocked : t.dim).child(note)))
      .child(v_flex().id("sheet-prs-list").flex_1().min_h(0).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .children(items.flatMap((item, i) => {
          const row = this.row(t, item, i);
          return item.separated ? [v_flex().flex_none().child(div().mx(7).my(4).h(1).bg(t.border)).child(row)] : [row];
        })));
  }
}
