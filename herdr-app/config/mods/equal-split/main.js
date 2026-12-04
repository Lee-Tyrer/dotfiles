// Keeps side-by-side panes (Split right) equally wide, like the TUI
// auto-equal-width plugin. Herdr gives a new pane half of the pane it split,
// so three panes become 1/2, 1/4, 1/4. When a pane is added to or closed in a
// row, this mod gives every pane in that row weight 1, so three panes get 1/3.
// A drag resize stays until the next split or close in that row.
//
// Mods cannot read the split tree, so it comes from the core document
// "herdr-app" (`hc connect`, doc.get). The layout places one copy of this mod
// in the 8 px "work-bottom" strip so that it always runs.
import { View, div } from "gpui-kit";
import { checking, exec, panes, run } from "herdr";

const AXES = new Set(["row"]); // Add "column" to also equalize Split down.
const POLL_MS = 300;
const DOC_GET = '{"jsonrpc":"2.0","id":1,"method":"doc.get","params":{"name":"herdr-app"}}';

async function readTabs() {
  const r = await exec("sh", ["-c", `printf '%s\\n' '${DOC_GET}' | hc connect`]);
  const line = r.stdout.split("\n").find((l) => l.includes('"id":1'));
  const doc = line ? JSON.parse(line).result?.value : null;
  const tabs = new Map();
  for (const space of doc?.spaces ?? []) for (const tab of space.tabs ?? []) if (tab.root) tabs.set(tab.id, tab.root);
  return tabs;
}

function rows(node, out = []) {
  if (!node.children) return out;
  if (AXES.has(node.type)) out.push(node);
  for (const c of node.children) rows(c, out);
  return out;
}

function paneIds(node, out = new Set()) {
  if (node.type === "block" && node.content?.terminal !== undefined) out.add(node.id);
  if (node.type === "block" && node.content?.mod !== undefined) out.add(node.id);
  for (const c of node.children ?? []) paneIds(c, out);
  return out;
}

const sized = (n) => !n.hidden && n.size?.px === undefined;

// Local tabs only: remote ones (machine/ prefix) live in another core's document.
function localPanes() {
  const byTab = new Map();
  for (const p of panes()) {
    if (p.tab.includes("/")) continue;
    if (!byTab.has(p.tab)) byTab.set(p.tab, new Set());
    byTab.get(p.tab).add(p.pane);
  }
  return byTab;
}

export default class EqualSplit extends View {
  init(_props, cx) {
    if (checking()) return;
    this.rowCounts = new Map(); // row id -> resizable children, from the last document read
    this.seen = null; // tab id -> pane ids
    cx.spawn(async (cx) => {
      try {
        this.remember(await readTabs());
      } catch (e) {
        console.log(`equal-split: ${e}`);
      }
      this.seen = localPanes();
      for (;;) {
        await cx.sleep(POLL_MS);
        const now = localPanes();
        const changed = [...now.keys()].filter((t) => !sameSet(now.get(t), this.seen.get(t)));
        if (changed.length) {
          try {
            await this.equalize(changed, now, this.seen, cx);
          } catch (e) {
            console.log(`equal-split: ${e}`);
          }
        }
        this.seen = now;
      }
    });
  }

  remember(tabs) {
    for (const root of tabs.values()) for (const r of rows(root)) this.rowCounts.set(r.id, r.children.filter(sized).length);
  }

  async equalize(changed, now, before, cx) {
    // The app writes the document a moment after the split: wait until it shows the panes.
    let tabs;
    for (let i = 0; i < 10; i++) {
      tabs = await readTabs();
      if (changed.every((t) => tabs.has(t) && sameSet(paneIds(tabs.get(t)), now.get(t)))) break;
      await cx.sleep(100);
    }
    for (const t of changed) {
      const root = tabs.get(t);
      if (!root) continue;
      const added = [...now.get(t)].filter((p) => !before.get(t)?.has(p));
      for (const r of rows(root)) {
        const kids = r.children.filter(sized);
        const grew = kids.some((k) => added.includes(k.id));
        const shrank = this.rowCounts.has(r.id) && this.rowCounts.get(r.id) !== kids.length;
        if (kids.length < 2 || !(grew || shrank)) continue;
        for (const k of kids) if (k.size?.weight !== 1) run("layout.resize", { id: k.id, weight: 1 });
      }
    }
    this.remember(tabs);
  }

  render() {
    return div().size_full();
  }
}

function sameSet(a, b) {
  if (!a || !b || a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}
