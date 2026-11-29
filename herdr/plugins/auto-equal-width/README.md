# Auto Equal Width

A local Herdr plugin that automatically keeps horizontal pane tracks equally wide.

- `2` columns become `1/2 + 1/2`.
- `3` columns become `1/3 + 1/3 + 1/3`.
- `4` and `5` columns become equal quarters and fifths.
- Vertical split ratios and pane topology are left unchanged.
- Pane IDs, processes, agents, and scrollback are preserved.

It runs after panes are created, closed, exited, or moved, and once when Herdr starts.
Manual width changes remain until the next such event in that tab.

## Commands

```sh
herdr plugin action invoke local.auto-equal-width.equalize
herdr plugin log list --plugin local.auto-equal-width
herdr plugin unlink local.auto-equal-width
```
