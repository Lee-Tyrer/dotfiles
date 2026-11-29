#!/usr/bin/env node

import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const SOCKET_PATH = process.env.HERDR_SOCKET_PATH;
const STATE_DIR = process.env.HERDR_PLUGIN_STATE_DIR;
const PANE_MAP_PATH = STATE_DIR ? path.join(STATE_DIR, "panes.json") : null;
const LOCK_PATH = STATE_DIR ? path.join(STATE_DIR, "run.lock") : null;
const RATIO_TOLERANCE = 0.004;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let requestSequence = 0;

function parseJson(value) {
  try {
    return JSON.parse(value || "{}");
  } catch {
    return {};
  }
}

function rpc(method, params = {}) {
  return new Promise((resolve, reject) => {
    if (!SOCKET_PATH) {
      reject(new Error("HERDR_SOCKET_PATH is not set"));
      return;
    }

    const id = `auto-equal-width:${process.pid}:${++requestSequence}`;
    const socket = net.createConnection({ path: SOCKET_PATH });
    let buffer = "";
    let finished = false;

    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      error ? reject(error) : resolve(result);
    };

    socket.setTimeout(5_000, () => finish(new Error(`${method}: socket timeout`)));
    socket.on("error", (error) => finish(error));
    socket.on("connect", () => {
      socket.write(`${JSON.stringify({ id, method, params })}\n`);
    });
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;

        let response;
        try {
          response = JSON.parse(line);
        } catch {
          continue;
        }
        if (response.id !== id) continue;
        if (response.error) {
          finish(new Error(`${method}: ${response.error.message || JSON.stringify(response.error)}`));
        } else {
          finish(null, response.result);
        }
      }
    });
    socket.on("close", () => finish(new Error(`${method}: socket closed before replying`)));
  });
}

const isSplit = (node) => node?.type === "split";

// Number of horizontal tracks occupied by a subtree. A vertical stack still
// occupies one track, while a horizontal split combines both sides.
function widthSpan(node) {
  if (!isSplit(node)) return 1;
  const first = widthSpan(node.first);
  const second = widthSpan(node.second);
  return node.direction === "right" ? first + second : Math.max(first, second);
}

function ratioPlan(node, treePath = [], updates = []) {
  if (!isSplit(node)) return updates;

  if (node.direction === "right") {
    const first = widthSpan(node.first);
    const second = widthSpan(node.second);
    const ratio = Math.min(0.9, Math.max(0.1, first / (first + second)));
    if (Math.abs((node.ratio ?? 0.5) - ratio) > RATIO_TOLERANCE) {
      updates.push({ path: [...treePath], ratio: Math.round(ratio * 1e6) / 1e6 });
    }
  }

  ratioPlan(node.first, [...treePath, false], updates);
  ratioPlan(node.second, [...treePath, true], updates);
  return updates;
}

function paneIds(node, result = []) {
  if (isSplit(node)) {
    paneIds(node.first, result);
    paneIds(node.second, result);
  } else if (node?.pane_id) {
    result.push(node.pane_id);
  }
  return result;
}

async function exportLayout(tabId) {
  const result = await rpc("layout.export", tabId ? { tab_id: tabId } : {});
  return result.layout;
}

async function waitForPane(tabId, paneId, present) {
  if (!tabId || !paneId) return;
  const deadline = Date.now() + 750;
  while (Date.now() < deadline) {
    try {
      const layout = await exportLayout(tabId);
      if (paneIds(layout.root).includes(paneId) === present) return;
    } catch {
      if (!present) return;
    }
    await sleep(25);
  }
}

async function equalizeTab(tabId) {
  let changed = 0;
  let resolvedTabId = tabId;

  // Re-read after each pass so a simultaneous split cannot leave stale paths.
  for (let pass = 0; pass < 3; pass += 1) {
    const layout = await exportLayout(resolvedTabId);
    resolvedTabId = layout.tab_id;
    if (layout.zoomed) return { tabId: resolvedTabId, changed, zoomed: true };

    const updates = ratioPlan(layout.root);
    if (updates.length === 0) return { tabId: resolvedTabId, changed, zoomed: false };

    let stale = false;
    for (const update of updates.sort((a, b) => b.path.length - a.path.length)) {
      try {
        await rpc("layout.set_split_ratio", {
          tab_id: resolvedTabId,
          path: update.path,
          ratio: update.ratio,
        });
        changed += 1;
      } catch {
        stale = true;
        break;
      }
    }
    if (!stale) await sleep(15);
  }

  return { tabId: resolvedTabId, changed, zoomed: false };
}

