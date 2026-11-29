#!/usr/bin/env bash
# Report every Space's jump number and label as the $num metadata token,
# e.g. "1 glowmetry", so the sidebar shows them without a separator dot.
#
# The jump number is the Space's position in the sidebar, not the `number`
# field from `workspace list` (creation order). Herdr groups a repo's linked
# worktrees under its main checkout, and prefix+N follows that grouped order
# (sidebar.rs workspace_entries in Herdr 0.9.5). A collapsed group shows only
# its main checkout plus the focused worktree, if any.
set -euo pipefail

herdr="${HERDR_BIN_PATH:-herdr}"
socket="${HERDR_SOCKET_PATH:-$HOME/.config/herdr/herdr.sock}"

# The client saves collapsed groups to client-shell/local-<hash>.json, where
# hash is FNV-1a 64 of the client socket path (preferences.rs).
client_socket="$(dirname "$socket")/herdr-client.sock"
hash=$((0xcbf29ce484222325))
LC_ALL=C
for ((i = 0; i < ${#client_socket}; i++)); do
  printf -v byte '%d' "'${client_socket:i:1}"
  hash=$(((hash ^ byte) * 0x100000001b3))
done
printf -v hash '%016x' "$hash"
prefs="${XDG_STATE_HOME:-$HOME/.local/state}/herdr/client-shell/local-$hash.json"
collapsed="$(jq -c '.collapsed_groups // []' "$prefs" 2>/dev/null || echo '[]')"

"$herdr" workspace list \
  | jq -r --argjson collapsed "$collapsed" '.result.workspaces as $ws
      # Repos with both a main checkout and a linked worktree open are grouped.
      | [$ws | map(select(.worktree)) | group_by(.worktree.repo_key)[]
          | select(any(.[]; .worktree.is_linked_worktree)
                   and any(.[]; .worktree.is_linked_worktree | not))
          | .[0].worktree.repo_key] as $grouped
      # At the first member of a group, emit its main checkouts then its worktrees.
      | reduce $ws[] as $w ({emitted: {}, order: []};
          ($w.worktree.repo_key // null) as $key
          | if $key != null and any($grouped[]; . == $key) then
              if .emitted[$key] then . else
                .emitted[$key] = true
                | .order += [$ws[] | select(.worktree.repo_key == $key and (.worktree.is_linked_worktree | not))]
                | if any($collapsed[]; . == $key) then
                    .order += ([$ws[] | select(.worktree.repo_key == $key and .worktree.is_linked_worktree and .focused)][0:1])
                  else
                    .order += [$ws[] | select(.worktree.repo_key == $key and .worktree.is_linked_worktree)]
                  end
              end
            else .order += [$w] end)
      | (.order | map(.workspace_id)) as $visible
      | (.order | to_entries[] | {id: .value.workspace_id, tokens: .value.tokens, value: "\(.key + 1) \(.value.label)"}),
        # Worktrees hidden in a collapsed group have no jump number.
        ($ws[] | select(.workspace_id as $id | $visible | index($id) | not)
           | {id: .workspace_id, tokens, value: .label})
      | select(.tokens.num != .value)
      | "\(.id)\t\(.value)"' \
  | while IFS=$'\t' read -r id value; do
      "$herdr" workspace report-metadata "$id" --source lee.space-numbers --token "num=$value" >/dev/null
    done
