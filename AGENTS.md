# OpenCode Usage

OpenCode V2 plugin that displays ChatGPT and OpenCode Go quota in the OpenCode
TUI and in OpenCode Desktop. The server reads the active OpenCode integrations;
the OpenCode TUI and the Desktop GUI part both call it via RPC.

- Run `bun run typecheck`, `bun run lint`, and `bun run format:check`. There
  is no standalone run or test script.
- Run `bun run build:tui` after OpenCode TUI or shared-source changes and include
  `dist/tui.js` in the patch for Git installs.
- Keep this task named `build:tui`: npm treats `build` as a Git-dependency preparation trigger.
- The OpenCode TUI needs Solid compilation: OpenTUI skips its runtime TSX transform inside `node_modules`.
- The Desktop GUI part lives in `gui/` and targets the experimental GUI contract
  (`@opencode/plugin/gui-experimental`, currently contract 1.22). Desktop loads
  `gui/plugin.toml` and `gui/init.ts` directly with no build step. It must stay
  self-contained inside `gui/`. `bun run typecheck` checks both `src/` and `gui/`.
- Keep the Desktop quota meter in `composer.before`. `composer.toolbar` exposes
  only window-level compact state, not dock width, so it overflows when side
  panels narrow the dock.
- Do not wrap rich `ui.tooltip` nodes in `view.Memo`. Memo versions only change
  with plugin signals, so host hover state stops rendering and tooltips stall.
- Do not change the daily-driver OpenCode config or use live OAuth to verify
  a patch. Use a separate test setup for OpenCode TUI and Desktop behavior checks.
  For Desktop, install the GUI copy under a different plugin id, refresh it after
  `gui/` changes, and restart OpenCode Desktop.
