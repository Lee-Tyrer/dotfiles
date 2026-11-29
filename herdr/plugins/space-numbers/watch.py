#!/usr/bin/env python3
"""Re-run space-numbers.bash when sidebar order can change outside plugin hooks.

- pane.updated: Herdr auto-relabels a Space when its pane's cwd changes, but
  plugin event hooks don't fire for pane.updated.
- workspace.focused: a collapsed worktree group shows the focused worktree,
  which shifts the jump numbers below it.
- Collapsing/expanding a group emits no event; the client only rewrites its
  preferences file, so poll that file's mtime.
"""
import json
import os
import socket
import subprocess

SOCKET = os.environ.get("HERDR_SOCKET_PATH", os.path.expanduser("~/.config/herdr/herdr.sock"))
HERE = os.path.dirname(os.path.abspath(__file__))
REFRESH = ["bash", os.path.join(HERE, "space-numbers.bash")]
DEBOUNCE = 0.3
POLL = 1.0


def prefs_path():
    """Mirror Herdr's preferences::path_for_local_endpoint (FNV-1a 64)."""
    client_socket = os.path.join(os.path.dirname(SOCKET), "herdr-client.sock")
    h = 0xCBF29CE484222325
    for byte in client_socket.encode():
        h = ((h ^ byte) * 0x100000001B3) & 0xFFFFFFFFFFFFFFFF
    state = os.environ.get("XDG_STATE_HOME", os.path.expanduser("~/.local/state"))
    return os.path.join(state, "herdr", "client-shell", f"local-{h:016x}.json")


PREFS = prefs_path()


def prefs_mtime():
    try:
        return os.stat(PREFS).st_mtime_ns
    except OSError:
        return None


def refresh():
    subprocess.run(REFRESH, check=False)


def watch():
    """Return True to resubscribe (events_lost), False when the server is gone."""
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.connect(SOCKET)
    request = {
        "id": "space-numbers",
        "method": "events.subscribe",
        "params": {"subscriptions": [{"type": "pane.updated"}, {"type": "workspace.focused"}]},
    }
    sock.sendall((json.dumps(request) + "\n").encode())
    mtime = prefs_mtime()
    refresh()

    buf = b""
    pending = False
    while True:
        sock.settimeout(DEBOUNCE if pending else POLL)
        try:
            chunk = sock.recv(65536)
        except socket.timeout:
            current = prefs_mtime()
            if pending or current != mtime:
                pending = False
                mtime = current
                refresh()
            continue
        if not chunk:
            return False
        buf += chunk
        *lines, buf = buf.split(b"\n")
        for line in lines:
            if not line.strip():
                continue
            msg = json.loads(line)
            if "error" in msg:
                return msg["error"].get("code") == "events_lost"
            if "data" in msg:
                pending = True


try:
    while watch():
        pass
except (OSError, ValueError):
    pass