async function paneList() {
  const result = await rpc("pane.list", {});
  return Array.isArray(result.panes) ? result.panes : [];
}

async function tabIds(workspaceId = null) {
  const panes = await paneList();
  return [...new Set(
    panes
      .filter((pane) => !workspaceId || pane.workspace_id === workspaceId)
      .map((pane) => pane.tab_id)
      .filter(Boolean),
  )];
}

function loadPaneMap() {
  if (!PANE_MAP_PATH) return {};
  try {
    return parseJson(fs.readFileSync(PANE_MAP_PATH, "utf8"));
  } catch {
    return {};
  }
}

async function savePaneMap() {
  if (!PANE_MAP_PATH) return;
  const panes = await paneList();
  const map = Object.fromEntries(
    panes.filter((pane) => pane.pane_id && pane.tab_id).map((pane) => [pane.pane_id, pane.tab_id]),
  );
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const temporary = `${PANE_MAP_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(map)}\n`);
  fs.renameSync(temporary, PANE_MAP_PATH);
}

async function eventTargets() {
  const envelope = parseJson(process.env.HERDR_PLUGIN_EVENT_JSON);
  const data = envelope.data || envelope;
  const eventName = process.env.HERDR_PLUGIN_EVENT || envelope.event || data.type || "";
  const eventType = eventName.replace(/^pane[._]/, "");
  const pane = data.pane || {};

  if (eventType === "created") {
    const tabId = pane.tab_id || data.tab_id || process.env.HERDR_TAB_ID;
    const paneId = pane.pane_id || data.pane_id || process.env.HERDR_PANE_ID;
    await waitForPane(tabId, paneId, true);
    return tabId ? [tabId] : [];
  }

  if (eventType === "moved") {
    const destinationTab = pane.tab_id || data.tab_id;
    const destinationPane = pane.pane_id || data.pane_id;
    await waitForPane(destinationTab, destinationPane, true);
    return [...new Set([data.previous_tab_id, destinationTab].filter(Boolean))];
  }

  if (eventType === "closed" || eventType === "exited") {
    const paneId = data.pane_id || pane.pane_id || process.env.HERDR_PANE_ID;
    const previousTab = loadPaneMap()[paneId];
    if (previousTab) {
      await waitForPane(previousTab, paneId, false);
      return [previousTab];
    }

    // The first close after installation may predate the pane map. Limit the
    // fallback sweep to its workspace rather than changing unrelated sessions.
    await sleep(40);
    const workspaceId = data.workspace_id || pane.workspace_id || process.env.HERDR_WORKSPACE_ID;
    return tabIds(workspaceId || null);
  }

  return [];
}

async function actionTargets() {
  const context = parseJson(process.env.HERDR_PLUGIN_CONTEXT_JSON);
  const tabId =
    context.tab_id ||
    context.tab?.tab_id ||
    context.tab?.id ||
    context.pane?.tab_id ||
    process.env.HERDR_TAB_ID;
  return tabId ? [tabId] : [null];
}

async function acquireLock() {
  if (!LOCK_PATH) return () => {};
  fs.mkdirSync(STATE_DIR, { recursive: true });

  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      fs.mkdirSync(LOCK_PATH);
      return () => fs.rmSync(LOCK_PATH, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        if (Date.now() - fs.statSync(LOCK_PATH).mtimeMs > 10_000) {
          fs.rmSync(LOCK_PATH, { recursive: true, force: true });
          continue;
        }
      } catch {
        // Another invocation released the lock between checks.
      }
      await sleep(20);
    }
  }
  throw new Error("timed out waiting for the plugin lock");
}

async function main() {
  const invocation = process.argv[2] || "action";
  const releaseLock = await acquireLock();
  try {
    const targets =
      invocation === "startup"
        ? await tabIds()
        : invocation === "event"
          ? await eventTargets()
          : await actionTargets();

    for (const tabId of [...new Set(targets)]) {
      try {
        const result = await equalizeTab(tabId);
        const status = result.zoomed
          ? "skipped (zoomed)"
          : result.changed > 0
            ? `updated ${result.changed} split(s)`
            : "already equal";
        console.log(`${result.tabId}: ${status}`);
      } catch (error) {
        // Tabs can disappear while close/exit hooks are queued.
        console.error(`${tabId || "active tab"}: ${error.message}`);
      }
    }

    try {
      await savePaneMap();
    } catch (error) {
      console.error(`pane map: ${error.message}`);
    }
  } finally {
    releaseLock();
  }
}

main().catch((error) => {
  console.error(error.stack || String(error));
  process.exitCode = 1;
});
